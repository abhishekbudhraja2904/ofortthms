-- 0039 tests: restaurant plus (tables, KOT, discounts, split/merge, stock, report).
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000371', 'owner37@x'), ('00000000-0000-0000-0000-000000000372', 'fd37@x'), ('00000000-0000-0000-0000-000000000373', 'pa37@x'), ('00000000-0000-0000-0000-000000000374', 'acc37@x');
\set u1 00000000-0000-0000-0000-000000000371
\set u2 00000000-0000-0000-0000-000000000372
\set pa 00000000-0000-0000-0000-000000000373
\set u4 00000000-0000-0000-0000-000000000374
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Plus Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"PL",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select t.as_admin();
insert into hotel_members (hotel_id, user_id, role, display_name) values (:'hb', :'u2', 'front_desk', 'Front'), (:'hb', :'u4', 'accountant', 'Acc');
insert into platform_admins values (:'pa') on conflict do nothing;
select t.as_user(:'pa');
select admin_set_features(:'hb', 'Plus', '{restaurant}');

select t.as_user(:'u1');
insert into menu_items (hotel_id, section, name, price, gst_rate) values (:'hb', 'Mains', 'Dal', 280, 5), (:'hb', 'Drinks', 'Juice', 100, 18);
select id as dal from menu_items where name = 'Dal' \gset
select id as jc from menu_items where name = 'Juice' \gset
insert into restaurant_tables (hotel_id, name, seats) values (:'hb', 'T1', 4), (:'hb', 'T2', 2);
select id as t1 from restaurant_tables where name = 'T1' \gset
select id as t2 from restaurant_tables where name = 'T2' \gset
insert into restaurant_offers (hotel_id, code, kind, value) values (:'hb', 'WELCOME10', 'percent', 10);
select id as off from restaurant_offers where code = 'WELCOME10' \gset
select t.fails(format($q$insert into restaurant_offers (hotel_id, code, kind, value) values (%L, 'BAD', 'percent', 100)$q$, :'hb'), 'check', 'a 100% offer is refused');

-- the front desk reads the setup but cannot change it
select t.as_user(:'u2');
select t.ok((select count(*) = 2 from restaurant_tables), 'front desk reads tables');
select t.ok(t.rows(format($q$update restaurant_tables set name = 'X' where hotel_id = %L$q$, :'hb')) = 0, 'front desk cannot change tables');
select t.fails(format($q$insert into restaurant_offers (hotel_id, code, kind, value) values (%L, 'MINE', 'flat', 500)$q$, :'hb'), 'row-level security', 'front desk cannot make offers');

-- tables: one open bill each
select open_restaurant_bill(format('{"order_type":"dine_in","table_id":"%s"}', :'t1')::jsonb) as b1 \gset
select t.ok((select label = 'T1' and table_id = :'t1' from restaurant_bills where id = :'b1'), 'a table bill is labelled with the table');
select t.fails(format($q$select open_restaurant_bill('{"order_type":"dine_in","table_id":"%s"}')$q$, :'t1'), 'already has an open bill', 'a table cannot have two open bills');
select t.fails(format($q$select open_restaurant_bill('{"order_type":"parcel","table_id":"%s"}')$q$, :'t2'), 'only dine-in', 'a parcel has no table');

