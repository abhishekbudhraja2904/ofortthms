-- 0043 tests: staff phone keys (master and housekeeping).
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000411', 'owner41@x'), ('00000000-0000-0000-0000-000000000412', 'fd41@x'), ('00000000-0000-0000-0000-000000000413', 'pa41@x'), ('00000000-0000-0000-0000-000000000414', 'ownerB41@x');
\set u1 00000000-0000-0000-0000-000000000411
\set u2 00000000-0000-0000-0000-000000000412
\set pa 00000000-0000-0000-0000-000000000413
\set ub 00000000-0000-0000-0000-000000000414
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Staff Key Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"SK",
 "types":[{"name":"Standard","rate":3000}],
 "rooms":[{"number":"101","floor":1,"type":"Standard"},{"number":"102","floor":1,"type":"Standard"},{"number":"201","floor":2,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select t.as_user(:'ub');
select create_hotel_from_setup($j$
{"hotel":{"name":"Other Staff Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"OS",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as ho \gset
select t.as_admin();
insert into hotel_members (hotel_id, user_id, role, display_name) values (:'hb', :'u2', 'front_desk', 'Front');
insert into platform_admins values (:'pa') on conflict do nothing;
select id as r101 from rooms where hotel_id = :'hb' and number = '101' \gset
select id as r102 from rooms where hotel_id = :'hb' and number = '102' \gset
select id as r201 from rooms where hotel_id = :'hb' and number = '201' \gset
select t.as_user(:'u1');
select t.fails($q$select staff_key_prepare('master', null, 30)$q$, 'not in this hotel', 'no staff keys without the feature');
select t.as_user(:'pa');
select admin_set_features(:'hb', 'Plus', '{phone_keys}');
select admin_assign_ttlock(:'hb', 601, 'L601'), admin_assign_ttlock(:'hb', 602, 'L602'), admin_assign_ttlock(:'hb', 603, 'L603'), admin_assign_ttlock(:'hb', 699, 'Store door');
select t.as_user(:'u1');
insert into phone_locks (hotel_id, room_id, ttlock_lock_id) values (:'hb', :'r101', 601), (:'hb', :'r102', 602), (:'hb', :'r201', 603);

-- master: every lock the hotel has, including the store door that is on no room
select staff_key_prepare('master', null, 30) as pm \gset
select t.ok((:'pm'::jsonb -> 'locks') = '[601,602,603,699]'::jsonb, 'a master key covers every lock the hotel has');
select t.ok((:'pm'::jsonb ->> 'end_ms')::bigint - (:'pm'::jsonb ->> 'start_ms')::bigint between 30 * 86400000::bigint - 1000 and 30 * 86400000::bigint + 1000, 'it lasts the chosen days');
-- housekeeping: only rooms on the chosen floors, never the store door
select t.ok((staff_key_prepare('housekeeping', array[1], 7) -> 'locks') = '[601,602]'::jsonb, 'housekeeping covers only the chosen floor');
select t.ok((staff_key_prepare('housekeeping', array[1,2], 7) -> 'locks') = '[601,602,603]'::jsonb, 'two floors give their rooms, not the store door');
select t.fails($q$select staff_key_prepare('housekeeping', '{}', 7)$q$, 'at least one floor', 'housekeeping needs a floor');
select t.fails($q$select staff_key_prepare('housekeeping', array[9], 7)$q$, 'No phone locks', 'a floor with no phone locks is refused');
select t.fails($q$select staff_key_prepare('master', null, 0)$q$, '1 to 90', 'days are limited');
select t.fails($q$select staff_key_prepare('master', null, 400)$q$, '1 to 90', 'days are limited');
select t.fails($q$select staff_key_prepare('cleaner', null, 5)$q$, 'Choose master', 'only the two kinds');

-- record in two chunks, list, remove in chunks
select gen_random_uuid() as bt \gset
select staff_key_record_many(:'bt', 'housekeeping', ' Sunita ', ' sunita@example.com ', array[1], (:'pm'::jsonb ->> 'end_ms')::bigint, '[{"lock":601,"key":7001}]'::jsonb) as n1 \gset
select staff_key_record_many(:'bt', 'housekeeping', 'Sunita', 'sunita@example.com', array[1], (:'pm'::jsonb ->> 'end_ms')::bigint, '[{"lock":602,"key":7002}]'::jsonb) as n2 \gset
select t.ok((select count(*) = 2 and bool_and(holder = 'Sunita' and receiver = 'sunita@example.com' and floors = '{1}') from staff_phone_keys where batch_id = :'bt'), 'both keys are recorded, tidy');
select t.fails(format($q$select staff_key_record_many(%L, 'master', 'X', 'x@x.co', null, 1, '[{"lock":211,"key":1}]')$q$, :'bt'), 'does not belong', 'a lock of another hotel is refused');
select t.ok((staff_keys_to_remove(:'bt', 1) ->> 'remaining')::int = 2 and jsonb_array_length(staff_keys_to_remove(:'bt', 1) -> 'items') = 1, 'removal comes in chunks');
select staff_key_mark_removed_many(array(select id from staff_phone_keys where batch_id = :'bt' and ttlock_key_id = 7001)) as gone \gset
select t.ok(:gone = 1 and (staff_keys_to_remove(:'bt', 25) ->> 'remaining')::int = 1, 'one removed, one left');

-- the deadbolt flag: kept for master keys only
select gen_random_uuid() as bm \gset
select staff_key_record_many(:'bm', 'master', 'Boss', 'boss@example.com', null, (:'pm'::jsonb ->> 'end_ms')::bigint, '[{"lock":603,"key":8001}]'::jsonb, true);
select gen_random_uuid() as bh \gset
select staff_key_record_many(:'bh', 'housekeeping', 'Maid', 'maid@example.com', array[2], (:'pm'::jsonb ->> 'end_ms')::bigint, '[{"lock":603,"key":8002}]'::jsonb, true);
select t.ok((select deadbolt from staff_phone_keys where ttlock_key_id = 8001) and not (select deadbolt from staff_phone_keys where ttlock_key_id = 8002) and not (select deadbolt from staff_phone_keys where ttlock_key_id = 7002), 'only a master key can carry the deadbolt flag');

-- who may
select t.as_user(:'u2');
select t.fails($q$select staff_key_prepare('master', null, 30)$q$, 'owner or manager only', 'front desk cannot send staff keys');
select t.ok((select count(*) = 0 from staff_phone_keys), 'front desk cannot see staff keys');
select t.as_user(:'ub');
select t.ok((select count(*) = 0 from staff_phone_keys), 'another hotel cannot see them');
select t.fails(format($q$select staff_keys_to_remove(%L, 5)$q$, :'bt'), 'owner or manager only|not in this hotel', 'another hotel cannot remove them');
select t.as_user(:'u1');
select t.fails(format($q$insert into staff_phone_keys (hotel_id, batch_id, kind, holder, receiver, ttlock_lock_id, ttlock_key_id, ends_at) values (%L, gen_random_uuid(), 'master', 'x', 'x', 601, 1, now())$q$, :'hb'), 'permission denied|row-level', 'keys cannot be written directly');

-- taking a lock back from the hotel removes its staff-key rows
select t.as_user(:'pa');
select admin_unassign_ttlock(602);
select t.as_user(:'u1');
select t.ok((select count(*) = 0 from staff_phone_keys where ttlock_lock_id = 602), 'a lock taken back drops its staff-key rows');
