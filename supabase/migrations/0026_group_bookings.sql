-- W5: group bookings. Several rooms booked together for one party ("Sharma wedding"), changed together.
--
-- A group is a name and a contact guest. Each room is still its own booking, linked by group_id, so check-in,
-- keys and bills work exactly as before. Every function here runs with the caller's own access rules, so the
-- usual job limits and the subscription stop apply. Each call is all or nothing: if one room clashes, nothing
-- changes and the message names that room.

-- ───────── the group ─────────
create table if not exists booking_groups (
  id               uuid primary key default gen_random_uuid(),
  hotel_id         uuid not null references hotels(id) on delete cascade,
  name             text not null check (length(trim(name)) > 0),
  contact_guest_id uuid,
  notes            text,
  client_ref       text,
  created_by       uuid default auth.uid(),
  created_at       timestamptz not null default now(),
  unique (id, hotel_id),
  unique (hotel_id, client_ref),
  foreign key (contact_guest_id, hotel_id) references guests (id, hotel_id)
);
create index if not exists booking_groups_hotel on booking_groups (hotel_id, created_at);

alter table reservations add column if not exists group_id uuid;
alter table reservations drop constraint if exists reservations_group_fk;
alter table reservations add constraint reservations_group_fk foreign key (group_id, hotel_id) references booking_groups (id, hotel_id);
create index if not exists reservations_group on reservations (group_id) where group_id is not null;

alter table booking_groups enable row level security;
drop policy if exists booking_groups_read on booking_groups;
drop policy if exists booking_groups_ins on booking_groups;
drop policy if exists booking_groups_upd on booking_groups;
drop policy if exists booking_groups_sub_ins on booking_groups;
drop policy if exists booking_groups_sub_upd on booking_groups;
drop policy if exists booking_groups_sub_del on booking_groups;
create policy booking_groups_read on booking_groups for select
  using (app_role(hotel_id) = any ('{owner,manager,front_desk,accountant,housekeeping}'::text[]));
create policy booking_groups_ins on booking_groups for insert
  with check (app_role(hotel_id) = any ('{owner,manager,front_desk}'::text[]));
create policy booking_groups_upd on booking_groups for update
  using (app_role(hotel_id) = any ('{owner,manager,front_desk}'::text[]))
  with check (app_role(hotel_id) = any ('{owner,manager,front_desk}'::text[]));
-- Same subscription stop as every other hotel table (see 0014).
create policy booking_groups_sub_ins on booking_groups as restrictive for insert with check (not hotel_read_only(hotel_id));
create policy booking_groups_sub_upd on booking_groups as restrictive for update using (not hotel_read_only(hotel_id)) with check (not hotel_read_only(hotel_id));
create policy booking_groups_sub_del on booking_groups as restrictive for delete using (not hotel_read_only(hotel_id));
grant select, insert, update on booking_groups to authenticated;

-- The booking list shows the group (new columns go at the end, so the view can be replaced in place).
create or replace view reservation_list with (security_invoker = true) as
select r.id, r.hotel_id, r.status, r.source, r.external_ref, r.check_in, r.check_out,
       (r.check_out - r.check_in) as nights, r.adults, r.nightly_rate, r.advance_expected, r.notes,
       r.created_at, r.guest_id, g.name as guest_name, g.phone as guest_phone,
       r.room_type_id, rt.name as type_name, r.room_id, rm.number as room_number,
       r.group_id, bg.name as group_name
from reservations r
join guests g on g.id = r.guest_id
join room_types rt on rt.id = r.room_type_id
left join rooms rm on rm.id = r.room_id
left join booking_groups bg on bg.id = r.group_id;

-- ───────── book a group ─────────
-- p: { name, guest:{name,phone} | guest_id, check_in, check_out, source?, notes?, advance_expected?, client_ref?,
--      rooms:[{ room_type_id, room_id?, nightly_rate, adults? }] }
-- The contact guest goes through create_reservation, so the do-not-book list is checked. Returns the group id.
create or replace function create_group_booking(p jsonb) returns uuid
language plpgsql set search_path = public as $$
declare h uuid; grp uuid; rid uuid; gid uuid; x jsonb; i int := 0; ref text := nullif(p->>'client_ref', '');
begin
  if jsonb_array_length(coalesce(p->'rooms', '[]')) < 1 then raise exception 'add at least one room to the group'; end if;
  select hotel_id into h from room_types where id = (p->'rooms'->0->>'room_type_id')::uuid;
  if h is null then raise exception 'room type not found'; end if;
  if hotel_read_only(h) then raise exception 'This hotel''s subscription has ended, so it is read-only.'; end if;
  if ref is not null then
    select id into grp from booking_groups where hotel_id = h and client_ref = ref;
    if grp is not null then return grp; end if;          -- the same request sent twice (offline retry)
  end if;
  insert into booking_groups (hotel_id, name, notes, client_ref)
  values (h, trim(coalesce(p->>'name', '')), nullif(trim(coalesce(p->>'notes', '')), ''), ref) returning id into grp;

  gid := nullif(p->>'guest_id', '')::uuid;
  for x in select * from jsonb_array_elements(p->'rooms') loop
    i := i + 1;
    begin
      rid := create_reservation(jsonb_strip_nulls(jsonb_build_object(
        'guest_id', gid, 'guest', case when gid is null then p->'guest' end,
        'room_type_id', x->>'room_type_id', 'room_id', nullif(x->>'room_id', ''),
        'check_in', p->>'check_in', 'check_out', p->>'check_out',
        'nightly_rate', x->>'nightly_rate', 'adults', coalesce(x->>'adults', '1'),
        'advance_expected', case when i = 1 then coalesce(p->>'advance_expected', '0') else '0' end,
        'source', coalesce(p->>'source', 'phone'), 'notes', case when i = 1 then nullif(p->>'notes', '') end,
        'client_ref', case when ref is not null then ref || '-' || i end)));
    exception when exclusion_violation then
      raise exception 'room % is already booked for those dates', (select number from rooms where id = (x->>'room_id')::uuid);
    end;
    if gid is null then select guest_id into gid from reservations where id = rid; end if;
    update reservations set group_id = grp where id = rid;
  end loop;
  update booking_groups set contact_guest_id = gid where id = grp;
  return grp;
