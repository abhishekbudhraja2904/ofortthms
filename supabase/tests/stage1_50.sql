-- 0054 tests: push notifications.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000501', 'owner50@x'), ('00000000-0000-0000-0000-000000000502', 'fd50@x'), ('00000000-0000-0000-0000-000000000503', 'hk50@x');
\set u1 00000000-0000-0000-0000-000000000501
\set u2 00000000-0000-0000-0000-000000000502
\set u3 00000000-0000-0000-0000-000000000503
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Push Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"PU",
 "types":[{"name":"Standard","rate":3000}],
 "rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select t.as_admin();
insert into hotel_members (hotel_id, user_id, role, display_name) values (:'hb', :'u2', 'front_desk', 'Front'), (:'hb', :'u3', 'housekeeping', 'HK');
select id as rm from rooms where hotel_id = :'hb' and number = '101' \gset

-- nothing is queued while nobody has turned notifications on
insert into booking_requests (hotel_id, name, phone, check_in, check_out, adults) values (:'hb', 'Early', '9811100000', current_date + 5, current_date + 6, 1);
select t.ok((select count(*) = 0 from push_queue), 'no devices: nothing is queued');

-- devices
select t.as_user(:'u1');
select push_device_save('https://push.example/owner-device-0001', 'BPubKeyOwnerDevice00000000001', 'authOwner0001');
select t.as_user(:'u2');
select push_device_save('https://push.example/fd-device-00000001', 'BPubKeyFrontDevice0000000001', 'authFront0001');
select t.as_user(:'u3');
select push_device_save('https://push.example/hk-device-00000001', 'BPubKeyHkDevice000000000001', 'authHk000001');
select t.ok(push_device_known('https://push.example/hk-device-00000001'), 'the device is known to its owner');
select t.ok(not push_device_known('https://push.example/fd-device-00000001'), 'another person''s device is not shown as mine');
select t.fails($q$select * from push_devices$q$, 'permission denied', 'nobody reads the device list directly');
select t.fails($q$select * from push_queue$q$, 'permission denied', 'nobody reads the queue directly');
set role anon;
select t.fails($q$select push_device_save('https://push.example/x-device-000000000001', 'BPubKeyXXXXXXXXXXXXXXXXXXX1', 'authXXXXXX1')$q$, 'permission denied', 'signed-out people cannot add devices');

-- booking request -> owner, manager and front desk, not housekeeping
select t.as_admin();
select push_new_job_token() as tok \gset
insert into booking_requests (hotel_id, name, phone, check_in, check_out, adults) values (:'hb', 'Asha', '9811100001', current_date + 5, current_date + 6, 1);
set role anon;
select push_job_claim(:'tok') as c1 \gset
select t.ok(jsonb_array_length(:'c1'::jsonb) = 1 and (:'c1'::jsonb -> 0 ->> 'title') = 'New booking request', 'a request becomes one notice');
select t.ok(jsonb_array_length(:'c1'::jsonb -> 0 -> 'devices') = 2, 'it goes to the owner and front desk devices, not housekeeping');
select t.ok((:'c1'::jsonb -> 0 ->> 'body') like 'Asha%', 'the notice names the guest');
select push_job_done(:'tok', array[(:'c1'::jsonb -> 0 ->> 'id')::bigint], array[]::uuid[]);
select push_job_claim(:'tok') as c2 \gset
select t.ok(:'c2'::jsonb = '[]'::jsonb, 'a finished notice is not sent again');
select t.fails(format($q$select push_job_claim('%s')$q$, 'wrong-token'), 'not allowed', 'a wrong token gets nothing');
select t.fails($q$select push_job_claim(null)$q$, 'not allowed', 'no token gets nothing');

-- housekeeping task: goes to housekeeping and manager (not the person who made it)
select t.as_user(:'u2');
insert into housekeeping_tasks (hotel_id, room_id, note) values (:'hb', :'rm', 'Guest left early');
set role anon;
select push_job_claim(:'tok') as c3 \gset
select t.ok((:'c3'::jsonb -> 0 ->> 'title') = 'Room to clean' and (:'c3'::jsonb -> 0 ->> 'body') like 'Room 101%', 'a cleaning task says which room');
select t.ok(jsonb_array_length(:'c3'::jsonb -> 0 -> 'devices') = 1, 'only the housekeeping device gets it (the owner device is not a housekeeping job)');
select push_job_done(:'tok', array[(:'c3'::jsonb -> 0 ->> 'id')::bigint], array[]::uuid[]);

