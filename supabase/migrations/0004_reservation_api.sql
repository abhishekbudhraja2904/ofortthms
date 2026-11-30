-- OFORTT HMS · Stage 1.2 · reservations API
-- Everything here runs as the signed-in user, so the access rules in 0003 still apply.

-- One row per booking with the names the screens need.
create view reservation_list with (security_invoker = true) as
select r.id, r.hotel_id, r.status, r.source, r.external_ref, r.check_in, r.check_out,
       (r.check_out - r.check_in) as nights, r.adults, r.nightly_rate, r.advance_expected, r.notes,
       r.created_at, r.guest_id, g.name as guest_name, g.phone as guest_phone,
       r.room_type_id, rt.name as type_name, r.room_id, rm.number as room_number
from reservations r
join guests g on g.id = r.guest_id
join room_types rt on rt.id = r.room_type_id
left join rooms rm on rm.id = r.room_id;

-- Rooms of a type that are free for the nights [p_in, p_out). Check-out day is free.
create function available_rooms(p_type uuid, p_in date, p_out date)
returns table (room_id uuid, number text, floor int)
language sql stable set search_path = public as $$
  select r.id, r.number, r.floor
  from rooms r
  where r.room_type_id = p_type
    and not r.out_of_order
    and not exists (
      select 1 from reservations x
      where x.room_id = r.id and x.status in ('booked', 'checked_in')
        and daterange(x.check_in, x.check_out, '[)') && daterange(p_in, p_out, '[)'))
  order by r.number
$$;

-- p: { room_type_id, check_in, check_out, nightly_rate, adults?, advance_expected?, source?, notes?,
--      room_id?, client_ref?, guest_id? | guest:{name, phone?} }
-- Finds the guest by id, or by phone and name, or creates one. Returns the reservation id.
-- If the room is already taken for those nights the database refuses (error 23P01).
create function create_reservation(p jsonb) returns uuid
language plpgsql set search_path = public as $$
declare h uuid; gid uuid; rid uuid; gname text; gphone text;
begin
  select hotel_id into h from room_types where id = (p->>'room_type_id')::uuid;
  if h is null then raise exception 'room type not found'; end if;

  gid := nullif(p->>'guest_id', '')::uuid;
  if gid is null then
    gname := trim(coalesce(p->'guest'->>'name', ''));
    gphone := nullif(trim(coalesce(p->'guest'->>'phone', '')), '');
    if gname = '' then raise exception 'guest name is required'; end if;
    if gphone is not null then
      select id into gid from guests where hotel_id = h and phone = gphone and lower(name) = lower(gname) limit 1;
    end if;
    if gid is null then
      insert into guests (hotel_id, name, phone) values (h, gname, gphone) returning id into gid;
    end if;
  end if;

  insert into reservations (hotel_id, guest_id, room_type_id, room_id, source, check_in, check_out, adults,
                            nightly_rate, advance_expected, notes, client_ref, created_by)
  values (h, gid, (p->>'room_type_id')::uuid, nullif(p->>'room_id', '')::uuid,
          coalesce(p->>'source', 'phone'), (p->>'check_in')::date, (p->>'check_out')::date,
          coalesce((p->>'adults')::int, 1), (p->>'nightly_rate')::numeric,
          coalesce((p->>'advance_expected')::numeric, 0), nullif(p->>'notes', ''), nullif(p->>'client_ref', ''), auth.uid())
  returning id into rid;
  return rid;
end $$;

-- Give a booking a room, or pass null to take the room away again.
create function assign_room(p_res uuid, p_room uuid) returns void
language plpgsql set search_path = public as $$
declare n int;
begin
  update reservations set room_id = p_room where id = p_res and status = 'booked';
  get diagnostics n = row_count;
  if n = 0 then raise exception 'booking not found, or it is no longer open'; end if;
end $$;

create function cancel_reservation(p_res uuid, p_reason text default null) returns void
language plpgsql set search_path = public as $$
declare n int;
begin
  update reservations
     set status = 'cancelled',
         notes = concat_ws(E'\n', notes, 'Cancelled' || coalesce(': ' || nullif(trim(p_reason), ''), ''))
   where id = p_res and status = 'booked';
  get diagnostics n = row_count;
  if n = 0 then raise exception 'booking not found, or it is no longer open'; end if;
end $$;

grant select on reservation_list to authenticated;
grant execute on function available_rooms(uuid, date, date), create_reservation(jsonb),
  assign_room(uuid, uuid), cancel_reservation(uuid, text) to authenticated;
