-- Stage 1.4 tests: bill, payments, invoice, check-out, changing the check-out date.
\set QUIET 1
\set VERBOSITY terse

select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000f1', 'f1@x'), ('00000000-0000-0000-0000-0000000000f2', 'f2@x'), ('00000000-0000-0000-0000-0000000000f3', 'f3@x');
\set u1 00000000-0000-0000-0000-0000000000f1
\set u2 00000000-0000-0000-0000-0000000000f2
\set u3 00000000-0000-0000-0000-0000000000f3
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Bill Test Hotel","checkin":"14:00","checkout":"12:00"},
 "invoice_prefix":"BT",
 "types":[{"name":"Standard","rate":3000}],
 "rooms":[{"number":"101","floor":1,"type":"Standard"},{"number":"102","floor":1,"type":"Standard"},{"number":"103","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select id as tstd from room_types where hotel_id = :'hb' \gset
select id as q1 from rooms where hotel_id = :'hb' and number = '101' \gset
select id as q2 from rooms where hotel_id = :'hb' and number = '102' \gset
select id as q3 from rooms where hotel_id = :'hb' and number = '103' \gset

select create_reservation(format('{"room_type_id":"%s","room_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"Meera P"}}',
  :'tstd', :'q1', current_date, current_date + 2)::jsonb) as r1 \gset
select check_in(format('{"reservation_id":"%s"}', :'r1')::jsonb) as s1 \gset
select id as f1 from folios where stay_id = :'s1' \gset

-- ═══ room tariff ═══
select post_room_charges(:'s1');
select post_room_charges(:'s1');
select t.ok((select count(*) from folio_charges where folio_id = :'f1' and category = 'room') = 1, 'room tariff is posted once');
select t.ok((select taxable from folio_summary where folio_id = :'f1') = 6000, 'room tariff is 2 nights x 3000');
select t.ok((select tax from folio_summary where folio_id = :'f1') = 300, 'room GST is 5% up to the slab threshold');

-- ═══ extra charges ═══
select add_charge(format('{"folio_id":"%s","category":"food","description":"Dinner","amount":1000,"client_ref":"ch-1"}', :'f1')::jsonb) as c1 \gset
select t.ok(add_charge(format('{"folio_id":"%s","category":"food","description":"Dinner","amount":1000,"client_ref":"ch-1"}', :'f1')::jsonb) = :'c1', 'adding the same charge twice returns the same row');
select t.ok((select gst_rate from folio_charges where id = :'c1') = 18, 'charge GST defaults to the other-services rate');
select t.ok((select total from folio_summary where folio_id = :'f1') = 6000 + 300 + 1000 + 180, 'bill total adds the charge and its tax');
select t.fails(format($q$select add_charge('{"folio_id":"%s","category":"room","description":"Sneaky","amount":10}')$q$, :'f1'), 'posted by the system', 'room tariff cannot be added by hand');
select t.fails(format($q$select add_charge('{"folio_id":"%s","description":"Free","amount":0}')$q$, :'f1'), 'more than zero', 'zero charge is refused');
select t.fails(format($q$select add_charge('{"folio_id":"%s","description":" ","amount":5}')$q$, :'f1'), 'description is required', 'charge needs a description');

-- void with a reason, never a delete
select t.fails(format($q$select void_charge(%L, '')$q$, :'c1'), 'reason is required', 'void needs a reason');
select add_charge(format('{"folio_id":"%s","category":"laundry","description":"Laundry","amount":200,"gst_rate":5}', :'f1')::jsonb) as c2 \gset
select void_charge(:'c2', 'Entered by mistake');
select t.ok((select voided_at is not null and void_reason = 'Entered by mistake' from folio_charges where id = :'c2'), 'void keeps the row and the reason');
select t.ok((select total from folio_summary where folio_id = :'f1') = 6000 + 300 + 1000 + 180, 'voided charge is left out of the total');
select t.fails(format($q$select void_charge(%L, 'again')$q$, :'c2'), 'already voided', 'cannot void twice');

-- ═══ payments ═══
select t.fails(format($q$select check_out(%L)$q$, :'s1'), 'settle and invoice', 'cannot check out with an open bill');
select t.fails(format($q$select issue_invoice(%L)$q$, :'f1'), 'balance due', 'cannot invoice an unpaid bill');
select record_payment(format('{"folio_id":"%s","mode":"upi","amount":5000,"reference":"UPI123","client_ref":"pay-1"}', :'f1')::jsonb) as p1 \gset
select t.ok(record_payment(format('{"folio_id":"%s","mode":"upi","amount":5000,"client_ref":"pay-1"}', :'f1')::jsonb) = :'p1', 'recording the same payment twice returns the same row');
select t.ok((select paid from folio_summary where folio_id = :'f1') = 5000, 'paid is the sum of payments');
select t.ok((select balance from folio_summary where folio_id = :'f1') = 7480 - 5000, 'balance is total minus paid');
select t.fails(format($q$select record_payment('{"folio_id":"%s","mode":"cash","amount":-5}')$q$, :'f1'), 'more than zero', 'negative payment is refused');
select t.fails(format($q$select record_payment('{"folio_id":"%s","mode":"bitcoin","amount":5}')$q$, :'f1'), 'check constraint', 'unknown payment mode is refused');
select t.fails(format($q$select record_payment('{"folio_id":"%s","kind":"refund","mode":"cash","amount":9999}')$q$, :'f1'), 'refund is more', 'refund above what was paid is refused');
select record_payment(format('{"folio_id":"%s","mode":"cash","amount":2480}', :'f1')::jsonb);

-- ═══ invoice and check-out ═══
select issue_invoice(:'f1', 'A', '07ABCDE1234F1Z5') as i1 \gset
select t.ok((select invoice_no from invoices where id = :'i1') ~ '^BT/\d{4}-\d{2}/A0001$', 'invoice number has prefix, financial year and series');
select t.ok((select total = 7480 and cgst + sgst = 480 and taxable = 7000 from invoices where id = :'i1'), 'invoice totals match the bill');
select t.ok((select status from folio_summary where folio_id = :'f1') = 'closed', 'invoicing closes the bill');
select t.fails(format($q$select add_charge('{"folio_id":"%s","description":"Late","amount":10}')$q$, :'f1'), 'already invoiced', 'no new charges after the invoice');
select t.fails(format($q$select void_charge(%L, 'late fix')$q$, :'c1'), 'already invoiced', 'no voids after the invoice');
select t.fails(format($q$select record_payment('{"folio_id":"%s","mode":"cash","amount":10}')$q$, :'f1'), 'already invoiced', 'no new payments after the invoice');
select t.fails(format($q$select change_stay_checkout(%L, current_date + 3)$q$, :'s1'), 'already invoiced', 'cannot change dates after the invoice');
-- keys of the stay end with it
select register_card(format('{"stay_id":"%s","client_ref":"k-1","card_id":"0000AAAA","dai":1}', :'s1')::jsonb) as kc \gset
select check_out(:'s1');
select t.ok((select status from stays where id = :'s1') = 'checked_out', 'stay is checked out');
select t.ok((select status from reservations where id = :'r1') = 'checked_out', 'booking is checked out');
select t.ok((select hk_status from rooms where id = :'q1') = 'dirty', 'room becomes dirty');
select t.ok((select count(*) from housekeeping_tasks where room_id = :'q1') = 1, 'housekeeping gets a task');
select t.ok((select status from key_cards where id = :'kc') = 'expired', 'keys are marked ended in our records');
select t.ok((select lock_enforcement from key_cards where id = :'kc') = 'unconfirmed', 'ended keys stay unconfirmed at the lock');
select t.fails(format($q$select check_out(%L)$q$, :'s1'), 'already checked out', 'cannot check out twice');
select t.ok((select status from room_board where room_id = :'q1') = 'cleaning', 'board shows the room as cleaning');

-- refund after the invoice: only what is above the invoice total
select t.fails(format($q$select record_payment('{"folio_id":"%s","kind":"refund","mode":"cash","amount":1}')$q$, :'f1'), 'refund is more', 'no refund below the invoice total');

-- ═══ change of check-out date ═══
select create_reservation(format('{"room_type_id":"%s","room_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"Ext Guest"}}',
  :'tstd', :'q2', current_date, current_date + 1)::jsonb) as r2 \gset
select create_reservation(format('{"room_type_id":"%s","room_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"Next Guest"}}',
  :'tstd', :'q2', current_date + 3, current_date + 4)::jsonb) as r2next \gset
select check_in(format('{"reservation_id":"%s"}', :'r2')::jsonb) as s2 \gset
select id as f2 from folios where stay_id = :'s2' \gset
select post_room_charges(:'s2');
select t.ok((select taxable from folio_summary where folio_id = :'f2') = 3000, 'one night is billed at first');
select change_stay_checkout(:'s2', (current_date + 3));
select t.ok((select check_out from reservations where id = :'r2') = current_date + 3, 'booking check-out moves');
select t.ok((select expected_out_at from stays where id = :'s2') = ((current_date + 3 + time '12:00')::timestamp at time zone 'Asia/Kolkata'), 'stay ends at the check-out hour on the new day');
select t.ok((select taxable from folio_summary where folio_id = :'f2') = 9000, 'room charge is voided and posted again for 3 nights');
select t.ok((select count(*) from folio_charges where folio_id = :'f2' and category = 'room' and voided_at is not null) = 1, 'the old room charge is kept as a void');
select t.fails(format($q$select change_stay_checkout(%L, current_date + 4)$q$, :'s2'), 'exclusion', 'cannot extend into another booking');
select t.fails(format($q$select change_stay_checkout(%L, current_date)$q$, :'s2'), 'after check-in', 'check-out must be after check-in');
select change_stay_checkout(:'s2', current_date + 1);
select t.ok((select taxable from folio_summary where folio_id = :'f2') = 3000, 'shortening the stay brings the bill back to one night');
-- an extension gives a stay that was past its end time a working key again
select t.ok((select expected_out_at from stays where id = :'s2') > now(), 'the stay ends in the future again');

-- ═══ access ═══
select t.as_admin();
insert into hotel_members values (:'hb', :'u2', 'Hasan', 'housekeeping'), (:'hb', :'u3', 'Acct', 'accountant');
select t.as_user(:'u2');
select t.ok((select count(*) from folio_summary) = 0, 'housekeeping sees no bills');
select t.fails(format($q$select add_charge('{"folio_id":"%s","description":"X","amount":10}')$q$, :'f2'), 'bill not found|row-level security', 'housekeeping cannot add a charge');
select t.fails(format($q$select check_out(%L)$q$, :'s2'), 'not found|row-level security|already', 'housekeeping cannot check out');
select t.as_user(:'u3');
select t.ok((select count(*) from folio_summary) = 2, 'accountant can read the bills');
select t.fails(format($q$select record_payment('{"folio_id":"%s","mode":"cash","amount":10}')$q$, :'f2'), 'row-level security', 'accountant cannot take a payment');
select t.fails(format($q$select add_charge('{"folio_id":"%s","description":"X","amount":10}')$q$, :'f2'), 'row-level security', 'accountant cannot add a charge');
select t.as_admin();
select t.ok((select status from stays where id = :'s2') = 'in_house', 'refused calls changed nothing');
