-- Stage 1.23 tests: guest notes and do-not-book, maintenance tickets, lost and found.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000231', 'owner23@x'), ('00000000-0000-0000-0000-000000000232', 'fd23@x'), ('00000000-0000-0000-0000-000000000233', 'hk23@x');
\set u1 00000000-0000-0000-0000-000000000231
\set u2 00000000-0000-0000-0000-000000000232
\set u3 00000000-0000-0000-0000-000000000233
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Flag Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"FL",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select id as rt from room_types limit 1 \gset
select id as rm from rooms limit 1 \gset
select t.as_admin();
insert into hotel_members (hotel_id, user_id, role, display_name) values (:'hb', :'u2', 'front_desk', 'Front'), (:'hb', :'u3', 'housekeeping', 'Maid');
select t.as_user(:'u1');

select create_reservation(format('{"room_type_id":"%s","check_in":"2031-05-10","check_out":"2031-05-11","nightly_rate":3000,"guest":{"name":"Trouble Maker","phone":"9811111111"}}', :'rt')::jsonb) as r1 \gset
select guest_id as g1 from reservations where id = :'r1' \gset
select set_guest_flags(:'g1', 'Argued about the bill', true, 'Damaged the room');
select t.ok((select do_not_book and notes = 'Argued about the bill' and do_not_book_reason = 'Damaged the room' from guests where id = :'g1'), 'a guest can be put on the list with notes and a reason');
select t.fails(format($q$select create_reservation('{"room_type_id":"%s","check_in":"2031-06-10","check_out":"2031-06-11","nightly_rate":3000,"guest":{"name":"Trouble Maker","phone":"9811111111"}}'::jsonb)$q$, :'rt'), 'do-not-book', 'a booking for that guest is refused');
select t.fails(format($q$select create_reservation('{"room_type_id":"%s","check_in":"2031-06-10","check_out":"2031-06-11","nightly_rate":3000,"guest":{"name":"Somebody Else","phone":"9811111111"}}'::jsonb)$q$, :'rt'), 'do-not-book', 'the same phone under another name is refused too');
select t.fails(format($q$select set_guest_flags(%L, 'x', true, '')$q$, :'g1'), 'reason is required', 'a reason is required');

select t.as_user(:'u2');
select set_guest_flags(:'g1', 'Argued; calmed down', true, 'Damaged the room');
select t.ok((select notes = 'Argued; calmed down' from guests where id = :'g1'), 'the front desk can edit notes');
select t.fails(format($q$select set_guest_flags(%L, 'x', false, null)$q$, :'g1'), 'owner or a manager', 'the front desk cannot take a guest off the list');
select t.fails(format($q$update guests set do_not_book = false where id = %L$q$, :'g1'), 'owner or a manager', 'nor by editing the row directly');

select t.as_user(:'u1');
select set_guest_flags(:'g1', 'Argued; calmed down', false, null);
select t.ok((select not do_not_book and do_not_book_reason is null from guests where id = :'g1'), 'the owner can take a guest off the list');
select create_reservation(format('{"room_type_id":"%s","check_in":"2031-06-10","check_out":"2031-06-11","nightly_rate":3000,"guest":{"name":"Trouble Maker","phone":"9811111111"}}', :'rt')::jsonb);

-- maintenance tickets
select t.as_user(:'u3');
insert into maintenance_tickets (hotel_id, room_id, title, priority) values (:'hb', :'rm', 'AC leaking', 'urgent');
select t.ok((select count(*) = 1 from maintenance_tickets), 'housekeeping can report a problem');
update maintenance_tickets set status = 'in_progress';
select t.ok((select status = 'in_progress' from maintenance_tickets), 'and update it');
select t.fails($q$insert into maintenance_tickets (hotel_id, title, priority) values (null, 'x', 'sky-high')$q$, 'row-level security|null value|check', 'bad data is refused');

-- lost and found
insert into lost_found (hotel_id, item, found_where) values (:'hb', 'Black umbrella', 'Room 101');
select t.ok((select count(*) = 1 from lost_found), 'housekeeping can log a found item');
update lost_found set status = 'returned', returned_to = 'Mr Rao';
select t.ok((select status = 'kept' from lost_found), 'but cannot close it (no change made)');
select t.as_user(:'u2');
update lost_found set status = 'returned', returned_to = 'Mr Rao', closed_on = current_date;
select t.ok((select status = 'returned' and returned_to = 'Mr Rao' from lost_found), 'the front desk can mark it returned');
