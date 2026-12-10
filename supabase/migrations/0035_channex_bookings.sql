-- Channex step 3: bookings from the booking sites come INTO the HMS.
-- A scheduled job on Cloudflare asks Channex for new booking messages ("revisions"), hands each one to channex_apply_revision
-- below, and only then tells Channex "got it". Each room of a booking becomes one reservation (no room number yet: reception
-- assigns it). A changed booking updates the same reservation; a cancelled one cancels it. Card details never reach the database.

-- Which reservation belongs to which Channex booking (one row per room of the booking).
create table channex_bookings (
  hotel_id           uuid not null references hotels(id) on delete cascade,
  channex_booking_id text not null,
  slot               int  not null,                  -- 1 = first room of the booking, 2 = second ...
  reservation_id     uuid not null references reservations(id) on delete cascade,
  last_revision_id   text,
  primary key (hotel_id, channex_booking_id, slot)
);
alter table channex_bookings enable row level security;   -- no policies: only the functions below can touch it

-- Every message handled, so the same message is never applied twice and the platform owner can see what happened.
create table channex_booking_log (
  id                 bigint generated always as identity primary key,
  revision_id        text not null unique,
  hotel_id           uuid references hotels(id) on delete set null,
  channex_booking_id text,
  ota_name           text,
  ota_code           text,
  status             text,
  result             text not null,
  applied_at         timestamptz not null default now()
);
alter table channex_booking_log enable row level security;

alter table channex_settings
  add column bookings_last_poll_at  timestamptz,
  add column bookings_last_error    text,
  add column bookings_last_error_at timestamptz,
  add column bookings_received      int not null default 0;

create function channex_source_label(s text) returns text language sql immutable as $$
  select case s when 'booking_com' then 'Booking.com' when 'makemytrip' then 'MakeMyTrip' when 'goibibo' then 'Goibibo'
                when 'agoda' then 'Agoda' when 'expedia' then 'Expedia' when 'airbnb' then 'Airbnb' else 'Other site' end
$$;

