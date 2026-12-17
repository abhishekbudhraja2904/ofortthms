-- 0045 tests: AMC code, and per-hotel sales and service executives.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000431', 'owner43@x'), ('00000000-0000-0000-0000-000000000432', 'pa43@x'), ('00000000-0000-0000-0000-000000000433', 'ownerB43@x'), ('00000000-0000-0000-0000-000000000434', 'newowner43@x');
\set u1 00000000-0000-0000-0000-000000000431
\set pa 00000000-0000-0000-0000-000000000432
\set ub 00000000-0000-0000-0000-000000000433
\set un 00000000-0000-0000-0000-000000000434
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Amc Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"AH",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as ha \gset
select t.as_user(:'ub');
select create_hotel_from_setup($j$
{"hotel":{"name":"Amc Hotel Two","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"A2",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select t.as_admin();
insert into platform_admins values (:'pa') on conflict do nothing;

-- only the platform owner
select t.as_user(:'u1');
select t.fails(format($q$select service_set_amc(%L, true, null)$q$, :'ha'), 'platform owner', 'a hotel cannot switch its own AMC on');
select t.fails(format($q$select service_set_team(%L, 'A', '9812345678', 'B', '9812345679')$q$, :'ha'), 'platform owner', 'a hotel cannot set its own contacts');
select t.fails(format($q$select service_set_amc_code(%L, 'AMC-HACK')$q$, :'ha'), 'platform owner', 'a hotel cannot set its own code');
select t.fails($q$select service_get_admin(gen_random_uuid())$q$, 'platform owner', 'the admin view is for the platform owner');

-- code: made when AMC goes on, kept when it goes off, unique, editable
select t.as_user(:'pa');
select service_set_amc(:'ha', true, '2027-12-31');
select (service_get_admin(:'ha') ->> 'code') as c1 \gset
select t.ok(:'c1' ~ '^AMC-[A-HJKMNP-Z2-9]{4}$', 'switching AMC on makes a code like AMC-7K4Q');
select service_set_amc(:'ha', false, null);
select t.ok((service_get_admin(:'ha') ->> 'code') = :'c1' and (service_get_admin(:'ha') ->> 'live')::boolean = false, 'switching AMC off keeps the code');
select service_set_amc(:'ha', true, '2027-12-31');
select t.ok((service_get_admin(:'ha') ->> 'code') = :'c1', 'switching it on again does not change the code');
select service_set_amc(:'hb', true, null);
select t.fails(format($q$select service_set_amc_code(%L, %L)$q$, :'hb', :'c1'), 'already used', 'a code cannot be used by two hotels');
select service_set_amc_code(:'ha', ' amc-ritz1 ');
select t.ok((service_get_admin(:'ha') ->> 'code') = 'AMC-RITZ1', 'the code can be edited (tidied to capitals)');
select t.fails(format($q$select service_set_amc_code(%L, 'a b')$q$, :'ha'), '4 to 20', 'a bad code is refused');

-- the hotel can read its own code and contacts, not another hotel's
select service_set_team(:'ha', ' Ravi ', '98 123-45678', 'Sunil', '+91 99999 11111');
select t.ok((service_get_admin(:'ha') ->> 'sales_phone') = '919812345678' and (service_get_admin(:'ha') ->> 'service_phone') = '919999911111', 'numbers are kept as digits with the country code');
select t.ok((service_get_admin(:'ha') ->> 'sales_name') = 'Ravi', 'names are trimmed');
select t.fails(format($q$select service_set_team(%L, 'A', '123', 'B', null)$q$, :'ha'), 'proper WhatsApp number', 'a short number is refused');
select t.fails(format($q$select service_set_team(%L, %L, null, null, null)$q$, :'ha', repeat('x', 61)), 'up to 60', 'a long name is refused');
select service_set_team(:'ha', 'Ravi', '9812345678', null, null);
select t.ok((service_get_admin(:'ha') ->> 'service_phone') is null, 'a contact can be cleared');
select service_set_team(:'ha', 'Ravi', '9812345678', 'Sunil', '9999911111');
select t.as_user(:'u1');
select t.ok((select amc_code from service_state where hotel_id = :'ha') = 'AMC-RITZ1' and (select service_name from service_state where hotel_id = :'ha') = 'Sunil', 'the hotel sees its own code and contacts');
select t.ok((select count(*) from service_state where hotel_id = :'hb') = 0, 'but not another hotel''s');
select t.fails($q$select count(*) from pending_team$q$, 'permission denied', 'no direct access to the waiting list');
select t.fails(format($q$update service_state set amc_code = 'AMC-FAKE' where hotel_id = %L$q$, :'ha'), 'permission denied', 'the hotel cannot write the code');

-- contacts typed before the hotel exists follow the owner into the hotel
select t.as_user(:'pa');
select service_set_pending_team(:'un', 'Meena', '9811100000', 'Karan', '9822200000');
select t.as_user(:'un');
select create_hotel_from_setup($j$
{"hotel":{"name":"Brand New Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"BN",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hn \gset
select t.ok((select sales_name || service_name || sales_phone from service_state where hotel_id = :'hn') = 'MeenaKaran919811100000', 'the contacts typed at login time are on the new hotel');
select t.as_admin();
select t.ok((select count(*) from pending_team where user_id = :'un') = 0, 'and the waiting entry is cleared');
