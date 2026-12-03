-- Stage 1.18 tests: lock numbers and removing staff.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000181', 'owner18@x'), ('00000000-0000-0000-0000-000000000182', 'mgr18@x'),
  ('00000000-0000-0000-0000-000000000183', 'desk18@x');
\set u1 00000000-0000-0000-0000-000000000181
\set u2 00000000-0000-0000-0000-000000000182
\set u3 00000000-0000-0000-0000-000000000183
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Lock Rule Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"LR",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"},{"number":"102","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select add_hotel_member('mgr18@x', 'Manager', 'manager');
select add_hotel_member('desk18@x', 'Desk', 'front_desk');
select id as r1 from rooms where number = '101' \gset
select id as r2 from rooms where number = '102' \gset

-- the owner can set a lock number
select t.ok(t.rows(format($q$update rooms set lock_no = '01010101' where id = %L$q$, :'r1')) = 1, 'the owner sets a lock number');

-- others cannot, by default
select t.as_user(:'u2');
select t.fails(format($q$update rooms set lock_no = '01010102' where id = %L$q$, :'r2'), 'only the owner', 'a manager cannot by default');
select t.as_user(:'u3');
select t.fails(format($q$update rooms set lock_no = '01010102' where id = %L$q$, :'r2'), 'only the owner', 'front desk cannot');
select t.ok(t.rows(format($q$update rooms set out_of_order = true where id = %L$q$, :'r2')) = 1, 'front desk can still mark a room out of order');

-- the owner lets managers do it
select t.as_user(:'u1');
update hotels set managers_set_locks = true where id = :'hb';
select t.as_user(:'u2');
select t.ok(t.rows(format($q$update rooms set lock_no = '01010102' where id = %L$q$, :'r2')) = 1, 'a manager can once the owner allows it');
select t.as_user(:'u3');
select t.fails(format($q$update rooms set lock_no = '01010103' where id = %L$q$, :'r2'), 'only the owner', 'front desk still cannot');
-- a manager cannot give themselves the right
select t.as_user(:'u1');
update hotels set managers_set_locks = false where id = :'hb';
select t.as_user(:'u2');
select t.ok(t.rows(format($q$update hotels set managers_set_locks = true where id = %L$q$, :'hb')) = 0, 'a manager cannot switch the right on');

-- removing staff
select t.as_user(:'u3');
select t.fails(format($q$select remove_hotel_member('%s')$q$, :'u2'), 'only the owner', 'front desk cannot remove staff');
select t.as_user(:'u1');
select t.fails(format($q$select remove_hotel_member('%s')$q$, :'u1'), 'cannot remove yourself', 'an owner cannot remove themselves');
select remove_hotel_member(:'u3');
select t.ok((select count(*) = 2 from hotel_members where hotel_id = :'hb'), 'the person is removed');
select t.as_user(:'u3');
select t.ok((select count(*) = 0 from rooms), 'a removed person sees nothing');
select t.as_user(:'u1');
select add_hotel_member('desk18@x', 'Desk Again', 'front_desk');
select t.ok((select count(*) = 3 from hotel_members where hotel_id = :'hb'), 'a removed person can be added again');
\echo stage 1.18 ok