-- the hotel changes who gets maintenance notices
select t.as_user(:'u2');
select t.fails($q$select push_rules_get()$q$, 'not allowed', 'front desk cannot open the rules');
select t.as_user(:'u1');
select t.ok(push_rules_get() -> 'maintenance' = '["owner","manager"]'::jsonb, 'the default for maintenance is owner and manager');
select t.fails($q$select push_rules_save('{"maintenance":["cook"]}'::jsonb)$q$, 'unknown job', 'only real jobs');
select push_rules_save('{"maintenance":["owner","front_desk"]}'::jsonb);
select t.as_user(:'u3');
insert into maintenance_tickets (hotel_id, room_id, title, priority) values (:'hb', :'rm', 'Tap leaking', 'urgent');
set role anon;
select push_job_claim(:'tok') as c4 \gset
select t.ok((:'c4'::jsonb -> 0 ->> 'title') = 'Urgent maintenance', 'an urgent ticket says so');
select t.ok(jsonb_array_length(:'c4'::jsonb -> 0 -> 'devices') = 2, 'the new rule sends it to the owner and front desk devices');
select push_job_done(:'tok', array[(:'c4'::jsonb -> 0 ->> 'id')::bigint], array[(:'c4'::jsonb -> 0 -> 'devices' -> 0 ->> 'id')::uuid]);
select t.as_admin();
select t.ok((select count(*) = 2 from push_devices where hotel_id = :'hb'), 'a device the phone says is gone is forgotten');

-- another person signing in on the same phone takes the device over
select t.as_user(:'u3');
select push_device_save('https://push.example/fd-device-00000001', 'BPubKeyFrontDevice0000000001', 'authFront0001');
select t.as_admin();
select t.ok((select user_id = :'u3' from push_devices where endpoint = 'https://push.example/fd-device-00000001' and hotel_id = :'hb'), 'a shared phone follows the person signed in');
select t.as_user(:'u3');
select push_device_remove('https://push.example/fd-device-00000001');
select t.as_admin();
select t.ok(not exists (select 1 from push_devices where endpoint = 'https://push.example/fd-device-00000001'), 'turning off removes the device');

-- a website booking tells the hotel
select t.as_admin();
insert into push_devices (hotel_id, user_id, endpoint, p256dh, auth) values (:'hb', :'u2', 'https://push.example/fd-device-00000002', 'BPubKeyFrontDevice0000000002', 'authFront0002');
insert into guests (hotel_id, name, phone) values (:'hb', 'Web Guest', '9800011122') returning id as wg \gset
select id as rt from room_types where hotel_id = :'hb' \gset
insert into reservations (hotel_id, guest_id, room_type_id, source, external_ref, check_in, check_out, adults, nightly_rate, advance_expected)
values (:'hb', :'wg', :'rt', 'website', 'WEB-TEST01', current_date + 9, current_date + 10, 1, 3000, 0);
set role anon;
select push_job_claim(:'tok') as c5 \gset
select t.ok((:'c5'::jsonb -> 0 ->> 'title') = 'New website booking' and (:'c5'::jsonb -> 0 ->> 'body') like 'Web Guest%WEB-TEST01', 'a website booking tells the hotel, with its code');

-- "send me a test" reaches only the person's own device
select t.as_admin();
delete from push_queue;
select t.as_user(:'u1');
select push_device_save('https://push.example/owner-device-0002', 'BPubKeyOwnerDevice00000000002', 'authOwner0002');
select push_test();
set role anon;
select push_job_claim(:'tok') as c6 \gset
select t.ok((:'c6'::jsonb -> 0 ->> 'title') = 'Test notification' and jsonb_array_length(:'c6'::jsonb -> 0 -> 'devices') = 1, 'a test goes to my own device only');
select t.as_admin();
delete from push_devices where user_id = :'u3';
select t.as_user(:'u3');
select t.fails($q$select push_test()$q$, 'Turn notifications on', 'a test needs a device first');
