-- Stage 1.21 tests: an invoice can be made out to a company; the pricing note is kept on the hotel.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000211', 'owner21@x');
\set u1 00000000-0000-0000-0000-000000000211
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Company Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"CO",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select id as rt from room_types limit 1 \gset
select id as rm from rooms limit 1 \gset
select create_reservation(format('{"room_type_id":"%s","room_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"Ravi Guest"}}', :'rt', :'rm', current_date, current_date + 1)::jsonb) as r1 \gset
select check_in(format('{"reservation_id":"%s"}', :'r1')::jsonb) as s1 \gset
select id as f1 from folios where stay_id = :'s1' \gset
select post_room_charges(:'s1');
select record_payment(format('{"folio_id":"%s","mode":"cash","amount":%s}', :'f1', (select total from folio_summary where folio_id = :'f1'))::jsonb);
select issue_invoice(:'f1', 'A', '07ABCDE1234F1Z5', '  Acme Traders Pvt Ltd ') as i1 \gset
select t.ok((select customer_name = 'Acme Traders Pvt Ltd' and customer_gstin = '07ABCDE1234F1Z5' from invoices where id = :'i1'), 'the invoice is made out to the company, name trimmed');

select t.ok((select pricing = '{"rules":[],"meals":[]}'::jsonb from hotels where id = :'hb'), 'a new hotel starts with no special rates');
update hotels set pricing = '{"rules":[{"id":"a"}],"meals":[]}'::jsonb where id = :'hb';
select t.ok((select jsonb_array_length(pricing->'rules') = 1 from hotels where id = :'hb'), 'the owner can save rates');
