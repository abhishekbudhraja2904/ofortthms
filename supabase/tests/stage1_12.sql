-- Stage 1.12 tests: credit notes.
\set QUIET 1
\set VERBOSITY terse

select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000121', 'c1@x'), ('00000000-0000-0000-0000-000000000122', 'c2@x'), ('00000000-0000-0000-0000-000000000123', 'c3@x');
\set u1 00000000-0000-0000-0000-000000000121
\set u2 00000000-0000-0000-0000-000000000122
\set u3 00000000-0000-0000-0000-000000000123
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Credit Test Hotel","checkin":"14:00","checkout":"12:00"},
 "invoice_prefix":"CT",
 "types":[{"name":"Standard","rate":3000}],
 "rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select t.as_admin();
insert into hotel_members values (:'hb', :'u2', 'Desk', 'front_desk'), (:'hb', :'u3', 'Acct', 'accountant');
select t.as_user(:'u1');
select id as tstd from room_types where hotel_id = :'hb' \gset
select id as r1 from rooms where hotel_id = :'hb' and number = '101' \gset
select create_reservation(jsonb_build_object('room_type_id', :'tstd', 'room_id', :'r1', 'guest', jsonb_build_object('name','Credit Guest','phone','9000000001'),
  'check_in', current_date, 'check_out', current_date + 1, 'nightly_rate', 3000)) as rv \gset
select check_in(jsonb_build_object('reservation_id', :'rv')) as st \gset
select id as fo from folios where stay_id = :'st' \gset
select post_room_charges(:'st');
select add_charge(jsonb_build_object('folio_id', :'fo', 'category', 'food', 'description', 'Dinner', 'amount', 1000));
-- room 3000 @5% = 150, dinner 1000 @18% = 180 -> total 4330
select record_payment(jsonb_build_object('folio_id', :'fo', 'mode', 'cash', 'amount', 4330));
select issue_invoice(:'fo');

-- ═══ rules ═══
select t.fails(format($q$select issue_credit_note('{"folio_id":"%s","reason":"  "}')$q$, :'fo'), 'reason is required', 'a reason is required');
select t.fails(format($q$select issue_credit_note('{"folio_id":"%s","reason":"x","items":[{"line":9}]}')$q$, :'fo'), 'no such line', 'a line that is not on the invoice is refused');
select t.fails(format($q$select issue_credit_note('{"folio_id":"%s","reason":"x","items":[{"line":1,"amount":2000}]}')$q$, :'fo'), 'cannot credit more', 'cannot credit more than the line');
select t.fails(format($q$select issue_credit_note('{"folio_id":"%s","reason":"x","items":[{"line":1,"amount":0}]}')$q$, :'fo'), 'more than zero', 'the amount must be more than zero');
select t.fails(format($q$select issue_credit_note('{"folio_id":"%s","reason":"x","items":[{"line":1},{"line":1}]}')$q$, :'fo'), 'twice', 'a line cannot be listed twice');

-- ═══ a partial credit on the dinner line (line 1): 400 of 1000 at 18% = 72 tax ═══
select issue_credit_note(format('{"folio_id":"%s","reason":"Guest was served late","items":[{"line":1,"amount":400}]}', :'fo')::jsonb) as n1 \gset
select t.ok(:'n1' ~ '^CT/\d{4}-\d{2}/CN0001$', 'credit notes have their own numbers (CN0001)');
select t.ok((select taxable = 400 and cgst = 36 and sgst = 36 and total = 472 from credit_notes where note_no = :'n1'), 'tax is worked out per line and split into CGST and SGST');
select t.ok((select reason = 'Guest was served late' from credit_notes where note_no = :'n1'), 'the reason is kept');
select t.fails(format($q$select issue_credit_note('{"folio_id":"%s","reason":"x","items":[{"line":1,"amount":700}]}')$q$, :'fo'), '600.00 left', 'what was credited before is taken off what is left');

-- ═══ refund limit follows the credit ═══
select t.fails(format($q$select record_payment('{"folio_id":"%s","kind":"refund","mode":"cash","amount":473}')$q$, :'fo'), 'refund is more than the bill allows', 'refund cannot be more than the credited total');
select record_payment(format('{"folio_id":"%s","kind":"refund","mode":"cash","amount":472}', :'fo')::jsonb);
select t.ok((select balance = 0 from folio_summary where folio_id = :'fo') is not true, 'the bill itself is untouched by a credit note');

-- ═══ credit everything that is left ═══
select issue_credit_note(format('{"folio_id":"%s","reason":"Booking cancelled by the hotel"}', :'fo')::jsonb) as n2 \gset
select t.ok(:'n2' ~ 'CN0002$', 'the second note is CN0002 (no gaps)');
select t.ok((select taxable = 3000 + 600 and total = 3150 + 708 from credit_notes where note_no = :'n2'), 'full credit takes what is left on every line');
select t.fails(format($q$select issue_credit_note('{"folio_id":"%s","reason":"again"}')$q$, :'fo'), 'nothing left to credit', 'a fully credited invoice has nothing left');

-- ═══ who can do what ═══
select t.as_user(:'u2');
select t.ok((select count(*) from credit_notes) = 2, 'front desk can read credit notes');
select t.fails(format($q$select issue_credit_note('{"folio_id":"%s","reason":"x"}')$q$, :'fo'), 'only the owner or a manager', 'front desk cannot issue a credit note');
select t.as_user(:'u3');
select t.fails(format($q$select issue_credit_note('{"folio_id":"%s","reason":"x"}')$q$, :'fo'), 'only the owner or a manager', 'an accountant cannot issue a credit note');
select t.ok((select count(*) from credit_notes) = 2, 'an accountant can read credit notes');

select t.as_user(:'u1');
select t.fails(format($q$update credit_notes set reason = 'changed' where hotel_id = %L$q$, :'hb'), 'permission denied', 'a credit note cannot be edited');
select t.fails(format($q$delete from credit_notes where hotel_id = %L$q$, :'hb'), 'permission denied', 'a credit note cannot be deleted');
select t.ok((select count(*) from audit_log where hotel_id = :'hb' and entity = 'credit_notes') = 2, 'credit notes are in the audit log');
