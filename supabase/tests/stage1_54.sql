-- 0058 tests: RFID cards for a stay through the gateway.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000541', 'owner54@x'), ('00000000-0000-0000-0000-000000000542', 'fd54@x'), ('00000000-0000-0000-0000-000000000543', 'pa54@x'), ('00000000-0000-0000-0000-000000000544', 'acc54@x'), ('00000000-0000-0000-0000-000000000545', 'ownerB54@x');
\set u1 00000000-0000-0000-0000-000000000541
\set u2 00000000-0000-0000-0000-000000000542
\set pa 00000000-0000-0000-0000-000000000543
\set u4 00000000-0000-0000-0000-000000000544
\set ub 00000000-0000-0000-0000-000000000545
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Card Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"CD",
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
select create_reservation(format('{"room_type_id":"%s","room_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"Card Guest"}}', :'tstd', :'r1', current_date, current_date + 2)::jsonb) as b1 \gset
select check_in(format('{"reservation_id":"%s"}', :'b1')::jsonb) as s1 \gset

-- without the feature nothing works
select t.fails(format($q$select stay_card_prepare(%L)$q$, :'s1'), 'not in this hotel', 'no cards without the feature');
select t.as_user(:'pa');
select admin_set_features(:'hb', 'Plus', '{phone_keys}');
select admin_assign_ttlock(:'hb', 65401, 'L65401');
select t.as_user(:'u1');
select t.fails(format($q$select stay_card_prepare(%L)$q$, :'s1'), 'has no lock linked', 'a room with no lock is refused');
insert into phone_locks (hotel_id, room_id, ttlock_lock_id) values (:'hb', :'r1', 65401);

-- prepare: lock, now, and the stay's check-out time
select stay_card_prepare(:'s1') as prep \gset
select t.ok((:'prep'::jsonb ->> 'lock_id')::bigint = 65401 and (:'prep'::jsonb ->> 'room') = '101', 'prepare returns the room''s lock');
select t.ok((:'prep'::jsonb ->> 'end_ms')::bigint > (:'prep'::jsonb ->> 'start_ms')::bigint + 3600000, 'the card lasts until check-out');

-- record, list, remove
select stay_card_record(:'s1', 65401, 7001, ' 920966394 ', (:'prep'::jsonb ->> 'end_ms')::bigint) as sc \gset
select t.ok((select card_number = '920966394' and status = 'active' from stay_cards where id = :'sc'), 'the card is recorded');
select t.fails(format($q$select stay_card_record(%L, 999, 1, '12345678', 1)$q$, :'s1'), 'not on this room', 'a card for another lock is refused');
select t.fails(format($q$select stay_card_record(%L, 65401, 7002, 'abc12', 1)$q$, :'s1'), 'check|violates', 'a card number with letters is refused');
select t.fails(format($q$select stay_card_record(%L, 65401, 7003, '920966394', 1)$q$, :'s1'), 'duplicate|unique', 'the same card cannot be active twice on one lock');
select t.ok(jsonb_array_length(stay_cards_to_remove(:'s1')) = 1, 'one active card to remove');
select t.as_user(:'u2');
select t.ok((select count(*) = 1 from stay_cards), 'front desk can see the cards');
select stay_card_mark_removed(:'sc');
select t.ok((select status = 'removed' and removed_at is not null from stay_cards where id = :'sc') and jsonb_array_length(stay_cards_to_remove(:'s1')) = 0, 'removal is recorded');
-- after removal the same card can be added again
select stay_card_record(:'s1', 65401, 7004, '920966394', (:'prep'::jsonb ->> 'end_ms')::bigint) is not null as again \gset
select t.ok(:'again', 'a removed card can be added again');

-- other people
select t.as_user(:'u4');
select t.fails(format($q$select stay_card_prepare(%L)$q$, :'s1'), 'not allowed', 'an accountant cannot add cards');
select t.ok((select count(*) = 0 from stay_cards), 'an accountant cannot see cards');
select t.as_user(:'ub');
select t.fails(format($q$select stay_cards_to_remove(%L)$q$, :'s1'), 'not in this hotel|not allowed', 'another hotel cannot touch these cards');
select t.ok((select count(*) = 0 from stay_cards), 'another hotel cannot see them');
select t.as_user(:'u1');
select t.fails(format($q$insert into stay_cards (hotel_id, stay_id, room_id, ttlock_lock_id, ttlock_card_id, card_number, ends_at) values (%L, %L, %L, 65401, 1, '12345678', now())$q$, :'hb', :'s1', :'r1'), 'permission denied|row-level', 'cards cannot be written directly');
select t.fails($q$select stay_card_prepare('00000000-0000-0000-0000-0000000000ff')$q$, 'Stay not found', 'an unknown stay is refused');
