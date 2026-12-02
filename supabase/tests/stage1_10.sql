-- Stage 1.10 tests: opening float and petty cash in day close.
\set QUIET 1
\set VERBOSITY terse

select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000101', 's101@x');
\set u1 00000000-0000-0000-0000-000000000101
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Float Test Hotel","checkin":"14:00","checkout":"12:00"},
 "invoice_prefix":"FL",
 "types":[{"name":"Standard","rate":3000}],
 "rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset

select t.fails(format($q$select close_day('{"business_date":"%s","counted_cash":0,"opening_float":-1}')$q$, current_date), 'opening_float must be 0 or more', 'opening float cannot be negative');
select t.fails(format($q$select close_day('{"business_date":"%s","counted_cash":0,"petty_cash":-1}')$q$, current_date), 'petty_cash must be 0 or more', 'petty cash cannot be negative');

-- yesterday: no float given (older style call) still works and expects 0 cash
select close_day(format('{"business_date":"%s","counted_cash":0}', current_date - 1)::jsonb) as c0 \gset
select t.ok((:'c0'::jsonb->'summary'->>'expected_cash')::numeric = 0 and (:'c0'::jsonb->'summary'->>'opening_float')::numeric = 0, 'without a float the close behaves as before');

-- today: float 5000, petty cash 300, no cash taken -> expected 4700
select close_day(format('{"business_date":"%s","counted_cash":4700,"opening_float":5000,"petty_cash":300}', current_date)::jsonb) as c1 \gset
select t.ok((:'c1'::jsonb->'summary'->>'expected_cash')::numeric = 4700, 'expected cash = float - petty cash + cash taken');
select t.ok((:'c1'::jsonb->'summary'->>'difference')::numeric = 0, 'a matching count has no difference');
select t.ok((:'c1'::jsonb->'summary'->>'opening_float')::numeric = 5000 and (:'c1'::jsonb->'summary'->>'petty_cash')::numeric = 300, 'float and petty cash are kept with the close');
select t.ok((select details->>'opening_float' from audit_log where hotel_id = :'hb' and action = 'close_day' order by at desc limit 1) = '5000', 'the float is in the audit log');
