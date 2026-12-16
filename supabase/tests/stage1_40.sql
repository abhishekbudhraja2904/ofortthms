-- 0042 tests: phone keys for a stay.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000401', 'owner40@x'), ('00000000-0000-0000-0000-000000000402', 'fd40@x'), ('00000000-0000-0000-0000-000000000403', 'pa40@x'), ('00000000-0000-0000-0000-000000000404', 'acc40@x'), ('00000000-0000-0000-0000-000000000405', 'ownerB40@x');
\set u1 00000000-0000-0000-0000-000000000401
\set u2 00000000-0000-0000-0000-000000000402
\set pa 00000000-0000-0000-0000-000000000403
\set u4 00000000-0000-0000-0000-000000000404
\set ub 00000000-0000-0000-0000-000000000405
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"PK Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"PK",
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
select create_reservation(format('{"room_type_id":"%s","room_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"Phone Guest"}}', :'tstd', :'r1', current_date, current_date + 2)::jsonb) as b1 \gset
select check_in(format('{"reservation_id":"%s"}', :'b1')::jsonb) as s1 \gset

-- without the feature nothing works
select t.fails(format($q$select phone_key_prepare(%L)$q$, :'s1'), 'not in this hotel', 'no phone keys without the feature');
select t.as_user(:'pa');
select admin_set_features(:'hb', 'Plus', '{phone_keys}');
select admin_assign_ttlock(:'hb', 501, 'L501');
select t.as_user(:'u1');
select t.fails(format($q$select phone_key_prepare(%L)$q$, :'s1'), 'has no phone lock', 'a room with no lock is refused');
insert into phone_locks (hotel_id, room_id, ttlock_lock_id) values (:'hb', :'r1', 501);

-- prepare: lock, now, and the stay's check-out time
select phone_key_prepare(:'s1') as prep \gset
select t.ok((:'prep'::jsonb ->> 'lock_id')::bigint = 501 and (:'prep'::jsonb ->> 'room') = '101', 'prepare returns the room''s lock');
select t.ok((:'prep'::jsonb ->> 'end_ms')::bigint > (:'prep'::jsonb ->> 'start_ms')::bigint + 3600000, 'the key lasts until check-out');

-- record, list, remove
select phone_key_record(:'s1', 501, 9001, ' guest@example.com ', (:'prep'::jsonb ->> 'end_ms')::bigint) as pk \gset
select t.ok((select receiver = 'guest@example.com' and status = 'active' from phone_keys where id = :'pk'), 'the key is recorded');
select t.fails(format($q$select phone_key_record(%L, 999, 1, 'x', 1)$q$, :'s1'), 'not on this room', 'a key for another lock is refused');
select t.ok(jsonb_array_length(phone_keys_to_remove(:'s1')) = 1, 'one active key to remove');
select t.as_user(:'u2');
select t.ok((select count(*) = 1 from phone_keys), 'front desk can see the keys');
select phone_key_mark_removed(:'pk');
select t.ok((select status = 'removed' and removed_at is not null from phone_keys where id = :'pk') and jsonb_array_length(phone_keys_to_remove(:'s1')) = 0, 'removal is recorded');

-- other people
select t.as_user(:'u4');
select t.fails(format($q$select phone_key_prepare(%L)$q$, :'s1'), 'not allowed', 'an accountant cannot send keys');
select t.ok((select count(*) = 0 from phone_keys), 'an accountant cannot see keys');
select t.as_user(:'ub');
select t.fails(format($q$select phone_keys_to_remove(%L)$q$, :'s1'), 'not in this hotel|not allowed', 'another hotel cannot touch these keys');
select t.ok((select count(*) = 0 from phone_keys), 'another hotel cannot see them');
select t.as_user(:'u1');
select t.fails(format($q$insert into phone_keys (hotel_id, stay_id, room_id, ttlock_lock_id, ttlock_key_id, receiver, ends_at) values (%L, %L, %L, 501, 1, 'x', now())$q$, :'hb', :'s1', :'r1'), 'permission denied|row-level', 'keys cannot be written directly');

-- a stay that does not exist
select t.fails($q$select phone_key_prepare('00000000-0000-0000-0000-0000000000ff')$q$, 'Stay not found', 'an unknown stay is refused');
