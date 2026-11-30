-- Stage 1.1 tests. Run by run.sh after the migrations. Any failure stops the run.
\set QUIET 1
\set VERBOSITY terse
set client_min_messages = notice;

create schema t;
grant usage on schema t to authenticated;
create function t.ok(c boolean, label text) returns void language plpgsql as $$
begin if c is not true then raise exception 'FAIL: %', label; end if; raise notice 'ok   %', label; end $$;
create function t.as_user(u uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u::text, false); execute 'set role authenticated'; end $$;
create function t.as_admin() returns void language plpgsql as $$
begin execute 'reset role'; perform set_config('request.jwt.claim.sub', '', false); end $$;
-- statement must fail, with a message matching the pattern
create function t.fails(q text, pat text, label text) returns void language plpgsql as $$
declare failed boolean := false;
begin
  begin execute q; exception when others then
    failed := true;
    if sqlerrm !~* pat then raise exception 'FAIL: % (wrong error: %)', label, sqlerrm; end if;
  end;
  if not failed then raise exception 'FAIL: % (it succeeded)', label; end if;
  raise notice 'ok   % (refused)', label;
end $$;
-- how many rows a write touched (row security hides rows silently)
create function t.rows(q text) returns int language plpgsql as $$
declare n int; begin execute q; get diagnostics n = row_count; return n; end $$;
-- a whole stay from booking to invoice, as whoever is signed in
create function t.full_stay(h uuid, room text, series text, nights int default 2) returns text language plpgsql as $$
declare g uuid; rt uuid; rm uuid; r uuid; s uuid; f uuid; inv uuid; tot numeric; no text;
begin
  select id, room_type_id into rm, rt from rooms where hotel_id = h and number = room;
  insert into guests (hotel_id, name, phone) values (h, 'Guest ' || room, '9800000000') returning id into g;
  insert into reservations (hotel_id, guest_id, room_type_id, room_id, check_in, check_out, nightly_rate, source)
    values (h, g, rt, rm, current_date + 30, current_date + 30 + nights, 3000, 'walk_in') returning id into r;
  insert into stays (hotel_id, reservation_id, room_id, expected_out_at)
    values (h, r, rm, now() + make_interval(days => nights)) returning id into s;
  select id into f from folios where stay_id = s;
  perform post_room_charges(s);
  select coalesce(sum(amount + round(amount * gst_rate / 100, 2)), 0) into tot from folio_charges where folio_id = f;
  insert into payments (hotel_id, folio_id, mode, amount) values (h, f, 'upi', tot);
  inv := issue_invoice(f, series);
  select invoice_no into no from invoices where id = inv;
  return no;
end $$;

\set a  00000000-0000-0000-0000-00000000000a
\set b  00000000-0000-0000-0000-00000000000b
\set fd 00000000-0000-0000-0000-0000000000fd
\set hk 00000000-0000-0000-0000-0000000000a1
\set pa 00000000-0000-0000-0000-0000000000f0
insert into auth.users (id, email) values (:'a','a@x'),(:'b','b@x'),(:'fd','fd@x'),(:'hk','hk@x'),(:'pa','pa@x');

