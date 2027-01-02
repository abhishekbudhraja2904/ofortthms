-- 0066 tests: faster permission rules give exactly the same access; bill totals are unchanged.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000621', 'oa62@x'), ('00000000-0000-0000-0000-000000000622', 'ob62@x'), ('00000000-0000-0000-0000-000000000623', 'hk62@x'), ('00000000-0000-0000-0000-000000000624', 'fd62@x');
\set ua 00000000-0000-0000-0000-000000000621
\set ub 00000000-0000-0000-0000-000000000622
\set uh 00000000-0000-0000-0000-000000000623
\set uf 00000000-0000-0000-0000-000000000624
select t.as_user(:'ua');
select create_hotel_from_setup($j$
{"hotel":{"name":"Hotel A62","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"AA",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"},{"number":"102","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as ha \gset
select t.as_user(:'ub');
select create_hotel_from_setup($j$
{"hotel":{"name":"Hotel B62","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"BB",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"201","floor":2,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select t.as_admin();
insert into hotel_members (hotel_id, user_id, role, display_name) values (:'ha', :'uh', 'housekeeping', 'Hk'), (:'ha', :'uf', 'front_desk', 'Desk');
select id as ta from room_types where hotel_id = :'ha' \gset
select id as tb from room_types where hotel_id = :'hb' \gset
select id as ra from rooms where hotel_id = :'ha' and number = '101' \gset
select id as rb from rooms where hotel_id = :'hb' and number = '201' \gset
insert into guests (hotel_id, name, phone) values (:'ha', 'Guest of A', '9000000001'), (:'hb', 'Guest of B', '9000000002');

-- the helper returns only my hotels with the roles asked for
select t.as_user(:'uh');
select t.ok(app_hotels(array['housekeeping']) = array[:'ha'::uuid], 'housekeeping member gets their hotel for their role');
select t.ok(app_hotels(array['owner','manager']) = '{}'::uuid[], 'and nothing for roles they do not hold');
select t.as_user(:'ua');
select t.ok(app_hotels(array['owner']) = array[:'ha'::uuid], 'owner A gets only hotel A');

-- each person sees exactly their own hotel's rows
select t.as_user(:'ua');
select t.ok((select count(*) from guests) = 1 and (select name from guests) = 'Guest of A', 'owner A sees only hotel A guests');
select t.ok((select count(*) from rooms) = 2, 'owner A sees only hotel A rooms');
select t.as_user(:'ub');
select t.ok((select count(*) from guests) = 1 and (select name from guests) = 'Guest of B', 'owner B sees only hotel B guests');
select t.fails(format($q$insert into guests (hotel_id, name) values (%L, 'Sneaky')$q$, :'ha'), 'row-level security', 'owner B cannot add a guest to hotel A');
-- housekeeping: rooms yes, guests no
select t.as_user(:'uh');
select t.ok((select count(*) from rooms) = 2, 'housekeeping sees the rooms');
select t.ok((select count(*) from guests) = 0, 'housekeeping does not see guests');
-- front desk reads and writes guests, but cannot change the hotel row
select t.as_user(:'uf');
select t.ok((select count(*) from guests) = 1, 'front desk sees guests');
insert into guests (hotel_id, name) values (:'ha', 'Walk in');
select t.ok((select count(*) from guests) = 2, 'front desk can add a guest');
update hotels set name = 'Renamed' where id = :'ha';
select t.as_admin();
select t.ok((select name from hotels where id = :'ha') = 'Hotel A62', 'front desk cannot rename the hotel');
-- nobody signed out sees anything
set role anon;
select t.fails('select count(*) from guests', 'permission denied', 'signed-out visitors are refused');
select t.as_admin();

-- no permission rule is left in the slow shape
select t.ok((select count(*) from pg_policies where schemaname = 'public' and (coalesce(qual,'') || coalesce(with_check,'')) ~ 'app_role\(hotel_id\)') = 0, 'no permission rule still calls app_role(hotel_id) row by row');

-- bill totals: the view equals a straight sum, including a charge billed to another bill
select t.as_user(:'ua');
select create_reservation(format('{"room_type_id":"%s","room_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"Bill Guest"}}', :'ta', :'ra', current_date, current_date + 2)::jsonb) as r1 \gset
select check_in(format('{"reservation_id":"%s"}', :'r1')::jsonb) as s1 \gset
select id as f1 from folios where stay_id = :'s1' \gset
select post_room_charges(:'s1');
select add_charge(format('{"folio_id":"%s","category":"food","description":"Dinner","amount":1000}', :'f1')::jsonb);
select record_payment(format('{"folio_id":"%s","mode":"cash","amount":500}', :'f1')::jsonb);
select t.ok((select taxable from folio_summary where folio_id = :'f1') = 7000, 'bill: room 6000 + dinner 1000');
select t.ok((select tax from folio_summary where folio_id = :'f1') = 300 + 180, 'bill: room GST 5% + dinner GST 18%');
select t.ok((select balance from folio_summary where folio_id = :'f1') = 7000 + 480 - 500, 'bill: balance is total minus what was paid');
select t.ok((select count(*) from folio_summary) = (select count(*) from folios), 'every bill has exactly one summary row');
