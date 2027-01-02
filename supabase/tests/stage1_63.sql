-- 0067 tests: the owner's data download. Right people, right hotel, paged, no ID numbers.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000631', 'oa63@x'), ('00000000-0000-0000-0000-000000000632', 'ob63@x'), ('00000000-0000-0000-0000-000000000633', 'hk63@x'), ('00000000-0000-0000-0000-000000000634', 'fd63@x'), ('00000000-0000-0000-0000-000000000635', 'ac63@x');
\set ua 00000000-0000-0000-0000-000000000631
\set ub 00000000-0000-0000-0000-000000000632
\set uh 00000000-0000-0000-0000-000000000633
\set uf 00000000-0000-0000-0000-000000000634
\set uc 00000000-0000-0000-0000-000000000635
select t.as_user(:'ua');
select create_hotel_from_setup($j$
{"hotel":{"name":"Hotel A63","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"AA",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"},{"number":"102","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as ha \gset
select t.as_user(:'ub');
select create_hotel_from_setup($j$
{"hotel":{"name":"Hotel B63","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"BB",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"201","floor":2,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select t.as_admin();
insert into hotel_members (hotel_id, user_id, role, display_name) values (:'ha', :'uh', 'housekeeping', 'Hk'), (:'ha', :'uf', 'front_desk', 'Desk'), (:'ha', :'uc', 'accountant', 'Acc');
select id as ta from room_types where hotel_id = :'ha' \gset
select id as ra from rooms where hotel_id = :'ha' and number = '101' \gset
insert into guests (hotel_id, name, phone, id_type, id_number) values (:'hb', 'Guest of B', '9000000002', 'aadhaar', '999988887777');
select t.as_user(:'ua');
select create_reservation(format('{"room_type_id":"%s","room_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"Meera Export"}}', :'ta', :'ra', current_date, current_date + 2)::jsonb) as r1 \gset
select check_in(format('{"reservation_id":"%s"}', :'r1')::jsonb) as s1 \gset
select id as f1 from folios where stay_id = :'s1' \gset
select post_room_charges(:'s1');
select add_charge(format('{"folio_id":"%s","category":"food","description":"Dinner","amount":1000}', :'f1')::jsonb);
select record_payment(format('{"folio_id":"%s","mode":"cash","amount":7480}', :'f1')::jsonb);
select issue_invoice(:'f1');
select t.as_admin();
update guests set id_type = 'aadhaar', id_number = '123412341234' where name = 'Meera Export';

-- the owner gets every set, with the right shape
select t.as_user(:'ua');
select t.ok(jsonb_array_length(hotel_export_rows('guests')->'columns') = 7 and jsonb_array_length(hotel_export_rows('guests')->'rows') = 1, 'guests: 7 columns, one row');
select t.ok((hotel_export_rows('guests')->'rows'->0->>0) = 'Meera Export' and (hotel_export_rows('guests')->'rows'->0->>3) = 'Yes', 'guest row says ID is on file');
select t.ok(hotel_export_rows('guests')::text !~ '1234', 'the ID number is never in the file');
select t.ok(jsonb_array_length(hotel_export_rows('bookings')->'rows') = 1 and (hotel_export_rows('bookings')->'rows'->0->>6) = '101', 'bookings: one row with the room');
select t.ok(jsonb_array_length(hotel_export_rows('charges')->'rows') = 2, 'charges: room tariff and dinner');
select t.ok((select sum((e->>5)::numeric) from jsonb_array_elements(hotel_export_rows('charges')->'rows') e) = 7000, 'charges add up to 7000 before tax');
select t.ok((hotel_export_rows('payments')->'rows'->0->>6)::numeric = 7480, 'payments: 7480 received');
select t.ok(jsonb_array_length(hotel_export_rows('invoices')->'rows') = 1 and (hotel_export_rows('invoices')->'rows'->0->>8)::numeric = 7480, 'invoices: one, total 7480');
select t.ok(jsonb_array_length(hotel_export_rows('rooms')->'rows') = 2, 'rooms: two');
-- paging: a page of one row says not done, the last page says done, the pages put together are the whole list
select t.ok((hotel_export_rows('rooms', 0, 1)->>'done')::boolean = false and (hotel_export_rows('rooms', 1, 1)->>'done')::boolean = false and (hotel_export_rows('rooms', 2, 1)->>'done')::boolean = true, 'paging says when the last page is reached');
select t.ok((hotel_export_rows('rooms', 0, 1)->'rows'->0->>0) = '101' and (hotel_export_rows('rooms', 1, 1)->'rows'->0->>0) = '102', 'pages follow on with nothing repeated');
select t.fails($q$select hotel_export_rows('secrets')$q$, 'unknown data set', 'an unknown set is refused');

-- only the right people, only their own hotel
select t.as_user(:'ub');
select t.ok(hotel_export_rows('guests')->'rows'->0->>0 = 'Guest of B' and jsonb_array_length(hotel_export_rows('guests')->'rows') = 1, 'owner B gets only hotel B');
select t.as_user(:'uc');
select t.ok(jsonb_array_length(hotel_export_rows('invoices')->'rows') = 1, 'the accountant can download');
select t.as_user(:'uf');
select t.fails($q$select hotel_export_rows('guests')$q$, 'only the owner', 'front desk cannot download the hotel data');
select t.as_user(:'uh');
select t.fails($q$select hotel_export_rows('guests')$q$, 'only the owner', 'housekeeping cannot download the hotel data');
set role anon;
select t.fails($q$select hotel_export_rows('guests')$q$, 'permission denied', 'signed-out visitors are refused');

-- the weekly reminder date
select t.as_user(:'ua');
select t.ok(hotel_export_status() is null, 'no download yet');
select note_hotel_export();
select t.ok(hotel_export_status() > now() - interval '1 minute', 'the download is remembered');
select t.as_user(:'ub');
select t.ok(hotel_export_status() is null, 'another hotel is not marked');
select t.as_user(:'uf');
select t.fails($q$select note_hotel_export()$q$, 'only the owner', 'front desk cannot mark a download');
