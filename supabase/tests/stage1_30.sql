-- 0030 tests: advances held before check-in, group billing, events linked to rooms.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000301', 'owner30@x'), ('00000000-0000-0000-0000-000000000302', 'fd30@x'), ('00000000-0000-0000-0000-000000000303', 'pa30@x');
\set u1 00000000-0000-0000-0000-000000000301
\set u2 00000000-0000-0000-0000-000000000302
\set pa 00000000-0000-0000-0000-000000000303
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Adv Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"AD",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"},{"number":"102","floor":1,"type":"Standard"},{"number":"103","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select id as rt from room_types limit 1 \gset
select id as r101 from rooms where number = '101' \gset
select id as r102 from rooms where number = '102' \gset
select id as r103 from rooms where number = '103' \gset
select t.as_admin();
insert into hotel_members (hotel_id, user_id, role, display_name) values (:'hb', :'u2', 'front_desk', 'Front');
insert into platform_admins values (:'pa') on conflict do nothing;
update rooms set hk_status = 'ready';

-- a normal booking: advance, held, then moved onto the bill at check-in
select t.as_user(:'u2');
select create_reservation(format('{"room_type_id":"%s","room_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"Solo Guest"}}', :'rt', :'r101', current_date, current_date + 1)::jsonb) as r1 \gset
select take_advance(format('{"reservation_id":"%s","mode":"upi","amount":1000,"client_ref":"a1"}', :'r1')::jsonb) as rc1 \gset
select t.ok(:'rc1' like 'AD/%/ADV0001', 'the advance gets a receipt number');
select t.ok(take_advance(format('{"reservation_id":"%s","mode":"upi","amount":1000,"client_ref":"a1"}', :'r1')::jsonb) = :'rc1', 'the same request takes the money once');
select t.ok((select held = 1000 from advance_held where reservation_id = :'r1'), 'held 1000');
select t.ok((select (day_summary(:'hb', current_date)->>'received')::numeric = 1000 from (select 1) z), 'received today counts the advance');
select check_in(format('{"reservation_id":"%s"}', :'r1')::jsonb) as s1 \gset
select t.ok(apply_advances_for_stay(:'s1') = 1000, 'check-in moves the advance onto the bill');
select t.ok(apply_advances_for_stay(:'s1') = 0, 'a second call moves nothing');
select t.ok((select paid = 1000 from folio_summary where stay_id = :'s1'), 'the bill shows it as paid');
select t.ok((select (day_summary(:'hb', current_date)->>'received')::numeric = 1000 from (select 1) z), 'the day total is not counted twice');
select t.ok((select count(*) = 1 from export_payments where hotel_id = :'hb'), 'exports show the money once');
select t.ok(coalesce((select held from advance_held where reservation_id = :'r1'), 0) = 0, 'nothing is held any more');

-- cancel: refund or keep follows the approval rule
select create_reservation(format('{"room_type_id":"%s","room_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"Cancel Guest"}}', :'rt', :'r102', current_date + 5, current_date + 6)::jsonb) as r2 \gset
select take_advance(format('{"reservation_id":"%s","mode":"cash","amount":2000}', :'r2')::jsonb);
select t.fails(format($q$select settle_advance(%L, null, 500, false, 'cash')$q$, :'r2'), 'NEEDS_APPROVAL', 'front desk cannot refund an advance when approvals are on');
select t.as_user(:'u1');
select settle_advance(:'r2', null, 500, false, 'cash');
select settle_advance(:'r2', null, 1500, true, 'cash', null, 'cancelled late');
select t.ok(coalesce((select held from advance_held where reservation_id = :'r2'), 0) = 0, 'refunded and kept leave nothing held');
select t.fails(format($q$select settle_advance(%L, null, 1, false, 'cash')$q$, :'r2'), 'only', 'cannot give back more than is held');
select t.ok((owner_today()->'money'->>'cash')::numeric = 1500 and (owner_today()->'money'->>'upi')::numeric = 1000, 'the owner screen counts advances (cash 2000 less 500 refunded, UPI 1000)');
select t.ok((owner_today()->'money'->>'refunds')::numeric = 500, 'and the advance refund');
select t.as_user(:'u2');
select t.ok((cash_expected()->>'expected')::numeric = 2000, 'cash in hand for the person who took the advance');
select t.as_user(:'u1');

-- a group where one room pays for all
select t.as_user(:'u2');
select create_group_booking(jsonb_build_object('name', 'Sharma wedding', 'guest', jsonb_build_object('name', 'R Sharma', 'phone', '9810000001'),
  'check_in', current_date, 'check_out', current_date + 1,
  'rooms', jsonb_build_array(jsonb_build_object('room_type_id', :'rt', 'room_id', :'r102', 'nightly_rate', 3000), jsonb_build_object('room_type_id', :'rt', 'room_id', :'r103', 'nightly_rate', 3000)))) as g1 \gset
select set_group_billing(:'g1', 'lead');
select take_advance(format('{"group_id":"%s","mode":"upi","amount":4000}', :'g1')::jsonb);
select t.ok((select held = 4000 from advance_held where group_id = :'g1'), 'group advance is held on the group');
select id as ga from reservations where group_id = :'g1' and room_id = :'r102' \gset
select id as gb from reservations where group_id = :'g1' and room_id = :'r103' \gset
select check_in(format('{"reservation_id":"%s"}', :'gb')::jsonb) as sb \gset
select apply_advances_for_stay(:'sb');
select check_in(format('{"reservation_id":"%s"}', :'ga')::jsonb) as sa \gset
select apply_advances_for_stay(:'sa');
select t.ok((select lead_reservation_id = :'gb' from booking_groups where id = :'g1'), 'the first room checked in became the paying room');
select t.ok((select pay_to = (select id from folios where stay_id = :'sb') from folios where stay_id = :'sa'), 'the next room sends its bill to the paying room');
select t.ok((select paid = 4000 from folio_summary where stay_id = :'sb'), 'the group advance sits on the paying room');
select t.ok(coalesce((select held from advance_held where group_id = :'g1'), 0) = 0, 'nothing left held on the group');

-- events can be linked to a group of rooms
select t.as_user(:'pa');
select admin_set_features(:'hb', 'Plus', '{banquet}');
select t.as_user(:'u1');
insert into halls (hotel_id, name, capacity) values (:'hb', 'Crystal', 300) returning id as hall \gset
select save_banquet_event(format('{"hall_id":"%s","event_date":"2027-01-10","slot":"evening","start_time":"19:00","end_time":"23:00","name":"Sharma reception","customer_name":"R Sharma"}', :'hall')::jsonb) as e1 \gset
select link_event_group(:'e1', :'g1');
select t.ok((select group_id = :'g1' from banquet_list where id = :'e1'), 'the event shows its group');
