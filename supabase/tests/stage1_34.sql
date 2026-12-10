-- 0035 tests: bookings from Channex become, change and cancel reservations.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000341', 'owner34@x'), ('00000000-0000-0000-0000-000000000342', 'pa34@x');
\set u1 00000000-0000-0000-0000-000000000341
\set pa 00000000-0000-0000-0000-000000000342
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Bookings Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"BK",
 "types":[{"name":"Deluxe","rate":3000},{"name":"Suite","rate":6000}],
 "rooms":[{"number":"101","floor":1,"type":"Deluxe"},{"number":"102","floor":1,"type":"Deluxe"},{"number":"201","floor":2,"type":"Suite"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select t.as_admin();
insert into platform_admins values (:'pa') on conflict do nothing;
select id as deluxe from room_types where hotel_id = :'hb' and name = 'Deluxe' \gset
select id as suite from room_types where hotel_id = :'hb' and name = 'Suite' \gset
select id as r101 from rooms where hotel_id = :'hb' and number = '101' \gset
select t.as_user(:'pa');
select channex_link(:'hb', 'prop-34', format('[{"id":"%s","channex_room_type_id":"room-d34","channex_rate_plan_id":"rate-d34"},{"id":"%s","channex_room_type_id":"room-s34","channex_rate_plan_id":"rate-s34"}]', :'deluxe', :'suite')::jsonb);
select t.as_admin();
select ((now() at time zone 'Asia/Kolkata')::date) as today \gset
select channex_new_job_token() as tok \gset
update channex_sync set synced_seq = dirty_seq, last_full_at = now() where hotel_id = :'hb';

-- helper for building a message
create function t.rev(p_id text, p_status text, p_book text, p_room text, p_in date, p_out date, p_price numeric, p_collect text default 'ota') returns jsonb
language sql as $$
  select jsonb_build_object('id', p_id, 'property_id', 'prop-34', 'booking_id', p_book, 'ota_reservation_code', 'BDC-' || p_book,
    'ota_name', 'Booking.com', 'status', p_status, 'payment_collect', p_collect, 'arrival_date', p_in, 'departure_date', p_out, 'notes', 'Late arrival',
    'customer', jsonb_build_object('name', 'Anita', 'surname', 'Rao', 'phone', '9811100001'),
    'rooms', jsonb_build_array(jsonb_build_object('room_type_id', p_room, 'checkin_date', p_in, 'checkout_date', p_out, 'amount', p_price * (p_out - p_in),
       'days', (select jsonb_object_agg(d::date::text, p_price::text) from generate_series(p_in, p_out - 1, interval '1 day') d), 'occupancy', jsonb_build_object('adults', 2))))
$$;
grant usage on schema t to anon;
grant execute on function t.rev(text, text, text, text, date, date, numeric, text) to anon;

-- who may call
select t.as_user(:'u1');
select t.fails(format($q$select channex_apply_revision(%L, t.rev('x1','new','B0','room-d34',%L,%L,3000))$q$, :'tok', :'today'::date + 10, :'today'::date + 12), 'permission denied', 'a hotel owner cannot apply a booking message');
select t.as_admin();
set role anon;
select t.fails(format($q$select channex_apply_revision('wrong', t.rev('x1','new','B0','room-d34',%L,%L,3000))$q$, :'today'::date + 10, :'today'::date + 12), 'not allowed', 'the wrong token is refused');
reset role;

-- a new booking
set role anon;
select channex_apply_revision(:'tok', t.rev('rev-1', 'new', 'B1', 'room-d34', :'today'::date + 10, :'today'::date + 12, 3000)) as res1 \gset
reset role;
select t.ok((:'res1'::jsonb ->> 'ok')::boolean, 'a new booking is accepted');
select t.ok((select count(*) = 1 from reservations where hotel_id = :'hb' and external_ref = 'BDC-B1'), 'one reservation is made');
select t.ok((select source = 'booking_com' and status = 'booked' and room_id is null and room_type_id = :'deluxe' and nightly_rate = 3000 and adults = 2
             and check_in = :'today'::date + 10 and check_out = :'today'::date + 12 from reservations where hotel_id = :'hb' and external_ref = 'BDC-B1'), 'source, dates, rate and adults are right; no room number yet');
select t.ok((select notes like '%[Paid by Booking.com]%' and notes like '%Late arrival%' from reservations where hotel_id = :'hb' and external_ref = 'BDC-B1'), 'a site-collected booking is marked as paid by the site');
select t.ok((select g.name = 'Anita Rao' and g.phone = '9811100001' from reservations r join guests g on g.id = r.guest_id where r.hotel_id = :'hb' and r.external_ref = 'BDC-B1'), 'the guest is saved');
select t.ok((select count(*) = 1 from channex_booking_log where revision_id = 'rev-1'), 'the message is logged');
select t.ok((select dirty_seq > synced_seq from channex_sync where hotel_id = :'hb'), 'a new booking queues the hotel so free rooms are sent');
select t.ok((select avail from channex_availability(:'hb', :'today', 365) where room_type_id = :'deluxe' and day = :'today'::date + 10) = 1, 'the booked night is one lower');
-- the same message again changes nothing
set role anon;
select channex_apply_revision(:'tok', t.rev('rev-1', 'new', 'B1', 'room-d34', :'today'::date + 10, :'today'::date + 12, 3000)) as dup \gset
reset role;
select t.ok((:'dup'::jsonb ->> 'duplicate')::boolean and (select count(*) = 1 from reservations where hotel_id = :'hb' and external_ref = 'BDC-B1'), 'the same message twice does not make a second reservation');

-- pay at hotel is not marked
set role anon;
select channex_apply_revision(:'tok', t.rev('rev-2', 'new', 'B2', 'room-d34', :'today'::date + 20, :'today'::date + 21, 2500, 'property')) as r2 \gset
reset role;
select t.ok((select notes not like '%Paid by%' from reservations where hotel_id = :'hb' and external_ref = 'BDC-B2'), 'a pay-at-hotel booking is not marked as paid');

-- a change updates the same reservation
set role anon;
select channex_apply_revision(:'tok', t.rev('rev-3', 'modified', 'B1', 'room-d34', :'today'::date + 11, :'today'::date + 14, 3200)) as r3 \gset
reset role;
select t.ok((select count(*) = 1 from reservations where hotel_id = :'hb' and external_ref = 'BDC-B1'), 'a change does not make a new reservation');
select t.ok((select check_in = :'today'::date + 11 and check_out = :'today'::date + 14 and nightly_rate = 3200 from reservations where hotel_id = :'hb' and external_ref = 'BDC-B1'), 'dates and rate are updated');

-- a room that reception assigned stays when the new dates fit, and is released when the room type changes
update reservations set room_id = :'r101' where hotel_id = :'hb' and external_ref = 'BDC-B1';
set role anon;
select channex_apply_revision(:'tok', t.rev('rev-4', 'modified', 'B1', 'room-d34', :'today'::date + 11, :'today'::date + 15, 3200)) as r4 \gset
reset role;
select t.ok((select room_id = :'r101' from reservations where hotel_id = :'hb' and external_ref = 'BDC-B1'), 'the assigned room is kept when the dates still fit');
set role anon;
select channex_apply_revision(:'tok', t.rev('rev-5', 'modified', 'B1', 'room-s34', :'today'::date + 11, :'today'::date + 15, 6000)) as r5 \gset
reset role;
select t.ok((select room_id is null and room_type_id = :'suite' and nightly_rate = 6000 from reservations where hotel_id = :'hb' and external_ref = 'BDC-B1'), 'a new room type clears the old room number');

-- a cancellation
set role anon;
select channex_apply_revision(:'tok', t.rev('rev-6', 'cancelled', 'B1', 'room-s34', :'today'::date + 11, :'today'::date + 15, 6000)) as r6 \gset
select channex_apply_revision(:'tok', t.rev('rev-7', 'cancelled', 'B-unknown', 'room-s34', :'today'::date + 11, :'today'::date + 15, 6000)) as r7 \gset
reset role;
select t.ok((select status = 'cancelled' from reservations where hotel_id = :'hb' and external_ref = 'BDC-B1'), 'a cancelled booking cancels the reservation');
select t.ok((:'r7'::jsonb ->> 'ok')::boolean, 'a cancellation for a booking we never saw is accepted and ignored');
select t.ok((select avail from channex_availability(:'hb', :'today', 365) where room_type_id = :'suite' and day = :'today'::date + 12) = 1, 'the room is free again');

-- a guest who is already in house is not changed by the site
update reservations set status = 'checked_in', room_id = :'r101' where hotel_id = :'hb' and external_ref = 'BDC-B2';
set role anon;
select channex_apply_revision(:'tok', t.rev('rev-8', 'modified', 'B2', 'room-d34', :'today'::date + 30, :'today'::date + 31, 9999)) as r8 \gset
select channex_apply_revision(:'tok', t.rev('rev-9', 'cancelled', 'B2', 'room-d34', :'today'::date + 30, :'today'::date + 31, 9999)) as r9 \gset
reset role;
select t.ok((select status = 'checked_in' and check_in = :'today'::date + 20 and nightly_rate = 2500 from reservations where hotel_id = :'hb' and external_ref = 'BDC-B2'), 'a guest already in house is left alone');
select t.ok((:'r9'::jsonb ->> 'result') like '%already in house%', 'and the log says so');

-- problems change nothing
set role anon;
select t.fails(format($q$select channex_apply_revision(%L, t.rev('rev-10','new','B3','room-unknown',%L,%L,1000))$q$, :'tok', :'today'::date + 40, :'today'::date + 41), 'not connected', 'an unconnected room type is refused');
select t.fails(format($q$select channex_apply_revision(%L, jsonb_set(t.rev('rev-11','new','B4','room-d34',%L,%L,1000), '{property_id}', '"nope"'))$q$, :'tok', :'today'::date + 40, :'today'::date + 41), 'no hotel is connected', 'an unknown property is refused');
reset role;
select t.ok(not exists (select 1 from channex_booking_log where revision_id in ('rev-10', 'rev-11')) and not exists (select 1 from reservations where hotel_id = :'hb' and external_ref in ('BDC-B3', 'BDC-B4')), 'a refused message leaves nothing behind');

-- two rooms in one booking, then one room removed
set role anon;
select channex_apply_revision(:'tok', jsonb_set(t.rev('rev-12','new','B5','room-d34',:'today'::date + 50, :'today'::date + 52, 3000), '{rooms}',
  (t.rev('x','new','B5','room-d34',:'today'::date + 50, :'today'::date + 52, 3000) -> 'rooms') || (t.rev('x','new','B5','room-s34',:'today'::date + 50, :'today'::date + 52, 6000) -> 'rooms'))) as r12 \gset
reset role;
select t.ok((select count(*) = 2 from reservations where hotel_id = :'hb' and external_ref = 'BDC-B5'), 'a two-room booking makes two reservations');
set role anon;
select channex_apply_revision(:'tok', t.rev('rev-13','modified','B5','room-d34',:'today'::date + 50, :'today'::date + 52, 3000)) as r13 \gset
reset role;
select t.ok((select count(*) filter (where status = 'booked') = 1 and count(*) filter (where status = 'cancelled') = 1 from reservations where hotel_id = :'hb' and external_ref = 'BDC-B5'), 'a room removed at the site is cancelled here');

-- reports and status
set role anon;
select channex_bookings_report(:'tok', 3, null);
reset role;
select t.ok((select bookings_received = 3 and bookings_last_poll_at is not null and bookings_last_error is null from channex_settings where id = 1), 'a check of the feed is recorded');
set role anon;
select channex_bookings_report(:'tok', 0, 'Channex said no');
reset role;
select t.ok((select bookings_last_error = 'Channex said no' and bookings_received = 3 from channex_settings where id = 1), 'a problem is recorded');
select t.as_user(:'pa');
select channex_bookings_status() as st \gset
select t.ok(jsonb_array_length(:'st'::jsonb -> 'recent') >= 5 and (:'st'::jsonb ->> 'received')::int = 3, 'the platform owner sees the latest messages');
select t.as_user(:'u1');
select t.fails($q$select channex_bookings_status()$q$, 'not allowed', 'a hotel owner cannot see the platform status');
select t.as_admin();
drop function t.rev(text, text, text, text, date, date, numeric, text);