end $$;

-- ───────── add one more room to a group ─────────
-- p: { room_type_id, room_id?, nightly_rate, adults?, check_in?, check_out? } (dates default to the group's).
create or replace function add_group_room(p_group uuid, p jsonb) returns uuid
language plpgsql set search_path = public as $$
declare g booking_groups; rid uuid; d_in date; d_out date;
begin
  select * into g from booking_groups where id = p_group;
  if not found then raise exception 'group not found'; end if;
  if hotel_read_only(g.hotel_id) then raise exception 'This hotel''s subscription has ended, so it is read-only.'; end if;
  select min(check_in), max(check_out) into d_in, d_out from reservations
   where group_id = p_group and status in ('booked', 'checked_in');
  begin
    rid := create_reservation(jsonb_strip_nulls(jsonb_build_object(
      'guest_id', g.contact_guest_id, 'room_type_id', p->>'room_type_id', 'room_id', nullif(p->>'room_id', ''),
      'check_in', coalesce(p->>'check_in', d_in::text), 'check_out', coalesce(p->>'check_out', d_out::text),
      'nightly_rate', p->>'nightly_rate', 'adults', coalesce(p->>'adults', '1'), 'source', 'phone',
      'client_ref', nullif(p->>'client_ref', ''))));
  exception when exclusion_violation then
    raise exception 'room % is already booked for those dates', (select number from rooms where id = (p->>'room_id')::uuid);
  end;
  update reservations set group_id = p_group where id = rid;
  return rid;
end $$;

-- ───────── change the dates of a booking that has not arrived ─────────
create or replace function change_booking_dates(p_res uuid, p_in date, p_out date) returns void
language plpgsql set search_path = public as $$
declare r reservations; today date; rn text; n int;
begin
  select * into r from reservations where id = p_res;
  if not found or r.status <> 'booked' then raise exception 'booking not found, or the guest has already arrived'; end if;
  if hotel_read_only(r.hotel_id) then raise exception 'This hotel''s subscription has ended, so it is read-only.'; end if;
  select (now() at time zone h.timezone)::date into today from hotels h where h.id = r.hotel_id;
  if p_out <= p_in then raise exception 'check-out must be after check-in'; end if;
  if p_in < today then raise exception 'check-in cannot be in the past'; end if;
  begin
    update reservations set check_in = p_in, check_out = p_out where id = p_res;
    get diagnostics n = row_count;
  exception when exclusion_violation then
    select number into rn from rooms where id = r.room_id;
    raise exception 'room % is already booked for those dates', rn;
  end;
  if n = 0 then raise exception 'you are not allowed to change this booking'; end if;
end $$;

-- ───────── change dates for the ticked rooms of a group ─────────
-- Rooms not yet arrived move to p_in .. p_out. Rooms already checked in keep their arrival and get p_out as the
-- new check-out (their bill is re-priced, as with a single stay). Returns how many rooms changed.
create or replace function change_group_dates(p_group uuid, p_res uuid[], p_in date, p_out date) returns int
language plpgsql set search_path = public as $$
declare r record; n int := 0; st uuid; h uuid;
begin
  select hotel_id into h from booking_groups where id = p_group;
  if h is null then raise exception 'group not found'; end if;
  if hotel_read_only(h) then raise exception 'This hotel''s subscription has ended, so it is read-only.'; end if;
  for r in select x.id, x.status, x.room_id from reservations x
            where x.group_id = p_group and x.id = any (p_res) and x.status in ('booked', 'checked_in') loop
    if r.status = 'booked' then
      perform change_booking_dates(r.id, p_in, p_out);
    else
      select id into st from stays where reservation_id = r.id and status = 'in_house';
      if st is null then continue; end if;
      begin
        perform change_stay_checkout(st, p_out);
      exception when exclusion_violation then
        raise exception 'room % is already booked for those dates', (select number from rooms where id = r.room_id);
      end;
    end if;
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'none of the ticked rooms can be changed'; end if;
  return n;
end $$;

-- ───────── cancel the ticked rooms of a group (only rooms not yet arrived) ─────────
create or replace function cancel_group_rooms(p_group uuid, p_res uuid[], p_reason text default null) returns int
language plpgsql set search_path = public as $$
declare r record; n int := 0; h uuid;
begin
  select hotel_id into h from booking_groups where id = p_group;
  if h is null then raise exception 'group not found'; end if;
  if hotel_read_only(h) then raise exception 'This hotel''s subscription has ended, so it is read-only.'; end if;
  for r in select id from reservations where group_id = p_group and id = any (p_res) and status = 'booked' loop
    perform cancel_reservation(r.id, p_reason);
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'none of the ticked rooms are open bookings'; end if;
  return n;
end $$;

grant select on reservation_list to authenticated;
grant execute on function create_group_booking(jsonb), add_group_room(uuid, jsonb), change_booking_dates(uuid, date, date),
  change_group_dates(uuid, uuid[], date, date), cancel_group_rooms(uuid, uuid[], text) to authenticated;
