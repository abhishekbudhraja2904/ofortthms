-- Stage 1.2 tests: the reservation functions. Runs after stage1_1.sql (reuses its helpers and data).
\set QUIET 1
\set VERBOSITY terse

-- fresh hotel so the data is predictable
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000c1', 'c@x'), ('00000000-0000-0000-0000-0000000000c2', 'c2@x');
\set c  00000000-0000-0000-0000-0000000000c1
\set c2 00000000-0000-0000-0000-0000000000c2
select t.as_user(:'c');
select create_hotel_from_setup($j$
{"hotel":{"name":"Res Test Hotel"},
 "types":[{"name":"Standard","rate":3000},{"name":"Suite","rate":9000}],
 "rooms":[{"number":"101","floor":1,"type":"Standard"},{"number":"102","floor":1,"type":"Standard"},
          {"number":"103","floor":1,"type":"Suite"}]}
$j$::jsonb) as hh \gset
select id as tstd from room_types where name = 'Standard' \gset
select id as tsuite from room_types where name = 'Suite' \gset
select id as r1 from rooms where number = '101' \gset
select id as r2 from rooms where number = '102' \gset
select id as r3 from rooms where number = '103' \gset

-- ═══ availability ═══
select t.ok((select count(*) from available_rooms(:'tstd', current_date, current_date + 2)) = 2, 'both standard rooms are free');
select t.ok((select count(*) from available_rooms(:'tsuite', current_date, current_date + 2)) = 1, 'suite is free');

-- ═══ create ═══
select create_reservation(format('{"room_type_id":"%s","room_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"N. Iyer","phone":"9811111111"},"source":"phone","advance_expected":1000}',
  :'tstd', :'r1', current_date + 1, current_date + 3)::jsonb) as a1 \gset
select t.ok((select guest_name from reservation_list where id = :'a1') = 'N. Iyer', 'list shows the guest name');
select t.ok((select nights from reservation_list where id = :'a1') = 2 and (select room_number from reservation_list where id = :'a1') = '101', 'list shows nights and room number');
select t.ok((select count(*) from available_rooms(:'tstd', current_date + 1, current_date + 3)) = 1, 'booked room is no longer available for those nights');
select t.ok((select count(*) from available_rooms(:'tstd', current_date + 3, current_date + 4)) = 2, 'room is free from check-out day');
select t.ok((select count(*) from available_rooms(:'tstd', current_date, current_date + 1)) = 2, 'night before the booking is free');

-- same guest again reuses the guest row
select create_reservation(format('{"room_type_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"n. iyer","phone":"9811111111"}}',
  :'tstd', current_date + 10, current_date + 11)::jsonb) as a2 \gset
select t.ok((select count(*) from guests where phone = '9811111111') = 1, 'returning guest is matched by phone and name');
select t.ok((select room_id from reservations where id = :'a2') is null, 'booking without a room is allowed');

-- refusals
select t.fails(format($q$select create_reservation('{"room_type_id":"%s","room_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"X"}}'::jsonb)$q$,
  :'tstd', :'r1', current_date + 2, current_date + 4), 'exclusion', 'overlapping booking on a room is refused');
select t.fails(format($q$select create_reservation('{"room_type_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":" "}}'::jsonb)$q$,
  :'tstd', current_date, current_date + 1), 'guest name is required', 'guest name is required');
select t.fails(format($q$select create_reservation('{"room_type_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"X"}}'::jsonb)$q$,
  :'tstd', current_date + 2, current_date + 2), 'check constraint', 'zero-night booking is refused');
select t.fails(format($q$select create_reservation('{"room_type_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"X"}}'::jsonb)$q$,
  '00000000-0000-0000-0000-000000000000', current_date, current_date + 1), 'room type not found', 'unknown room type is refused');

-- ═══ assign / unassign ═══
select assign_room(:'a2', :'r2');
select t.ok((select room_number from reservation_list where id = :'a2') = '102', 'assign a room to a booking');
select create_reservation(format('{"room_type_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"B. Rao"}}',
  :'tstd', current_date + 10, current_date + 12)::jsonb) as a3 \gset
select t.fails(format($q$select assign_room(%L, %L)$q$, :'a3', :'r2'), 'exclusion', 'cannot assign a room that is taken for those nights');
select assign_room(:'a2', null);
select t.ok((select room_id from reservations where id = :'a2') is null, 'room can be taken away again');

-- ═══ cancel ═══
select cancel_reservation(:'a1', 'Guest changed plans');
select t.ok((select status from reservation_list where id = :'a1') = 'cancelled' and (select notes from reservation_list where id = :'a1') like '%Guest changed plans%', 'cancel records the reason');
select t.ok((select count(*) from available_rooms(:'tstd', current_date + 1, current_date + 3)) = 2, 'cancelled booking frees the room');
select t.fails(format($q$select cancel_reservation(%L)$q$, :'a1'), 'no longer open', 'cannot cancel twice');
select t.fails(format($q$select assign_room(%L, %L)$q$, :'a1', :'r1'), 'no longer open', 'cannot assign a room to a cancelled booking');

-- ═══ out of order rooms are not offered ═══
update rooms set out_of_order = true where id = :'r2';
select t.ok((select count(*) from available_rooms(:'tstd', current_date + 20, current_date + 21)) = 1, 'out-of-order room is not offered');
update rooms set out_of_order = false where id = :'r2';

-- ═══ access ═══
select t.as_user(:'c2');
select t.ok((select count(*) from reservation_list) = 0, 'another hotel sees none of these bookings');
select t.fails(format($q$select create_reservation('{"room_type_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":1,"guest":{"name":"Spy"}}'::jsonb)$q$,
  :'tstd', current_date, current_date + 1), 'room type not found', 'another hotel cannot book into our rooms');
select t.as_admin();
insert into hotel_members values (:'hh', :'c2', 'Hasan', 'housekeeping');
select t.as_user(:'c2');
select t.fails(format($q$select create_reservation('{"room_type_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":1,"guest":{"name":"HK"}}'::jsonb)$q$,
  :'tstd', current_date + 30, current_date + 31), 'row-level security', 'housekeeping cannot create bookings');
select t.ok((select count(*) from reservation_list) = 0, 'housekeeping gets no guest list');
