-- 0034 tests: Channex availability queue and the job's guarded functions.
\set QUIET 1
\set VERBOSITY terse
grant usage on schema t to anon;
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000331', 'owner33@x'), ('00000000-0000-0000-0000-000000000332', 'pa33@x');
\set u1 00000000-0000-0000-0000-000000000331
\set pa 00000000-0000-0000-0000-000000000332
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Sync Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"SY",
 "types":[{"name":"Deluxe","rate":3000},{"name":"Suite","rate":6000}],
 "rooms":[{"number":"101","floor":1,"type":"Deluxe"},{"number":"102","floor":1,"type":"Deluxe"},{"number":"201","floor":2,"type":"Suite"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select t.as_admin();
insert into platform_admins values (:'pa') on conflict do nothing;
select id as deluxe from room_types where hotel_id = :'hb' and name = 'Deluxe' \gset
select id as suite from room_types where hotel_id = :'hb' and name = 'Suite' \gset
select id as r101 from rooms where hotel_id = :'hb' and number = '101' \gset
select ((now() at time zone 'Asia/Kolkata')::date) as today \gset

-- not linked yet: nothing is queued
select t.ok(not exists (select 1 from channex_sync where hotel_id = :'hb'), 'an unlinked hotel has no sync row');
select t.as_user(:'pa');
select channex_link(:'hb', 'prop-33', format('[{"id":"%s","channex_room_type_id":"room-d33","channex_rate_plan_id":"rate-d33"},{"id":"%s","channex_room_type_id":"room-s33","channex_rate_plan_id":"rate-s33"}]', :'deluxe', :'suite')::jsonb);
select t.as_admin();
select t.ok((select dirty_seq = 1 and synced_seq = 0 from channex_sync where hotel_id = :'hb'), 'linking queues the hotel for its first send');

-- other test hotels from earlier files are not part of this test
update channex_sync set synced_seq = dirty_seq, last_full_at = now() where hotel_id <> :'hb';

-- the token
select channex_new_job_token() as tok \gset
select t.ok(length(:'tok') = 64, 'a long random token is made');
select t.ok((select token_hash <> :'tok' and length(token_hash) = 64 from channex_settings), 'only a hash is stored');
select t.as_user(:'u1');
select t.fails($q$select channex_new_job_token()$q$, 'permission denied', 'a hotel owner cannot make a job token');
select t.fails(format($q$select channex_job_claim(%L)$q$, :'tok'), 'permission denied|not allowed|does not exist', 'a hotel owner cannot use the job functions');
select t.fails($q$select * from channex_sync$q$, 'permission denied|row-level', 'a hotel owner cannot read the sync table') ;
select t.as_admin();
set role anon;
select t.fails($q$select channex_job_claim('wrong')$q$, 'not allowed', 'the wrong token is refused');
select t.fails($q$select channex_job_claim(null)$q$, 'not allowed', 'no token is refused');
select channex_job_claim(:'tok') as claim \gset
reset role;
select t.ok(jsonb_array_length(:'claim'::jsonb) = 1, 'the right token gets the hotel that is due');
select t.ok((:'claim'::jsonb -> 0 ->> 'property_id') = 'prop-33' and (:'claim'::jsonb -> 0 ->> 'full')::boolean, 'first time it is a full send');
select t.ok(jsonb_array_length(:'claim'::jsonb -> 0 -> 'room_types') = 2, 'both room types come with it');
select t.ok((select jsonb_array_length(x -> 'avail') = 365 from jsonb_array_elements(:'claim'::jsonb -> 0 -> 'room_types') x limit 1), 'a year of free-room counts per type');
select t.ok((select (x -> 'avail' ->> 0)::int = 2 from jsonb_array_elements(:'claim'::jsonb -> 0 -> 'room_types') x where x ->> 'id' = :'deluxe'), 'Deluxe has 2 free today');
select t.ok((select (x -> 'avail' ->> 0)::int = 1 from jsonb_array_elements(:'claim'::jsonb -> 0 -> 'room_types') x where x ->> 'id' = :'suite'), 'Suite has 1 free today');
-- while it is being sent it is not handed out again
select t.ok(jsonb_array_length(channex_job_claim(:'tok')) = 0, 'a hotel being sent is not handed out twice');
-- success
select channex_job_done(:'tok', :'hb', 1, true, '{"x":1}'::jsonb, null);
select t.ok((select synced_seq = 1 and snapshot = '{"x":1}'::jsonb and last_ok_at is not null and last_full_at is not null and last_error is null from channex_sync where hotel_id = :'hb'), 'a good send is recorded with its snapshot');
update channex_sync set last_attempt_at = now() - interval '5 minutes' where hotel_id = :'hb';
select t.ok(jsonb_array_length(channex_job_claim(:'tok')) = 0, 'nothing changed, nothing due');

-- a booking changes the free count and queues the hotel
select t.as_user(:'u1');
select create_reservation(format('{"room_type_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"Test Guest","phone":"9000000001"}}', :'deluxe', :'today'::date + 3, :'today'::date + 5)::jsonb) as res \gset
select t.as_admin();
select t.ok((select dirty_seq > synced_seq from channex_sync where hotel_id = :'hb'), 'a booking queues the hotel');
select t.ok((select avail from channex_availability(:'hb', :'today', 365) where room_type_id = :'deluxe' and day = :'today'::date + 3) = 1
        and (select avail from channex_availability(:'hb', :'today', 365) where room_type_id = :'deluxe' and day = :'today'::date + 4) = 1
        and (select avail from channex_availability(:'hb', :'today', 365) where room_type_id = :'deluxe' and day = :'today'::date + 5) = 2
        and (select avail from channex_availability(:'hb', :'today', 365) where room_type_id = :'deluxe' and day = :'today'::date + 2) = 2,
        'the booked nights are one lower and the check-out day is free again');
-- cancel gives the room back
select t.as_user(:'u1');
select cancel_reservation(:'res', 'changed plans');
select t.as_admin();
select t.ok((select avail from channex_availability(:'hb', :'today', 365) where room_type_id = :'deluxe' and day = :'today'::date + 3) = 2, 'a cancelled booking frees the room');
-- a room out of order is not for sale
update rooms set out_of_order = true where id = :'r101';
select t.ok((select avail from channex_availability(:'hb', :'today', 365) where room_type_id = :'deluxe' and day = :'today') = 1, 'an out-of-order room is not counted');
update rooms set out_of_order = false where id = :'r101';
-- a price rule change also queues the hotel
update channex_sync set synced_seq = dirty_seq where hotel_id = :'hb';
update hotels set pricing = '{"rules":[],"meals":[]}'::jsonb where id = :'hb';
select t.ok((select dirty_seq > synced_seq from channex_sync where hotel_id = :'hb'), 'changing the price rules queues the hotel');
update channex_sync set synced_seq = dirty_seq where hotel_id = :'hb';
update room_types set base_rate = 3500 where id = :'deluxe';
select t.ok((select dirty_seq > synced_seq from channex_sync where hotel_id = :'hb'), 'changing a base rate queues the hotel');

-- failure: reported, retried only after 10 minutes, and the old snapshot stays
update channex_sync set last_attempt_at = now() - interval '5 minutes' where hotel_id = :'hb';
select channex_job_claim(:'tok') as claim2 \gset
select t.ok(jsonb_array_length(:'claim2'::jsonb) = 1 and (:'claim2'::jsonb -> 0 -> 'snapshot') = '{"x":1}'::jsonb and not (:'claim2'::jsonb -> 0 ->> 'full')::boolean, 'a change after a good send is a partial send with the old snapshot');
select channex_job_done(:'tok', :'hb', 5, false, null, 'Channex said no (429)');
select t.ok((select last_error like '%429%' and snapshot = '{"x":1}'::jsonb from channex_sync where hotel_id = :'hb'), 'the error is kept and the snapshot is not lost');
update channex_sync set last_attempt_at = now() - interval '5 minutes' where hotel_id = :'hb';
select t.ok(jsonb_array_length(channex_job_claim(:'tok')) = 0, 'after a failure it waits before trying again');
update channex_sync set last_attempt_at = now() - interval '11 minutes' where hotel_id = :'hb';
select t.ok(jsonb_array_length(channex_job_claim(:'tok')) = 1, 'after 10 minutes it is tried again');

-- a hotel not linked is never handed out
select t.as_user(:'pa');
select t.ok(exists (select 1 from channex_sync_status() where name = 'Sync Hotel' and last_error is not null), 'the platform owner sees the sync status, including the last error');
select t.as_user(:'u1');
select t.fails($q$select * from channex_sync_status()$q$, 'platform owner only', 'a hotel owner cannot see the sync status');
