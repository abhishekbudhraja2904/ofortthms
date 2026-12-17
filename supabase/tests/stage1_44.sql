-- 0046 tests: HLS (lock software only) hotels check out without a bill; HMS hotels still must settle first.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000441', 'hls44@x'), ('00000000-0000-0000-0000-000000000442', 'hms44@x'), ('00000000-0000-0000-0000-000000000443', 'pa44@x');
\set u1 00000000-0000-0000-0000-000000000441
\set u2 00000000-0000-0000-0000-000000000442
\set pa 00000000-0000-0000-0000-000000000443
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Lock Only Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"LO",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"},{"number":"102","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as h1 \gset
select t.as_user(:'u2');
select create_hotel_from_setup($j$
{"hotel":{"name":"Full HMS Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"FH",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as h2 \gset
select t.as_admin();
insert into platform_admins values (:'pa') on conflict do nothing;
select t.as_user(:'pa');
select admin_set_features(:'h1', 'Lock', '{hls,phone_keys}');
select t.ok(hotel_has(:'h1', 'hls') and hotel_has(:'h1', 'phone_keys'), 'the hls tick is accepted');
select t.fails(format($q$select admin_set_features(%L, 'x', '{hls,nonsense}')$q$, :'h1'), 'unknown feature', 'still refuses an unknown feature');

-- an HLS hotel: check in, check out with no bill
select t.as_user(:'u1');
select id as room1 from rooms where hotel_id = :'h1' and number = '101' \gset
select create_reservation(jsonb_build_object('guest', jsonb_build_object('name','Asha','phone','9000000001'), 'room_type_id', (select id from room_types where hotel_id = :'h1' limit 1), 'room_id', :'room1',
  'check_in', current_date, 'check_out', current_date + 1, 'adults', 1, 'nightly_rate', 0, 'source', 'walk_in', 'client_ref', 'w44a')) as res1 \gset
select check_in(jsonb_build_object('reservation_id', :'res1', 'room_id', :'room1', 'client_ref', 'ci44a')) as stay1 \gset
select check_out(:'stay1'::uuid);
select t.ok((select status from stays where id = :'stay1') = 'checked_out', 'an HLS guest checks out with no bill');
select t.ok((select count(*) from folios where stay_id = :'stay1' and status <> 'closed') = 0, 'and the empty bill is closed with the stay');

-- an HMS hotel: still needs the bill settled first
select t.as_user(:'u2');
select id as room2 from rooms where hotel_id = :'h2' and number = '101' \gset
select create_reservation(jsonb_build_object('guest', jsonb_build_object('name','Bina','phone','9000000002'), 'room_type_id', (select id from room_types where hotel_id = :'h2' limit 1), 'room_id', :'room2',
  'check_in', current_date, 'check_out', current_date + 1, 'adults', 1, 'nightly_rate', 3000, 'source', 'walk_in', 'client_ref', 'w44b')) as res2 \gset
select check_in(jsonb_build_object('reservation_id', :'res2', 'room_id', :'room2', 'client_ref', 'ci44b')) as stay2 \gset
select t.fails(format($q$select check_out(%L::uuid)$q$, :'stay2'), 'settle and invoice', 'a full HMS hotel still cannot check out before the bill is settled');
