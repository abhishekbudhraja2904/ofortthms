-- 0060: guest profiles. What the hotel remembers about a returning guest: preferences, occasions, feedback and issues
-- from each stay, and small preparation tasks for housekeeping and the restaurant. Everyone on staff except the accountant
-- can read and write (the owner chose this). All access is through these functions; the tables are not open to the app directly.

create table if not exists guest_profiles (
  guest_id    uuid primary key,
  hotel_id    uuid not null references hotels(id) on delete cascade,
  prefs       jsonb not null default '{}'::jsonb,
  occasions   jsonb not null default '[]'::jsonb,
  companions  text,
  vip         boolean not null default false,
  updated_at  timestamptz not null default now(),
  updated_by  uuid default auth.uid(),
  foreign key (guest_id, hotel_id) references guests (id, hotel_id) on delete cascade
);
create table if not exists guest_notes (
  id             uuid primary key default gen_random_uuid(),
  hotel_id       uuid not null references hotels(id) on delete cascade,
  guest_id       uuid not null,
  reservation_id uuid,
  kind           text not null check (kind in ('feedback','praise','issue','request','note','prep')),
  team           text check (team in ('housekeeping','restaurant','front_desk')),
  body           text not null check (length(trim(body)) between 1 and 1000),
  done           boolean not null default false,
  resolution     text check (resolution is null or length(resolution) <= 1000),
  created_at     timestamptz not null default now(),
  created_by     uuid default auth.uid(),
  by_name        text,
  done_at        timestamptz,
  foreign key (guest_id, hotel_id) references guests (id, hotel_id) on delete cascade
);
create index if not exists guest_notes_guest on guest_notes (guest_id, created_at desc);
create index if not exists guest_notes_prep on guest_notes (hotel_id, team) where kind = 'prep' and not done;
alter table guest_profiles enable row level security;
alter table guest_notes enable row level security;
revoke all on guest_profiles, guest_notes from public, anon, authenticated;

create or replace function gp_hotel() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare h uuid;
begin
  select hotel_id into h from hotel_members where user_id = auth.uid() and active and role in ('owner','manager','front_desk','housekeeping') limit 1;
  if h is null then raise exception 'not allowed'; end if;
  return h;
end $$;

create or replace function guest_profile_get(p_guest uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare h uuid := gp_hotel(); p guest_profiles;
begin
  if not exists (select 1 from guests where id = p_guest and hotel_id = h) then raise exception 'guest not found'; end if;
  select * into p from guest_profiles where guest_id = p_guest and hotel_id = h;
  return jsonb_build_object(
    'profile', jsonb_build_object('prefs', coalesce(p.prefs, '{}'::jsonb), 'occasions', coalesce(p.occasions, '[]'::jsonb), 'companions', coalesce(p.companions, ''), 'vip', coalesce(p.vip, false), 'updated_at', p.updated_at),
    'notes', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'team', n.team, 'body', n.body, 'done', n.done, 'resolution', n.resolution, 'created_at', n.created_at, 'by', n.by_name, 'reservation_id', n.reservation_id, 'done_at', n.done_at) order by n.created_at desc) from (select * from guest_notes where guest_id = p_guest and hotel_id = h order by created_at desc limit 300) n), '[]'::jsonb));
end $$;

