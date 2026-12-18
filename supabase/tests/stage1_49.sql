-- 0053 tests: the booking engine.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000491', 'owner49@x'), ('00000000-0000-0000-0000-000000000492', 'fd49@x');
\set u1 00000000-0000-0000-0000-000000000491
\set u2 00000000-0000-0000-0000-000000000492
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Engine Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"EN",
 "types":[{"name":"Standard","rate":3000},{"name":"Deluxe","rate":5000}],
 "rooms":[{"number":"101","floor":1,"type":"Standard"},{"number":"102","floor":1,"type":"Standard"},{"number":"201","floor":2,"type":"Deluxe"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select t.as_admin();
insert into hotel_members (hotel_id, user_id, role, display_name) values (:'hb', :'u2', 'front_desk', 'Front');
select id as std from room_types where hotel_id = :'hb' and name = 'Standard' \gset
select id as dlx from room_types where hotel_id = :'hb' and name = 'Deluxe' \gset

-- settings: owner only, off by default
select t.as_user(:'u1');
select ensure_public_slug() as slug \gset
select t.ok((booking_engine_get() ->> 'enabled') = 'false' and (booking_engine_get() ->> 'confirm_mode') = 'approve', 'online booking starts off and needs the hotel to approve');
select t.as_user(:'u2');
select t.fails($q$select booking_engine_get()$q$, 'not allowed', 'front desk cannot open the settings');
select t.fails($q$select booking_engine_save('{"enabled":true}'::jsonb)$q$, 'not allowed', 'front desk cannot change them');
select t.fails($q$select * from booking_engine$q$, 'permission denied', 'nobody reads the table directly');
select t.as_user(:'u1');
select t.fails($q$select booking_engine_save('{"enabled":true,"pay_mode":"online"}'::jsonb)$q$, 'payment gateway', 'online payment is refused until a gateway is connected');
select t.fails($q$select booking_engine_save('{"enabled":true,"confirm_mode":"maybe"}'::jsonb)$q$, 'instant or approve', 'only the two confirm modes');

-- while it is off, the public gets nothing
select t.as_admin();
set role anon;
select t.fails(format($q$select public_availability('%s', current_date + 5, current_date + 7, 2)$q$, :'slug'), 'not open', 'availability is closed while the engine is off');
select t.fails(format($q$select public_book('%s', '{"name":"A","phone":"9811122233"}'::jsonb)$q$, :'slug'), 'not open', 'booking is closed while the engine is off');
select t.ok((public_hotel(:'slug') -> 'engine' ->> 'enabled') = 'false', 'the hotel page says online booking is off');

-- seasons and weekends: same results as the app
select t.as_admin();
reset role;
update hotels set pricing = jsonb_build_object('rules', jsonb_build_array(
  jsonb_build_object('id','r1','name','Diwali','kind','season','from','2026-11-08','to','2026-11-10','yearly',false,'mode','percent','value',50),
  jsonb_build_object('id','r2','name','Weekend','kind','weekend','days',jsonb_build_array(0,6),'mode','add','value',500),
  jsonb_build_object('id','r3','name','Deluxe wknd','kind','weekend','days',jsonb_build_array(6),'typeId',:'dlx','mode','fixed','value',7000),
  jsonb_build_object('id','r4','name','New year','kind','season','from','2026-12-28','to','2027-01-03','yearly',true,'typeId',:'std','mode','fixed','value',4500)),
  'meals','[]'::jsonb) where id = :'hb';
select t.ok(web_night_rate((select pricing->'rules' from hotels where id=:'hb'), :'std', 3000, '2026-11-09') = 4500, 'a season percent rule: 3000 + 50 percent');
select t.ok(web_night_rate((select pricing->'rules' from hotels where id=:'hb'), :'std', 3000, '2026-11-14') = 3500, 'a Saturday takes the weekend add');
select t.ok(web_night_rate((select pricing->'rules' from hotels where id=:'hb'), :'dlx', 5000, '2026-11-14') = 7000, 'a rule for one room type beats the one for all');
select t.ok(web_night_rate((select pricing->'rules' from hotels where id=:'hb'), :'dlx', 5000, '2026-11-13') = 5000, 'a weekday with no rule is the plain rate');
select t.ok(web_night_rate((select pricing->'rules' from hotels where id=:'hb'), :'std', 3000, '2027-01-02') = 4500, 'a yearly season that crosses new year');
select t.ok(web_night_rate((select pricing->'rules' from hotels where id=:'hb'), :'dlx', 5000, '2027-01-02') = 7000, 'a season for another type does not apply, so the Saturday rule for this type does');
update hotels set pricing = '{}'::jsonb where id = :'hb';

-- the owner switches it on
select t.as_user(:'u1');
select t.ok((booking_engine_save('{"enabled":true,"confirm_mode":"instant","pay_mode":"hotel","policy":"Free cancellation until 24 hours before."}'::jsonb) ->> 'enabled') = 'true', 'the owner switches online booking on');

-- free rooms and prices
select t.as_admin();
set role anon;
select public_availability(:'slug', current_date + 10, current_date + 12, 2) as av \gset
select t.ok(jsonb_array_length(:'av'::jsonb) = 2, 'each room type is listed');
select t.ok((:'av'::jsonb -> 0 ->> 'name') = 'Standard' and (:'av'::jsonb -> 0 ->> 'free')::int = 2 and (:'av'::jsonb -> 0 ->> 'total')::numeric = 6000, 'Standard: 2 free, 2 nights at 3000');
select t.fails(format($q$select public_availability('%s', current_date - 1, current_date + 1, 2)$q$, :'slug'), 'valid dates', 'past dates are refused');
select t.fails(format($q$select public_availability('%s', current_date + 1, current_date + 40, 2)$q$, :'slug'), 'valid dates', 'more than 30 nights is refused');
select t.fails($q$select public_availability('nope-nope', current_date + 1, current_date + 2, 2)$q$, 'not valid', 'an unknown link is refused');

-- instant booking: confirmed, priced by the server, and it uses up rooms
select public_book(:'slug', format('{"name":"Asha Rao","phone":"9811122233","email":"a@x.com","check_in":"%s","check_out":"%s","adults":2,"room_type_id":"%s","note":"Late arrival","nightly_rate":1}', current_date + 10, current_date + 12, :'std')::jsonb) as b1 \gset
select t.ok((:'b1'::jsonb ->> 'status') = 'confirmed' and (:'b1'::jsonb ->> 'code') ~ '^WEB-[A-Z0-9]{6}$' and (:'b1'::jsonb ->> 'total')::numeric = 6000, 'an instant booking is confirmed with a code and the real total');
select t.as_admin();
select t.ok((select nightly_rate = 3000 and source = 'website' and status = 'booked' and room_id is null and external_ref = (:'b1'::jsonb ->> 'code') from reservations where hotel_id = :'hb'), 'the guest cannot set the price; it is saved as a website booking with no room yet');
set role anon;
select public_book(:'slug', format('{"name":"Ravi","phone":"9822233344","check_in":"%s","check_out":"%s","adults":1,"room_type_id":"%s"}', current_date + 10, current_date + 12, :'std')::jsonb) as b2 \gset
select t.ok((:'b2'::jsonb ->> 'status') = 'confirmed', 'the second room is taken');
select t.fails(format($q$select public_book('%s', '{"name":"Third","phone":"9833344455","check_in":"%s","check_out":"%s","adults":1,"room_type_id":"%s"}'::jsonb)$q$, :'slug', current_date + 10, current_date + 12, :'std'), 'no longer free', 'a third booking for two rooms is refused');
select t.ok((public_availability(:'slug', current_date + 10, current_date + 12, 2) -> 0 ->> 'free')::int = 0, 'availability now shows none free');
select t.ok((public_availability(:'slug', current_date + 12, current_date + 14, 2) -> 0 ->> 'free')::int = 2, 'the check-out day is free for the next guest');
select t.fails(format($q$select public_book('%s', '{"name":"","phone":"9833344455","check_in":"%s","check_out":"%s","room_type_id":"%s"}'::jsonb)$q$, :'slug', current_date + 20, current_date + 21, :'dlx'), 'your name', 'a name is required');
select t.fails(format($q$select public_book('%s', '{"name":"X","phone":"abc","check_in":"%s","check_out":"%s","room_type_id":"%s"}'::jsonb)$q$, :'slug', current_date + 20, current_date + 21, :'dlx'), 'phone', 'a phone number is required');
select t.fails(format($q$select public_book('%s', '{"name":"X","phone":"9833344455","check_in":"%s","check_out":"%s"}'::jsonb)$q$, :'slug', current_date + 20, current_date + 21), 'room type', 'a room type is required');
select t.fails(format($q$select public_book('%s', '{"name":"X","phone":"9833344455","check_in":"%s","check_out":"%s","room_type_id":"00000000-0000-0000-0000-00000000dead"}'::jsonb)$q$, :'slug', current_date + 20, current_date + 21), 'room type', 'a room type of another hotel is refused');
select t.fails($q$select * from reservations$q$, 'permission denied', 'the public cannot read bookings');

-- the booking reaches the hotel's tape chart and is counted by the hotel
select t.as_user(:'u2');
select t.ok((select count(*) = 2 from reservations where source = 'website'), 'front desk sees the two website bookings');

-- a guest on the do-not-book list is turned away without a reason
select t.as_admin();
insert into guests (hotel_id, name, phone, do_not_book, do_not_book_reason) values (:'hb', 'Blocked', '9899900000', true, 'secret reason');
set role anon;
select t.fails(format($q$select public_book('%s', '{"name":"Blocked","phone":"9899900000","check_in":"%s","check_out":"%s","room_type_id":"%s"}'::jsonb)$q$, :'slug', current_date + 30, current_date + 31, :'dlx'), 'call the hotel', 'a blocked guest is told to call, with no reason');

-- approve mode: a request, no room taken
select t.as_user(:'u1');
select booking_engine_save('{"enabled":true,"confirm_mode":"approve","pay_mode":"hotel"}'::jsonb);
select t.as_admin();
set role anon;
select public_book(:'slug', format('{"name":"Meera","phone":"9844455566","check_in":"%s","check_out":"%s","adults":2,"room_type_id":"%s"}', current_date + 10, current_date + 12, :'std')::jsonb) as b3 \gset
select t.ok((:'b3'::jsonb ->> 'status') = 'requested', 'approve mode only sends a request, even when no room is free');
select t.as_user(:'u1');
select t.ok((select count(*) = 1 and bool_and(note like 'Quoted ₹6000%') from booking_requests where phone = '9844455566'), 'the request shows the quoted total');
select t.ok((select count(*) = 2 from reservations where source = 'website'), 'no reservation was made');

-- turned off again
select booking_engine_save('{"enabled":false}'::jsonb);
select t.as_admin();
set role anon;
select t.fails(format($q$select public_book('%s', '{"name":"A","phone":"9811122233","check_in":"%s","check_out":"%s","room_type_id":"%s"}'::jsonb)$q$, :'slug', current_date + 40, current_date + 41, :'std'), 'not open', 'turning it off closes booking');
select t.fails($q$select web_night_rate('[]'::jsonb, gen_random_uuid(), 1, current_date)$q$, 'permission denied', 'the price helper is not open to the public');
select t.as_admin();
\echo 49 ok
