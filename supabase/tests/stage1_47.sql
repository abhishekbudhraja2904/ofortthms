-- 0049 tests: the platform owner sees hotels with their own TTLock account and switches one back to the shared account.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000471', 'own47@x', '{"display_name":"Ravi"}'),
  ('00000000-0000-0000-0000-000000000472', 'pa47@x', '{}');
\set own 00000000-0000-0000-0000-000000000471
\set pa 00000000-0000-0000-0000-000000000472
insert into platform_admins values (:'pa') on conflict do nothing;
select t.as_user(:'pa');
select admin_create_hotel(:'own', '{"name":"Acct Inn"}'::jsonb) as h \gset
select t.as_admin();
update licences set features = features || '{phone_keys}' where hotel_id = :'h';
insert into hotel_ttlock_accounts (hotel_id, username, secret_enc) values (:'h', 'me@x', 'enc');
insert into hotel_ttlocks (hotel_id, ttlock_lock_id, label, own_account) values (:'h', 4701, 'Door', true);

select t.as_user(:'pa');
select t.ok((select count(*) from admin_ttlock_accounts() where hotel_id = :'h' and username = 'me@x' and locks = 1) = 1, 'the platform owner sees the hotel, its login and its lock count');
select t.fails(format('select admin_assign_ttlock(%L, 4702, ''x'')', :'h'), 'own TTLock account', 'shared locks cannot be given while the hotel has its own account');
select admin_remove_ttlock_account(:'h');
select t.as_admin();
select t.ok(not exists (select 1 from hotel_ttlock_accounts where hotel_id = :'h') and not exists (select 1 from hotel_ttlocks where hotel_id = :'h'), 'the login and its locks are gone');
select t.as_user(:'pa');
select admin_assign_ttlock(:'h', 4702, 'Shared door');
select t.as_admin();
select t.ok(exists (select 1 from hotel_ttlocks where hotel_id = :'h' and ttlock_lock_id = 4702 and not own_account), 'now a shared lock can be given');
select t.ok(exists (select 1 from audit_log where hotel_id = :'h' and action = 'ttlock_account_removed_by_admin'), 'it is in the audit log');

-- only the platform owner
select t.as_user(:'own');
select t.fails(format('select admin_remove_ttlock_account(%L)', :'h'), 'not allowed', 'a hotel owner cannot use it');
select t.fails('select * from admin_ttlock_accounts()', 'not allowed', 'nor list');
select t.as_admin();
\echo 47 ok

-- 0050: finding an existing login
select t.as_admin();
insert into auth.users (id, email, raw_user_meta_data) values ('00000000-0000-0000-0000-000000000473', 'free47@x', '{}');
\set fr 00000000-0000-0000-0000-000000000473
select t.as_user(:'pa');
select t.ok((select admin_find_login('free47@x') ->> 'hotel') is null and admin_find_login('free47@x') is not null, 'a login with no hotel is found and free');
select t.ok((select admin_find_login('FREE47@x') ->> 'id') = :'fr', 'the email is matched without case');
select t.ok(admin_find_login('nobody@x') is null, 'an unknown email gives nothing');
select t.ok((select admin_find_login('own47@x') ->> 'hotel') = 'Acct Inn', 'a login that has a hotel names it');
select admin_create_hotel(:'fr', '{"name":"Found Inn"}'::jsonb);
select t.ok((select admin_find_login('free47@x') ->> 'hotel') = 'Found Inn', 'once it has a hotel, the hotel is named');
select t.as_user(:'own');
select t.fails($$select admin_find_login('own47@x')$$, 'not allowed', 'a hotel owner cannot look up logins');
select t.as_admin();

-- 0051: taking a login off a hotel's staff
select t.as_user(:'own');
select t.fails(format('select admin_release_login(%L)', :'own'), 'not allowed', 'a hotel owner cannot use it');
select t.as_user(:'pa');
select t.ok(admin_release_login(:'fr') = 'Found Inn', 'it names the hotel the login was taken from');
select t.as_admin();
select t.ok(not exists (select 1 from hotel_members where user_id = :'fr') and exists (select 1 from auth.users where id = :'fr'), 'the login is off the staff but still exists');
select t.ok(exists (select 1 from audit_log where action = 'staff_removed_by_admin'), 'it is in the audit log');
select t.as_user(:'pa');
select t.fails(format('select admin_release_login(%L)', :'fr'), 'not on any', 'a login with no hotel is refused');
select admin_create_hotel(:'fr', '{"name":"Second Inn"}'::jsonb);
select t.as_admin();
select t.ok(exists (select 1 from hotel_members m join hotels h on h.id = m.hotel_id where m.user_id = :'fr' and h.name = 'Second Inn' and m.role = 'owner'), 'the freed login can own another hotel');
\echo 47b ok