-- stock for the dish (owner), then the kitchen
select t.as_user(:'u1');
insert into stock_items (hotel_id, name, unit, low_at) values (:'hb', 'Dal', 'kg', 2);
select id as sdal from stock_items where name = 'Dal' \gset
insert into menu_stock (hotel_id, menu_item_id, stock_item_id, qty) values (:'hb', :'dal', :'sdal', 0.25);
select t.fails(format($q$update stock_items set on_hand = 99 where id = %L$q$, :'sdal'), 'permission denied', 'the amount in stock cannot be typed in directly');
select stock_change(:'sdal', 10, 'received', 'first delivery');
select t.ok((select on_hand = 10 from stock_items where id = :'sdal'), 'received stock adds up');
select t.as_user(:'u2');
select t.fails(format($q$select stock_change(%L, 5, 'received')$q$, :'sdal'), 'not allowed', 'front desk cannot change stock');
select send_to_kitchen(format('{"folio_id":"%s","client_ref":"k-1","lines":[{"menu_item_id":"%s","name":"Dal","qty":2,"amount":560,"gst_rate":5},{"menu_item_id":"%s","name":"Juice","qty":1,"amount":100,"gst_rate":18}]}', :'b1', :'dal', :'jc')::jsonb) as k1 \gset
select t.ok((:'k1'::jsonb->>'kot_no') = '1', 'the first ticket of the day is number 1');
select t.ok((select count(*) = 2 from folio_charges where folio_id = :'b1' and category = 'food'), 'the dishes are on the bill');
select t.ok((select description from folio_charges where folio_id = :'b1' and amount = 560) = 'Dal × 2', 'quantity shows on the line');
select t.ok((send_to_kitchen(format('{"folio_id":"%s","client_ref":"k-1","lines":[{"name":"Dal","qty":1,"amount":280,"gst_rate":5}]}', :'b1')::jsonb))->>'kot_no' = '1', 'a retry gives the same ticket');
select t.ok((select count(*) = 2 from folio_charges where folio_id = :'b1' and category = 'food'), 'and adds nothing twice');
select t.ok((select on_hand = 9.5 from stock_items where id = :'sdal'), 'stock is used up when sent to the kitchen');
select t.ok((send_to_kitchen(format('{"folio_id":"%s","lines":[{"name":"Tea","qty":1,"amount":40,"gst_rate":5}]}', :'b1')::jsonb))->>'kot_no' = '2', 'the next ticket is number 2');
select t.fails(format($q$select send_to_kitchen('{"folio_id":"%s","lines":[]}')$q$, :'b1'), 'at least one dish', 'an empty ticket is refused');
select t.fails(format($q$select send_to_kitchen('{"folio_id":"%s","lines":[{"name":"Tea","qty":1.5,"amount":40,"gst_rate":5}]}')$q$, :'b1'), 'whole number', 'only whole quantities');
select t.as_user(:'u1');
select void_charge((select id from folio_charges where folio_id = :'b1' and description = 'Tea'), 'cancelled');
select t.as_user(:'u2');

-- discounts
select t.ok((select total = 706 from restaurant_bills where id = :'b1'), 'bill before discount');
select t.fails(format($q$select apply_restaurant_discount('{"folio_id":"%s","kind":"percent","value":5,"reason":"regular"}')$q$, :'b1'), 'only the owner or a manager', 'front desk cannot give a free discount');
select apply_restaurant_discount(format('{"folio_id":"%s","offer_id":"%s"}', :'b1', :'off')::jsonb);
select t.ok((select sum(amount) = -66 from folio_charges where folio_id = :'b1' and category = 'discount'), 'the discount is split across the GST rates and adds to 66');
select t.ok((select amount = -56 from folio_charges where folio_id = :'b1' and category = 'discount' and gst_rate = 5) and (select amount = -10 from folio_charges where folio_id = :'b1' and category = 'discount' and gst_rate = 18), 'each rate takes its share');
select t.ok((select taxable = 594 and tax = 41.4 and total = 635.4 from restaurant_bills where id = :'b1'), 'GST is worked out on the discounted value');
select t.fails(format($q$select apply_restaurant_discount('{"folio_id":"%s","offer_id":"%s"}')$q$, :'b1', :'off'), 'remove the discount first', 'one discount at a time');
select t.fails(format($q$select remove_restaurant_discount(%L)$q$, :'b1'), 'not allowed', 'front desk cannot remove a discount');
select t.fails(format($q$select add_charge('{"folio_id":"%s","category":"discount","description":"x","amount":50,"gst_rate":5}')$q$, :'b1'), 'check', 'a discount line cannot be added by hand');
select t.as_user(:'u1');
select remove_restaurant_discount(:'b1');
select t.ok((select total = 706 from restaurant_bills where id = :'b1'), 'removing it restores the bill');
select t.fails(format($q$select apply_restaurant_discount('{"folio_id":"%s","kind":"flat","value":700,"reason":"all"}')$q$, :'b1'), 'less than the bill', 'a discount cannot cover the whole bill');
select t.fails(format($q$select apply_restaurant_discount('{"folio_id":"%s","kind":"flat","value":50}')$q$, :'b1'), 'reason', 'a free discount needs a reason');
select apply_restaurant_discount(format('{"folio_id":"%s","kind":"flat","value":100,"reason":"Owner friend"}', :'b1')::jsonb);
select t.ok((select sum(amount) = -100 from folio_charges where folio_id = :'b1' and category = 'discount' and voided_at is null), 'a flat discount adds to what was asked');
select t.ok((select details->>'label' = 'Owner friend' from audit_log where action = 'restaurant_discount' order by at desc limit 1), 'the discount is in the audit log');

