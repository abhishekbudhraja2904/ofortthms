-- Stage 1.3 tests: check-in, dai, key cards. Runs after stage1_2.sql.
\set QUIET 1
\set VERBOSITY terse

select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000e1', 'e@x'), ('00000000-0000-0000-0000-0000000000e2', 'e2@x'), ('00000000-0000-0000-0000-0000000000e3', 'e3@x');
\set e  00000000-0000-0000-0000-0000000000e1
\set e2 00000000-0000-0000-0000-0000000000e2
\set e3 00000000-0000-0000-0000-0000000000e3
select t.as_user(:'e');
select create_hotel_from_setup($j$
{"hotel":{"name":"Key Test Hotel"},
 "types":[{"name":"Standard","rate":3000}],
 "rooms":[{"number":"101","floor":1,"type":"Standard"},{"number":"102","floor":1,"type":"Standard"},{"number":"103","floor":1,"type":"Standard"}]}
$j$::jsonb) as hk \gset
select id as tstd from room_types where hotel_id = :'hk' \gset
select id as k1 from rooms where hotel_id = :'hk' and number = '101' \gset
select id as k2 from rooms where hotel_id = :'hk' and number = '102' \gset
select id as k3 from rooms where hotel_id = :'hk' and number = '103' \gset

-- ═══ lock numbers ═══
update rooms set lock_no = '01010101' where id = :'k1';
select t.ok((select lock_no from room_board where room_id = :'k1') = '01010101', 'board shows the lock number');
select t.fails(format($q$update rooms set lock_no = '123' where id = %L$q$, :'k2'), 'check constraint', 'lock number must be 8 digits');
select t.fails(format($q$update rooms set lock_no = '01010101' where id = %L$q$, :'k2'), 'duplicate key', 'two rooms cannot share a lock number');

-- ═══ check-in ═══
select create_reservation(format('{"room_type_id":"%s","room_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"Anil K"}}',
  :'tstd', :'k1', current_date, current_date + 2)::jsonb) as b1 \gset
select create_reservation(format('{"room_type_id":"%s","room_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"Future G"}}',
  :'tstd', :'k2', current_date + 5, current_date + 6)::jsonb) as bf \gset
select create_reservation(format('{"room_type_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"No Room"}}',
  :'tstd', current_date, current_date + 1)::jsonb) as bn \gset

select t.fails(format($q$select check_in('{"reservation_id":"%s"}')$q$, :'bf'), 'starts on', 'cannot check in before the arrival day');
select t.fails(format($q$select check_in('{"reservation_id":"%s"}')$q$, :'bn'), 'choose a room', 'check-in needs a room');
update rooms set hk_status = 'dirty' where id = :'k3';
select t.fails(format($q$select check_in('{"reservation_id":"%s","room_id":"%s"}')$q$, :'bn', :'k3'), 'not clean', 'dirty room is refused');
update rooms set out_of_order = true where id = :'k2';
select t.fails(format($q$select check_in('{"reservation_id":"%s","room_id":"%s"}')$q$, :'bn', :'k2'), 'out of order', 'out-of-order room is refused');
update rooms set out_of_order = false where id = :'k2';

select check_in(format('{"reservation_id":"%s","client_ref":"ci-1"}', :'b1')::jsonb) as s1 \gset
select t.ok((select status from reservations where id = :'b1') = 'checked_in', 'check-in marks the booking checked in');
select t.ok((select count(*) from folios where stay_id = :'s1') = 1, 'check-in opens a bill');
select t.ok((select dai from stays where id = :'s1') = 1, 'first stay in a room gets dai 1');
select t.ok((select status from room_board where room_id = :'k1') = 'in_house', 'board shows the room in house');
select t.ok((select expected_out_at from stays where id = :'s1') = ((current_date + 2 + time '12:00')::timestamp at time zone 'Asia/Kolkata'), 'expected out is check-out day at the hotel check-out time');
select t.ok(check_in(format('{"reservation_id":"%s","client_ref":"ci-1"}', :'b1')::jsonb) = :'s1', 'retrying check-in returns the same stay');
select t.ok((select count(*) from stays where hotel_id = :'hk') = 1, 'retry did not create a second stay');
select t.fails(format($q$select check_in('{"reservation_id":"%s"}')$q$, :'b1'), 'not open for check-in', 'cannot check in twice');
select t.fails(format($q$select check_in('{"reservation_id":"%s","room_id":"%s"}')$q$, :'bn', :'k1'), 'exclusion|unique|duplicate', 'cannot check in to an occupied room');
select check_in(format('{"reservation_id":"%s","room_id":"%s","allow_dirty":true}', :'bn', :'k3')::jsonb) as s3 \gset
select t.ok((select dai from stays where id = :'s3') = 1, 'dirty room allowed when the desk confirms');

