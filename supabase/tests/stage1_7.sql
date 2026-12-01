-- Stage 1.7 tests: what a front-desk PC sends after working offline (dai, times, safe retries).
\set QUIET 1
\set VERBOSITY terse

select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a7', 'e1@x');
\set u1 00000000-0000-0000-0000-0000000000a7
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Offline Test Hotel","checkin":"14:00","checkout":"12:00"},
 "invoice_prefix":"OT",
 "types":[{"name":"Standard","rate":3000}],
 "rooms":[{"number":"101","floor":1,"type":"Standard"},{"number":"102","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select id as tstd from room_types where hotel_id = :'hb' \gset
select id as q1 from rooms where hotel_id = :'hb' and number = '101' \gset
select id as q2 from rooms where hotel_id = :'hb' and number = '102' \gset

-- ═══ device_time ═══
select t.ok(abs(extract(epoch from device_time('{}'::jsonb) - now())) < 5, 'no time given: the server time is used');
select t.ok(abs(extract(epoch from device_time(jsonb_build_object('at', now() - interval '3 hours')) - (now() - interval '3 hours'))) < 1, 'a time from the last 14 days is used as given');
select t.ok(abs(extract(epoch from device_time(jsonb_build_object('at', now() + interval '2 days')) - now())) < 5, 'a time in the future is ignored');
select t.ok(abs(extract(epoch from device_time(jsonb_build_object('at', now() - interval '30 days')) - now())) < 5, 'a time older than 14 days is ignored');
select t.ok(abs(extract(epoch from device_time('{"at":"not a time"}'::jsonb) - now())) < 5, 'a garbled time is ignored');

-- ═══ check-in with the dai the PC already wrote ═══
select create_reservation(format('{"room_type_id":"%s","room_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"Offline One"}}',
  :'tstd', :'q1', current_date, current_date + 1)::jsonb) as r1 \gset
select t.fails(format($q$select check_in('{"reservation_id":"%s","dai":300}')$q$, :'r1'), 'dai must be 0 to 255', 'a dai above 255 is refused');
select check_in(format('{"reservation_id":"%s","dai":77,"client_ref":"ci-1","at":"%s"}', :'r1', now() - interval '3 hours')::jsonb) as s1 \gset
select t.ok((select dai from stays where id = :'s1') = 77, 'the stay keeps the dai the PC used');
select t.ok((select last_dai from rooms where id = :'q1') = 77, 'the room remembers it, so the next guest gets a different one');
select t.ok((select abs(extract(epoch from checked_in_at - (now() - interval '3 hours'))) < 1 from stays where id = :'s1'), 'check-in time is when it really happened');
select t.ok(check_in(format('{"reservation_id":"%s","dai":99,"client_ref":"ci-1"}', :'r1')::jsonb) = :'s1', 'a retry with the same client_ref returns the same stay');
select t.ok((select dai from stays where id = :'s1') = 77 and (select last_dai from rooms where id = :'q1') = 77, 'a retry changes nothing');

-- no dai given: the server still picks the next one, as in 0005
select create_reservation(format('{"room_type_id":"%s","room_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"Online Two"}}',
  :'tstd', :'q2', current_date, current_date + 1)::jsonb) as r2 \gset
select check_in(format('{"reservation_id":"%s"}', :'r2')::jsonb) as s2 \gset
select t.ok((select dai from stays where id = :'s2') = 1, 'without a dai the server picks the next one');
select t.ok((select abs(extract(epoch from checked_in_at - now())) < 5 from stays where id = :'s2'), 'without a time the server time is used');

-- the key written offline is accepted with that dai, and only with it
select t.ok(register_card(format('{"stay_id":"%s","client_ref":"k-1","card_id":"0000AAAA","dai":77}', :'s1')::jsonb) is not null, 'a key written with the offline dai is recorded');
select t.fails(format($q$select register_card('{"stay_id":"%s","client_ref":"k-2","card_id":"0000BBBB","dai":78}')$q$, :'s1'), 'not the stay', 'a key with another dai is still refused');

-- ═══ lost key written offline ═══
select t.ok(rekey_stay(:'s1', 200) = 200, 'rekey with the dai the PC used');
select t.ok((select dai from stays where id = :'s1') = 200 and (select last_dai from rooms where id = :'q1') = 200, 'stay and room both follow it');
select t.ok(rekey_stay(:'s1') = 201, 'rekey without a dai still picks the next one');
select t.fails(format($q$select rekey_stay(%L, 256)$q$, :'s1'), 'dai must be 0 to 255', 'rekey refuses a dai above 255');

-- ═══ charges and payments with the time they happened ═══
select id as f1 from folios where stay_id = :'s1' \gset
select add_charge(format('{"folio_id":"%s","category":"food","description":"Late dinner","amount":500,"client_ref":"c-1","at":"%s"}', :'f1', now() - interval '2 days')::jsonb) as c1 \gset
select t.ok((select charge_date from folio_charges where id = :'c1') = ((now() - interval '2 days') at time zone 'Asia/Kolkata')::date, 'a charge lands on the day it was posted');
select t.ok(add_charge(format('{"folio_id":"%s","category":"food","description":"Late dinner","amount":500,"client_ref":"c-1"}', :'f1')::jsonb) = :'c1', 'a retried charge is the same row');
select add_charge(format('{"folio_id":"%s","category":"food","description":"Tea","amount":50}', :'f1')::jsonb) as c2 \gset
select t.ok((select charge_date from folio_charges where id = :'c2') = (now() at time zone 'Asia/Kolkata')::date, 'a charge without a time lands on the hotel''s today');

select record_payment(format('{"folio_id":"%s","mode":"cash","amount":100,"client_ref":"p-1","at":"%s"}', :'f1', now() - interval '20 hours')::jsonb) as p1 \gset
select t.ok((select abs(extract(epoch from received_at - (now() - interval '20 hours'))) < 1 from payments where id = :'p1'), 'a payment keeps the time it was taken');
select t.ok(record_payment(format('{"folio_id":"%s","mode":"cash","amount":100,"client_ref":"p-1","at":"%s"}', :'f1', now())::jsonb) = :'p1', 'a retried payment is the same row');
select t.ok((select count(*) from payments where folio_id = :'f1') = 1, 'one payment, not two');
select record_payment(format('{"folio_id":"%s","mode":"upi","amount":1,"at":"%s"}', :'f1', now() + interval '2 days')::jsonb) as p2 \gset
select t.ok((select abs(extract(epoch from received_at - now())) < 5 from payments where id = :'p2'), 'a payment time in the future is ignored');
