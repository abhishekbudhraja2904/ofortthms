-- 0029 tests: banquet halls and events.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000291', 'owner29@x'), ('00000000-0000-0000-0000-000000000292', 'fd29@x'), ('00000000-0000-0000-0000-000000000293', 'pa29@x');
\set u1 00000000-0000-0000-0000-000000000291
\set u2 00000000-0000-0000-0000-000000000292
\set pa 00000000-0000-0000-0000-000000000293
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Hall Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"HH",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select t.as_admin();
insert into hotel_members (hotel_id, user_id, role, display_name) values (:'hb', :'u2', 'front_desk', 'Front');
insert into platform_admins values (:'pa') on conflict do nothing;

select t.as_user(:'u1');
select t.fails(format($q$insert into halls (hotel_id, name) values (%L, 'Crystal')$q$, :'hb'), 'not in this hotel', 'no halls without the feature');
select t.as_user(:'pa');
select admin_set_features(:'hb', 'Plus', '{banquet}');

select t.as_user(:'u2');
select t.fails(format($q$insert into halls (hotel_id, name) values (%L, 'Crystal')$q$, :'hb'), 'row-level security', 'front desk cannot add halls');
select t.as_user(:'u1');
insert into halls (hotel_id, name, capacity) values (:'hb', 'Crystal', 300) returning id as hall \gset

select t.as_user(:'u2');
select save_banquet_event(format('{"hall_id":"%s","event_date":"2026-12-12","slot":"full_day","start_time":"10:00","end_time":"23:30","name":"Sharma wedding","customer_name":"Ravi Sharma","phone":"9811111111","guests":300,"client_ref":"e1"}', :'hall')::jsonb) as e1 \gset
select t.ok(save_banquet_event(format('{"hall_id":"%s","event_date":"2026-12-12","slot":"full_day","start_time":"10:00","end_time":"23:30","name":"Sharma wedding","customer_name":"Ravi Sharma","client_ref":"e1"}', :'hall')::jsonb) = :'e1', 'the same request makes one event');
select t.ok((select status = 'enquiry' and bill_status = 'open' from banquet_list where id = :'e1'), 'a new event is an enquiry with an open bill');
select save_banquet_event(format('{"hall_id":"%s","event_date":"2026-12-12","slot":"evening","start_time":"19:00","end_time":"23:00","name":"Kapoor party","customer_name":"Kapoor"}', :'hall')::jsonb) as e2 \gset
select t.ok(true, 'an enquiry can sit on the same time as another enquiry');

select set_banquet_status(:'e1', 'confirmed');
select t.fails(format($q$select set_banquet_status(%L, 'confirmed')$q$, :'e2'), 'HALL_TAKEN', 'two confirmed events cannot share the hall');
select save_banquet_event(format('{"id":"%s","hall_id":"%s","event_date":"2026-12-13","slot":"evening","start_time":"19:00","end_time":"23:00","name":"Kapoor party","customer_name":"Kapoor"}', :'e2', :'hall')::jsonb);
select set_banquet_status(:'e2', 'confirmed');
select t.ok((select status = 'confirmed' from banquet_events where id = :'e2'), 'moved to a free day, it confirms');

-- money: advance, lines, final bill in BQ
select folio_id as f1 from banquet_events where id = :'e1' \gset
select add_charge(format('{"folio_id":"%s","category":"food","description":"Veg plate × 300 @ 1200","amount":360000,"gst_rate":5}', :'f1')::jsonb);
select add_charge(format('{"folio_id":"%s","category":"service","description":"Decoration","amount":25000,"gst_rate":18}', :'f1')::jsonb);
select record_payment(format('{"folio_id":"%s","mode":"upi","amount":100000}', :'f1')::jsonb);
select t.ok((select total = 407500 and paid = 100000 and balance = 307500 from banquet_list where id = :'e1'), 'totals and balance');
select t.fails(format($q$select issue_invoice(%L)$q$, :'f1'), 'balance due', 'no final bill until paid');
select record_payment(format('{"folio_id":"%s","mode":"cash","amount":307500}', :'f1')::jsonb);
select issue_invoice(:'f1');
select t.ok((select invoice_no like 'HH/%/BQ0001' and customer_name = 'Ravi Sharma' from invoices where folio_id = :'f1'), 'banquet invoice uses BQ and the customer name');
select t.ok((select room = 'Banquet' from export_invoices where id = (select id from invoices where folio_id = :'f1')), 'exports name it Banquet');
select t.fails(format($q$select set_banquet_status(%L, 'cancelled')$q$, :'e1'), 'credit note', 'a billed event cannot just be cancelled');
select t.fails(format($q$select issue_invoice((select folio_id from banquet_events where id = %L), 'A')$q$, :'e2'), 'nothing to invoice', 'banquet bills always use BQ');

-- feature off: no new events, old ones readable
select t.as_user(:'pa');
select admin_set_features(:'hb', 'Basic', '{}');
select t.as_user(:'u2');
select t.fails(format($q$select save_banquet_event('{"hall_id":"%s","event_date":"2026-12-20","slot":"morning","start_time":"10:00","end_time":"15:00","name":"X","customer_name":"Y"}'::jsonb)$q$, :'hall'), 'not in this hotel', 'no new events after switching off');
select t.ok((select count(*) = 2 from banquet_list where hotel_id = :'hb'), 'old events stay readable');
