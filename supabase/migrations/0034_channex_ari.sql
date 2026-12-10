-- Channex step 2: tell Channex how many rooms are free and what each costs.
-- The database only notes WHICH hotels changed and works out the free-room counts. A scheduled job on Cloudflare (every
-- couple of minutes) asks for the hotels that are due, works out prices from the hotel's own rules, sends only what changed,
-- and reports back. The job proves who it is with a secret token (only its hash is stored here).

create table channex_sync (
  hotel_id        uuid primary key references hotels(id) on delete cascade,
  dirty_seq       bigint not null default 1,       -- goes up on every change that could alter availability or prices
  synced_seq      bigint not null default 0,       -- the dirty_seq that was last sent successfully
  snapshot        jsonb,                           -- what Channex was last told, so only differences are sent
  last_attempt_at timestamptz,
  last_ok_at      timestamptz,
  last_full_at    timestamptz,                     -- last time everything was sent, not only changes
  last_error      text,
  last_error_at   timestamptz
);
alter table channex_sync enable row level security;   -- no policies: only the functions below can touch it

create table channex_settings (
  id         int primary key default 1 check (id = 1),
  token_hash text
);
alter table channex_settings enable row level security;

-- Every hotel that is linked to Channex gets a row (so it is sent once straight away).
create or replace function channex_link(p_hotel uuid, p_property text, p_types jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare x jsonb;
begin
  if not is_platform_admin() then raise exception 'not allowed: platform owner only'; end if;
  if not exists (select 1 from hotels where id = p_hotel) then raise exception 'hotel not found'; end if;
  if p_property is not null and length(trim(p_property)) > 0 then
    update hotels set channex_property_id = trim(p_property) where id = p_hotel;
  end if;
  for x in select * from jsonb_array_elements(coalesce(p_types, '[]'::jsonb)) loop
    update room_types
       set channex_room_type_id = coalesce(nullif(x ->> 'channex_room_type_id', ''), channex_room_type_id),
           channex_rate_plan_id = coalesce(nullif(x ->> 'channex_rate_plan_id', ''), channex_rate_plan_id)
     where id = (x ->> 'id')::uuid and hotel_id = p_hotel;
  end loop;
  if exists (select 1 from hotels where id = p_hotel and channex_property_id is not null) then
    insert into channex_sync (hotel_id) values (p_hotel)
    on conflict (hotel_id) do update set dirty_seq = channex_sync.dirty_seq + 1;
  end if;
  insert into audit_log (hotel_id, actor, action, entity, details) values (p_hotel, auth.uid(), 'channex_linked', 'hotels', jsonb_build_object('property', p_property));
end $$;

-- A change that could alter free rooms or prices: note it for that hotel (only hotels that are linked have a row).
create function channex_mark_dirty() returns trigger language plpgsql security definer set search_path = public as $$
declare h uuid;
begin
  if tg_op = 'DELETE' then h := old.hotel_id; else h := new.hotel_id; end if;
  update channex_sync set dirty_seq = dirty_seq + 1 where hotel_id = h;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
create trigger reservations_channex_dirty after insert or update of status, check_in, check_out, room_type_id or delete on reservations for each row execute function channex_mark_dirty();
create trigger rooms_channex_dirty        after insert or update of room_type_id, out_of_order or delete on rooms for each row execute function channex_mark_dirty();
create trigger room_types_channex_dirty   after update of base_rate or delete on room_types for each row execute function channex_mark_dirty();
-- hotels has no hotel_id column (its own id is the hotel), so its trigger has its own small function.
create function channex_mark_dirty_hotel() returns trigger language plpgsql security definer set search_path = public as $$
begin
  update channex_sync set dirty_seq = dirty_seq + 1 where hotel_id = new.id;
  return new;
end $$;
create trigger hotels_channex_dirty after update of pricing on hotels for each row execute function channex_mark_dirty_hotel();

-- Free rooms per room type per night, from p_from for p_days nights: rooms in service minus active bookings of that type.
create function channex_availability(p_hotel uuid, p_from date, p_days int)
returns table (room_type_id uuid, day date, avail int)
language sql stable security definer set search_path = public as $$
  select t.id, g::date,
         greatest(0,
           (select count(*) from rooms r where r.room_type_id = t.id and not r.out_of_order)
         - (select count(*) from reservations x
             where x.room_type_id = t.id and x.status in ('booked', 'checked_in')
               and x.check_in <= g::date and x.check_out > g::date))::int
  from room_types t
  cross join generate_series(p_from::timestamp, (p_from + (p_days - 1))::timestamp, interval '1 day') g
  where t.hotel_id = p_hotel and t.channex_room_type_id is not null and t.channex_rate_plan_id is not null
$$;
revoke all on function channex_availability(uuid, date, int) from public;

-- The secret the job uses. Run once in the SQL editor: select channex_new_job_token();  Copy what it shows into Cloudflare.
-- Running it again makes a new token and the old one stops working.
create function channex_new_job_token() returns text language plpgsql security definer set search_path = public as $$
declare tok text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  insert into channex_settings (id, token_hash) values (1, encode(sha256(convert_to(tok, 'UTF8')), 'hex'))
  on conflict (id) do update set token_hash = excluded.token_hash;
  return tok;
end $$;
revoke all on function channex_new_job_token() from public, anon, authenticated;

create function channex_token_ok(p_token text) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex') from channex_settings where id = 1), false)
$$;
revoke all on function channex_token_ok(text) from public, anon, authenticated;

-- The job asks: which hotels are due? A hotel is due when something changed, or when everything has not been sent for 23 hours.
-- After a failure it waits 10 minutes before trying again. Returns at most p_limit hotels, with everything needed to work out the numbers.
create function channex_job_claim(p_token text, p_limit int default 8) returns jsonb
language plpgsql security definer set search_path = public as $$
declare out jsonb := '[]'::jsonb; r record; today date; one jsonb;
begin
  if not channex_token_ok(p_token) then raise exception 'not allowed'; end if;
  for r in
    select h.id, h.name, h.timezone, h.channex_property_id, h.pricing, s.dirty_seq, s.snapshot, s.last_full_at,
           (s.last_full_at is null or s.last_full_at < now() - interval '23 hours') as needs_full
    from channex_sync s join hotels h on h.id = s.hotel_id
    where h.channex_property_id is not null
      and (s.dirty_seq > s.synced_seq or s.last_full_at is null or s.last_full_at < now() - interval '23 hours')
      and (s.last_attempt_at is null
           or (s.last_error is null and s.last_attempt_at < now() - interval '90 seconds')
           or (s.last_error is not null and s.last_attempt_at < now() - interval '10 minutes'))
    order by s.last_attempt_at nulls first
    limit greatest(1, least(coalesce(p_limit, 8), 20))
  loop
    update channex_sync set last_attempt_at = now() where hotel_id = r.id;
    today := (now() at time zone r.timezone)::date;
    one := jsonb_build_object(
      'hotel_id', r.id, 'name', r.name, 'property_id', r.channex_property_id, 'seq', r.dirty_seq,
      'full', r.needs_full, 'from', today, 'days', 365,
      'pricing', r.pricing, 'snapshot', case when r.needs_full then null else r.snapshot end,
      'room_types', coalesce((
        select jsonb_agg(jsonb_build_object('id', t.id, 'base_rate', t.base_rate,
          'channex_room_type_id', t.channex_room_type_id, 'channex_rate_plan_id', t.channex_rate_plan_id,
          'avail', (select jsonb_agg(a.avail order by a.day) from channex_availability(r.id, today, 365) a where a.room_type_id = t.id)) order by t.sort, t.name)
        from room_types t where t.hotel_id = r.id and t.channex_room_type_id is not null and t.channex_rate_plan_id is not null), '[]'::jsonb));
    out := out || jsonb_build_array(one);
  end loop;
  return out;
end $$;

-- The job reports back. On success the snapshot is kept so only differences go out next time.
create function channex_job_done(p_token text, p_hotel uuid, p_seq bigint, p_full boolean, p_snapshot jsonb, p_error text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not channex_token_ok(p_token) then raise exception 'not allowed'; end if;
  if p_error is null or length(p_error) = 0 then
    update channex_sync
       set synced_seq = greatest(synced_seq, p_seq), snapshot = p_snapshot, last_ok_at = now(), last_error = null, last_error_at = null,
           last_full_at = case when p_full then now() else last_full_at end
     where hotel_id = p_hotel;
  else
    update channex_sync set last_error = left(p_error, 500), last_error_at = now() where hotel_id = p_hotel;
  end if;
end $$;
revoke all on function channex_job_claim(text, int), channex_job_done(text, uuid, bigint, boolean, jsonb, text) from public, authenticated;
grant execute on function channex_job_claim(text, int), channex_job_done(text, uuid, bigint, boolean, jsonb, text) to anon;

-- What the platform owner sees: has each connected hotel been sent, and is anything stuck?
create function channex_sync_status() returns table (hotel_id uuid, name text, last_ok_at timestamptz, last_error text, last_error_at timestamptz, pending boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_platform_admin() then raise exception 'not allowed: platform owner only'; end if;
  return query
    select s.hotel_id, h.name, s.last_ok_at, s.last_error, s.last_error_at, (s.dirty_seq > s.synced_seq)
    from channex_sync s join hotels h on h.id = s.hotel_id order by h.name;
end $$;
revoke all on function channex_sync_status() from public, anon;
grant execute on function channex_sync_status() to authenticated;

-- Hotels that were connected before this step (migration 0033) get their row now, so they are sent too.
insert into channex_sync (hotel_id) select id from hotels where channex_property_id is not null on conflict do nothing;
