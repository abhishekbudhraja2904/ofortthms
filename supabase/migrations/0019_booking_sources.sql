-- OFORTT HMS · booking sources
-- Staff can now record which site or channel a booking came from, and the site's own booking id.
-- No connection to any site yet: this is typed in by hand.
-- Old values (walk_in, phone, online, other) stay valid.

alter table reservations drop constraint if exists reservations_source_check;
alter table reservations add constraint reservations_source_check
  check (source in ('walk_in','phone','online','other','website','travel_agent',
                    'booking_com','makemytrip','goibibo','agoda','expedia','airbnb'));

-- Same as before, plus external_ref (the site's booking id).
create or replace function create_reservation(p jsonb) returns uuid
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

  insert into reservations (hotel_id, guest_id, room_type_id, room_id, source, external_ref, check_in, check_out, adults,
                            nightly_rate, advance_expected, notes, client_ref, created_by)
  values (h, gid, (p->>'room_type_id')::uuid, nullif(p->>'room_id', '')::uuid,
          coalesce(p->>'source', 'phone'), nullif(trim(coalesce(p->>'external_ref', '')), ''),
          (p->>'check_in')::date, (p->>'check_out')::date,
          coalesce((p->>'adults')::int, 1), (p->>'nightly_rate')::numeric,
          coalesce((p->>'advance_expected')::numeric, 0), nullif(p->>'notes', ''), nullif(p->>'client_ref', ''), auth.uid())
  returning id into rid;
  return rid;
end $$;
