-- Stage 1.22 tests: split bills and group bills.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000221', 'owner22@x');
\set u1 00000000-0000-0000-0000-000000000221
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Group Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"GR",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"},{"number":"102","floor":1,"type":"Standard"},{"number":"103","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select id as rt from room_types limit 1 \gset
select id as ra from rooms where number = '101' \gset
select id as rb from rooms where number = '102' \gset
select id as rc from rooms where number = '103' \gset
select create_reservation(format('{"room_type_id":"%s","room_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"Master Guest"}}', :'rt', :'ra', current_date, current_date + 1)::jsonb) as r1 \gset
select create_reservation(format('{"room_type_id":"%s","room_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"Member Guest"}}', :'rt', :'rb', current_date, current_date + 1)::jsonb) as r2 \gset
select create_reservation(format('{"room_type_id":"%s","room_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"Third Guest"}}', :'rt', :'rc', current_date, current_date + 1)::jsonb) as r3 \gset
select check_in(format('{"reservation_id":"%s"}', :'r1')::jsonb) as s1 \gset
select check_in(format('{"reservation_id":"%s"}', :'r2')::jsonb) as s2 \gset
select check_in(format('{"reservation_id":"%s"}', :'r3')::jsonb) as s3 \gset
select id as f1 from folios where stay_id = :'s1' \gset
select id as f2 from folios where stay_id = :'s2' \gset
select id as f3 from folios where stay_id = :'s3' \gset
select post_room_charges(:'s1'); select post_room_charges(:'s2'); select post_room_charges(:'s3');

-- One charge billed to another room (split bill)
select add_charge(format('{"folio_id":"%s","category":"food","description":"Dinner","amount":1000}', :'f2')::jsonb) as c1 \gset
select move_charge(:'c1', :'s1');
select t.ok((select total = 3000 + 150 + 1000 + 180 from folio_summary where folio_id = :'f1'), 'the master bill carries the moved dinner and its tax');
select t.ok((select total = 3000 + 150 from folio_summary where folio_id = :'f2'), 'the room that moved it no longer owes it');
select t.ok((select from_room = '102' from bill_charges(:'f1') where id = :'c1'), 'the master bill shows which room the charge came from');
select t.ok((select billed_to_room = '101' from bill_charges(:'f2') where id = :'c1'), 'the room that sent it shows where it is billed');
select move_charge(:'c1', null);
select t.ok((select total = 3000 + 150 from folio_summary where folio_id = :'f1'), 'sending the charge back takes it off the master bill');

-- Whole bill to a master (group bill); later charges follow
select set_pay_to(:'s2', :'s1');
select t.ok((select total = 3000 + 150 + 3000 + 150 + 1000 + 180 from folio_summary where folio_id = :'f1'), 'the whole room 102 bill is now on the master');
select t.ok((select total = 0 from folio_summary where folio_id = :'f2'), 'room 102 owes nothing itself');
select add_charge(format('{"folio_id":"%s","category":"laundry","description":"Shirts","amount":200}', :'f2')::jsonb) as c2 \gset
select t.ok((select bill_to = :'f1'::uuid from folio_charges where id = :'c2'), 'a charge added later follows the master');
select t.fails(format($q$select set_pay_to(%L, %L)$q$, :'s1', :'s3'), 'other rooms send', 'the master cannot be sent away');
select t.fails(format($q$select set_pay_to(%L, %L)$q$, :'s3', :'s2'), 'sends its own bill', 'cannot send to a room that sends its own bill away');
select t.fails(format($q$select close_moved_bill(%L)$q$, :'s1'), 'charges of its own', 'the master cannot be closed as empty');

-- Master invoice lists the other room's lines; the empty room is closed so the guest can leave
select record_payment(format('{"folio_id":"%s","mode":"cash","amount":%s}', :'f1', (select total from folio_summary where folio_id = :'f1'))::jsonb);
select issue_invoice(:'f1', 'A', '07ABCDE1234F1Z5', 'Wedding Party Ltd') as i1 \gset
select t.ok((select jsonb_array_length(lines) = 4 from invoices where id = :'i1'), 'the master invoice has the lines of both rooms');
select t.ok((select exists (select 1 from jsonb_array_elements(lines) l where l->>'description' like 'Room 102: %') from invoices where id = :'i1'), 'lines from another room say which room');
select close_moved_bill(:'s2');
select t.ok((select status = 'closed' from folios where id = :'f2'), 'the empty room is closed');
select t.fails(format($q$select issue_invoice(%L)$q$, :'f2'), 'already invoiced', 'a closed bill cannot be invoiced again');
update stays set status = 'checked_out' where id = :'s2';
select t.ok((select status = 'checked_out' from stays where id = :'s2'), 'the guest on the master bill can check out');
select t.fails(format($q$select move_charge(%L, %L)$q$, :'c2', :'s3'), 'already invoiced', 'charges on an invoiced bill cannot be moved');
-- Room 103 untouched
select t.ok((select total = 3000 + 150 from folio_summary where folio_id = :'f3'), 'a room not in the group is unaffected');
