-- 0033 tests: Channex links (platform owner only).
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000321', 'owner32@x'), ('00000000-0000-0000-0000-000000000322', 'pa32@x');
\set u1 00000000-0000-0000-0000-000000000321
\set pa 00000000-0000-0000-0000-000000000322
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Channex Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"CX",
 "types":[{"name":"Deluxe","rate":3000},{"name":"Suite","rate":6000}],
 "rooms":[{"number":"101","floor":1,"type":"Deluxe"},{"number":"102","floor":1,"type":"Deluxe"},{"number":"201","floor":2,"type":"Suite"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select t.as_admin();
insert into platform_admins values (:'pa') on conflict do nothing;

-- a hotel owner cannot read the connection data or link their own hotel
select t.as_user(:'u1');
select t.fails(format($q$select channex_hotel_data(%L)$q$, :'hb'), 'platform owner only', 'a hotel owner cannot read the Channex data');
select t.fails(format($q$select channex_link(%L, 'p-1', '[]')$q$, :'hb'), 'platform owner only', 'a hotel owner cannot link their hotel');
select t.fails(format($q$update hotels set channex_property_id = 'someone-elses' where id = %L$q$, :'hb'), 'set by the platform owner', 'a hotel owner cannot set the property id directly');
select t.fails(format($q$update room_types set channex_room_type_id = 'x' where hotel_id = %L$q$, :'hb'), 'set by the platform owner', 'a hotel owner cannot set a room type link directly');

-- the platform owner sees room types with room counts
select t.as_user(:'pa');
select channex_hotel_data(:'hb') as d \gset
select t.ok((:'d'::jsonb ->> 'name') = 'Channex Hotel' and (:'d'::jsonb ->> 'property_id') is null, 'data has the hotel name and no property yet');
select t.ok((select (x ->> 'count')::int from jsonb_array_elements(:'d'::jsonb -> 'room_types') x where x ->> 'name' = 'Deluxe') = 2, 'Deluxe has 2 rooms');
select t.ok((select (x ->> 'count')::int from jsonb_array_elements(:'d'::jsonb -> 'room_types') x where x ->> 'name' = 'Suite') = 1, 'Suite has 1 room');

-- linking, including a partial result
select t.as_admin();
select rt_id as deluxe from (select id as rt_id from room_types where hotel_id = :'hb' and name = 'Deluxe') s \gset
select rt_id as suite from (select id as rt_id from room_types where hotel_id = :'hb' and name = 'Suite') s \gset
select t.as_user(:'pa');
select channex_link(:'hb', 'prop-1', format('[{"id":"%s","channex_room_type_id":"room-d","channex_rate_plan_id":"rate-d"},{"id":"%s","channex_room_type_id":"room-s"}]', :'deluxe', :'suite')::jsonb);
select t.as_admin();
select t.ok((select channex_property_id = 'prop-1' from hotels where id = :'hb'), 'the property id is saved');
select t.ok((select channex_room_type_id = 'room-d' and channex_rate_plan_id = 'rate-d' from room_types where id = :'deluxe'), 'Deluxe is linked');
select t.ok((select channex_room_type_id = 'room-s' and channex_rate_plan_id is null from room_types where id = :'suite'), 'Suite got its room link but not yet a rate plan');
-- a second call with only the missing piece keeps what is already there
select t.as_user(:'pa');
select channex_link(:'hb', null, format('[{"id":"%s","channex_rate_plan_id":"rate-s"}]', :'suite')::jsonb);
select t.as_admin();
select t.ok((select channex_room_type_id = 'room-s' and channex_rate_plan_id = 'rate-s' from room_types where id = :'suite'), 'the missing rate plan is added without losing the room link');
select t.ok((select channex_property_id = 'prop-1' from hotels where id = :'hb'), 'a call without a property id keeps the saved one');
select t.ok((select count(*) = 2 from audit_log where hotel_id = :'hb' and action = 'channex_linked'), 'each link is in the audit trail');
