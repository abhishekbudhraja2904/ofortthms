-- 0027 tests: features per hotel.
\set QUIET 1
\set VERBOSITY terse

select t.as_admin();
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000271', 'owner27@x'), ('00000000-0000-0000-0000-000000000272', 'boss27@x');
\set u1 00000000-0000-0000-0000-000000000271
\set pa 00000000-0000-0000-0000-000000000272
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Feature Hotel","checkin":"14:00","checkout":"12:00"},
 "invoice_prefix":"FE",
 "types":[{"name":"Standard","rate":3000}],
 "rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset

select t.ok(not hotel_has(:'hb', 'restaurant'), 'a new hotel has no extra features');
select t.ok((my_features() -> 'features') = '[]'::jsonb, 'staff can read their (empty) features');
select t.fails(format($q$select admin_set_features(%L, 'Advanced', '{restaurant}')$q$, :'hb'), 'platform owner only', 'a hotel owner cannot switch features on');
update licences set features = '{restaurant}' where hotel_id = :'hb';
select t.ok(not hotel_has(:'hb', 'restaurant'), 'a hotel owner cannot change the licence row');

select t.as_admin();
insert into platform_admins values (:'pa') on conflict do nothing;
select t.as_user(:'pa');
select admin_set_features(:'hb', 'Advanced', '{restaurant,banquet}');
select t.ok((select features = '{restaurant,banquet}' and plan_code = 'Advanced' from admin_list_hotels() where hotel_id = :'hb'), 'platform owner sets plan and features');
select t.fails(format($q$select admin_set_features(%L, 'X', '{spa}')$q$, :'hb'), 'unknown feature', 'unknown features are refused');

select t.as_user(:'u1');
select t.ok(hotel_has(:'hb', 'restaurant') and hotel_has(:'hb', 'banquet'), 'the hotel now has both');
select t.ok((my_features() ->> 'plan_code') = 'Advanced', 'staff see the plan name');

select t.as_user(:'pa');
select admin_set_features(:'hb', 'Basic', '{}');
select t.ok(not hotel_has(:'hb', 'banquet'), 'switching off works');
