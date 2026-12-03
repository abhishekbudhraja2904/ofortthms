-- Stage 1.17 tests: subscription payments and totals.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000171', 'owner17@x'), ('00000000-0000-0000-0000-000000000172', 'boss17@x');
\set u1 00000000-0000-0000-0000-000000000171
\set pa 00000000-0000-0000-0000-000000000172
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Pay Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"PY",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select t.fails(format($q$select admin_record_payment('%s', 100, 12)$q$, :'hb'), 'platform owner only', 'a hotel owner cannot record payments');
select t.fails($q$select admin_payment_summary()$q$, 'platform owner only', 'a hotel owner cannot see the totals');
select t.ok(not has_table_privilege('authenticated', 'subscription_payments', 'select'), 'the payment table is closed to hotels');
select t.as_admin();
insert into platform_admins values (:'pa');
select t.as_user(:'pa');
select admin_record_payment(:'hb', 24000, 12, null, 'first year') as until1 \gset
select t.ok(:'until1'::date = (ist_today() + interval '12 months')::date, 'a year from today when nothing was paid before');
select t.ok((select valid_until = :'until1'::date and status = 'active' and message is null from licences where hotel_id = :'hb'), 'the hotel is paid until then');
select admin_record_payment(:'hb', 2000, 1) as until2 \gset
select t.ok(:'until2'::date = (:'until1'::date + interval '1 month')::date, 'a second payment extends from the end of the first');
select t.fails(format($q$select admin_record_payment('%s', -5, 1)$q$, :'hb'), 'zero or more', 'a negative amount is refused');
select t.fails(format($q$select admin_record_payment('%s', 5, 0)$q$, :'hb'), 'months must be', 'zero months is refused');
select t.ok((admin_payment_summary() ->> 'total')::numeric = 26000, 'total earned');
select t.ok((admin_payment_summary() ->> 'month_total')::numeric = 26000, 'this month');
select t.ok((admin_payment_summary() ->> 'payments')::int = 2 and (admin_payment_summary() ->> 'paying_hotels')::int = 1, 'counts');
select t.ok(jsonb_array_length(admin_payment_summary() -> 'recent') = 2, 'recent payments listed');
select admin_delete_payment(((admin_payment_summary() -> 'recent' -> 0) ->> 'id')::uuid);
select t.ok((admin_payment_summary() ->> 'payments')::int = 1, 'a payment can be removed');
\echo stage 1.17 ok
