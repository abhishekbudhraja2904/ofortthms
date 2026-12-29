-- 0061 tests: employees, shifts, roster, attendance, leave.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000571', 'owner57@x'), ('00000000-0000-0000-0000-000000000572', 'hk57@x'), ('00000000-0000-0000-0000-000000000573', 'acc57@x'), ('00000000-0000-0000-0000-000000000574', 'ob57@x'), ('00000000-0000-0000-0000-000000000575', 'fd57@x');
\set u1 00000000-0000-0000-0000-000000000571
\set uh 00000000-0000-0000-0000-000000000572
\set ua 00000000-0000-0000-0000-000000000573
\set ub 00000000-0000-0000-0000-000000000574
\set uf 00000000-0000-0000-0000-000000000575
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"People Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"PE",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select t.as_user(:'ub');
select create_hotel_from_setup($j$
{"hotel":{"name":"Other People Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"OT",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as ho \gset
select t.as_admin();
insert into hotel_members (hotel_id, user_id, role, display_name) values (:'hb', :'uh', 'housekeeping', 'Hk'), (:'hb', :'ua', 'accountant', 'Acc'), (:'hb', :'uf', 'front_desk', 'Fd');

-- employee records
select t.as_user(:'u1');
select hr_employee_save(format('{"name":"Sunita Devi","phone":"9811100001","title":"Housekeeper","department":"housekeeping","employment":"permanent","joined_on":"2026-01-05","user_id":"%s","address":"Delhi","emergency_name":"Ram","emergency_phone":"9811100002","docs":[{"kind":"id_proof","on_file":true,"expires_on":null}]}', :'uh')::jsonb) as e1 \gset
select hr_employee_save('{"name":"Raju","department":"front_desk","employment":"daily_wage"}'::jsonb) as e2 \gset
select t.as_admin();
select t.ok((select code from employees where id = :'e1') = 'E001' and (select code from employees where id = :'e2') = 'E002', 'codes count up');
select t.as_user(:'u1');
select t.fails($q$select hr_employee_save('{"name":"  "}'::jsonb)$q$, 'name is required', 'name required');
select t.fails(format($q$select hr_employee_save('{"name":"X","user_id":"%s"}'::jsonb)$q$, :'ub'), 'that login is not on this hotel', 'login must be on this hotel');
select t.fails(format($q$select hr_employee_save('{"name":"Dup","user_id":"%s"}'::jsonb)$q$, :'uh'), 'duplicate key', 'one login, one employee');
select hr_employee_save(format('{"id":"%s","name":"Sunita Devi","title":"Senior housekeeper","department":"housekeeping","user_id":"%s"}', :'e1', :'uh')::jsonb);
select t.as_admin();
select t.ok((select title from employees where id = :'e1') = 'Senior housekeeper', 'employee edited');
select t.as_user(:'u1');

-- shifts
select hr_shift_save('{"name":"Morning","starts":"07:00","ends":"15:00"}'::jsonb) as s1 \gset
select hr_shift_save('{"name":"Night","starts":"22:00","ends":"06:00","department":"front_desk"}'::jsonb) as s2 \gset
select t.as_admin();
select t.ok((select count(*) from hr_shifts where hotel_id = :'hb') = 2, 'two shifts');
select t.as_user(:'u1');

-- roster
select hr_roster_set(format('[{"employee_id":"%s","day":"%s","shift_id":"%s"},{"employee_id":"%s","day":"%s","off":true},{"employee_id":"%s","day":"%s","shift_id":"%s"}]', :'e1', current_date, :'s1', :'e1', current_date + 1, :'e2', current_date, :'s2')::jsonb) as nr \gset
select t.ok(:'nr'::int = 3, 'three roster rows');
select t.as_admin();
select t.ok((select off from hr_roster where employee_id = :'e1' and day = current_date + 1), 'week off saved');
select t.as_user(:'u1');
select hr_roster_set(format('[{"employee_id":"%s","day":"%s"}]', :'e2', current_date)::jsonb);
select t.as_admin();
select t.ok(not exists (select 1 from hr_roster where employee_id = :'e2'), 'empty cell removes the row');
select t.as_user(:'u1');
select t.fails(format($q$select hr_roster_set('[{"employee_id":"%s","day":"%s","shift_id":"%s"}]'::jsonb)$q$, :'e1', current_date, '00000000-0000-0000-0000-00000000dead'), 'shift not found', 'unknown shift');

-- clock in and out: only for a linked login
select t.as_user(:'uh');
select hr_clock('in');
select t.as_admin();
select t.ok((select clock_in is not null and clock_out is null from hr_attendance where employee_id = :'e1' and day = (now() at time zone 'Asia/Kolkata')::date), 'clocked in');
select t.as_user(:'uh');
select t.fails($q$select hr_clock('in')$q$, 'already clocked in', 'no double clock in');
select hr_clock('out');
select t.as_admin();
select t.ok((select clock_out is not null from hr_attendance where employee_id = :'e1' and day = (now() at time zone 'Asia/Kolkata')::date), 'clocked out');
select t.as_user(:'uh');
select t.fails($q$select hr_clock('out')$q$, 'not clocked in', 'out without in');
select t.as_user(:'uf');
select t.fails($q$select hr_clock('in')$q$, 'not linked', 'unlinked login cannot clock');

-- manager marks and corrects
select t.as_user(:'u1');
select hr_attendance_mark(:'e2', (now() at time zone 'Asia/Kolkata')::date - 1, 'present', '22:05', '06:10', 'night shift');
select t.as_admin();
select t.ok((select clock_out > clock_in and source = 'manager' from hr_attendance where employee_id = :'e2'), 'night shift ends next morning');
select t.as_user(:'u1');
select hr_attendance_mark(:'e2', (now() at time zone 'Asia/Kolkata')::date - 1, 'absent');
select t.as_admin();
select t.ok((select status = 'absent' and clock_in is null from hr_attendance where employee_id = :'e2'), 'corrected to absent');
select t.as_user(:'u1');
select hr_attendance_mark(:'e2', (now() at time zone 'Asia/Kolkata')::date - 1, 'clear');
select t.as_admin();
select t.ok(not exists (select 1 from hr_attendance where employee_id = :'e2'), 'mark cleared');
select t.as_user(:'u1');
select t.fails(format($q$select hr_attendance_mark(%L, current_date + 3, 'present')$q$, :'e2'), 'future', 'no future marks');
select t.as_user(:'uh');
select t.fails(format($q$select hr_attendance_mark(%L, current_date - 1, 'present')$q$, :'e2'), 'only the owner or a manager', 'staff cannot mark others');

-- leave
select hr_leave_request(null, 'casual', current_date + 1, current_date + 3, false, 'family function') as l1 \gset
select t.as_admin();
select t.ok((select days from hr_leaves where id = :'l1') = 2, 'week-off day is not counted (3 days, 1 off)');
select t.as_user(:'uh');
select t.fails(format($q$select hr_leave_request(null, 'sick', %L, %L, false, null)$q$, current_date + 2, current_date + 4), 'already leave', 'overlap refused');
select t.fails(format($q$select hr_leave_request(%L, 'sick', %L, %L, false, null)$q$, :'e2', current_date + 10, current_date + 11), 'not allowed', 'cannot ask for someone else');
select hr_leave_request(null, 'sick', current_date + 20, current_date + 20, true, null) as l2 \gset
select t.as_admin();
select t.ok((select days from hr_leaves where id = :'l2') = 0.5, 'half day');
select t.as_user(:'uh');
select t.fails(format($q$select hr_leave_request(null, 'sick', %L, %L, true, null)$q$, current_date + 30, current_date + 31), 'half day is one day', 'half day is one day');
select t.fails(format($q$select hr_leave_decide(%L, true)$q$, :'l1'), 'only the owner or a manager', 'staff cannot approve');
select hr_leave_cancel(:'l2');
select t.as_admin();
select t.ok((select status = 'cancelled' from hr_leaves where id = :'l2'), 'own pending leave cancelled');
select t.as_user(:'uh');
select t.as_user(:'u1');
select hr_leave_decide(:'l1', true, 'enjoy');
select t.as_admin();
select t.ok((select status = 'approved' and decision_note = 'enjoy' from hr_leaves where id = :'l1'), 'approved');
select t.as_user(:'u1');
select t.fails(format($q$select hr_leave_decide(%L, false)$q$, :'l1'), 'not waiting', 'cannot decide twice');
select hr_leave_request(:'e2', 'unpaid', current_date + 40, current_date + 41, false, 'manager entered') as l3 \gset
select t.as_admin();
select t.ok((select employee_id = :'e2' from hr_leaves where id = :'l3'), 'manager can enter leave for someone');
select t.as_user(:'u1');
select hr_leave_cancel(:'l3');

-- settings
select hr_settings_save('{"leave_allowance":{"casual":10,"sick":5,"earned":12},"late_grace_min":10}'::jsonb);
select t.ok((hr_get(current_date, current_date + 6)->'settings'->'leave_allowance'->>'casual') = '10', 'allowance saved');
select t.fails($q$select hr_settings_save('{"leave_allowance":{"casual":-1}}'::jsonb)$q$, 'invalid leave allowance', 'bad allowance');
select t.fails($q$select hr_settings_save('{"leave_allowance":{"holiday":5}}'::jsonb)$q$, 'invalid leave allowance', 'unknown leave type');

-- who sees what
select t.ok(jsonb_array_length(hr_get(current_date - 3, current_date + 6)->'employees') = 2, 'owner sees both');
select t.as_user(:'uh');
select t.ok(jsonb_array_length(hr_get(current_date - 3, current_date + 6)->'employees') = 1, 'housekeeper sees only herself');
select t.ok(hr_get(current_date - 3, current_date + 6)->'employees'->0->>'title' = 'Senior housekeeper', 'own record readable');
select t.ok(not exists (select 1 from jsonb_array_elements(hr_get(current_date - 3, current_date + 6)->'leaves') l where l->>'employee_id' <> :'e1'), 'only own leave');
select t.as_user(:'ua');
select t.ok(jsonb_array_length(hr_get(current_date - 3, current_date + 6)->'employees') = 2, 'accountant sees all names');
select t.ok(hr_get(current_date - 3, current_date + 6)->'employees'->0->>'address' is null and jsonb_array_length(hr_get(current_date - 3, current_date + 6)->'employees'->0->'docs') = 0, 'accountant does not see private details');
select t.fails(format($q$select hr_employee_save('{"name":"Sneaky"}'::jsonb)$q$), 'only the owner or a manager', 'accountant cannot add people');
select t.as_user(:'ub');
select t.ok(jsonb_array_length(hr_get(current_date - 3, current_date + 6)->'employees') = 0, 'other hotel sees none of them');
select t.fails(format($q$select hr_employee_status(%L, 'left')$q$, :'e1'), 'employee not found', 'other hotel cannot change them');
select t.fails(format($q$select hr_leave_decide(%L, true)$q$, :'l1'), 'not waiting', 'other hotel cannot decide leave');

-- someone who leaves drops off the future roster
select t.as_user(:'u1');
select hr_roster_set(format('[{"employee_id":"%s","day":"%s","shift_id":"%s"}]', :'e2', current_date + 5, :'s1')::jsonb);
select hr_employee_status(:'e2', 'left');
select t.as_admin();
select t.ok(not exists (select 1 from hr_roster where employee_id = :'e2' and day > current_date) and (select status = 'left' and left_on is not null from employees where id = :'e2'), 'left: off the future roster');
select t.as_user(:'u1');
select t.fails(format($q$select hr_roster_set('[{"employee_id":"%s","day":"%s","shift_id":"%s"}]'::jsonb)$q$, :'e2', current_date + 6, :'s1'), 'employee not found', 'cannot roster someone who left');
-- table not open directly
select t.as_user(:'u1');
select t.fails($q$select * from employees$q$, 'permission denied', 'tables are closed');
