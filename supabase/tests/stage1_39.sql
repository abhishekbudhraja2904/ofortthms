-- 0041 tests: locks are assigned to a hotel by the platform owner; a hotel maps rooms only to its own locks.
\set QUIET 1
\set VERBOSITY terse

select t.as_admin();
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000391', 'ownerA39@x'), ('00000000-0000-0000-0000-000000000392', 'ownerB39@x'), ('00000000-0000-0000-0000-000000000393', 'boss39@x');
\set ua 00000000-0000-0000-0000-000000000391
\set ub 00000000-0000-0000-0000-000000000392
\set pa 00000000-0000-0000-0000-000000000393
select t.as_user(:'ua');
select create_hotel_from_setup($j$
{"hotel":{"name":"Lock Hotel A","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"LA",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"},{"number":"102","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as ha \gset
select t.as_user(:'ub');
select create_hotel_from_setup($j$
{"hotel":{"name":"Lock Hotel B","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"LB",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"201","floor":2,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select t.as_admin();
insert into platform_admins values (:'pa') on conflict do nothing;
select r.id as ra1 from rooms r where r.hotel_id = :'ha' and r.number = '101' \gset
select r.id as ra2 from rooms r where r.hotel_id = :'ha' and r.number = '102' \gset
select r.id as rb1 from rooms r where r.hotel_id = :'hb' and r.number = '201' \gset

-- not allowed without the feature, and only for the platform owner
select t.as_user(:'ua');
select t.fails(format($q$select admin_assign_ttlock(%L, 111, 'x')$q$, :'ha'), 'platform owner only', 'a hotel cannot give itself a lock');
select t.ok(my_ttlock_ids() is null, 'no lock list while the feature is off');
select t.as_user(:'pa');
select t.fails(format($q$select admin_assign_ttlock(%L, 111, 'x')$q$, :'ha'), 'Switch on Phone keys', 'assigning needs the feature switched on');
select admin_set_features(:'ha', 'Adv', '{phone_keys}');
select admin_set_features(:'hb', 'Adv', '{phone_keys}');
select admin_assign_ttlock(:'ha', 111, 'Room 101 lock');
select admin_assign_ttlock(:'ha', 112, null);
select admin_assign_ttlock(:'hb', 211, 'B lock');
select t.fails(format($q$select admin_assign_ttlock(%L, 111, 'x')$q$, :'hb'), 'already belongs to another hotel', 'a lock cannot be given to two hotels');
select t.ok((select count(*) from admin_list_ttlocks()) = 3, 'the platform owner sees every assignment');

-- a hotel sees only its own locks
select t.as_user(:'ua');
select t.ok(my_ttlock_ids() = array[111, 112]::bigint[], 'hotel A may use its own two locks only');
select t.ok((select count(*) from hotel_ttlocks) = 2, 'hotel A reads only its own assignments');
select t.as_user(:'ub');
select t.ok(my_ttlock_ids() = array[211]::bigint[], 'hotel B may use only its own lock');

-- mapping rooms
select t.as_user(:'ua');
insert into phone_locks (hotel_id, room_id, ttlock_lock_id) values (:'ha', :'ra1', 111);
select t.fails(format($q$insert into phone_locks (hotel_id, room_id, ttlock_lock_id) values (%L, %L, 211)$q$, :'ha', :'ra2'), 'violates foreign key', 'a hotel cannot map a room to another hotel''s lock');
select t.fails(format($q$insert into phone_locks (hotel_id, room_id, ttlock_lock_id) values (%L, %L, 111)$q$, :'ha', :'ra2'), 'duplicate key', 'one lock cannot be on two rooms');
select t.fails(format($q$insert into phone_locks (hotel_id, room_id, ttlock_lock_id) values (%L, %L, 112)$q$, :'ha', :'ra1'), 'duplicate key', 'one room cannot have two locks');
select t.ok((select count(*) from phone_locks) = 1, 'the mapping is saved');
select t.as_user(:'ub');
select t.ok((select count(*) from phone_locks) = 0, 'hotel B cannot see hotel A''s mapping');
select t.fails(format($q$insert into phone_locks (hotel_id, room_id, ttlock_lock_id) values (%L, %L, 111)$q$, :'hb', :'rb1'), 'violates', 'hotel B cannot use hotel A''s lock');

-- feature off blocks new mappings; taking a lock back removes its mapping
select t.as_user(:'pa');
select admin_set_features(:'ha', 'Adv', '{}');
select t.as_user(:'ua');
select t.fails(format($q$insert into phone_locks (hotel_id, room_id, ttlock_lock_id) values (%L, %L, 112)$q$, :'ha', :'ra2'), 'row-level security', 'no new mapping once the feature is off');
select t.as_user(:'pa');
select admin_set_features(:'ha', 'Adv', '{phone_keys}');
select admin_unassign_ttlock(111);
select t.as_user(:'ua');
select t.ok((select count(*) from phone_locks) = 0 and my_ttlock_ids() = array[112]::bigint[], 'taking a lock back removes its room mapping');