-- Applies one booking message. p_rev holds only what is needed (the Worker removes card details first):
--   id, property_id, booking_id, unique_id, ota_reservation_code, ota_name, status (new | modified | cancelled), payment_collect,
--   arrival_date, departure_date, amount, notes, customer {name, surname, phone}, occupancy,
--   rooms [{room_type_id, checkin_date, checkout_date, amount, days {date: price}, occupancy {adults}}]
-- It either does everything or nothing: an error (for example a room type that is not connected) changes nothing, and the Worker
-- then leaves the message unacknowledged so Channex sends it again.
create function channex_apply_revision(p_token text, p_rev jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  rev text := p_rev ->> 'id';
  prop text := p_rev ->> 'property_id';
  bid text := p_rev ->> 'booking_id';
  st text := lower(coalesce(p_rev ->> 'status', ''));
  ota text := coalesce(p_rev ->> 'ota_name', '');
  h uuid; src text; code text; paid boolean; rooms jsonb; nrooms int;
  r record; v_rt uuid; v_cin date; v_cout date; nights int; total numeric; v_rate numeric; v_adults int;
  gname text; gphone text; gid uuid; rid uuid; first_rid uuid; existing uuid; cur record; v_notes text;
  result text := ''; made int := 0; changed int := 0; kept int := 0; cancelled int := 0;
begin
  if not channex_token_ok(p_token) then raise exception 'not allowed'; end if;
  if rev is null or bid is null or prop is null then raise exception 'incomplete booking message'; end if;
  if exists (select 1 from channex_booking_log where revision_id = rev) then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;
  select id into h from hotels where channex_property_id = prop;
  if h is null then raise exception 'no hotel is connected to Channex property %', prop; end if;
  if st not in ('new', 'modified', 'cancelled') then raise exception 'unknown booking status %', st; end if;

  src := case when ota ilike '%booking.com%' then 'booking_com' when ota ilike '%makemytrip%' or ota ilike 'mmt%' then 'makemytrip'
              when ota ilike '%goibibo%' then 'goibibo' when ota ilike '%agoda%' then 'agoda'
              when ota ilike '%expedia%' then 'expedia' when ota ilike '%airbnb%' then 'airbnb' else 'other' end;
  code := coalesce(nullif(p_rev ->> 'ota_reservation_code', ''), nullif(p_rev ->> 'unique_id', ''), bid);
  paid := lower(coalesce(p_rev ->> 'payment_collect', '')) = 'ota';
  rooms := coalesce(p_rev -> 'rooms', '[]'::jsonb);
  nrooms := jsonb_array_length(rooms);

  if st = 'cancelled' then
    for r in select reservation_id from channex_bookings where hotel_id = h and channex_booking_id = bid loop
      select * into cur from reservations where id = r.reservation_id;
      if cur.status = 'booked' then
        update reservations set status = 'cancelled' where id = cur.id;
        cancelled := cancelled + 1;
      elsif cur.status <> 'cancelled' then
        kept := kept + 1;                                  -- already checked in or later: staff decide
      end if;
    end loop;
    result := case when cancelled + kept = 0 then 'cancelled at the site; nothing to cancel here'
                   else format('cancelled %s reservation(s)%s', cancelled, case when kept > 0 then format(', %s left alone because the guest is already in house', kept) else '' end) end;
  else
    if nrooms = 0 then raise exception 'booking has no rooms'; end if;
    gname := trim(coalesce(p_rev -> 'customer' ->> 'name', '') || ' ' || coalesce(p_rev -> 'customer' ->> 'surname', ''));
    if gname = '' then gname := 'Guest ' || code; end if;
    gphone := nullif(trim(coalesce(p_rev -> 'customer' ->> 'phone', '')), '');
    gid := null;
    if gphone is not null then
      select id into gid from guests where hotel_id = h and phone = gphone and lower(name) = lower(gname) limit 1;
    end if;
    if gid is null then
      insert into guests (hotel_id, name, phone) values (h, gname, gphone) returning id into gid;
    end if;
    v_notes := concat_ws(' ', case when paid then '[Paid by ' || channex_source_label(src) || ']' end,
                       '[Via Channex: ' || channex_source_label(src) || ' ' || code || ']',
                       nullif(left(coalesce(p_rev ->> 'notes', ''), 300), ''));

    for r in select value as room, ordinality::int as idx from jsonb_array_elements(rooms) with ordinality as t(value, ordinality) loop
      select id into v_rt from room_types where hotel_id = h and channex_room_type_id = r.room ->> 'room_type_id';
      if v_rt is null then raise exception 'room type % at Channex is not connected to a room type here', coalesce(r.room ->> 'room_type_id', '?'); end if;
      v_cin := coalesce(nullif(r.room ->> 'checkin_date', ''), p_rev ->> 'arrival_date')::date;
      v_cout := coalesce(nullif(r.room ->> 'checkout_date', ''), p_rev ->> 'departure_date')::date;
      if v_cin is null or v_cout is null or v_cout <= v_cin then raise exception 'booking has no valid dates'; end if;
      nights := v_cout - v_cin;
      select sum(value::numeric) into total from jsonb_each_text(coalesce(r.room -> 'days', '{}'::jsonb));
      total := coalesce(total, nullif(r.room ->> 'amount', '')::numeric, nullif(p_rev ->> 'amount', '')::numeric / nrooms, 0);
      v_rate := round(total / nights, 2);
      v_adults := greatest(1, coalesce((r.room -> 'occupancy' ->> 'adults')::int, (p_rev -> 'occupancy' ->> 'adults')::int, 1));

      select reservation_id into existing from channex_bookings where hotel_id = h and channex_booking_id = bid and slot = r.idx;
      if existing is null then
        insert into reservations (hotel_id, guest_id, room_type_id, room_id, source, external_ref, check_in, check_out, adults,
                                  nightly_rate, advance_expected, notes, client_ref)
        values (h, gid, v_rt, null, src, code, v_cin, v_cout, v_adults, v_rate, 0, v_notes, 'channex:' || bid || ':' || r.idx)
        returning id into rid;
        insert into channex_bookings (hotel_id, channex_booking_id, slot, reservation_id, last_revision_id) values (h, bid, r.idx, rid, rev);
        made := made + 1;
      else
        rid := existing;
        select * into cur from reservations where id = existing;
        if cur.status in ('checked_in', 'checked_out', 'no_show') then
          kept := kept + 1;                                -- the guest is already here: the site's change is not applied
        else
          begin
            update reservations set room_type_id = v_rt, check_in = v_cin, check_out = v_cout, adults = v_adults, nightly_rate = v_rate,
                   status = 'booked', source = src, external_ref = code,
                   room_id = case when room_type_id = v_rt then room_id else null end
             where id = existing;
          exception when exclusion_violation then
            update reservations set room_type_id = v_rt, check_in = v_cin, check_out = v_cout, adults = v_adults, nightly_rate = v_rate,
                   status = 'booked', source = src, external_ref = code, room_id = null
             where id = existing;
          end;
          changed := changed + 1;
        end if;
        update channex_bookings set last_revision_id = rev where hotel_id = h and channex_booking_id = bid and slot = r.idx;
      end if;
      first_rid := coalesce(first_rid, rid);
    end loop;

    -- rooms taken out of the booking at the site
    update reservations set status = 'cancelled'
     where status = 'booked'
       and id in (select reservation_id from channex_bookings where hotel_id = h and channex_booking_id = bid and slot > nrooms);

    result := trim(both ' ' from concat_ws('; ',
      case when made > 0 then format('%s reservation(s) created, no room number yet', made) end,
      case when changed > 0 then format('%s reservation(s) updated', changed) end,
      case when kept > 0 then format('%s left alone because the guest is already in house', kept) end));
  end if;

  insert into channex_booking_log (revision_id, hotel_id, channex_booking_id, ota_name, ota_code, status, result)
  values (rev, h, bid, nullif(ota, ''), code, st, result);
  insert into audit_log (hotel_id, actor, action, entity, entity_id, details)
  values (h, null, 'channex_booking_' || st, 'reservations', first_rid, jsonb_build_object('site', ota, 'booking', code, 'result', result));
  return jsonb_build_object('ok', true, 'hotel_id', h, 'result', result);
end $$;

-- The Worker reports every check of the feed (how many messages, and any problem).
create function channex_bookings_report(p_token text, p_received int, p_error text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not channex_token_ok(p_token) then raise exception 'not allowed'; end if;
  insert into channex_settings (id) values (1) on conflict (id) do nothing;
  update channex_settings
     set bookings_last_poll_at = now(),
         bookings_received = bookings_received + greatest(0, coalesce(p_received, 0)),
         bookings_last_error = case when p_error is null or length(p_error) = 0 then null else left(p_error, 500) end,
         bookings_last_error_at = case when p_error is null or length(p_error) = 0 then null else now() end
   where id = 1;
end $$;

revoke all on function channex_apply_revision(text, jsonb), channex_bookings_report(text, int, text) from public, authenticated;
grant execute on function channex_apply_revision(text, jsonb), channex_bookings_report(text, int, text) to anon;
revoke all on function channex_source_label(text) from public;

-- What the platform owner sees: when the feed was last checked, any problem, and the latest messages.
create function channex_bookings_status() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_platform_admin() then raise exception 'not allowed: platform owner only'; end if;
  return jsonb_build_object(
    'last_poll_at', (select bookings_last_poll_at from channex_settings where id = 1),
    'last_error', (select bookings_last_error from channex_settings where id = 1),
    'last_error_at', (select bookings_last_error_at from channex_settings where id = 1),
    'received', coalesce((select bookings_received from channex_settings where id = 1), 0),
    'recent', coalesce((
      select jsonb_agg(jsonb_build_object('at', l.applied_at, 'hotel', h.name, 'site', l.ota_name, 'code', l.ota_code, 'status', l.status, 'result', l.result) order by l.applied_at desc)
      from (select * from channex_booking_log order by applied_at desc limit 10) l left join hotels h on h.id = l.hotel_id), '[]'::jsonb));
end $$;
revoke all on function channex_bookings_status() from public, anon;
grant execute on function channex_bookings_status() to authenticated;
