-- Stage 1.25 tests: a 45-day trial, then a paid year added after the trial's last day.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000241', 'owner24@x'), ('00000000-0000-0000-0000-000000000242', 'boss24@x');
\set u1 00000000-0000-0000-0000-000000000241
\set pa 00000000-0000-0000-0000-000000000242
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Trial Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"TR",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select t.as_admin();
insert into platform_admins values (:'pa');
select t.as_user(:'pa');
select admin_save_subscription(:'hb', jsonb_build_object('status', 'trial', 'valid_until', (ist_today() + 45)::text, 'warn_days', 30));
select t.as_admin();
select t.ok((subscription_info(:'hb') ->> 'trial')::boolean, 'the hotel is on a trial');
select t.ok((subscription_info(:'hb') ->> 'days_left')::int = 45, '45 days left on day one');
select t.ok(subscription_info(:'hb') ->> 'state' = 'ok', 'a trial with plenty of time is not read-only');
select t.as_user(:'pa');
select admin_record_payment(:'hb', 24000, 12) as until1 \gset
select t.as_admin();
select t.ok(:'until1'::date = ((ist_today() + 45) + interval '12 months')::date, 'the paid year starts after the trial ends');
select t.ok(not (subscription_info(:'hb') ->> 'trial')::boolean, 'paying ends the trial label');
select t.as_user(:'pa');
select admin_save_subscription(:'hb', jsonb_build_object('status', 'trial', 'valid_until', (ist_today() - 30)::text));
select t.as_admin();
select t.ok(subscription_info(:'hb') ->> 'state' = 'read_only', 'a trial that ended long ago is read-only');
\echo stage 1.25 ok
