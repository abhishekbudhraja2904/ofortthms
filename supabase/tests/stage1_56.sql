-- 0060 tests: guest profiles, notes, marks and preparation tasks.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000561', 'owner56@x'), ('00000000-0000-0000-0000-000000000562', 'hk56@x'), ('00000000-0000-0000-0000-000000000563', 'acc56@x'), ('00000000-0000-0000-0000-000000000564', 'ob56@x');
\set u1 00000000-0000-0000-0000-000000000561
\set uh 00000000-0000-0000-0000-000000000562
\set ua 00000000-0000-0000-0000-000000000563
\set ub 00000000-0000-0000-0000-000000000564
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Profile Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"PH",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"},{"number":"102","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select t.as_user(:'ub');
select create_hotel_from_setup($j$
{"hotel":{"name":"Other Profile Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"OP",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as ho \gset
select t.as_admin();
insert into hotel_members (hotel_id, user_id, role, display_name) values (:'hb', :'uh', 'housekeeping', 'Hk'), (:'hb', :'ua', 'accountant', 'Acc');
select id as r1 from rooms where hotel_id = :'hb' and number = '101' \gset
select id as tstd from room_types where hotel_id = :'hb' \gset
select t.as_user(:'u1');
select create_reservation(format('{"room_type_id":"%s","room_id":"%s","check_in":"%s","check_out":"%s","nightly_rate":3000,"guest":{"name":"Regular Rita","phone":"9811100000"}}', :'tstd', :'r1', current_date + 5, current_date + 7)::jsonb) as b1 \gset
select guest_id as g1 from reservations where id = :'b1' \gset

-- save and read a profile
select guest_profile_save(:'g1', '{"prefs":{"diet":"jain","floor":"high","pillows":"extra"},"occasions":[{"label":"Anniversary","date":"03-14"}],"companions":"Husband Arun","vip":true}'::jsonb);
select t.ok((guest_profile_get(:'g1')->'profile'->>'vip')::boolean, 'vip saved');
select t.ok(guest_profile_get(:'g1')->'profile'->'prefs'->>'diet' = 'jain', 'prefs saved');
select t.ok(jsonb_array_length(guest_profile_get(:'g1')->'profile'->'occasions') = 1, 'occasions saved');
select guest_profile_save(:'g1', '{"prefs":{"diet":"veg"},"occasions":[],"companions":"","vip":false}'::jsonb);
select t.ok(guest_profile_get(:'g1')->'profile'->'prefs'->>'diet' = 'veg' and not (guest_profile_get(:'g1')->'profile'->>'vip')::boolean, 'profile replaced');
select t.fails($q$select guest_profile_save('00000000-0000-0000-0000-00000000dead', '{}'::jsonb)$q$, 'guest not found', 'unknown guest');
select t.fails(format($q$select guest_profile_save(%L, '{"prefs":[]}'::jsonb)$q$, :'g1'), 'invalid profile', 'prefs must be an object');

-- notes
select guest_note_add(:'g1', 'issue', 'AC was noisy in room 101', :'b1') as n1 \gset
select guest_note_add(:'g1', 'praise', 'Loved the breakfast') as n2 \gset
select t.ok(jsonb_array_length(guest_profile_get(:'g1')->'notes') = 2, 'two notes');
select t.ok((guest_marks(array[:'g1'::uuid])->:'g1'->>'open_issues')::int = 1, 'one open issue');
select guest_note_done(:'n1', true, 'Replaced the AC unit');
select t.ok((guest_marks(array[:'g1'::uuid])->:'g1'->>'open_issues')::int = 0, 'issue resolved');
select t.ok((select (n->>'resolution') = 'Replaced the AC unit' from jsonb_array_elements(guest_profile_get(:'g1')->'notes') n where n->>'id' = :'n1'), 'resolution kept');
select t.fails(format($q$select guest_note_add(%L, 'prep', 'x')$q$, :'g1'), 'needs a team', 'prep needs a team');
select t.fails(format($q$select guest_note_add(%L, 'note', '   ')$q$, :'g1'), 'violates check', 'blank note refused');

-- preparation tasks show for their team only, and go when done
select guest_note_add(:'g1', 'prep', 'Extra pillows in the room', :'b1', 'housekeeping') as p1 \gset
select guest_note_add(:'g1', 'prep', 'No onion in breakfast', :'b1', 'restaurant');
select t.as_user(:'uh');
select t.ok(jsonb_array_length(guest_prep_tasks('housekeeping')) = 1, 'housekeeping sees its task');
select t.ok(guest_prep_tasks('housekeeping')->0->>'room' = '101', 'task shows the room');
select t.ok(jsonb_array_length(guest_prep_tasks('restaurant')) = 1, 'restaurant task listed');
select guest_note_done(:'p1', true);
select t.ok(jsonb_array_length(guest_prep_tasks('housekeeping')) = 0, 'done task disappears');

-- who may use it
select t.as_user(:'ua');
select t.fails(format($q$select guest_profile_get(%L)$q$, :'g1'), 'not allowed', 'accountant has no access');
select t.as_user(:'ub');
select t.fails(format($q$select guest_profile_get(%L)$q$, :'g1'), 'guest not found', 'other hotel cannot read it');
select t.fails(format($q$select guest_note_done(%L, true)$q$, :'n2'), 'note not found', 'other hotel cannot change it');
select t.ok(guest_marks(array[:'g1'::uuid]) = '{}'::jsonb, 'other hotel gets no marks');
select t.as_user(:'u1');
select t.fails($q$select * from guest_notes$q$, 'permission denied', 'tables are not open');
