-- Stage 1.13 tests: staff accounts.
\set QUIET 1
\set VERBOSITY terse

select t.as_admin();
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000131', 'owner13@x'), ('00000000-0000-0000-0000-000000000132', 'Desk13@x'),
  ('00000000-0000-0000-0000-000000000133', 'hk13@x'), ('00000000-0000-0000-0000-000000000134', 'other13@x');
\set u1 00000000-0000-0000-0000-000000000131
\set u2 00000000-0000-0000-0000-000000000132
\set u3 00000000-0000-0000-0000-000000000133
\set u4 00000000-0000-0000-0000-000000000134
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Staff Test Hotel","checkin":"14:00","checkout":"12:00"},
 "invoice_prefix":"ST",
 "types":[{"name":"Standard","rate":3000}],
 "rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset

-- the owner adds people (email matched without caring about capitals)
select add_hotel_member('desk13@x', 'Desk Person', 'front_desk') as m2 \gset
select add_hotel_member('hk13@x', 'Cleaner', 'housekeeping');
select t.ok((select count(*) = 3 from hotel_members where hotel_id = :'hb'), 'owner plus two staff');
select t.ok((select email = 'desk13@x' from hotel_members where user_id = :'u2'), 'email stored in lower case');

-- rules
select t.fails($q$select add_hotel_member('nobody@x', 'Nobody', 'front_desk')$q$, 'NO_LOGIN', 'a login that does not exist is refused');
select t.fails($q$select add_hotel_member('hk13@x', ' ', 'front_desk')$q$, 'name is required', 'a name is required');
select t.fails($q$select add_hotel_member('hk13@x', 'X', 'boss')$q$, 'unknown role', 'an unknown role is refused');

-- staff cannot add or change staff
select t.as_user(:'u2');
select t.fails($q$select add_hotel_member('other13@x', 'Other', 'front_desk')$q$, 'only the owner', 'front desk cannot add staff');
select t.fails(format($q$select update_hotel_member('%s', 'Cleaner', 'manager', true)$q$, :'u3'), 'only the owner', 'front desk cannot change staff');

-- change a role, switch a person off and see they lose access
select t.as_user(:'u1');
select update_hotel_member(:'u2', 'Desk Person', 'manager', true);
select t.ok((select role = 'manager' from hotel_members where user_id = :'u2'), 'role changed');
select t.as_user(:'u2');
select t.ok((select count(*) = 1 from rooms), 'a manager can see rooms');
select t.as_user(:'u1');
select update_hotel_member(:'u2', 'Desk Person', 'manager', false);
select t.as_user(:'u2');
select t.ok((select count(*) = 0 from rooms), 'a switched-off person sees nothing');
select t.as_user(:'u1');
select update_hotel_member(:'u2', 'Desk Person', 'front_desk', true);
select t.as_user(:'u2');
select t.ok((select count(*) = 1 from rooms), 'switched back on, access returns');

-- the hotel keeps an owner
select t.as_user(:'u1');
select t.fails(format($q$select update_hotel_member('%s', 'Owner', 'owner', false)$q$, :'u1'), 'at least one active owner', 'the last owner cannot be switched off');
select t.fails(format($q$select update_hotel_member('%s', 'Owner', 'manager', true)$q$, :'u1'), 'at least one active owner', 'the last owner cannot be demoted');

-- one login belongs to one hotel
select t.as_admin();
insert into hotels (name) values ('Another Hotel');
insert into hotel_members (hotel_id, user_id, display_name, role) select id, :'u4', 'Elsewhere', 'owner' from hotels where name = 'Another Hotel';
select t.as_user(:'u1');
select t.fails($q$select add_hotel_member('other13@x', 'Elsewhere', 'front_desk')$q$, 'another hotel', 'a login of another hotel cannot be taken');
\echo stage 1.13 ok
