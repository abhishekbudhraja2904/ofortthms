-- Stage 1.9 tests: staff card register, guest IDs, retention.
\set QUIET 1
\set VERBOSITY terse

select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000091', 's91@x'), ('00000000-0000-0000-0000-000000000092', 's92@x'), ('00000000-0000-0000-0000-000000000093', 's93@x');
\set u1 00000000-0000-0000-0000-000000000091
\set u2 00000000-0000-0000-0000-000000000092
\set u3 00000000-0000-0000-0000-000000000093
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Card Test Hotel","checkin":"14:00","checkout":"12:00"},
 "invoice_prefix":"CD",
 "types":[{"name":"Standard","rate":3000}],
 "rooms":[{"number":"101","floor":1,"type":"Standard"},{"number":"201","floor":2,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select id as tstd from room_types where hotel_id = :'hb' \gset
select id as q1 from rooms where hotel_id = :'hb' and number = '101' \gset

-- ═══ staff cards ═══
insert into staff_cards (hotel_id, holder, card_type) values (:'hb', 'Owner (Mr. Rao)', 'master') returning id as m1 \gset
insert into staff_cards (hotel_id, holder, card_type, floor, hours_from, hours_to, valid_until, label)
  values (:'hb', 'Sunita', 'housekeeping', 1, '08:00', '17:00', current_date + 90, 'Floor 1 housekeeping') returning id as hk1 \gset
select t.ok((select status = 'active' and status_changed_at is not null from staff_cards where id = :'m1'), 'a new card is active and stamped');
select t.fails(format($q$insert into staff_cards (hotel_id, holder, card_type) values (%L, 'X', 'floor')$q$, :'hb'), 'check', 'a floor card needs a floor');
select t.fails(format($q$insert into staff_cards (hotel_id, holder, card_type, hours_from) values (%L, 'X', 'housekeeping', '08:00')$q$, :'hb'), 'check', 'operating hours need both a start and an end');
select t.fails(format($q$insert into staff_cards (hotel_id, holder, card_type) values (%L, '  ', 'master')$q$, :'hb'), 'check', 'the holder cannot be blank');
select t.fails(format($q$insert into staff_cards (hotel_id, holder, card_type) values (%L, 'X', 'banana')$q$, :'hb'), 'check', 'unknown card type refused');
update staff_cards set status = 'lost', status_note = 'Dropped in the lift' where id = :'m1';
select t.ok((select status = 'lost' and status_note = 'Dropped in the lift' from staff_cards where id = :'m1'), 'a card can be marked lost');
select t.ok((select count(*) from audit_log where hotel_id = :'hb' and entity = 'staff_cards') = 3, 'register changes are in the audit log');

select t.as_admin();
insert into hotel_members values (:'hb', :'u2', 'Desk', 'front_desk'), (:'hb', :'u3', 'Mgr', 'manager');
select t.as_user(:'u2');
select t.ok((select count(*) from staff_cards) = 0, 'front desk cannot see the staff card register');
select t.fails(format($q$insert into staff_cards (hotel_id, holder, card_type) values (%L, 'X', 'master')$q$, :'hb'), 'row-level security', 'front desk cannot add staff cards');
select t.as_user(:'u3');
select t.ok((select count(*) from staff_cards) = 2, 'a manager can see the register');
update staff_cards set status = 'returned' where id = :'hk1';
select t.ok((select status = 'returned' from staff_cards where id = :'hk1'), 'a manager can mark a card returned');

-- ═══ guest IDs ═══
select t.as_user(:'u2');
select create_reservation(format('{"room_type_id":"%s","room_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"Id Guest","phone":"9000000001"}}', :'tstd', :'q1', current_date, current_date + 1)::jsonb) as r1 \gset
select check_in(format('{"reservation_id":"%s"}', :'r1')::jsonb) as s1 \gset
select guest_id as g1 from reservations where id = :'r1' \gset
select t.ok((select not has_id from guest_id_status where stay_id = :'s1'), 'a guest in house without an ID shows as missing');
select t.fails(format($q$select save_guest_id(%L, '{"id_type":"aadhaar"}')$q$, :'g1'), 'id_number is required', 'the ID number is required');
select t.fails(format($q$select save_guest_id(%L, '{"id_number":"1234"}')$q$, :'g1'), 'id_type is required', 'the ID type is required');
select t.fails(format($q$select save_guest_id(%L, '{"id_type":"lunchbox","id_number":"1"}')$q$, :'g1'), 'id_type is required', 'an unknown ID type is refused');
select save_guest_id(:'g1', '{"id_type":"aadhaar","id_number":"1234 5678 9012"}');
select t.ok((select has_id and id_type = 'aadhaar' and not is_foreign from guest_id_status where stay_id = :'s1'), 'an Indian guest gets an ID record too');
select t.as_admin();
select t.ok((select count(*) from audit_log where hotel_id = :'hb' and action = 'save_guest_id' and details::text not like '%1234%') = 1, 'the ID number is not written to the audit log');
select t.as_user(:'u2');
select save_guest_id(:'g1', '{"id_type":"passport","id_number":"P1234567","is_foreign":true,"nationality":"Nepal"}');
select t.ok((select is_foreign and nationality = 'Nepal' and id_type = 'passport' from guest_id_status where stay_id = :'s1'), 'a foreign guest has passport and nationality');
select t.ok((select retain_until is null from guests where id = :'g1'), 'no retention date while the guest is in house');

-- check out: the ID gets a retention date
select id as f1 from folios where stay_id = :'s1' \gset
select post_room_charges(:'s1');
select record_payment(format('{"folio_id":"%s","mode":"cash","amount":3150}', :'f1')::jsonb);
select issue_invoice(:'f1', 'A');
select check_out(:'s1');
select t.ok((select retain_until = current_date + 180 from guests where id = :'g1'), 'after check-out the ID is kept for the retention period (180 days by default)');

-- an owner can change the period; a guest whose date has passed is cleared by the purge
select t.as_user(:'u1');
update hotels set id_retention_days = 30 where id = :'hb';
select t.ok((select id_retention_days = 30 from hotels where id = :'hb'), 'the owner can change the retention period');
select t.as_admin();
update guests set retain_until = current_date - 1 where id = :'g1';
select t.as_user(:'u2');
select t.ok(expired_id_count() = 1, 'one ID is past its retention date');
select t.fails($q$select purge_expired_ids()$q$, 'not allowed', 'front desk cannot clear IDs');
select t.as_user(:'u3');
select t.ok(purge_expired_ids() = 1, 'a manager clears expired IDs');
select t.ok((select id_number is null and id_type is null and retain_until is null and name = 'Id Guest' from guests where id = :'g1'), 'the ID is gone, the guest record stays');
select t.ok(expired_id_count() = 0, 'nothing left to clear');
select t.ok((select count(*) from audit_log where hotel_id = :'hb' and action = 'purge_expired_ids') = 1, 'clearing is in the audit log');