-- ═══ cards ═══
select register_card(format('{"stay_id":"%s","client_ref":"card-a","card_id":"00A1B2C3","card_slot":0,"dai":1}', :'s1')::jsonb) as c1 \gset
select t.ok((select valid_until from key_cards where id = :'c1') = (select expected_out_at from stays where id = :'s1'), 'card is valid until the stay ends');
select t.ok((select holder from key_cards where id = :'c1') = 'Anil K', 'card holder defaults to the guest');
select t.ok((select lock_enforcement from key_cards where id = :'c1') = 'unconfirmed', 'enforcement is never confirmed');
select t.ok(register_card(format('{"stay_id":"%s","client_ref":"card-a","card_id":"00A1B2C3","dai":1}', :'s1')::jsonb) = :'c1', 'recording the same card twice returns the same row');
-- second key for the same stay keeps the same dai and does not cancel the first
select register_card(format('{"stay_id":"%s","client_ref":"card-b","card_id":"00A1B2C4","card_slot":1,"dai":1}', :'s1')::jsonb) as c2 \gset
select t.ok((select count(*) from key_cards where stay_id = :'s1' and status = 'active') = 2, 'a second key with the same dai leaves the first active');
select t.fails(format($q$select register_card('{"stay_id":"%s","client_ref":"card-x","card_id":"1","dai":9}')$q$, :'s1'), 'current dai', 'card with the wrong dai is refused');
select t.fails(format($q$select register_card('{"stay_id":"%s","client_ref":"card-y","dai":1}')$q$, :'s1'), 'card_id is required', 'unverified card is refused');
select t.fails(format($q$select register_card('{"stay_id":"%s","client_ref":"card-z","card_id":"1","card_slot":16,"dai":1}')$q$, :'s1'), 'check constraint', 'card slot above 15 is refused');

-- a stay past its check-out time cannot get a key that would already be expired
update stays set expected_out_at = now() - interval '1 hour', checked_in_at = now() - interval '1 day' where id = :'s3';
select t.fails(format($q$select register_card('{"stay_id":"%s","client_ref":"late","card_id":"1","dai":1}')$q$, :'s3'), 'check-out time', 'no key after the check-out time has passed');

-- lost key: new dai, new card, old keys marked superseded (not "instantly dead")
select rekey_stay(:'s1') as d2 \gset
select t.ok(:d2 = 2 and (select dai from stays where id = :'s1') = 2, 'rekey gives the stay the next dai');
select t.ok((select count(*) from key_cards where stay_id = :'s1' and status = 'active') = 2, 'rekey alone does not touch the card records');
select register_card(format('{"stay_id":"%s","client_ref":"card-c","card_id":"00A1B2C5","card_slot":2,"dai":2,"reason":"Guest lost the key"}', :'s1')::jsonb) as c3 \gset
select t.ok((select count(*) from key_cards where stay_id = :'s1' and status = 'active') = 1, 'new key supersedes the older keys');
select t.ok((select cancel_reason from key_cards where id = :'c1') = 'Guest lost the key' and (select replaced_by from key_cards where id = :'c1') = :'c3', 'old key records the reason and its replacement');
select t.ok((select lock_enforcement from key_cards where id = :'c1') = 'unconfirmed', 'superseded key stays unconfirmed at the lock');

-- next guest in the room gets a different dai
select t.ok((select last_dai from rooms where id = :'k1') = 2, 'room remembers its last dai');

-- ═══ access ═══
select t.as_admin();
insert into hotel_members values (:'hk', :'e2', 'Hasan', 'housekeeping'), (:'hk', :'e3', 'Acct', 'accountant');
select t.as_user(:'e2');
select t.ok((select count(*) from key_cards) = 0, 'housekeeping cannot see key cards');
select t.fails(format($q$select register_card('{"stay_id":"%s","client_ref":"hk-card","card_id":"1","dai":2}')$q$, :'s1'), 'row-level security|stay not found', 'housekeeping cannot record a card');
select t.fails(format($q$select check_in('{"reservation_id":"%s","room_id":"%s"}')$q$, :'bn', :'k2'), '.', 'housekeeping cannot check in');
select t.as_user(:'e3');
select t.fails(format($q$select rekey_stay(%L)$q$, :'s1'), '.', 'accountant cannot rekey a stay');
select t.as_admin();
select t.ok((select dai from stays where id = :'s1') = 2, 'refused calls changed nothing');
