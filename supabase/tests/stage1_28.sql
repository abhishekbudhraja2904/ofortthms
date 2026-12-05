-- 0028 tests: restaurant bills.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000281', 'owner28@x'), ('00000000-0000-0000-0000-000000000282', 'fd28@x'), ('00000000-0000-0000-0000-000000000283', 'pa28@x');
\set u1 00000000-0000-0000-0000-000000000281
\set u2 00000000-0000-0000-0000-000000000282
\set pa 00000000-0000-0000-0000-000000000283
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Food Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"FO",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select id as rt from room_types limit 1 \gset
select id as rm from rooms limit 1 \gset
select t.as_admin();
insert into hotel_members (hotel_id, user_id, role, display_name) values (:'hb', :'u2', 'front_desk', 'Front');
insert into platform_admins values (:'pa') on conflict do nothing;

-- without the feature
select t.as_user(:'u1');
select t.fails($q$select open_restaurant_bill('{"order_type":"dine_in","label":"Table 1"}')$q$, 'not in this hotel', 'no restaurant bills without the feature');
select t.fails(format($q$insert into menu_items (hotel_id, name, price) values (%L, 'Tea', 40)$q$, :'hb'), 'not in this hotel', 'no menu without the feature');

select t.as_user(:'pa');
select admin_set_features(:'hb', 'Plus', '{restaurant}');

-- menu: owner yes, front desk no
select t.as_user(:'u1');
insert into menu_items (hotel_id, section, name, price, gst_rate) values (:'hb', 'Mains', 'Dal makhani', 280, 5), (:'hb', 'Drinks', 'Tea', 40, null);
select t.ok((select count(*) = 2 from menu_items where hotel_id = :'hb'), 'the owner adds menu items');
select t.as_user(:'u2');
select t.ok(t.rows(format($q$update menu_items set price = 1 where hotel_id = %L$q$, :'hb')) = 0, 'the front desk cannot change the menu');
select t.ok((select count(*) = 2 from menu_items where hotel_id = :'hb'), 'but can read it');

-- a walk-in bill, paid, invoiced in series RS
select open_restaurant_bill('{"order_type":"dine_in","label":"Table 3","client_ref":"rb-1"}') as b1 \gset
select t.ok(open_restaurant_bill('{"order_type":"dine_in","label":"Table 3","client_ref":"rb-1"}') = :'b1', 'the same request twice makes one bill');
select add_charge(format('{"folio_id":"%s","category":"food","description":"2 x Dal makhani","amount":560,"gst_rate":5}', :'b1')::jsonb);
select t.ok((select total = 588 and label = 'Table 3' and status = 'open' from restaurant_bills where id = :'b1'), 'the open bill shows its total with GST');
select t.fails(format($q$select issue_invoice(%L)$q$, :'b1'), 'balance due', 'no invoice before payment');
select record_payment(format('{"folio_id":"%s","mode":"upi","amount":588}', :'b1')::jsonb);
select issue_invoice(:'b1') as i1 \gset
select t.ok((select series = 'RS' and invoice_no like 'FO/%/RS0001' and customer_name = 'Cash customer' and total = 588 from invoices where id = :'i1'), 'restaurant invoices use their own series');
select t.ok((select count(*) = 1 from export_invoices where id = :'i1' and room = 'Restaurant'), 'the invoice shows in the export');
select t.ok((select count(*) = 1 from export_payments p join payments x on x.id = p.id where x.folio_id = :'b1'), 'the payment shows in the export');

-- a room guest: move to the room bill
select t.as_user(:'u1');
select create_reservation(format('{"room_type_id":"%s","room_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"Ravi Guest"}}', :'rt', :'rm', current_date, current_date + 1)::jsonb) as r1 \gset
select check_in(format('{"reservation_id":"%s"}', :'r1')::jsonb) as s1 \gset
select id as f1 from folios where stay_id = :'s1' \gset
select t.as_user(:'u2');
select open_restaurant_bill(format('{"order_type":"room","for_stay":"%s"}', :'s1')::jsonb) as b2 \gset
select t.ok((select label = 'Room 101' from folios where id = :'b2'), 'a room order is labelled with the room');
select add_charge(format('{"folio_id":"%s","category":"food","description":"Tea","amount":40,"gst_rate":5}', :'b2')::jsonb);
select restaurant_to_room(:'b2', :'s1');
select t.ok((select count(*) = 1 from folio_charges where folio_id = :'f1' and description = 'Restaurant: Tea'), 'the items move onto the room bill');
select t.ok((select status = 'closed' from folios where id = :'b2'), 'the restaurant bill is closed');
select t.fails(format($q$select restaurant_to_room(%L, %L)$q$, :'b2', :'s1'), 'already settled', 'it cannot be moved twice');

-- a bill with money taken cannot move; an emptied bill can be closed
select open_restaurant_bill('{"order_type":"parcel"}') as b3 \gset
select add_charge(format('{"folio_id":"%s","category":"food","description":"Tea","amount":40,"gst_rate":5}', :'b3')::jsonb) as c3 \gset
select record_payment(format('{"folio_id":"%s","mode":"cash","amount":10}', :'b3')::jsonb);
select t.fails(format($q$select restaurant_to_room(%L, %L)$q$, :'b3', :'s1'), 'money was already taken', 'a part-paid bill stays in the restaurant');
select open_restaurant_bill('{"order_type":"dine_in","label":"Table 9"}') as b4 \gset
select add_charge(format('{"folio_id":"%s","category":"food","description":"Tea","amount":40,"gst_rate":5}', :'b4')::jsonb) as c4 \gset
select t.fails(format($q$select close_empty_restaurant_bill(%L)$q$, :'b4'), 'remove the items first', 'a bill with items cannot be closed empty');
select t.fails(format($q$select void_charge(%L, 'ordered by mistake')$q$, :'c4'), 'NEEDS_APPROVAL', 'removing an item follows the approval rule');
select t.as_user(:'u1');
select void_charge(:'c4', 'ordered by mistake');
select t.as_user(:'u2');
select close_empty_restaurant_bill(:'b4');
select t.ok((select status = 'closed' from folios where id = :'b4'), 'an emptied bill closes');

-- room bills cannot use RS; switching the feature off stops new bills
select t.fails(format($q$select issue_invoice(%L, 'RS')$q$, :'f1'), 'series RS is for restaurant', 'room bills cannot take the restaurant series');
select t.as_user(:'pa');
select admin_set_features(:'hb', 'Basic', '{}');
select t.as_user(:'u2');
select t.fails($q$select open_restaurant_bill('{"order_type":"parcel"}')$q$, 'not in this hotel', 'no new bills after switching off');
select t.fails(format($q$select add_charge('{"folio_id":"%s","category":"food","description":"Tea","amount":40,"gst_rate":5}'::jsonb)$q$, :'b3'), 'not in this hotel', 'no new lines either');
select t.ok((select count(*) >= 1 from restaurant_bills where hotel_id = :'hb'), 'old bills stay readable');
select t.ok((select count(*) = 1 from bill_charges(:'b1')), 'bill lines read for a restaurant bill');
