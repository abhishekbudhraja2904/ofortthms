-- 0040 tests: phone_keys is a per-hotel feature, off by default, set only by the platform owner.
\set QUIET 1
\set VERBOSITY terse

select t.as_admin();
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000381', 'owner38@x'), ('00000000-0000-0000-0000-000000000382', 'boss38@x');
\set u1 00000000-0000-0000-0000-000000000381
\set pa 00000000-0000-0000-0000-000000000382
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Phone Key Hotel","checkin":"14:00","checkout":"12:00"},
 "invoice_prefix":"PK",
 "types":[{"name":"Standard","rate":3000}],
 "rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset

select t.ok(not hotel_has(:'hb', 'phone_keys'), 'a new hotel has no phone keys');
select t.fails(format($q$select admin_set_features(%L, 'X', '{phone_keys}')$q$, :'hb'), 'platform owner only', 'a hotel owner cannot switch phone keys on');

select t.as_admin();
insert into platform_admins values (:'pa') on conflict do nothing;
select t.as_user(:'pa');
select admin_set_features(:'hb', 'Advanced', '{restaurant,phone_keys}');
select t.ok((select features = '{restaurant,phone_keys}' from admin_list_hotels() where hotel_id = :'hb'), 'platform owner switches phone keys on');
select t.fails(format($q$select admin_set_features(%L, 'X', '{phone_keys,spa}')$q$, :'hb'), 'unknown feature', 'unknown features still refused');

select t.as_user(:'u1');
select t.ok(hotel_has(:'hb', 'phone_keys') and not hotel_has(:'hb', 'banquet'), 'the hotel has phone keys and only what was ticked');

select t.as_user(:'pa');
select admin_set_features(:'hb', 'Advanced', '{restaurant}');
select t.ok(not hotel_has(:'hb', 'phone_keys'), 'switching phone keys off works');
