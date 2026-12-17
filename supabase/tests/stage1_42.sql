-- 0044 tests: a hotel connects its own TTLock account.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000421', 'owner42@x'), ('00000000-0000-0000-0000-000000000422', 'mgr42@x'), ('00000000-0000-0000-0000-000000000423', 'pa42@x'), ('00000000-0000-0000-0000-000000000424', 'ownerB42@x'), ('00000000-0000-0000-0000-000000000425', 'fd42@x');
\set u1 00000000-0000-0000-0000-000000000421
\set um 00000000-0000-0000-0000-000000000422
\set pa 00000000-0000-0000-0000-000000000423
\set ub 00000000-0000-0000-0000-000000000424
\set uf 00000000-0000-0000-0000-000000000425
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Own Acct Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"OA",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select t.as_user(:'ub');
select create_hotel_from_setup($j$
{"hotel":{"name":"Shared Acct Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"SA",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as ho \gset
select t.as_admin();
insert into hotel_members (hotel_id, user_id, role, display_name) values (:'hb', :'um', 'manager', 'Mgr'), (:'hb', :'uf', 'front_desk', 'Front');
insert into platform_admins values (:'pa') on conflict do nothing;
select id as r101 from rooms where hotel_id = :'hb' and number = '101' \gset

select t.as_user(:'u1');
select t.fails($q$select ttlock_account_status()$q$, 'not switched on', 'nothing without the feature');
select t.as_user(:'pa');
select admin_set_features(:'hb', 'Plus', '{phone_keys}'), admin_set_features(:'ho', 'Plus', '{phone_keys}');
select admin_assign_ttlock(:'ho', 900, 'Shared lock');

select t.as_user(:'u1');
select t.ok((ttlock_account_status() ->> 'connected')::boolean = false, 'not connected at first');
select t.ok(ttlock_account_get() is null, 'no stored login at first');
select t.fails($q$select ttlock_account_save('ab', 'x')$q$, 'email or phone', 'a short username is refused');
select ttlock_account_save('hotel@own.test', 'v1:CIPHERTEXT');
select t.ok((ttlock_account_status() ->> 'connected')::boolean and ttlock_account_status() ->> 'username' = 'hotel@own.test', 'connected, shows who');
select t.ok(ttlock_account_get() ->> 'secret_enc' = 'v1:CIPHERTEXT', 'the stored text is the ciphertext we gave');
select t.ok(ttlock_account_status()::text not like '%CIPHERTEXT%', 'status never shows the secret');

-- sync the hotel's own locks, map one, then a lock that goes away takes its mapping
select ttlock_account_sync_locks('[{"id":1001,"name":"101"},{"id":1002,"name":"Store"},{"id":900,"name":"stolen"}]'::jsonb);
select t.ok((select count(*) from hotel_ttlocks where hotel_id = :'hb') = 2, 'two locks synced, the lock another hotel holds is not taken');
select t.as_admin();
select t.ok((select hotel_id from hotel_ttlocks where ttlock_lock_id = 900) = :'ho', 'the other hotel keeps its lock');
select t.as_user(:'u1');
insert into phone_locks (hotel_id, room_id, ttlock_lock_id) values (:'hb', :'r101', 1001);
select ttlock_account_sync_locks('[{"id":1002,"name":"Store"}]'::jsonb);
select t.ok((select count(*) from phone_locks where hotel_id = :'hb') = 0 and (select count(*) from hotel_ttlocks where hotel_id = :'hb') = 1, 'a lock removed from the account leaves with its room mapping');
select t.fails($q$select ttlock_account_sync_locks('{"id":1}'::jsonb)$q$, 'Bad lock list', 'the list must be a list');

-- who may do what
select t.as_user(:'um');
select t.ok((ttlock_account_status() ->> 'connected')::boolean, 'a manager can see it is connected');
select t.fails($q$select ttlock_account_save('mgr@x.test', 'v1:X')$q$, 'owner', 'a manager cannot change the login');
select t.fails($q$select ttlock_account_remove()$q$, 'owner', 'a manager cannot disconnect');
select t.as_user(:'uf');
select t.fails($q$select ttlock_account_get()$q$, 'owner or manager', 'front desk cannot read the stored login');
select t.fails($q$select ttlock_account_status()$q$, 'owner or manager', 'front desk cannot see it');
select t.as_user(:'ub');
select t.ok((ttlock_account_status() ->> 'connected')::boolean = false, 'the other hotel is not affected');
select t.fails($q$select ttlock_account_save('x@y.test', 'v1:Y')$q$, 'shared account', 'a hotel holding shared locks must give them back before connecting');
select t.fails($q$select count(*) from hotel_ttlock_accounts$q$, 'permission denied', 'no direct table access');

-- the platform owner cannot hand shared locks to a hotel with its own account
select t.as_user(:'pa');
select t.fails(format($q$select admin_assign_ttlock(%L, 1234, 'x')$q$, :'hb'), 'own TTLock account', 'no shared locks for a hotel with its own account');

-- disconnect: its locks go, the stored login goes
select t.as_user(:'u1');
select ttlock_account_remove();
select t.ok((ttlock_account_status() ->> 'connected')::boolean = false and ttlock_account_get() is null, 'disconnected');
select t.ok((select count(*) from hotel_ttlocks where hotel_id = :'hb') = 0, 'its locks are gone with it');
select t.as_admin();
select t.ok((select count(*) from hotel_ttlocks where hotel_id = :'ho') = 1, 'the other hotel still has its lock');
