-- 0047 tests: the platform owner makes the hotel; the owner's first login only adds rooms.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000451', 'newown45@x', '{"display_name":"Asha Rao"}'),
  ('00000000-0000-0000-0000-000000000452', 'pa45@x', '{}'),
  ('00000000-0000-0000-0000-000000000453', 'rando45@x', '{}'),
  ('00000000-0000-0000-0000-000000000454', 'owner45b@x', '{}');
\set own 00000000-0000-0000-0000-000000000451
\set pa 00000000-0000-0000-0000-000000000452
\set rando 00000000-0000-0000-0000-000000000453
\set ob 00000000-0000-0000-0000-000000000454
insert into platform_admins values (:'pa') on conflict do nothing;

-- only the platform owner can make a hotel
select t.as_user(:'rando');
select t.fails(format($q$select admin_create_hotel(%L, '{"name":"X"}'::jsonb)$q$, :'own'), 'platform owner', 'a hotel owner cannot make hotels');

select t.as_user(:'pa');
select t.fails(format($q$select admin_create_hotel(%L, '{"name":"  "}'::jsonb)$q$, :'own'), 'hotel name is required', 'the name is required');
select t.fails(format($q$select admin_create_hotel(%L, '{"name":"X","gstin":"abc"}'::jsonb)$q$, :'own'), 'GSTIN', 'a bad GSTIN is refused');
select t.fails($q$select admin_create_hotel(gen_random_uuid(), '{"name":"X"}'::jsonb)$q$, 'does not exist', 'the login must exist');

-- pending executive contacts move onto the new hotel
select service_set_pending_team(:'own', 'Sam Sales', '9811111111', 'Vik Service', '9822222222');
select admin_create_hotel(:'own', '{"name":"Sunrise Palace","city":"Solan","phone":"9800000000","gstin":"07ABCDE1234F1Z5"}'::jsonb) as h \gset
select t.ok(exists (select 1 from admin_list_hotels() where hotel_id = :'h' and name = 'Sunrise Palace' and city = 'Solan' and owner_name = 'Asha Rao' and owner_email = 'newown45@x' and rooms = 0),
  'the hotel is in the platform list before the owner has signed in');
select t.as_admin();
select t.ok((select setup_done from hotels where id = :'h') = false, 'the hotel waits for its first-login setup');
select t.ok((select sales_name from service_state where hotel_id = :'h') = 'Sam Sales', 'the executive contacts moved onto the hotel');
select t.as_user(:'pa');
select t.fails(format($q$select admin_create_hotel(%L, '{"name":"Again"}'::jsonb)$q$, :'own'), 'already belongs', 'a login cannot own two hotels');

-- first login: only rooms
select t.as_user(:'rando');
select t.fails($q$select complete_hotel_setup('{"types":[{"name":"Standard","rate":2500}],"rooms":[{"number":"101","floor":1,"type":"Standard"}]}'::jsonb)$q$, 'no hotel waiting', 'someone with no waiting hotel cannot set one up');
select t.as_user(:'own');
select t.fails($q$select complete_hotel_setup('{"types":[],"rooms":[]}'::jsonb)$q$, 'room type', 'it needs a room type');
select t.fails($q$select complete_hotel_setup('{"types":[{"name":"Standard","rate":2500}],"rooms":[]}'::jsonb)$q$, 'at least one room', 'it needs a room');
select complete_hotel_setup($j$
{"owner_name":"Asha Rao","invoice_prefix":"SP",
 "types":[{"name":"Standard","rate":2500}],
 "rooms":[{"number":"101","floor":1,"type":"Standard"},{"number":"102","floor":1,"type":"Standard"}],
 "areas":["Main entrance"],"guest_areas":["Main entrance"],
 "groups":[{"name":"Housekeeping","floors":[1],"areas":["Main entrance"]}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as h2 \gset
select t.ok(:'h2' = :'h', 'it sets up the hotel the platform owner made, not a new one');
select t.ok((select count(*) from rooms where hotel_id = :'h') = 2 and (select setup_done from hotels where id = :'h')
  and (select name from hotels where id = :'h') = 'Sunrise Palace' and (select invoice_prefix from hotels where id = :'h') = 'SP', 'rooms added, hotel details kept');
select t.ok((select count(*) from hotels) = 1, 'no second hotel was made');
select t.fails($q$select complete_hotel_setup('{"types":[{"name":"S","rate":1}],"rooms":[{"number":"9","floor":1,"type":"S"}]}'::jsonb)$q$, 'no hotel waiting', 'setup can only be done once');
select t.ok(exists (select 1 from hotel_members where user_id = :'own' and role = 'owner'), 'still the owner');

-- a manager of a hotel cannot finish someone else's setup
select t.as_user(:'pa');
select admin_create_hotel(:'ob', '{"name":"Beta Inn"}'::jsonb) as hb \gset
select t.as_user(:'own');
select t.fails($q$select complete_hotel_setup('{"types":[{"name":"S","rate":1}],"rooms":[{"number":"9","floor":1,"type":"S"}]}'::jsonb)$q$, 'no hotel waiting', 'an owner cannot set up another hotel');
select t.as_admin();
select t.ok((select count(*) from rooms where hotel_id = :'hb') = 0, 'the other hotel was not touched');
