-- W5 tests: group bookings. Book several rooms together, change dates together (all or nothing), extend
-- checked-in rooms, cancel ticked rooms, job limits and the subscription stop.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000261', 'owner26@x'), ('00000000-0000-0000-0000-000000000262', 'fd26@x'),
  ('00000000-0000-0000-0000-000000000263', 'hk26@x'), ('00000000-0000-0000-0000-000000000264', 'pa26@x');
\set u1 00000000-0000-0000-0000-000000000261
\set u2 00000000-0000-0000-0000-000000000262
\set u3 00000000-0000-0000-0000-000000000263
\set pa 00000000-0000-0000-0000-000000000264
insert into platform_admins values (:'pa');
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Group Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"GR",
 "types":[{"name":"Standard","rate":3000},{"name":"Deluxe","rate":5000}],
 "rooms":[{"number":"101","floor":1,"type":"Standard"},{"number":"102","floor":1,"type":"Standard"},{"number":"103","floor":1,"type":"Standard"},{"number":"201","floor":2,"type":"Deluxe"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select id as st from room_types where name = 'Standard' \gset
select id as dx from room_types where name = 'Deluxe' \gset
select id as r101 from rooms where number = '101' \gset
select id as r102 from rooms where number = '102' \gset
select id as r103 from rooms where number = '103' \gset
select id as r201 from rooms where number = '201' \gset
select t.as_admin();
insert into hotel_members (hotel_id, user_id, role, display_name) values (:'hb', :'u2', 'front_desk', 'Front'), (:'hb', :'u3', 'housekeeping', 'Maid');

-- book a group as the front desk: two rooms picked, one left for arrival, each with its own rate
select t.as_user(:'u2');
select create_group_booking(jsonb_build_object('name', 'Sharma wedding', 'guest', jsonb_build_object('name', 'R Sharma', 'phone', '9810000001'),
  'check_in', '2031-03-10', 'check_out', '2031-03-12', 'advance_expected', 5000, 'client_ref', 'grp-a',
  'rooms', jsonb_build_array(
    jsonb_build_object('room_type_id', :'st', 'room_id', :'r101', 'nightly_rate', 2800),
    jsonb_build_object('room_type_id', :'st', 'room_id', :'r102', 'nightly_rate', 2600, 'adults', 2),
    jsonb_build_object('room_type_id', :'dx', 'nightly_rate', 4500)))) as g1 \gset
select t.ok((select count(*) = 3 from reservations where group_id = :'g1'), 'a group books three rooms');
select t.ok((select count(distinct guest_id) = 1 from reservations where group_id = :'g1'), 'all under one contact guest');
select t.ok((select contact_guest_id is not null and name = 'Sharma wedding' from booking_groups where id = :'g1'), 'the group has its name and contact');
select t.ok((select array_agg(nightly_rate order by nightly_rate) = '{2600,2800,4500}' from reservations where group_id = :'g1'), 'each room keeps its own rate');
select t.ok((select sum(advance_expected) = 5000 from reservations where group_id = :'g1'), 'the advance is asked once, not per room');
select t.ok((select count(*) = 3 and bool_and(group_name = 'Sharma wedding') from reservation_list where group_id = :'g1'), 'the booking list shows the group');
select t.ok(create_group_booking(jsonb_build_object('name', 'Sharma wedding', 'guest', jsonb_build_object('name', 'R Sharma', 'phone', '9810000001'),
  'check_in', '2031-03-10', 'check_out', '2031-03-12', 'client_ref', 'grp-a',
  'rooms', jsonb_build_array(jsonb_build_object('room_type_id', :'st', 'room_id', :'r101', 'nightly_rate', 2800)))) = :'g1'::uuid
  and (select count(*) = 3 from reservations where group_id = :'g1'), 'sending the same group twice does not book twice');

-- a clash anywhere stops the whole group booking
select create_reservation(format('{"room_type_id":"%s","room_id":"%s","check_in":"2031-03-13","check_out":"2031-03-15","nightly_rate":3000,"guest":{"name":"Other Guest"}}', :'st', :'r103')::jsonb) as other \gset
select t.fails(format($q$select create_group_booking(jsonb_build_object('name', 'Clash party', 'guest', '{"name":"C Party"}'::jsonb,
  'check_in', '2031-03-14', 'check_out', '2031-03-15', 'rooms', jsonb_build_array(
    jsonb_build_object('room_type_id', %L, 'room_id', %L, 'nightly_rate', 1),
    jsonb_build_object('room_type_id', %L, 'room_id', %L, 'nightly_rate', 1))))$q$, :'st', :'r101', :'st', :'r103'), 'room 103 is already booked', 'a clash names the room');
select t.ok((select count(*) = 0 from booking_groups where name = 'Clash party') and (select count(*) = 0 from reservations r join guests g on g.id = r.guest_id where g.name = 'C Party'),
  'and nothing of that group was saved');

-- change dates for the whole group
select change_group_dates(:'g1', (select array_agg(id) from reservations where group_id = :'g1'), '2031-03-11', '2031-03-13') as n \gset
select t.ok(:'n'::int = 3 and (select bool_and(check_in = '2031-03-11' and check_out = '2031-03-13') from reservations where group_id = :'g1'), 'all three rooms moved together');
select create_reservation(format('{"room_type_id":"%s","room_id":"%s","check_in":"2031-03-13","check_out":"2031-03-14","nightly_rate":3000,"guest":{"name":"Blocker"}}', :'st', :'r101')::jsonb);
select t.fails(format($q$select change_group_dates(%L, (select array_agg(id) from reservations where group_id = %L), '2031-03-11', '2031-03-14')$q$, :'g1', :'g1'), 'room 101 is already booked', 'moving into a clash fails and names the room');
select t.ok((select bool_and(check_out = '2031-03-13') from reservations where group_id = :'g1'), 'and no room changed');
select t.fails(format($q$select change_group_dates(%L, (select array_agg(id) from reservations where group_id = %L), '2020-01-01', '2020-01-03')$q$, :'g1', :'g1'), 'past', 'dates in the past are refused');

-- change one booking's dates, and the room-taken message
select change_booking_dates(:'other', '2031-04-01', '2031-04-03');
select t.ok((select check_in = '2031-04-01' and check_out = '2031-04-03' from reservations where id = :'other'), 'a single booking can change dates');
select create_reservation(format('{"room_type_id":"%s","room_id":"%s","check_in":"2031-05-01","check_out":"2031-05-03","nightly_rate":3000,"guest":{"name":"May Guest"}}', :'st', :'r103')::jsonb) as may \gset
select t.fails(format($q$select change_booking_dates(%L, '2031-05-02', '2031-05-04')$q$, :'other'), 'room 103 is already booked', 'a clash on a single booking names the room');

-- add a room, cancel ticked rooms
select add_group_room(:'g1', jsonb_build_object('room_type_id', :'st', 'room_id', :'r103', 'nightly_rate', 2500)) as added \gset
select t.ok((select group_id = :'g1' and check_in = '2031-03-11' and check_out = '2031-03-13' from reservations where id = :'added'), 'an added room takes the group dates');
select cancel_group_rooms(:'g1', array[:'added'::uuid], 'Fewer guests') as c \gset
select t.ok(:'c'::int = 1 and (select status = 'cancelled' from reservations where id = :'added'), 'a ticked room can be cancelled');
select t.ok((select count(*) = 3 from reservations where group_id = :'g1' and status = 'booked'), 'the others stay booked');

-- a group arriving today: one room checked in, then the group is extended
select create_group_booking(jsonb_build_object('name', 'Today group', 'guest', '{"name":"T Group"}'::jsonb,
  'check_in', ist_today(), 'check_out', ist_today() + 1, 'rooms', jsonb_build_array(
    jsonb_build_object('room_type_id', :'dx', 'room_id', :'r201', 'nightly_rate', 5000)))) as g2 \gset
select id as g2r from reservations where group_id = :'g2' \gset
select check_in(format('{"reservation_id":"%s"}', :'g2r')::jsonb) as s2 \gset
select change_group_dates(:'g2', array[:'g2r'::uuid], ist_today(), ist_today() + 3);
select t.ok((select check_in = ist_today() and check_out = ist_today() + 3 from reservations where id = :'g2r'), 'a checked-in room keeps its arrival and gets the new check-out');
select t.ok((select expected_out_at::date >= ist_today() + 2 from stays where id = :'s2'), 'the stay end time moves too');
select t.fails(format($q$select cancel_group_rooms(%L, array[%L::uuid])$q$, :'g2', :'g2r'), 'none of the ticked rooms', 'a checked-in room cannot be cancelled');

-- job limits
select t.as_user(:'u3');
select t.fails(format($q$select create_group_booking(jsonb_build_object('name', 'Maid party', 'guest', '{"name":"M"}'::jsonb, 'check_in', '2031-07-01', 'check_out', '2031-07-02',
  'rooms', jsonb_build_array(jsonb_build_object('room_type_id', %L, 'nightly_rate', 1))))$q$, :'st'), 'row-level security', 'housekeeping cannot book a group');
select t.ok((select count(*) >= 1 from booking_groups), 'but can see groups');
select t.fails(format($q$select change_booking_dates(%L, '2031-04-05', '2031-04-06')$q$, :'other'), 'not allowed|already arrived', 'and cannot change a booking''s dates');

-- subscription stop
select t.as_user(:'pa');
select admin_save_subscription(:'hb', '{"status":"suspended"}'::jsonb);
select t.as_user(:'u2');
select t.fails(format($q$select create_group_booking(jsonb_build_object('name', 'Late party', 'guest', '{"name":"L"}'::jsonb, 'check_in', '2031-08-01', 'check_out', '2031-08-02',
  'rooms', jsonb_build_array(jsonb_build_object('room_type_id', %L, 'nightly_rate', 1))))$q$, :'st'), 'read-only', 'a stopped hotel cannot book a group');
select t.fails(format($q$select change_group_dates(%L, (select array_agg(id) from reservations where group_id = %L), '2031-03-12', '2031-03-14')$q$, :'g1', :'g1'), 'read-only', 'nor change group dates');
select t.ok((select bool_and(check_in = '2031-03-11') from reservations where group_id = :'g1' and status = 'booked'), 'nothing changed while stopped');
select t.as_user(:'pa');
select admin_save_subscription(:'hb', '{"status":"active"}'::jsonb);
