-- Stage 1.14 tests: subscription control.
\set QUIET 1
\set VERBOSITY terse

select t.as_admin();
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000141', 'owner14@x'), ('00000000-0000-0000-0000-000000000142', 'boss14@x');
\set u1 00000000-0000-0000-0000-000000000141
\set pa 00000000-0000-0000-0000-000000000142
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Sub Test Hotel","checkin":"14:00","checkout":"12:00"},
 "invoice_prefix":"SU",
 "types":[{"name":"Standard","rate":3000}],
 "rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset

-- no licence: nothing to enforce
select t.ok((my_subscription() ->> 'state') = 'ok', 'no licence means ok');
select t.ok(t.rows(format($q$insert into guests (hotel_id, name) values (%L, 'First Guest')$q$, :'hb')) = 1, 'writes work');

-- only the platform owner can use the controls
select t.fails($q$select * from admin_list_hotels()$q$, 'platform owner only', 'a hotel owner cannot list hotels');
select t.fails(format($q$select admin_save_subscription(%L, '{"status":"suspended"}')$q$, :'hb'), 'platform owner only', 'a hotel owner cannot change a subscription');

select t.as_admin();
insert into platform_admins values (:'pa');
select t.as_user(:'pa');
select t.ok((select count(*) >= 1 from admin_list_hotels() where name = 'Sub Test Hotel'), 'platform owner sees the hotel');

-- states follow the due date
select admin_save_subscription(:'hb', jsonb_build_object('plan_code', 'basic', 'monthly', 4999, 'valid_until', (ist_today() + 30)::text, 'status', 'active'));
select t.as_user(:'u1');
select t.ok((my_subscription() ->> 'state') = 'ok', '30 days left is ok');
select t.as_user(:'pa');
select admin_save_subscription(:'hb', jsonb_build_object('valid_until', (ist_today() + 5)::text));
select t.as_user(:'u1');
select t.ok((my_subscription() ->> 'state') = 'due_soon', '5 days left is due soon');
select t.as_user(:'pa');
select admin_save_subscription(:'hb', jsonb_build_object('valid_until', (ist_today() - 3)::text, 'message', 'Please pay ₹4999'));
select t.as_user(:'u1');
select t.ok((my_subscription() ->> 'state') = 'overdue' and (my_subscription() ->> 'message') = 'Please pay ₹4999', '3 days late is overdue, with the message');
select t.ok(t.rows(format($q$insert into guests (hotel_id, name) values (%L, 'Late Guest')$q$, :'hb')) = 1, 'overdue still works');

-- past the grace period: read-only, but reading and cleaning continue
select t.as_user(:'pa');
select admin_save_subscription(:'hb', jsonb_build_object('valid_until', (ist_today() - 20)::text));
select t.as_user(:'u1');
select t.ok((my_subscription() ->> 'state') = 'read_only', '20 days late is read-only');
select t.fails(format($q$insert into guests (hotel_id, name) values (%L, 'Blocked Guest')$q$, :'hb'), 'row-level security', 'new records are refused');
select t.ok((select count(*) = 2 from guests), 'reading still works');
select t.ok((select count(*) = 1 from rooms), 'the room list is still readable');
select t.ok(t.rows(format($q$update guests set name = 'Changed' where hotel_id = %L$q$, :'hb')) = 0, 'changes touch nothing');
select t.ok((select count(*) = 0 from guests where name = 'Changed'), 'no name was changed');

-- paying clears it at once
select t.as_user(:'pa');
select admin_save_subscription(:'hb', jsonb_build_object('valid_until', (ist_today() + 30)::text, 'message', ''));
select t.as_user(:'u1');
select t.ok((my_subscription() ->> 'state') = 'ok' and (my_subscription() ->> 'message') is null, 'payment recorded: ok and the message is gone');
select t.ok(t.rows(format($q$insert into guests (hotel_id, name) values (%L, 'Paid Guest')$q$, :'hb')) = 1, 'writes work again');

-- manual stop
select t.as_user(:'pa');
select admin_save_subscription(:'hb', '{"status":"suspended"}'::jsonb);
select t.as_user(:'u1');
select t.ok((my_subscription() ->> 'state') = 'read_only', 'suspended means read-only straight away');
select t.fails(format($q$insert into guests (hotel_id, name) values (%L, 'X')$q$, :'hb'), 'row-level security', 'suspended hotel cannot write');
select t.as_user(:'pa');
select t.fails(format($q$select admin_save_subscription(%L, '{"status":"gone"}')$q$, :'hb'), 'unknown status', 'a bad status is refused');
select admin_save_subscription(:'hb', '{"status":"active"}'::jsonb);
select t.as_user(:'u1');
select t.ok(t.rows(format($q$insert into guests (hotel_id, name) values (%L, 'Back Guest')$q$, :'hb')) = 1, 'switched back on, writes work');

\echo stage 1.14 ok
