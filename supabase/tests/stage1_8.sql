-- Stage 1.8 tests: day close, the freeze, reopen, and the export views.
\set QUIET 1
\set VERBOSITY terse

select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000b1', 'b1@x'), ('00000000-0000-0000-0000-0000000000b2', 'b2@x'), ('00000000-0000-0000-0000-0000000000b3', 'b3@x');
\set u1 00000000-0000-0000-0000-0000000000b1
\set u2 00000000-0000-0000-0000-0000000000b2
\set u3 00000000-0000-0000-0000-0000000000b3
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Close Test Hotel","checkin":"14:00","checkout":"12:00"},
 "invoice_prefix":"CT",
 "types":[{"name":"Standard","rate":3000}],
 "rooms":[{"number":"101","floor":1,"type":"Standard"},{"number":"102","floor":1,"type":"Standard"},{"number":"103","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select id as tstd from room_types where hotel_id = :'hb' \gset
select id as q1 from rooms where hotel_id = :'hb' and number = '101' \gset
select id as q2 from rooms where hotel_id = :'hb' and number = '102' \gset
select id as q3 from rooms where hotel_id = :'hb' and number = '103' \gset

-- a stay: 1 night, food, paid in cash and UPI, invoiced
select create_reservation(format('{"room_type_id":"%s","room_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"Close Guest"}}', :'tstd', :'q1', current_date, current_date + 1)::jsonb) as r1 \gset
select check_in(format('{"reservation_id":"%s"}', :'r1')::jsonb) as s1 \gset
select id as f1 from folios where stay_id = :'s1' \gset
select post_room_charges(:'s1');
select add_charge(format('{"folio_id":"%s","category":"food","description":"Dinner","amount":1000}', :'f1')::jsonb);
-- total = 3000 + 150 + 1000 + 180 = 4330
select record_payment(format('{"folio_id":"%s","mode":"cash","amount":2330}', :'f1')::jsonb);
select record_payment(format('{"folio_id":"%s","mode":"upi","amount":2000}', :'f1')::jsonb);
select issue_invoice(:'f1', 'A');
-- a second stay stays unpaid, to show up in dues
select create_reservation(format('{"room_type_id":"%s","room_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"Owes Guest"}}', :'tstd', :'q2', current_date, current_date + 1)::jsonb) as r2 \gset
select check_in(format('{"reservation_id":"%s"}', :'r2')::jsonb) as s2 \gset
select id as f2 from folios where stay_id = :'s2' \gset
select post_room_charges(:'s2');

-- ═══ the day's figures ═══
select day_summary(:'hb', current_date) as ds \gset
select t.ok((:'ds'::jsonb->>'net')::numeric = 4330, 'day summary: money collected');
select t.ok((select (e->>'amount')::numeric from jsonb_array_elements(:'ds'::jsonb->'by_mode') e where e->>'mode' = 'cash') = 2330, 'day summary: cash by mode');
select t.ok((:'ds'::jsonb->'invoices'->>'count')::int = 1 and (:'ds'::jsonb->'invoices'->>'total')::numeric = 4330, 'day summary: the invoice');
select t.ok((:'ds'::jsonb->>'sales_taxable')::numeric = 3000 + 1000 + 3000, 'day summary: sales before tax (both room tariffs and the dinner)');

-- ═══ closing ═══
select t.fails($q$select close_day('{"business_date":"2999-01-01","counted_cash":0}')$q$, 'not started', 'a future day cannot be closed');
select t.fails(format($q$select close_day('{"business_date":"%s"}')$q$, current_date), 'counted_cash is required', 'cash counted must be given');
select t.fails(format($q$select close_day('{"business_date":"%s","counted_cash":-5}')$q$, current_date), '0 or more', 'cash counted cannot be negative');
select close_day(format('{"business_date":"%s","counted_cash":2300,"note":"Short by 30"}', current_date)::jsonb) as cd \gset
select t.ok((:'cd'::jsonb->'summary'->>'expected_cash')::numeric = 2330, 'expected cash is the cash received');
select t.ok((:'cd'::jsonb->'summary'->>'difference')::numeric = -30, 'the difference is counted minus expected');
select t.ok((:'cd'::jsonb->'summary'->>'dues_at_close')::numeric = 3150, 'unpaid bills of guests in house are kept');
select t.ok((select count(*) from day_closes where hotel_id = :'hb') = 1, 'the close is stored');
select t.fails(format($q$select close_day('{"business_date":"%s","counted_cash":0}')$q$, current_date), 'already closed', 'a day cannot be closed twice');
update day_closes set summary = '{}' where hotel_id = :'hb';
delete from day_closes where hotel_id = :'hb';
select t.ok((select count(*) from day_closes where hotel_id = :'hb' and summary <> '{}') = 1, 'a close cannot be edited or deleted by the app');
select t.ok((select count(*) from audit_log where hotel_id = :'hb' and action = 'close_day') = 1, 'closing is in the audit log');

-- ═══ the freeze ═══
select t.fails(format($q$select record_payment('{"folio_id":"%s","mode":"cash","amount":10}')$q$, :'f2'), 'already closed', 'no new payment on a closed day');
select t.fails(format($q$select add_charge('{"folio_id":"%s","category":"food","description":"Late tea","amount":50}')$q$, :'f2'), 'already closed', 'no new extra charge on a closed day');
select t.fails(format($q$select record_payment('{"folio_id":"%s","mode":"cash","amount":10,"at":"%s"}')$q$, :'f2', now()), 'already closed', 'a payment sent late with a closed day''s time is refused');
select t.ok(post_room_charges(:'s2') is not null, 'the room tariff can still be read and posted after the close');
select t.ok((select count(*) from payments where folio_id = :'f2') = 0, 'refused calls changed nothing');

-- an offline payment dated a closed earlier day is refused when it is sent
select close_day(format('{"business_date":"%s","counted_cash":0}', current_date - 1)::jsonb);
select t.fails(format($q$select record_payment('{"folio_id":"%s","mode":"cash","amount":10,"at":"%s"}')$q$, :'f2', now() - interval '1 day'), 'already closed', 'a late payment dated a closed past day is refused');

-- ═══ who can close and reopen ═══
select t.as_admin();
insert into hotel_members values (:'hb', :'u2', 'Hasan', 'housekeeping'), (:'hb', :'u3', 'Mgr', 'manager');
select t.as_user(:'u2');
select t.fails(format($q$select close_day('{"business_date":"%s","counted_cash":0}')$q$, current_date - 2), 'not allowed', 'housekeeping cannot close a day');
select t.as_user(:'u3');
select t.fails(format($q$select reopen_day(%L, 'oops')$q$, current_date), 'only the owner', 'a manager cannot reopen a day');
select t.as_user(:'u1');
select t.fails(format($q$select reopen_day(%L, '')$q$, current_date), 'reason is required', 'reopening needs a reason');
select t.fails(format($q$select reopen_day(%L, 'x')$q$, current_date - 5), 'not closed', 'only a closed day can be reopened');
select reopen_day(current_date, 'Closed by mistake before the last guest paid');
select t.ok((select count(*) from day_closes where hotel_id = :'hb' and business_date = current_date) = 0, 'reopen removes the close');
select t.ok((select details->>'reason' from audit_log where hotel_id = :'hb' and action = 'reopen_day') = 'Closed by mistake before the last guest paid', 'the reason is in the audit log');
select t.ok(record_payment(format('{"folio_id":"%s","mode":"cash","amount":3150}', :'f2')::jsonb) is not null, 'payments work again after a reopen');

-- ═══ export views ═══
select t.ok((select count(*) from export_payments where hotel_id = :'hb') = 3, 'export: all payments');
select t.ok((select room = '101' and guest = 'Close Guest' and mode = 'cash' and amount = 2330 and kind = 'payment' from export_payments where hotel_id = :'hb' and mode = 'cash' and room = '101'), 'export: payment row has room, guest, mode, amount');
select t.ok((select count(*) from export_invoices where hotel_id = :'hb') = 1 and (select invoice_no ~ '^CT/' and total = 4330 and room = '101' from export_invoices where hotel_id = :'hb'), 'export: the invoice with its room');
select t.ok((select count(*) from export_charges where hotel_id = :'hb' and category = 'food' and not voided and tax = 180) = 1, 'export: charge row with its tax');
select t.as_user(:'u2');
select t.ok((select count(*) from export_payments) = 0, 'housekeeping sees no export rows');
