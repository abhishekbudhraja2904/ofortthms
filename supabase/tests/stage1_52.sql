-- 0056 tests: stay rules, daily full-send rule, room count and adults, and the money booking sites owe the hotel.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000521', 'owner52@x'), ('00000000-0000-0000-0000-000000000522', 'pa52@x'), ('00000000-0000-0000-0000-000000000523', 'fd52@x');
\set u1 00000000-0000-0000-0000-000000000521
\set pa 00000000-0000-0000-0000-000000000522
\set u3 00000000-0000-0000-0000-000000000523
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Sites Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"ST",
 "types":[{"name":"Deluxe","rate":3000},{"name":"Suite","rate":6000}],
 "rooms":[{"number":"101","floor":1,"type":"Deluxe"},{"number":"102","floor":1,"type":"Deluxe"},{"number":"201","floor":2,"type":"Suite"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select t.as_admin();
insert into platform_admins values (:'pa') on conflict do nothing;
insert into hotel_members (hotel_id, user_id, role, display_name) values (:'hb', :'u3', 'front_desk', 'Front');
select id as deluxe from room_types where hotel_id = :'hb' and name = 'Deluxe' \gset
select id as suite from room_types where hotel_id = :'hb' and name = 'Suite' \gset
select t.as_user(:'pa');
select channex_link(:'hb', 'prop-52', format('[{"id":"%s","channex_room_type_id":"room-d52","channex_rate_plan_id":"rate-d52"},{"id":"%s","channex_room_type_id":"room-s52","channex_rate_plan_id":"rate-s52"}]', :'deluxe', :'suite')::jsonb);
select t.as_admin();
select ((now() at time zone 'Asia/Kolkata')::date) as today \gset
select channex_new_job_token() as tok \gset

-- ── the job: room count and adults come with each room type, a full resend waits 24 hours
update channex_sync set synced_seq = dirty_seq, last_full_at = now() - interval '23 hours 30 minutes', last_attempt_at = null where hotel_id = :'hb';
set role anon;
select channex_job_claim(:'tok', 4) as c1 \gset
reset role;
select t.ok(not exists (select 1 from jsonb_array_elements(:'c1'::jsonb) x where x ->> 'hotel_id' = :'hb'), 'a full resend is not due before 24 hours');
update channex_sync set last_full_at = now() - interval '24 hours 5 minutes' where hotel_id = :'hb';
set role anon;
select channex_job_claim(:'tok', 4) as c2 \gset
reset role;
select t.ok(exists (select 1 from jsonb_array_elements(:'c2'::jsonb) x where x ->> 'hotel_id' = :'hb' and (x ->> 'full')::boolean), 'after 24 hours the full resend is due');
select t.ok((select (x ->> 'count')::int = 2 and (x ->> 'max_adults')::int = 2 from jsonb_array_elements((select y -> 'room_types' from jsonb_array_elements(:'c2'::jsonb) y where y ->> 'hotel_id' = :'hb')) x where x ->> 'id' = :'deluxe'), 'the job gets the room count and adults per room');

-- changing the adults marks the hotel as changed; a new room does too
update channex_sync set synced_seq = dirty_seq where hotel_id = :'hb';
select t.as_user(:'u1');
update room_types set max_adults = 3 where id = :'deluxe';
select t.as_admin();
select t.ok((select dirty_seq > synced_seq from channex_sync where hotel_id = :'hb'), 'a change of adults per room is noted for Channex');
select t.fails(format($q$update room_types set max_adults = 0 where id = %L$q$, :'deluxe'), 'check', 'adults per room must be at least 1');

-- ── stay rules in the online booking
update hotels set pricing = jsonb_build_object('rules', '[]'::jsonb, 'meals', '[]'::jsonb, 'stay', jsonb_build_array(
  jsonb_build_object('id', 'a', 'name', 'Min 3', 'from', (:'today'::date + 20)::text, 'to', (:'today'::date + 24)::text, 'minStay', 3),
  jsonb_build_object('id', 'b', 'name', 'Closed', 'from', (:'today'::date + 40)::text, 'to', (:'today'::date + 41)::text, 'stopSell', true),
  jsonb_build_object('id', 'c', 'name', 'No arrival', 'typeId', :'suite', 'from', (:'today'::date + 30)::text, 'to', (:'today'::date + 30)::text, 'noArrival', true),
  jsonb_build_object('id', 'd', 'name', 'No leaving', 'from', (:'today'::date + 52)::text, 'to', (:'today'::date + 52)::text, 'noDeparture', true),
  jsonb_build_object('id', 'e', 'name', 'Max 2', 'from', (:'today'::date + 60)::text, 'to', (:'today'::date + 65)::text, 'maxStay', 2))) where id = :'hb';
select t.ok(stay_problem((select pricing from hotels where id = :'hb'), :'deluxe', :'today'::date + 20, :'today'::date + 22) like 'Minimum stay is 3%', 'a 2 night stay under a 3 night minimum is refused');
select t.ok(stay_problem((select pricing from hotels where id = :'hb'), :'deluxe', :'today'::date + 20, :'today'::date + 23) = '', 'a 3 night stay is fine');
select t.ok(stay_problem((select pricing from hotels where id = :'hb'), :'deluxe', :'today'::date + 19, :'today'::date + 21) = '', 'a minimum counts from the arrival night only');
select t.ok(stay_problem((select pricing from hotels where id = :'hb'), :'deluxe', :'today'::date + 39, :'today'::date + 41) = 'Not available for these dates.', 'stop sell blocks any night inside the stay');
select t.ok(stay_problem((select pricing from hotels where id = :'hb'), :'suite', :'today'::date + 30, :'today'::date + 32) like 'Guests cannot arrive%', 'no arrival blocks that type');
select t.ok(stay_problem((select pricing from hotels where id = :'hb'), :'deluxe', :'today'::date + 30, :'today'::date + 32) = '', 'a rule for the Suite does not touch the Deluxe');
select t.ok(stay_problem((select pricing from hotels where id = :'hb'), :'deluxe', :'today'::date + 50, :'today'::date + 52) like 'Guests cannot leave%', 'no departure blocks leaving that day');
select t.ok(stay_problem((select pricing from hotels where id = :'hb'), :'deluxe', :'today'::date + 60, :'today'::date + 63) like 'Maximum stay is 2%', 'a longest stay is kept');
select t.ok(stay_problem('{}'::jsonb, :'deluxe', :'today'::date + 1, :'today'::date + 3) = '', 'no rules means no problem');

insert into booking_engine (hotel_id, enabled, confirm_mode, pay_mode) values (:'hb', true, 'instant', 'hotel') on conflict (hotel_id) do update set enabled = true;
select slug_of as slug from (select public_slug as slug_of from hotels where id = :'hb') s \gset
select t.as_admin();
update hotels set public_slug = 'sites-hotel-52' where id = :'hb';
set role anon;
select public_availability('sites-hotel-52', :'today'::date + 20, :'today'::date + 22, 2) as av \gset
reset role;
select t.ok((select (x ->> 'free')::int = 0 and x ->> 'problem' like 'Minimum stay%' from jsonb_array_elements(:'av'::jsonb) x where x ->> 'id' = :'deluxe'), 'the online booking shows the type as not bookable, with the reason');
set role anon;
select t.fails(format($q$select public_book('sites-hotel-52', %L::jsonb)$q$, jsonb_build_object('name','Asha','phone','9811100052','check_in',(:'today'::date+20)::text,'check_out',(:'today'::date+22)::text,'adults',2,'room_type_id',:'deluxe')), 'Minimum stay', 'a guest cannot book against a stay rule');
reset role;

-- ── money from the sites
update hotels set pricing = jsonb_build_object('rules', '[]'::jsonb, 'meals', '[]'::jsonb, 'commission', jsonb_build_object('booking_com', 15)) where id = :'hb';
create function t.rev52(p_id text, p_book text, p_in date, p_out date, p_price numeric, p_collect text) returns jsonb
language sql as $$
  select jsonb_build_object('id', p_id, 'property_id', 'prop-52', 'booking_id', p_book, 'ota_reservation_code', 'BDC-' || p_book, 'ota_name', 'Booking.com', 'status', 'new',
    'payment_collect', p_collect, 'arrival_date', p_in, 'departure_date', p_out, 'currency', 'INR',
    'customer', jsonb_build_object('name', 'Anita', 'surname', 'Rao', 'phone', '9811100099'),
    'rooms', jsonb_build_array(jsonb_build_object('room_type_id', 'room-d52', 'checkin_date', p_in, 'checkout_date', p_out, 'amount', p_price * (p_out - p_in),
      'days', (select jsonb_object_agg(d::date::text, p_price::text) from generate_series(p_in, p_out - 1, interval '1 day') d), 'occupancy', jsonb_build_object('adults', 2))))
$$;
grant usage on schema t to anon;
grant execute on function t.rev52(text, text, date, date, numeric, text) to anon;
set role anon;
select channex_apply_revision(:'tok', t.rev52('m1', 'M1', :'today'::date + 100, :'today'::date + 102, 3000, 'ota'));
select channex_apply_revision(:'tok', t.rev52('m2', 'M2', :'today'::date + 110, :'today'::date + 111, 3000, 'property'));
reset role;
select t.ok((select count(*) = 2 from reservation_site_pay where hotel_id = :'hb'), 'each site booking records who collects');
select t.ok((select collect = 'site' and site_total = 6000 from reservation_site_pay p join reservations r on r.id = p.reservation_id where r.external_ref = 'BDC-M1'), 'the site collected 6000 for the first booking');
select t.ok((select collect = 'hotel' and site_total = 3000 from reservation_site_pay p join reservations r on r.id = p.reservation_id where r.external_ref = 'BDC-M2'), 'the second booking is paid at the hotel');

select t.as_user(:'u1');
select site_money(:'today'::date, :'today'::date + 200) as m \gset
select t.ok((:'m'::jsonb -> 0 ->> 'source') = 'booking_com' and (:'m'::jsonb -> 0 ->> 'bookings')::int = 2, 'one site, two bookings');
select t.ok((:'m'::jsonb -> 0 ->> 'site_collects')::numeric = 6000 and (:'m'::jsonb -> 0 ->> 'hotel_collects')::numeric = 3000, 'the site collected 6000, the hotel 3000');
select t.ok((:'m'::jsonb -> 0 ->> 'commission')::numeric = 1350, 'commission is 15 percent of 9000');
select t.ok((:'m'::jsonb -> 0 ->> 'outstanding')::numeric = 0, 'nothing is owed until the guest has checked out');
select t.as_admin();
update reservations set status = 'checked_out' where external_ref = 'BDC-M1';
select t.as_user(:'u1');
select t.ok((site_money(:'today'::date, :'today'::date + 200) -> 0 ->> 'outstanding')::numeric = 5100, 'after check out the site owes 6000 less 15 percent');
select site_payout_add('booking_com', 2000, :'today'::date, 'first transfer');
select t.ok((site_money(:'today'::date, :'today'::date + 200) -> 0 ->> 'outstanding')::numeric = 3100, 'a payment of 2000 brings it down to 3100');
select t.fails($q$select site_payout_add('booking_com', 0, current_date, null)$q$, 'Enter the amount', 'a payment must be more than zero');
select t.fails($q$select site_payout_add('agoda', 100, current_date, null)$q$, 'Choose a booking site', 'a site that has sent nothing cannot be paid');
select t.fails($q$select site_payout_add('booking_com', 100, current_date + 5, null)$q$, 'not in the future', 'a payment cannot be dated in the future');
select site_payouts_list() as pl \gset
select t.ok(jsonb_array_length(:'pl'::jsonb) = 1 and (:'pl'::jsonb -> 0 ->> 'amount')::numeric = 2000, 'the payment is listed');
select (:'pl'::jsonb -> 0 ->> 'id') as pid \gset
select site_payout_delete(:'pid'::uuid);
select t.ok((site_money(:'today'::date, :'today'::date + 200) -> 0 ->> 'outstanding')::numeric = 5100, 'deleting the payment brings the amount back');

-- ── who may see it
select t.as_user(:'u3');
select t.fails($q$select site_money(current_date, current_date)$q$, 'not allowed', 'front desk cannot see what the sites owe');
select t.fails($q$select booking_sites_overview()$q$, 'not allowed', 'front desk cannot open the booking sites screen');
select t.as_user(:'u1');
select booking_sites_overview() as ov \gset
select t.ok((:'ov'::jsonb ->> 'linked')::boolean and jsonb_array_length(:'ov'::jsonb -> 'room_types') = 2, 'the screen shows the link and both room types');
select t.ok((:'ov'::jsonb -> 'sites' -> 0 ->> 'source') = 'booking_com', 'Booking.com shows as a site that has sent bookings');
select t.as_admin();
set role anon;
select t.fails($q$select site_money(current_date, current_date)$q$, 'permission denied', 'nobody signed out can see the money');
reset role;
select t.as_user(:'u1');
select t.fails($q$select stay_problem('{}'::jsonb, gen_random_uuid(), current_date, current_date + 1)$q$, 'permission denied', 'the stay check is not open to a signed-in user');
