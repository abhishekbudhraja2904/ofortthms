-- 0037 tests: Form C details, booking request link, guest self check-in link.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000361', 'o36@x'), ('00000000-0000-0000-0000-000000000362', 'p36@x'), ('00000000-0000-0000-0000-000000000363', 'hk36@x');
\set u1 00000000-0000-0000-0000-000000000361
\set u2 00000000-0000-0000-0000-000000000362
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Link Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"LK",
 "types":[{"name":"Deluxe","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Deluxe"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as h1 \gset
select t.as_user(:'u2');
select create_hotel_from_setup($j$
{"hotel":{"name":"Other Link Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"OL",
 "types":[{"name":"Deluxe","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Deluxe"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as h2 \gset

-- the owner gets a public link name, and it stays the same
select t.as_user(:'u1');
select ensure_public_slug() as slug \gset
select t.ok(:'slug' ~ '^link-hotel-[a-z0-9]{5}$', 'the link name is made from the hotel name');
select t.ok(ensure_public_slug() = :'slug', 'the link name does not change when asked again');
select id as ty from room_types where hotel_id = :'h1' \gset

-- the public (not signed in) sees only the hotel name and room types
select t.as_admin();
set role anon;
select t.ok((public_hotel(:'slug')->>'name') = 'Link Hotel' and jsonb_array_length(public_hotel(:'slug')->'room_types') = 1, 'the public page gets the hotel name and room types');
select t.ok(public_hotel('no-such-hotel') is null, 'an unknown link gives nothing');
select t.fails($q$select * from hotels$q$, 'permission denied', 'the public cannot read hotels directly');
select t.fails($q$select * from guests$q$, 'permission denied', 'the public cannot read guests');
select t.fails($q$select * from booking_requests$q$, 'permission denied', 'the public cannot read the inbox');
-- a request lands in the inbox
select public_book_request(:'slug', format('{"name":"Asha","phone":"9811122233","check_in":"%s","check_out":"%s","adults":2,"room_type_id":"%s","note":"Late arrival"}', current_date + 10, current_date + 12, :'ty')::jsonb);
select t.fails(format($q$select public_book_request('%s', '{"name":"","phone":"9811122233","check_in":"%s","check_out":"%s"}'::jsonb)$q$, :'slug', current_date + 10, current_date + 12), 'name', 'a request needs a name');
select t.fails(format($q$select public_book_request('%s', '{"name":"A","phone":"abc","check_in":"%s","check_out":"%s"}'::jsonb)$q$, :'slug', current_date + 10, current_date + 12), 'phone', 'a request needs a phone number');
select t.fails(format($q$select public_book_request('%s', '{"name":"A","phone":"9811122233","check_in":"%s","check_out":"%s"}'::jsonb)$q$, :'slug', current_date - 3, current_date + 1), 'dates', 'dates in the past are refused');
select t.fails(format($q$select public_book_request('nope', '{"name":"A","phone":"9811122233","check_in":"%s","check_out":"%s"}'::jsonb)$q$, current_date + 3, current_date + 4), 'not valid', 'an unknown link is refused');
select public_book_request(:'slug', format('{"name":"Asha","phone":"9811122233","check_in":"%s","check_out":"%s"}', current_date + 10, current_date + 12)::jsonb) from generate_series(1,4);
select t.fails(format($q$select public_book_request('%s', '{"name":"A","phone":"9811122233","check_in":"%s","check_out":"%s"}'::jsonb)$q$, :'slug', current_date + 10, current_date + 12), 'Too many', 'the same phone cannot send more than 5 a day');

-- staff of that hotel see the inbox; another hotel does not
select t.as_user(:'u1');
select t.ok((select count(*) from booking_requests) = 5, 'the hotel sees its requests');
update booking_requests set status = 'replied' where name = 'Asha' and note = 'Late arrival';
select t.ok((select count(*) from booking_requests where status = 'replied') = 1, 'staff can mark a request replied');
select t.fails($q$update booking_requests set name = 'X'$q$, 'permission denied', 'staff cannot change what the guest wrote');
select t.as_user(:'u2');
select t.ok((select count(*) from booking_requests) = 0, 'another hotel sees none');

-- self check-in link
select t.as_user(:'u1');
select create_reservation(format('{"room_type_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"Karl Meyer","phone":"9822233344"}}', :'ty', current_date + 2, current_date + 4)::jsonb) as rid \gset
select checkin_link(:'rid')->>'token' as tok \gset
select t.ok(length(:'tok') = 32, 'a booking has a 32 character private token');
select t.ok(checkin_link(:'rid')->>'done_at' is null, 'not filled in yet');
select t.as_user(:'u2');
select t.fails(format($q$select checkin_link('%s')$q$, :'rid'), 'not allowed', 'another hotel cannot get the link');
select t.as_admin();
set role anon;
select t.ok((precheckin_get(:'tok')->>'guest') = 'Karl' and (precheckin_get(:'tok')->>'hotel') = 'Link Hotel', 'the page shows the hotel and the first name only');
select t.ok(precheckin_get('0123456789abcdef0123456789abcdef') is null and precheckin_get('short') is null, 'a wrong token gives nothing');
select t.fails(format($q$select precheckin_save('%s', '{"id_type":"","id_number":"X"}'::jsonb)$q$, :'tok'), 'ID type', 'ID type is needed');
select precheckin_save(:'tok', '{"id_type":"passport","id_number":"P1234567","is_foreign":true,"nationality":"German","arrival_time":"15:30",
  "form_c":{"dob":"1985-03-02","visa_no":"V99","arrived_from":"Frankfurt","evil_key":"x","purpose":"Tourism"}}'::jsonb);
select t.as_user(:'u1');
select t.ok((select id_number = 'P1234567' and is_foreign and nationality = 'German' from guests where name = 'Karl Meyer'), 'the guest''s ID and nationality are saved');
select t.ok((select form_c->>'visa_no' = 'V99' and form_c->>'purpose' = 'Tourism' and not (form_c ? 'evil_key') from guests where name = 'Karl Meyer'), 'Form C details are saved and unknown keys dropped');
select t.ok(checkin_link(:'rid')->>'done_at' is not null and checkin_link(:'rid')->>'arrival_time' = '15:30', 'staff can see the guest filled it in, and the arrival time');
-- after check-in the link is closed
select t.as_admin();
update reservations set status = 'checked_in' where id = :'rid';
set role anon;
select t.fails(format($q$select precheckin_save('%s', '{"id_type":"passport","id_number":"Z"}'::jsonb)$q$, :'tok'), 'no longer open', 'the link closes after check-in');
select t.ok((precheckin_get(:'tok')->>'open')::boolean is false, 'the page knows it is closed');
select t.as_admin();
update reservations set status = 'booked' where id = :'rid';

-- staff Form C: save, list
select t.as_user(:'u1');
select g.id as gid from guests g where name = 'Karl Meyer' \gset
select save_form_c(:'gid', '{"dob":"1985-03-02","visa_no":"V100","junk":"x"}'::jsonb);
select t.ok((select form_c->>'visa_no' = 'V100' and not (form_c ? 'junk') from guests where id = :'gid'), 'staff can save Form C details');
select t.as_user(:'u2');
select t.fails(format($q$select save_form_c('%s', '{"dob":"x"}'::jsonb)$q$, :'gid'), 'not allowed', 'another hotel cannot save Form C for this guest');
select t.fails(format($q$select save_guest_id('%s', '{"id_type":"passport","id_number":"HACK"}'::jsonb)$q$, :'gid'), 'not allowed', 'another hotel cannot overwrite a guest''s ID');
select t.as_admin();
\echo 36 tests passed
