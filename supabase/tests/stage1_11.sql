-- Stage 1.11 tests: housekeeping assignment.
\set QUIET 1
\set VERBOSITY terse

select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000111', 'h1@x'), ('00000000-0000-0000-0000-000000000112', 'h2@x'),
  ('00000000-0000-0000-0000-000000000113', 'h3@x'), ('00000000-0000-0000-0000-000000000114', 'h4@x'), ('00000000-0000-0000-0000-000000000115', 'h5@x');
\set u1 00000000-0000-0000-0000-000000000111
\set u2 00000000-0000-0000-0000-000000000112
\set u3 00000000-0000-0000-0000-000000000113
\set u4 00000000-0000-0000-0000-000000000114
\set u5 00000000-0000-0000-0000-000000000115
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Hk Test Hotel","checkin":"14:00","checkout":"12:00"},
 "invoice_prefix":"HK",
 "types":[{"name":"Standard","rate":3000}],
 "rooms":[{"number":"101","floor":1,"type":"Standard"},{"number":"102","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select id as r1 from rooms where hotel_id = :'hb' and number = '101' \gset
select id as r2 from rooms where hotel_id = :'hb' and number = '102' \gset
select t.as_admin();
insert into hotel_members values (:'hb', :'u2', 'Sunita', 'housekeeping'), (:'hb', :'u3', 'Desk', 'front_desk'), (:'hb', :'u4', 'Acct', 'accountant');
-- u5 belongs to no hotel
insert into housekeeping_tasks (hotel_id, room_id, note) values (:'hb', :'r1', 'Guest checked out') returning id as k1 \gset
insert into housekeeping_tasks (hotel_id, room_id, note) values (:'hb', :'r2', 'Guest checked out') returning id as k2 \gset

select t.as_user(:'u3');
select hk_assign(:'k1', :'u2');
select t.ok((select assigned_to = :'u2' from housekeeping_tasks where id = :'k1'), 'front desk can give a task to housekeeping staff');
select t.fails(format($q$select hk_assign(%L, %L)$q$, :'k1', :'u4'), 'cannot be given', 'an accountant cannot be given cleaning');
select t.fails(format($q$select hk_assign(%L, %L)$q$, :'k1', :'u5'), 'cannot be given', 'someone outside the hotel cannot be given cleaning');
select hk_assign(:'k1', null);
select t.ok((select assigned_to is null from housekeeping_tasks where id = :'k1'), 'a task can be taken back (unassigned)');
select hk_assign(:'k1', :'u2');

select t.as_user(:'u2');
select t.fails(format($q$select hk_assign(%L, %L)$q$, :'k2', :'u2'), 'cannot assign', 'housekeeping cannot assign tasks');
select hk_start(:'k1');
select t.ok((select started_by = :'u2' and status = 'in_progress' from housekeeping_tasks where id = :'k1'), 'start remembers who started it');
select hk_finish(:'k1');
select t.ok((select done_by = :'u2' and status = 'done' from housekeeping_tasks where id = :'k1'), 'finish remembers who did it');

select t.as_user(:'u4');
select t.fails(format($q$select hk_assign(%L, %L)$q$, :'k2', :'u2'), 'cannot assign', 'an accountant cannot assign tasks');

select t.as_user(:'u3');
select t.fails(format($q$select hk_assign(%L, %L)$q$, :'k1', :'u2'), 'already cleaned', 'a finished task cannot be reassigned');
