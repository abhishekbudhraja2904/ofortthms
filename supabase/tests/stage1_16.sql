-- Stage 1.16 tests: a reset password is marked temporary.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email, encrypted_password, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000161', 'owner16@x', 'old', '{"keep":"me"}'), ('00000000-0000-0000-0000-000000000162', 'desk16@x', 'old', null);
\set u1 00000000-0000-0000-0000-000000000161
\set u2 00000000-0000-0000-0000-000000000162
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Temp Pw Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"TP",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb);
select add_hotel_member('desk16@x', 'Desk', 'front_desk');
select admin_reset_password(:'u2', 'temporary-pw-1');
select t.as_admin();
select t.ok((select raw_user_meta_data ->> 'must_change_password' = 'true' from auth.users where id = :'u2'), 'a reset password is marked temporary');
select t.as_user(:'u1');
select admin_reset_password(:'u1', 'temporary-pw-2');
select t.as_admin();
select t.ok((select raw_user_meta_data ->> 'keep' = 'me' and raw_user_meta_data ->> 'must_change_password' = 'true' from auth.users where id = :'u1'), 'other user data is kept');
\echo stage 1.16 ok
