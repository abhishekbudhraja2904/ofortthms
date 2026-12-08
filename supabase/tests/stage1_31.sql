-- 0032 tests: money on a cancelled banquet event (refund, keep).
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000311', 'owner31@x'), ('00000000-0000-0000-0000-000000000312', 'fd31@x'), ('00000000-0000-0000-0000-000000000313', 'pa31@x');
\set u1 00000000-0000-0000-0000-000000000311
\set u2 00000000-0000-0000-0000-000000000312
\set pa 00000000-0000-0000-0000-000000000313
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Cancel Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"CN",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select t.as_admin();
insert into hotel_members (hotel_id, user_id, role, display_name) values (:'hb', :'u2', 'front_desk', 'Front');
insert into platform_admins values (:'pa') on conflict do nothing;
select t.as_user(:'pa');
select admin_set_features(:'hb', 'Plus', '{banquet}');
select t.as_user(:'u1');
insert into halls (hotel_id, name, capacity) values (:'hb', 'Crystal', 300) returning id as hall \gset
select t.as_user(:'u2');
select save_banquet_event(format('{"hall_id":"%s","event_date":"2027-02-10","slot":"evening","start_time":"19:00","end_time":"23:00","name":"Cancelled party","customer_name":"C Kumar"}', :'hall')::jsonb) as e1 \gset
select folio_id as f1 from banquet_events where id = :'e1' \gset
select add_charge(format('{"folio_id":"%s","category":"food","description":"Plates","amount":100000,"gst_rate":5}', :'f1')::jsonb);
select record_payment(format('{"folio_id":"%s","mode":"upi","amount":30000}', :'f1')::jsonb);
select t.fails(format($q$select keep_banquet_money(%L, 5000, 'x')$q$, :'e1'), 'only a cancelled event', 'only a cancelled event keeps money');
select set_banquet_status(:'e1', 'cancelled');
select t.fails(format($q$select keep_banquet_money(%L, 5000, 'late')$q$, :'e1'), 'NEEDS_APPROVAL', 'front desk cannot keep money when approvals are on');
select t.as_user(:'u1');
select t.fails(format($q$select keep_banquet_money(%L, 99000, 'too much')$q$, :'e1'), 'is held', 'cannot keep more than is held');
select keep_banquet_money(:'e1', 5000, 'late cancellation');
select t.ok((select kept_amount = 5000 from banquet_list where id = :'e1'), 'the kept amount shows on the event');
-- the rest goes back as an ordinary refund on the bill (more than the bill's total is not an issue: the bill is open)
select record_payment(format('{"folio_id":"%s","kind":"refund","mode":"upi","amount":25000}', :'f1')::jsonb);
select t.ok((select paid = 5000 and kept_amount = 5000 from banquet_list where id = :'e1'), 'after the refund only the kept money is left on the bill');
select t.fails(format($q$select keep_banquet_money(%L, 1, 'again')$q$, :'e1'), 'is held', 'nothing more is held');
