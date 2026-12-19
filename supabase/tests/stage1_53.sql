-- 0057 tests: the platform owner can delete a hotel with all its data; nobody else can; the name must match.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000531', 'owner53@x'), ('00000000-0000-0000-0000-000000000532', 'pa53@x');
\set u1 00000000-0000-0000-0000-000000000531
\set pa 00000000-0000-0000-0000-000000000532
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Doomed Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"DM",
 "types":[{"name":"Deluxe","rate":3000}],
 "rooms":[{"number":"101","floor":1,"type":"Deluxe"},{"number":"102","floor":1,"type":"Deluxe"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select id as rt from room_types where hotel_id = :'hb' limit 1 \gset
select id as rm from rooms where hotel_id = :'hb' and number = '101' \gset
select create_reservation(format('{"room_type_id":"%s","room_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"Guest Gone"}}', :'rt', :'rm', current_date, current_date + 1)::jsonb) as r1 \gset
select check_in(format('{"reservation_id":"%s"}', :'r1')::jsonb) as s1 \gset
select post_room_charges(:'s1');
select t.as_admin();
insert into platform_admins values (:'pa') on conflict do nothing;

-- a hotel owner cannot delete a hotel
select t.as_user(:'u1');
select t.fails($$select platform_delete_hotel('$$ || :'hb' || $$', 'Doomed Hotel')$$, 'not allowed', 'hotel owner cannot delete the hotel');
-- anonymous cannot either
select t.as_admin();
set role anon;
select t.fails($$select platform_delete_hotel('$$ || :'hb' || $$', 'Doomed Hotel')$$, 'permission denied', 'anonymous cannot delete a hotel');
reset role;

-- the platform owner must type the exact name
select t.as_user(:'pa');
select t.fails($$select platform_delete_hotel('$$ || :'hb' || $$', 'doomed')$$, 'does not match', 'a wrong name deletes nothing');
select t.as_admin();
select t.ok(exists (select 1 from hotels where id = :'hb'), 'the hotel is still there after the wrong name');

-- right name: everything goes, a record stays
select t.as_user(:'pa');
select platform_delete_hotel(:'hb', 'Doomed Hotel');
select t.as_admin();
select t.ok(not exists (select 1 from hotels where id = :'hb'), 'the hotel is gone');
select t.ok(not exists (select 1 from rooms where hotel_id = :'hb') and not exists (select 1 from reservations where hotel_id = :'hb') and not exists (select 1 from hotel_members where hotel_id = :'hb'), 'its rooms, bookings and staff access are gone');
select t.ok(exists (select 1 from hotel_deletions where hotel_id = :'hb' and name = 'Doomed Hotel' and rooms = 2 and owner_email = 'owner53@x'), 'a record of the deletion is kept');
select t.ok(exists (select 1 from auth.users where id = :'u1'), 'the owner login itself is not deleted');
-- the audit trail is still locked for everyone else
select t.as_user(:'u1');
select create_hotel_from_setup('{"hotel":{"name":"Keeper Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"KP","types":[{"name":"Std","rate":2000}],"rooms":[{"number":"1","floor":1,"type":"Std"}],"tax":{"thr":7500,"low":5,"high":18,"other":18}}'::jsonb) as hk \gset
select t.as_admin();
select t.fails(format($q$delete from audit_log where hotel_id = %L$q$, :'hk'), 'append-only', 'the audit trail still cannot be deleted directly');
select t.fails(format($q$update audit_log set action = 'x' where hotel_id = %L$q$, :'hk'), 'append-only', 'the audit trail still cannot be edited');
select t.ok(exists (select 1 from audit_log where hotel_id = :'hk'), 'the other hotel keeps its audit trail');
