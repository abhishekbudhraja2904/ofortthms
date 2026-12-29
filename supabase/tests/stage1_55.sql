-- 0059 tests: lock report base function.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000551', 'owner54@x'), ('00000000-0000-0000-0000-000000000552', 'fd54@x'), ('00000000-0000-0000-0000-000000000553', 'pa54@x'), ('00000000-0000-0000-0000-000000000554', 'acc54@x'), ('00000000-0000-0000-0000-000000000555', 'ownerB54@x');
\set u1 00000000-0000-0000-0000-000000000551
\set u2 00000000-0000-0000-0000-000000000552
\set pa 00000000-0000-0000-0000-000000000553
\set u4 00000000-0000-0000-0000-000000000554
\set ub 00000000-0000-0000-0000-000000000555
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Card Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"CD",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"},{"number":"102","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select t.as_user(:'ub');
select create_hotel_from_setup($j$
{"hotel":{"name":"Other Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"OH",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as ho \gset
select t.as_admin();
insert into hotel_members (hotel_id, user_id, role, display_name) values (:'hb', :'u2', 'front_desk', 'Front'), (:'hb', :'u4', 'accountant', 'Acc');
insert into platform_admins values (:'pa') on conflict do nothing;
select id as r1 from rooms where hotel_id = :'hb' and number = '101' \gset
select id as r2 from rooms where hotel_id = :'hb' and number = '102' \gset
select id as tstd from room_types where hotel_id = :'hb' \gset

select t.as_user(:'u1');
select create_reservation(format('{"room_type_id":"%s","room_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"Card Guest"}}', :'tstd', :'r1', current_date, current_date + 2)::jsonb) as b1 \gset
select check_in(format('{"reservation_id":"%s"}', :'b1')::jsonb) as s1 \gset

select t.fails($q$select lock_report_base(7)$q$, 'not in this hotel', 'no report without the feature');
select t.as_user(:'pa');
select admin_set_features(:'hb', 'Plus', '{phone_keys}');
select admin_assign_ttlock(:'hb', 65501, 'L65501');
select t.as_user(:'u1');
insert into phone_locks (hotel_id, room_id, ttlock_lock_id) values (:'hb', :'r1', 65501);
select stay_card_prepare(:'s1') as prep \gset
select stay_card_record(:'s1', 65501, 8001, '920966394', (:'prep'::jsonb ->> 'end_ms')::bigint) as sc \gset
select lock_report_base(7) as rep \gset
select t.ok(jsonb_array_length(:'rep'::jsonb -> 'locks') = 1 and (:'rep'::jsonb -> 'locks' -> 0 ->> 'room') = '101', 'the report lists the room and its lock');
select t.ok((:'rep'::jsonb -> 'cards' -> 0 ->> 'guest') = 'Card Guest' and (:'rep'::jsonb -> 'cards' -> 0 ->> 'card_number') = '920966394', 'the report lists the card with the guest');
select t.ok(jsonb_array_length(:'rep'::jsonb -> 'phone_keys') = 0, 'no phone keys yet');
select t.as_user(:'u2');
select t.ok(jsonb_array_length(lock_report_base(30) -> 'cards') = 1, 'front desk can read the report');
select t.as_user(:'u4');
select t.fails($q$select lock_report_base(7)$q$, 'not allowed', 'an accountant cannot read the report');
select t.as_user(:'ub');
select t.fails($q$select lock_report_base(7)$q$, 'not in this hotel|not allowed', 'another hotel cannot read it');
select t.as_user(:'u1');
select t.ok(jsonb_array_length(lock_report_base(100000) -> 'locks') = 1, 'a huge period is capped, not refused');
