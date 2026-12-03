-- Stage 1.19 tests: booking sources and the site's booking id.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000191', 'owner19@x');
\set u1 00000000-0000-0000-0000-000000000191
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Source Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"SR",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select id as rt from room_types limit 1 \gset

select create_reservation(format('{"room_type_id":"%s","check_in":"2031-01-10","check_out":"2031-01-12","nightly_rate":3000,"source":"booking_com","external_ref":" BK-123 ","guest":{"name":"A Guest"}}', :'rt')::jsonb) as r1 \gset
select t.ok((select source = 'booking_com' and external_ref = 'BK-123' from reservation_list where id = :'r1'), 'a Booking.com booking keeps its source and trimmed booking id');
select create_reservation(format('{"room_type_id":"%s","check_in":"2031-02-10","check_out":"2031-02-12","nightly_rate":3000,"guest":{"name":"B Guest"}}', :'rt')::jsonb) as r2 \gset
select t.ok((select source = 'phone' and external_ref is null from reservation_list where id = :'r2'), 'with no source it is Phone and has no booking id');
select t.fails(format($q$select create_reservation('{"room_type_id":"%s","check_in":"2031-03-10","check_out":"2031-03-12","nightly_rate":3000,"source":"nonsense","guest":{"name":"C"}}'::jsonb)$q$, :'rt'), 'source', 'an unknown source is refused');
