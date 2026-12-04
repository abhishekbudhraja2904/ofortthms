-- Stage 1.20 tests: approvals, cash handover, owner feed.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000201', 'owner20@x'), ('00000000-0000-0000-0000-000000000202', 'mgr20@x'),
  ('00000000-0000-0000-0000-000000000203', 'desk20@x');
\set u1 00000000-0000-0000-0000-000000000201
\set u2 00000000-0000-0000-0000-000000000202
\set u3 00000000-0000-0000-0000-000000000203
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Guard Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"GD",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select add_hotel_member('mgr20@x', 'Manager', 'manager');
select add_hotel_member('desk20@x', 'Desk', 'front_desk');
select t.as_admin();
select id as h from hotels where name = 'Guard Hotel' \gset
select id as rm, room_type_id as rt from rooms where hotel_id = :'h' limit 1 \gset
insert into guests (hotel_id, name, phone) values (:'h', 'G', '9800000000') returning id as g \gset
insert into reservations (hotel_id, guest_id, room_type_id, room_id, check_in, check_out, nightly_rate, source)
  values (:'h', :'g', :'rt', :'rm', current_date + 40, current_date + 42, 2000, 'walk_in') returning id as r \gset
insert into stays (hotel_id, reservation_id, room_id, expected_out_at) values (:'h', :'r', :'rm', now() + interval '2 days') returning id as s \gset
select id as f from folios where stay_id = :'s' \gset
insert into folio_charges (hotel_id, folio_id, category, description, amount, gst_rate) values (:'h', :'f', 'food', 'Dinner', 500, 5) returning id as c1 \gset
insert into folio_charges (hotel_id, folio_id, category, description, amount, gst_rate) values (:'h', :'f', 'laundry', 'Laundry', 200, 5) returning id as c2 \gset
insert into folio_charges (hotel_id, folio_id, category, description, amount, gst_rate) values (:'h', :'f', 'minibar', 'Minibar', 100, 5) returning id as c3 \gset

-- ═══ voiding a charge ═══
select t.as_user(:'u2');
select t.fails(format($q$select void_charge(%L, 'guest complained')$q$, :'c1'), 'NEEDS_APPROVAL', 'a manager cannot void a charge on their own');
select request_approval('void_charge', jsonb_build_object('charge_id', :'c1', 'reason', 'guest complained'), 'Void Dinner 500') as q1 \gset
select t.ok((select jsonb_array_length(list_approvals()) = 1 and list_approvals()->0->>'status' = 'pending'), 'the manager sees the pending request');
select t.fails(format($q$select decide_approval(%L, true)$q$, :'q1'), 'only the owner', 'a manager cannot approve');
select t.as_user(:'u3');
select t.ok(jsonb_array_length(list_approvals()) = 0, 'other staff do not see the manager''s request');
select t.fails(format($q$select void_charge(%L, 'x')$q$, :'c1'), 'NEEDS_APPROVAL', 'front desk cannot void either');
select t.as_user(:'u1');
select t.ok(jsonb_array_length(list_approvals()) = 1, 'the owner sees the request');
select t.ok(decide_approval(:'q1', true) = 'approved', 'the owner approves');
select t.as_admin();
select t.ok((select voided_at is not null from folio_charges where id = :'c1'), 'approving carried out the void');
select t.ok((select void_reason = 'guest complained' from folio_charges where id = :'c1'), 'with the reason given');
select t.as_user(:'u1');
select t.fails(format($q$select decide_approval(%L, true)$q$, :'q1'), 'already decided', 'a request cannot be decided twice');
select t.ok(t.rows(format($q$update folio_charges set voided_at = now(), void_reason = 'owner' where id = %L$q$, :'c2')) = 1, 'the owner can void directly');

-- ═══ rejecting ═══
select t.as_user(:'u2');
select request_approval('void_charge', jsonb_build_object('charge_id', :'c3', 'reason', 'x'), 'Void Minibar 100') as q2 \gset
select t.as_user(:'u1');
select t.ok(decide_approval(:'q2', false, 'not allowed') = 'rejected', 'the owner rejects');
select t.as_admin();
select t.ok((select voided_at is null from folio_charges where id = :'c3'), 'a rejected request changes nothing');

-- ═══ refunds ═══
select t.as_user(:'u3');
select record_payment(format('{"folio_id":"%s","mode":"cash","amount":1000}', :'f')::jsonb) as p1 \gset
select t.fails(format($q$select record_payment('{"folio_id":"%s","kind":"refund","mode":"cash","amount":100}'::jsonb)$q$, :'f'), 'NEEDS_APPROVAL', 'front desk cannot give a refund on their own');
select request_approval('refund', format('{"folio_id":"%s","mode":"cash","amount":100}', :'f')::jsonb, 'Refund 100 cash') as q3 \gset
select t.as_user(:'u1');
select t.ok(decide_approval(:'q3', true) = 'approved', 'the owner approves a refund');
select t.as_admin();
select t.ok((select count(*) = 1 from payments where folio_id = :'f' and kind = 'refund' and amount = 100), 'the refund was recorded');

-- ═══ switching it off ═══
select t.as_user(:'u1');
select t.ok(t.rows(format($q$update hotels set approvals_required = false where id = %L$q$, :'h')) = 1, 'the owner switches approvals off');
select t.as_user(:'u2');
select t.ok(t.rows(format($q$update folio_charges set voided_at = now(), void_reason = 'ok' where id = %L$q$, :'c3')) = 1, 'with approvals off, a manager can void');
select t.as_user(:'u1');
update hotels set approvals_required = true where id = :'h';

-- ═══ cash handover ═══
select t.as_user(:'u3');
select t.ok((select (cash_expected()->>'expected')::numeric = 900), 'expected cash = 1000 taken less 100 refunded');
select t.ok((record_cash_handover(850, 'short')->>'difference')::numeric = -50, 'counting 850 shows 50 short');
select t.ok((cash_expected()->>'expected')::numeric = 0, 'after a handover the next one starts from zero');
select t.fails($q$select record_cash_handover(-5)$q$, 'zero or more', 'a negative count is refused');
select t.as_user(:'u2');
select t.ok(jsonb_array_length(list_cash_handovers()) = 0, 'a manager does not see the desk''s handovers');
select t.as_user(:'u1');
select t.ok(jsonb_array_length(list_cash_handovers()) = 1, 'the owner sees them');

-- ═══ the owner's feed ═══
select t.ok((owner_today()->>'pending_approvals')::int = 0, 'no pending requests now');
select t.ok(jsonb_array_length(owner_today()->'flags') >= 4, 'voids, the refund and the cash shortage are listed');
select t.ok((select bool_or(f->>'kind' = 'cash_difference') from jsonb_array_elements(owner_today()->'flags') f), 'the cash shortage is flagged');
select t.ok((owner_today()->'money'->>'cash')::numeric = 900, 'cash collected today is 900');
select t.as_user(:'u2');
select t.fails($q$select owner_today()$q$, 'only the owner', 'a manager cannot open the owner feed');
