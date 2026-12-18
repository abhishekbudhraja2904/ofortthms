-- 0055 tests: the clock-driven notices (day close not done, money due on departure).
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000511', 'owner51@x'), ('00000000-0000-0000-0000-000000000512', 'fd51@x');
\set u1 00000000-0000-0000-0000-000000000511
\set u2 00000000-0000-0000-0000-000000000512
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Sweep Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"SW",
 "types":[{"name":"Standard","rate":3000}],
 "rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select t.as_admin();
insert into hotel_members (hotel_id, user_id, role, display_name) values (:'hb', :'u2', 'front_desk', 'Front');
delete from push_queue;
select push_new_job_token() as tok \gset
select id as rt from room_types where hotel_id = :'hb' \gset
select id as rm from rooms where hotel_id = :'hb' \gset

-- nobody has notifications on: nothing happens
select push_sweep(0, 0);
select t.ok((select count(*) = 0 from push_queue), 'no devices: the sweep queues nothing');

select t.as_user(:'u1');
select push_device_save('https://push.example/sweep-owner-00000001', 'BPubKeySweepOwner0000000001', 'authSweep01');
select t.as_user(:'u2');
select push_device_save('https://push.example/sweep-front-0000001', 'BPubKeySweepFront000000001', 'authSweep02');
select t.as_admin();

-- a hotel that never closes its days is not nagged; one that does is told once
select push_sweep(0, 0);
select t.ok((select count(*) = 0 from push_queue where event = 'dayclose'), 'a hotel that does not use day close is not nagged');
insert into day_closes (hotel_id, business_date) values (:'hb', current_date - 3);
select push_sweep(23, 23);
select t.ok((select count(*) = 0 from push_queue where event = 'dayclose') or extract(hour from now() at time zone 'Asia/Kolkata') >= 23, 'before the morning hour nothing is sent');
select push_sweep(0, 0);
select t.ok((select count(*) = 1 from push_queue where event = 'dayclose' and body like 'Yesterday (%'), 'yesterday not closed: one notice');
select push_sweep(0, 0);
select t.ok((select count(*) = 1 from push_queue where event = 'dayclose'), 'told only once for that day');
insert into day_closes (hotel_id, business_date) values (:'hb', (now() at time zone 'Asia/Kolkata')::date - 1);
delete from push_sent;
delete from push_queue;
select push_sweep(0, 0);
select t.ok((select count(*) = 0 from push_queue where event = 'dayclose'), 'once yesterday is closed there is nothing to say');

-- money due: a guest leaving today who has not paid
select t.as_user(:'u1');
select create_reservation(format('{"room_type_id":"%s","room_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"Late Payer"}}', :'rt', :'rm', current_date, current_date + 1)::jsonb) as r1 \gset
select check_in(format('{"reservation_id":"%s"}', :'r1')::jsonb) as s1 \gset
select post_room_charges(:'s1');
select t.as_admin();
select push_sweep(0, 0);
select t.ok((select count(*) = 0 from push_queue where event = 'balance'), 'a guest leaving tomorrow is not flagged today');
update stays set expected_out_at = now() where id = :'s1';
select push_sweep(0, 0);
select t.ok((select count(*) = 1 from push_queue where event = 'balance' and body like '1 guest owes ₹%'), 'a guest leaving today who owes money: one notice');
select push_sweep(0, 0);
select t.ok((select count(*) = 1 from push_queue where event = 'balance'), 'told once a day');

-- who hears: owner and front desk by default, and the hotel can change it
set role anon;
select push_job_claim(:'tok') as c1 \gset
select t.ok(jsonb_array_length(:'c1'::jsonb) = 1 and jsonb_array_length(:'c1'::jsonb -> 0 -> 'devices') = 2, 'the balance notice reaches owner and front desk');
select t.as_user(:'u1');
select t.ok(push_rules_get() ->> 'dayclose' = '["owner", "manager"]', 'day close defaults to owner and manager');
select push_rules_save('{"balance":["owner"]}'::jsonb);
select t.ok(push_rules_get() -> 'balance' = '["owner"]'::jsonb, 'the hotel can narrow who is told');

-- the sweep is not for the public
set role anon;
select t.fails($q$select push_sweep(0, 0)$q$, 'permission denied', 'the public cannot run the sweep');