-- ═══ 1. first-login setup builds the hotel ═══
select t.as_user(:'a');
select create_hotel_from_setup($j$
{"owner_name":"Asha","language":"en","invoice_prefix":"INV",
 "hotel":{"name":"Hotel Deodar Inn","city":"Test","gstin":"07ABCDE1234F1Z5","checkin":"14:00","checkout":"12:00"},
 "types":[{"name":"Standard","rate":2500},{"name":"Suite","rate":9000}],
 "rooms":[{"number":"101","floor":1,"type":"Standard"},{"number":"102","floor":1,"type":"Standard"},
          {"number":"103","floor":1,"type":"Standard"},{"number":"104","floor":1,"type":"Suite"},
          {"number":"201","floor":2,"type":"Standard"},{"number":"202","floor":2,"type":"Standard"},
          {"number":"203","floor":2,"type":"Standard"},{"number":"204","floor":2,"type":"Suite"}],
 "areas":["Lift","Gym","Main entrance"],"guest_areas":["Lift","Main entrance"],
 "groups":[{"name":"Housekeeping","floors":[1,2],"areas":["Lift"]},{"name":"Security","floors":[],"areas":["Main entrance","Gym"]}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as h \gset
select t.ok((select count(*) from rooms) = 8, 'setup made 8 rooms');
select t.ok((select count(*) from room_types) = 2, 'setup made 2 room types');
select t.ok((select count(*) from lock_areas) = 3, 'setup made 3 locked common areas');
select t.ok((select count(*) from guest_area_access) = 2, 'guest cards open 2 common areas');
select t.ok((select count(*) from card_group_access) = 5, 'card groups have 5 access rows');
select t.ok((select role from hotel_members where user_id = :'a') = 'owner', 'creator is owner');
select t.ok((select setup_done from hotels) , 'setup flagged done');
select t.fails($q$select create_hotel_from_setup('{"hotel":{"name":" "},"types":[],"rooms":[]}'::jsonb)$q$, 'name is required', 'empty setup is refused');
select t.fails($q$select create_hotel_from_setup('{"hotel":{"name":"X"},"types":[{"name":"S","rate":1}],"rooms":[{"number":"1","floor":1,"type":"Nope"}]}'::jsonb)$q$, 'unknown type', 'room with unknown type is refused');
select t.ok((select count(*) from hotels) = 1, 'failed setups left nothing behind');

-- ═══ 2. hotels are walled off from each other ═══
select t.as_user(:'b');
select create_hotel_from_setup('{"hotel":{"name":"Other Hotel"},"types":[{"name":"S","rate":1000}],"rooms":[{"number":"1","floor":1,"type":"S"}]}'::jsonb) as h2 \gset
select t.ok((select count(*) from hotels) = 1 and (select name from hotels) = 'Other Hotel', 'user B sees only their own hotel');
select t.ok((select count(*) from rooms where hotel_id = :'h') = 0, 'user B cannot see hotel A rooms');
select t.fails(format($q$insert into hotel_members values (%L,%L,'Sneaky','owner')$q$, :'h', :'b'), 'row-level security', 'outsider cannot join a hotel');
select t.fails($q$select next_invoice_number('$q$ || :'h' || $q$','A','2026-27')$q$, 'not allowed', 'outsider cannot take invoice numbers');

-- ═══ 3. team and roles ═══
select t.as_user(:'a');
insert into hotel_members values (:'h', :'fd', 'Aman', 'front_desk'), (:'h', :'hk', 'Sunita', 'housekeeping');
select t.ok((select count(*) from hotel_members) = 3, 'owner added front desk and housekeeping');
select t.as_user(:'fd');
select t.fails(format($q$insert into hotel_members values (%L,%L,'X','owner')$q$, :'h', :'fd'), 'row-level security', 'front desk cannot make owners');
select t.ok(t.rows(format($q$update hotels set name = 'Renamed' where id = %L$q$, :'h')) = 0, 'front desk cannot edit hotel settings');
select t.as_user(:'a');
select t.ok(t.rows(format($q$update hotels set name = 'Hotel Deodar Inn' where id = %L$q$, :'h')) = 1, 'owner can edit hotel settings');

-- ═══ 4. bookings cannot clash ═══
select t.as_admin();
select id as r101 from rooms where hotel_id = :'h' and number = '101' \gset
select id as r102 from rooms where hotel_id = :'h' and number = '102' \gset
select id as rtstd from room_types where hotel_id = :'h' and name = 'Standard' \gset
select id as rb from rooms where hotel_id = :'h2' limit 1 \gset
select t.as_user(:'fd');
insert into guests (hotel_id, name, phone, id_type, id_number) values (:'h', 'N. Iyer', '9811111111', 'aadhaar', 'XXXX 1234') returning id as g1 \gset
insert into reservations (hotel_id, guest_id, room_type_id, room_id, check_in, check_out, nightly_rate, client_ref)
  values (:'h', :'g1', :'rtstd', :'r101', current_date, current_date + 2, 3000, 'dev1-res-1') returning id as res1 \gset
select t.fails(format($q$insert into reservations (hotel_id, guest_id, room_type_id, room_id, check_in, check_out, nightly_rate)
  values (%L,%L,%L,%L, current_date + 1, current_date + 3, 3000)$q$, :'h', :'g1', :'rtstd', :'r101'), 'exclusion', 'overlapping booking is refused');
select t.ok(t.rows(format($q$insert into reservations (hotel_id, guest_id, room_type_id, room_id, check_in, check_out, nightly_rate)
  values (%L,%L,%L,%L, current_date + 2, current_date + 4, 3000)$q$, :'h', :'g1', :'rtstd', :'r101')) = 1, 'booking from check-out day is allowed');
select t.fails(format($q$insert into reservations (hotel_id, guest_id, room_type_id, room_id, check_in, check_out, nightly_rate, client_ref)
  values (%L,%L,%L,%L, current_date + 9, current_date + 10, 3000, 'dev1-res-1')$q$, :'h', :'g1', :'rtstd', :'r102'), 'duplicate key', 'repeating the same device reference is refused');
select t.fails(format($q$insert into reservations (hotel_id, guest_id, room_type_id, room_id, check_in, check_out, nightly_rate)
  values (%L,%L,%L,%L, current_date, current_date + 1, 3000)$q$, :'h', :'g1', :'rtstd', :'rb'), 'foreign key', 'cannot book a room of another hotel');
select t.fails(format($q$insert into reservations (hotel_id, guest_id, room_type_id, check_in, check_out, nightly_rate)
  values (%L,%L,%L, current_date + 2, current_date + 2, 3000)$q$, :'h', :'g1', :'rtstd'), 'check constraint', 'check-out must be after check-in');

-- ═══ 5. check-in, board, key cards ═══
select t.ok((select status from room_board where number = '101') = 'arriving', 'board: 101 is arriving today');
insert into stays (hotel_id, reservation_id, room_id, expected_out_at) values (:'h', :'res1', :'r101', now() + interval '2 days') returning id as st1 \gset
select t.ok((select status from reservations where id = :'res1') = 'checked_in', 'check-in updates the booking');
select t.ok((select count(*) from folios where stay_id = :'st1') = 1, 'check-in opens a bill');
select t.ok((select status from room_board where number = '101') = 'in_house' and (select guest_name from room_board where number = '101') = 'N. Iyer', 'board: 101 in house with guest name');
select t.fails(format($q$insert into stays (hotel_id, reservation_id, room_id, expected_out_at) values (%L,%L,%L, now())$q$, :'h', :'res1', :'r101'), 'not booked', 'same booking cannot be checked in twice');
select t.ok(t.rows(format($q$update rooms set out_of_order = true where id = %L$q$, :'r102')) = 1, 'front desk can mark a room out of order');
insert into reservations (hotel_id, guest_id, room_type_id, room_id, check_in, check_out, nightly_rate)
  values (:'h', :'g1', :'rtstd', :'r102', current_date, current_date + 1, 3000) returning id as res2 \gset
select t.fails(format($q$insert into stays (hotel_id, reservation_id, room_id, expected_out_at) values (%L,%L,%L, now())$q$, :'h', :'res2', :'r102'), 'out of order', 'cannot check in to an out-of-order room');
select t.ok(t.rows(format($q$update rooms set out_of_order = false where id = %L$q$, :'r102')) = 1, 'room back in service');

insert into key_cards (hotel_id, client_ref, card_type, room_id, stay_id, holder, valid_from, valid_until, issued_by)
  values (:'h', 'dev1-card-1', 'guest', :'r101', :'st1', 'N. Iyer', now(), now() + interval '2 days', :'fd') returning id as kc1 \gset
select t.ok((select lock_enforcement from key_cards where id = :'kc1') = 'unconfirmed', 'new card starts as lock enforcement unconfirmed');
select t.fails(format($q$insert into key_cards (hotel_id, client_ref, card_type, room_id, holder, valid_from, valid_until)
  values (%L,'dev1-card-1','guest',%L,'x', now(), now() + interval '1 day')$q$, :'h', :'r101'), 'duplicate key', 'same card reference twice is refused');
select t.fails(format($q$insert into key_cards (hotel_id, client_ref, card_type, holder, valid_from, valid_until)
  values (%L,'dev1-card-2','guest','x', now(), now() + interval '1 day')$q$, :'h'), 'check constraint', 'guest card needs a room');
select t.fails(format($q$insert into key_cards (hotel_id, client_ref, card_type, room_id, holder, valid_from, valid_until)
  values (%L,'dev1-card-3','guest',%L,'x', now(), now() - interval '1 day')$q$, :'h', :'r101'), 'check constraint', 'card cannot end before it starts');
-- lost card: cancel old, issue replacement
update key_cards set status = 'cancelled', cancelled_at = now(), cancelled_by = :'fd', cancel_reason = 'Guest lost the card' where id = :'kc1';
insert into key_cards (hotel_id, client_ref, card_type, room_id, stay_id, holder, valid_from, valid_until, issued_by)
  values (:'h', 'dev1-card-4', 'guest', :'r101', :'st1', 'N. Iyer', now(), now() + interval '2 days', :'fd') returning id as kc2 \gset
select t.ok((select lock_enforcement from key_cards where id = :'kc1') = 'unconfirmed', 'cancelled card is still flagged unconfirmed at the lock');

-- ═══ 6. billing and GST invoice ═══
select t.ok(room_gst_rate(:'h', 3000) = 5 and room_gst_rate(:'h', 9000) = 18, 'room GST follows the hotel slab setting');
select post_room_charges(:'st1');
select post_room_charges(:'st1');
select t.ok((select count(*) from folio_charges where category = 'room') = 1, 'room tariff posted only once');
select id as f1 from folios where stay_id = :'st1' \gset
insert into folio_charges (hotel_id, folio_id, category, description, amount, gst_rate) values (:'h', :'f1', 'food', 'Dinner', 1000, 18);
insert into payments (hotel_id, folio_id, mode, amount) values (:'h', :'f1', 'upi', 1000);
select t.fails(format($q$select issue_invoice(%L)$q$, :'f1'), 'balance due: 6480', 'invoice refused while a balance is due');
select t.fails(format($q$update stays set status = 'checked_out' where id = %L$q$, :'st1'), 'invoice the bill', 'check-out refused before the bill is settled');
insert into payments (hotel_id, folio_id, mode, amount) values (:'h', :'f1', 'cash', 6480);
select issue_invoice(:'f1') as inv1 \gset
select t.ok((select taxable from invoices where id = :'inv1') = 7000 and (select cgst from invoices where id = :'inv1') = 240
        and (select sgst from invoices where id = :'inv1') = 240 and (select total from invoices where id = :'inv1') = 7480, 'invoice: 7000 + CGST 240 + SGST 240 = 7480');
select t.ok((select split_part(invoice_no, '/', 1) || split_part(invoice_no, '/', 3) from invoices where id = :'inv1') = 'INVA0001', 'first invoice is number A0001');
select t.ok((select status from folios where id = :'f1') = 'closed', 'invoice closes the bill');
select t.fails(format($q$select issue_invoice(%L)$q$, :'f1'), 'already invoiced', 'a bill cannot be invoiced twice');
select t.fails(format($q$update payments set amount = 1 where folio_id = %L$q$, :'f1'), 'permission denied', 'payments cannot be edited');
select t.fails(format($q$delete from invoices where id = %L$q$, :'inv1'), 'permission denied', 'invoices cannot be deleted');

-- ═══ 7. check-out: housekeeping task, board, card ended ═══
update stays set status = 'checked_out' where id = :'st1';
select t.ok((select status from reservations where id = :'res1') = 'checked_out', 'check-out closes the booking');
select t.ok((select status from room_board where number = '101') = 'cleaning', 'board: 101 is cleaning after check-out');
select t.ok((select count(*) from housekeeping_tasks where status = 'todo') = 1, 'check-out creates a cleaning task');
select t.ok((select status from key_cards where id = :'kc2') = 'expired' and (select lock_enforcement from key_cards where id = :'kc2') = 'unconfirmed', 'card marked ended; lock enforcement still unconfirmed');

-- ═══ 8. invoice numbers: gapless, per series ═══
select t.ok(t.full_stay(:'h', '201', 'A') ~ '/A0002$', 'second invoice in series A is A0002');
select t.ok(t.full_stay(:'h', '202', 'B') ~ '/B0001$', 'first invoice in series B is B0001');
select t.ok(t.full_stay(:'h', '203', 'A') ~ '/A0003$', 'series A carries on at A0003');
select t.fails($q$select issue_invoice('00000000-0000-0000-0000-000000000000', 'a-1')$q$, 'series must be', 'bad series name is refused');

-- ═══ 9. housekeeping role ═══
select t.as_user(:'hk');
select t.ok((select count(*) from guests) = 0, 'housekeeping cannot see guests');
select t.ok((select count(*) from key_cards) = 0, 'housekeeping cannot see key cards');
select t.ok((select count(*) from invoices) = 0, 'housekeeping cannot see invoices');
select t.ok((select count(*) from room_board) = 8, 'housekeeping sees the room board');
select t.ok((select guest_name from room_board where number = '201') is null, 'board hides guest names from housekeeping');
select t.fails(format($q$insert into key_cards (hotel_id, client_ref, card_type, room_id, holder, valid_from, valid_until)
  values (%L,'hk-card','guest',%L,'x', now(), now() + interval '1 day')$q$, :'h', :'r101'), 'row-level security', 'housekeeping cannot issue cards');
select t.ok(t.rows(format($q$update rooms set out_of_order = true where id = %L$q$, :'r101')) = 0, 'housekeeping cannot edit rooms directly');
select id as task1 from housekeeping_tasks where room_id = :'r101' \gset
select hk_start(:'task1');
select t.ok((select hk_status from rooms where id = :'r101') = 'in_progress', 'phone: start cleaning');
select hk_finish(:'task1');
select t.ok((select status from room_board where number = '101') = 'ready', 'phone: mark ready puts the room back on the board');
select t.as_user(:'b');
select t.fails(format($q$select hk_finish(%L)$q$, :'task1'), 'not allowed', 'another hotel cannot use our cleaning task');

-- ═══ 10. audit trail ═══
select t.as_user(:'fd');
select t.ok((select count(*) from audit_log) = 0, 'front desk cannot read the audit log');
select t.as_user(:'a');
select t.ok((select count(*) from audit_log where entity = 'key_cards') >= 3, 'owner sees card events in the audit log');
select t.ok((select count(*) from audit_log where entity = 'invoices') >= 4, 'invoices are in the audit log');
select t.ok((select count(*) from audit_log where entity = 'key_cards' and details->'old'->>'status' = 'active' and details->'new'->>'status' = 'cancelled') = 1, 'card cancel records old and new status');
select t.fails($q$update audit_log set action = 'x'$q$, 'permission denied', 'owner cannot edit the audit log');
select t.fails($q$insert into audit_log (hotel_id, action, entity) select hotel_id, 'fake', 'x' from hotel_members limit 1$q$, 'row-level security|permission denied', 'nobody can forge audit entries');
select t.as_admin();
select t.fails($q$delete from audit_log$q$, 'append-only', 'even a superuser delete is blocked by the trigger');
select t.fails($q$truncate audit_log$q$, 'append-only', 'truncate is blocked too');

-- ═══ 11. licences and support staff ═══
select t.as_user(:'a');
select t.fails(format($q$insert into licences (hotel_id, plan_code) values (%L,'x')$q$, :'h'), 'row-level security', 'hotel owner cannot give themselves a licence');
select t.as_admin();
insert into platform_admins values (:'pa');
select t.as_user(:'pa');
select t.ok(t.rows(format($q$insert into licences (hotel_id, plan_code, pricing_model, status) values (%L,'trial-1','per_room','trial')$q$, :'h')) = 1, 'OFORT support can add a licence');
select t.as_user(:'a');
select t.ok((select count(*) from licences) = 1, 'owner can read their licence');

-- ═══ 12. financial year ═══
select t.as_admin();
select t.ok(india_fy('2026-03-31') = '2025-26' and india_fy('2026-04-01') = '2026-27' and india_fy('2027-01-15') = '2026-27', 'financial year switches on 1 April');