create or replace function guest_profile_save(p_guest uuid, p_profile jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid := gp_hotel(); pr jsonb := coalesce(p_profile, '{}'::jsonb);
begin
  if not exists (select 1 from guests where id = p_guest and hotel_id = h) then raise exception 'guest not found'; end if;
  if jsonb_typeof(coalesce(pr->'prefs', '{}'::jsonb)) <> 'object' or jsonb_typeof(coalesce(pr->'occasions', '[]'::jsonb)) <> 'array' then raise exception 'invalid profile'; end if;
  if length(pr::text) > 20000 then raise exception 'profile is too long'; end if;
  insert into guest_profiles (guest_id, hotel_id, prefs, occasions, companions, vip)
  values (p_guest, h, coalesce(pr->'prefs', '{}'::jsonb), coalesce(pr->'occasions', '[]'::jsonb), left(nullif(trim(coalesce(pr->>'companions', '')), ''), 500), coalesce((pr->>'vip')::boolean, false))
  on conflict (guest_id) do update set prefs = excluded.prefs, occasions = excluded.occasions, companions = excluded.companions, vip = excluded.vip, updated_at = now(), updated_by = auth.uid();
end $$;

create or replace function guest_note_add(p_guest uuid, p_kind text, p_body text, p_reservation uuid default null, p_team text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare h uuid := gp_hotel(); nid uuid; nm text;
begin
  if not exists (select 1 from guests where id = p_guest and hotel_id = h) then raise exception 'guest not found'; end if;
  if p_reservation is not null and not exists (select 1 from reservations where id = p_reservation and hotel_id = h and guest_id = p_guest) then raise exception 'booking not found'; end if;
  if p_kind = 'prep' and p_team is null then raise exception 'a preparation task needs a team'; end if;
  select display_name into nm from hotel_members where user_id = auth.uid() and hotel_id = h;
  insert into guest_notes (hotel_id, guest_id, reservation_id, kind, team, body, by_name)
  values (h, p_guest, p_reservation, p_kind, case when p_kind = 'prep' then p_team end, trim(p_body), nm) returning id into nid;
  return nid;
end $$;

create or replace function guest_note_done(p_note uuid, p_done boolean, p_resolution text default null) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid := gp_hotel();
begin
  update guest_notes set done = coalesce(p_done, false), done_at = case when coalesce(p_done, false) then now() end,
         resolution = case when coalesce(p_done, false) then left(nullif(trim(coalesce(p_resolution, '')), ''), 1000) end
   where id = p_note and hotel_id = h;
  if not found then raise exception 'note not found'; end if;
end $$;

-- A small summary for lists (arrivals, bookings): is this a returning guest, VIP, anything unresolved from before.
create or replace function guest_marks(p_guests uuid[]) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare h uuid := gp_hotel();
begin
  return coalesce((select jsonb_object_agg(g.id::text, jsonb_build_object(
      'visits', (select count(*) from reservations r where r.guest_id = g.id and r.hotel_id = h and r.status in ('checked_in','checked_out')),
      'vip', coalesce(p.vip, false),
      'open_issues', (select count(*) from guest_notes n where n.guest_id = g.id and n.hotel_id = h and n.kind in ('issue','request') and not n.done),
      'has_profile', (p.guest_id is not null and (p.prefs <> '{}'::jsonb or jsonb_array_length(p.occasions) > 0 or coalesce(p.companions, '') <> '')),
      'notes', (select count(*) from guest_notes n where n.guest_id = g.id and n.hotel_id = h and n.kind <> 'prep')))
    from guests g left join guest_profiles p on p.guest_id = g.id and p.hotel_id = h
    where g.hotel_id = h and g.id = any (coalesce(p_guests, '{}'::uuid[]))), '{}'::jsonb);
end $$;

-- Open preparation tasks for one team, with the room and the dates of the booking.
create or replace function guest_prep_tasks(p_team text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare h uuid := gp_hotel();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'body', n.body, 'team', n.team, 'guest', g.name, 'guest_id', g.id,
      'room', coalesce(rm.number, ''), 'check_in', r.check_in, 'check_out', r.check_out, 'created_at', n.created_at) order by r.check_in, n.created_at)
    from guest_notes n join guests g on g.id = n.guest_id and g.hotel_id = n.hotel_id
    left join reservations r on r.id = n.reservation_id and r.hotel_id = n.hotel_id
    left join stays s on s.reservation_id = r.id and s.hotel_id = r.hotel_id
    left join rooms rm on rm.id = coalesce(s.room_id, r.room_id)
    where n.hotel_id = h and n.kind = 'prep' and not n.done and (p_team is null or n.team = p_team)
      and (r.id is null or (r.status in ('booked','checked_in') and r.check_out >= current_date))), '[]'::jsonb);
end $$;

revoke all on function gp_hotel(), guest_profile_get(uuid), guest_profile_save(uuid, jsonb), guest_note_add(uuid, text, text, uuid, text),
  guest_note_done(uuid, boolean, text), guest_marks(uuid[]), guest_prep_tasks(text) from public, anon;
grant execute on function guest_profile_get(uuid), guest_profile_save(uuid, jsonb), guest_note_add(uuid, text, text, uuid, text),
  guest_note_done(uuid, boolean, text), guest_marks(uuid[]), guest_prep_tasks(text) to authenticated;