-- pay and invoice a discounted bill
select t.as_user(:'u2');
select t.fails(format($q$select split_restaurant_bill(%L, array[(select id from folio_charges where folio_id = %L and amount = 100)])$q$, :'b1', :'b1'), 'remove the discount first', 'no split while a discount is on');
select t.as_user(:'u1');
select remove_restaurant_discount(:'b1');
-- split and merge
select t.as_user(:'u2');
select split_restaurant_bill(:'b1', array[(select id from folio_charges where folio_id = :'b1' and description = 'Juice')], 'T1 guest 2') as b2 \gset
select t.ok((select count(*) = 1 from folio_charges where folio_id = :'b2' and voided_at is null) and (select label = 'T1 guest 2' from restaurant_bills where id = :'b2'), 'a split moves the picked items to a new bill');
select t.fails(format($q$select split_restaurant_bill(%L, array[(select id from folio_charges where folio_id = %L and description = 'Dal × 2')])$q$, :'b1', :'b1'), 'leave at least one', 'a split cannot empty the bill');
select merge_restaurant_bills(:'b2', :'b1');
select t.ok((select count(*) = 2 from folio_charges where folio_id = :'b1' and voided_at is null) and (select status = 'closed' from folios where id = :'b2'), 'a merge moves everything and closes the other bill');
select t.fails(format($q$select merge_restaurant_bills(%L, %L)$q$, :'b1', :'b1'), 'two different', 'a bill cannot merge into itself');
select apply_restaurant_discount(format('{"folio_id":"%s","offer_id":"%s"}', :'b1', :'off')::jsonb);
select record_payment(format('{"folio_id":"%s","mode":"cash","amount":635.4}', :'b1')::jsonb);
select t.fails(format($q$select merge_restaurant_bills(%L, %L)$q$, :'b1', :'b2'), 'already settled|money was already', 'no merge once money is taken');
select issue_invoice(:'b1') as inv \gset
select t.ok((select total = 635.4 and series = 'RS' and jsonb_array_length(lines) = 4 and taxable = 594 from invoices where id = :'inv'), 'the invoice carries the discount lines and the right total');
select t.ok((select sum((l->>'tax')::numeric) = 41.4 from invoices i, jsonb_array_elements(i.lines) l where i.id = :'inv'), 'invoice tax matches');

-- report
select t.as_user(:'u4');
select t.ok((restaurant_report(current_date - 1, current_date + 1)->'days'->0->>'total')::numeric = 635.4, 'the report shows the day total (accountant)');
select t.ok(jsonb_array_length(restaurant_report(current_date - 1, current_date + 1)->'top') >= 2, 'and the dishes sent to the kitchen');
select t.ok(jsonb_array_length(restaurant_report(current_date - 1, current_date + 1)->'discounts') = 2, 'and the discounts given');
select t.as_user(:'u2');
select t.fails($q$select restaurant_report(current_date, current_date)$q$, 'not allowed', 'front desk cannot open the report');
select t.fails($q$select restaurant_report(current_date, current_date + 400)$q$, 'not allowed|shorter', 'a very long period is refused');

-- another hotel sees none of it
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000375', 'other37@x');
select t.as_user('00000000-0000-0000-0000-000000000375');
select create_hotel_from_setup($j$
{"hotel":{"name":"Other","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"OT","types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"1","floor":1,"type":"Standard"}],"tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as ho \gset
select t.ok((select count(*) = 0 from restaurant_tables) and (select count(*) = 0 from stock_items) and (select count(*) = 0 from restaurant_kots), 'another hotel sees none of it');
select t.fails(format($q$select send_to_kitchen('{"folio_id":"%s","lines":[{"name":"Tea","qty":1,"amount":40,"gst_rate":5}]}')$q$, :'b1'), 'not allowed|not in this hotel|not found', 'and cannot send to another hotel''s bill');
select 'stage 37 ok' as result;
