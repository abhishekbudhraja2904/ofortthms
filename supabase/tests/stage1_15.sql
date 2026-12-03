-- Stage 1.15 tests: password reset.
\set QUIET 1
\set VERBOSITY terse

select t.as_admin();
insert into auth.users (id, email, encrypted_password) values
  ('00000000-0000-0000-0000-000000000151', 'owner15@x', 'old'), ('00000000-0000-0000-0000-000000000152', 'desk15@x', 'old'),
  ('00000000-0000-0000-0000-000000000153', 'other15@x', 'old'), ('00000000-0000-0000-0000-000000000154', 'boss15@x', 'old');
\set u1 00000000-0000-0000-0000-000000000151
\set u2 00000000-0000-0000-0000-000000000152
\set u3 00000000-0000-0000-0000-000000000153
\set pa 00000000-0000-0000-0000-000000000154
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Pw Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"PW",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select add_hotel_member('desk15@x', 'Desk', 'front_desk');
select t.as_user(:'u3');
select create_hotel_from_setup($j$
{"hotel":{"name":"Other Pw Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"OP",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb);

-- the owner resets a person at their own hotel
select t.as_user(:'u1');
select admin_reset_password(:'u2', 'new-password-1');
select t.as_admin();
select t.ok((select encrypted_password = extensions.crypt('new-password-1', encrypted_password) from auth.users where id = :'u2'), 'the new password is stored scrambled and matches');
select t.ok((select encrypted_password <> 'new-password-1' from auth.users where id = :'u2'), 'the password is not stored as typed');
select t.ok((select count(*) = 1 from audit_log where action = 'password_reset'), 'the reset is recorded');

-- refusals
select t.as_user(:'u1');
select t.fails(format($q$select admin_reset_password('%s', 'new-password-2')$q$, :'u3'), 'only the owner', 'an owner cannot reset someone at another hotel');
select t.fails(format($q$select admin_reset_password('%s', 'short')$q$, :'u2'), 'at least 8', 'a short password is refused');
select t.as_user(:'u2');
select t.fails(format($q$select admin_reset_password('%s', 'new-password-3')$q$, :'u1'), 'only the owner', 'front desk cannot reset the owner');

-- the platform owner can reset anyone
select t.as_admin();
insert into platform_admins values (:'pa');
select t.as_user(:'pa');
select admin_reset_password(:'u3', 'platform-set-1');
select t.ok((select owner_user_id = :'u1' from admin_list_hotels() where name = 'Pw Hotel'), 'the hotel list gives the owner id');
select t.as_admin();
select t.ok((select encrypted_password = extensions.crypt('platform-set-1', encrypted_password) from auth.users where id = :'u3'), 'platform owner reset worked');

\echo stage 1.15 ok
