-- 0062 tests: payroll (owner only), reviews, hiring.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000581', 'owner58@x'), ('00000000-0000-0000-0000-000000000582', 'mgr58@x'), ('00000000-0000-0000-0000-000000000583', 'hk58@x'), ('00000000-0000-0000-0000-000000000584', 'ob58@x');
\set u1 00000000-0000-0000-0000-000000000581
\set um 00000000-0000-0000-0000-000000000582
\set uh 00000000-0000-0000-0000-000000000583
\set ub 00000000-0000-0000-0000-000000000584
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Pay Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"PY",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select t.as_user(:'ub');
select create_hotel_from_setup($j$
{"hotel":{"name":"Other Pay Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"OY",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as ho \gset
select t.as_admin();
insert into hotel_members (hotel_id, user_id, role, display_name) values (:'hb', :'um', 'manager', 'Mgr'), (:'hb', :'uh', 'housekeeping', 'Hk');
select t.as_user(:'u1');
select hr_employee_save(format('{"name":"Sunita","department":"housekeeping","user_id":"%s"}', :'uh')::jsonb) as e1 \gset
select hr_employee_save('{"name":"Raju","department":"front_desk"}'::jsonb) as e2 \gset

-- pay profiles: owner only
select pay_profile_save(:'e1', '{"pay_type":"monthly","basic":12000,"hra":3000,"other":1000,"pf":true,"esi":true,"bank_holder":"Sunita","bank_account":"1234567890","bank_ifsc":"hdfc0001234"}'::jsonb);
select t.ok((pay_get(current_date)->'profiles'->0->>'bank_ifsc') = 'HDFC0001234', 'profile saved, IFSC upper-cased');
select t.fails(format($q$select pay_profile_save(%L, '{"pay_type":"weekly"}'::jsonb)$q$, :'e1'), 'invalid pay type', 'bad pay type');
select t.fails(format($q$select pay_profile_save(%L, '{}'::jsonb)$q$, '00000000-0000-0000-0000-00000000dead'), 'employee not found', 'unknown employee');
select pay_settings_save('{"pf_ceiling":15000}'::jsonb);
select t.ok((pay_get(current_date)->'settings'->>'pf_ceiling') = '15000', 'settings saved');
select t.as_user(:'um');
select t.fails($q$select pay_get(current_date)$q$, 'only the owner', 'manager cannot read pay');
select t.fails(format($q$select pay_profile_save(%L, '{"basic":1}'::jsonb)$q$, :'e1'), 'only the owner', 'manager cannot set pay');
select t.as_user(:'uh');
select t.fails($q$select pay_get(current_date)$q$, 'only the owner', 'staff cannot read pay');
select t.ok(my_payslips() = '[]'::jsonb, 'no payslips yet');

-- advances
select t.as_user(:'u1');
select pay_advance_add(:'e1', 5000, 2000, 'festival') as a1 \gset
select t.fails(format($q$select pay_advance_add(%L, 0, 100, null)$q$, :'e1'), 'enter the amount', 'advance needs an amount');

-- finalise: sums must add up
select t.fails(format($q$select pay_run_finalize('2026-11-10', '[{"employee_id":"%s","gross":10000,"deductions":1000,"net":8000}]'::jsonb)$q$, :'e1'), 'does not add up', 'tampered slip refused');
select t.fails($q$select pay_run_finalize('2026-11-10', '[]'::jsonb)$q$, 'no payslips', 'empty run refused');
select pay_run_finalize('2026-11-10', format('[{"employee_id":"%s","gross":10000,"deductions":3000,"net":7000,"advance_recoveries":[{"id":"%s","amount":2000}]},{"employee_id":"%s","gross":5000,"deductions":0,"net":5000}]', :'e1', :'a1', :'e2')::jsonb) as r1 \gset
select t.as_admin();
select t.ok((select totals->>'net' = '12000' and totals->>'people' = '2' from hr_payruns where id = :'r1'), 'totals computed on the server');
select t.ok((select recovered = 2000 and not closed from hr_advances where id = :'a1'), 'advance recovery applied');
select t.as_user(:'u1');
select t.fails($q$select pay_run_finalize('2026-11-25', '[{"employee_id":"x","gross":1,"deductions":0,"net":1}]'::jsonb)$q$, 'already finalised', 'one run per month');
select t.ok((pay_get('2026-11-20')->'run'->>'status') = 'final', 'run visible');

-- own payslip
select t.as_user(:'uh');
select t.ok(jsonb_array_length(my_payslips()) = 1 and (my_payslips()->0->>'net')::numeric = 7000, 'employee sees their own slip, not others');
select t.as_user(:'um');
select t.ok(my_payslips() = '[]'::jsonb, 'unlinked login sees none');

-- reopen and pay
select t.as_user(:'u1');
select pay_run_reopen('2026-11-01');
select t.as_admin();
select t.ok((select recovered = 0 from hr_advances where id = :'a1') and not exists (select 1 from hr_payruns where hotel_id = :'hb'), 'reopen gives back the advance and removes the run');
select t.as_user(:'u1');
select pay_run_finalize('2026-11-10', format('[{"employee_id":"%s","gross":5000,"deductions":0,"net":5000}]', :'e2')::jsonb);
select pay_run_paid('2026-11-10', '2026-12-01');
select t.fails($q$select pay_run_reopen('2026-11-10')$q$, 'cannot be reopened', 'paid month is locked');
select t.fails($q$select pay_run_paid('2026-11-10', null)$q$, 'nothing to mark', 'cannot pay twice');
select t.as_user(:'ub');
select t.ok(pay_get('2026-11-10') is not null and (pay_get('2026-11-10')->'run') = 'null'::jsonb, 'other hotel sees no run');

-- reviews: managers
select t.as_user(:'um');
select review_save(:'e1', '2026-12-15', '{"punctuality":4,"quality":5,"attitude":3,"teamwork":4}'::jsonb, 'Good month');
select review_save(:'e1', '2026-12-20', '{"punctuality":5,"quality":5,"attitude":5,"teamwork":5}'::jsonb, 'Even better');
select t.ok(jsonb_array_length(review_get('2026-12-01')) = 1 and (review_get('2026-12-01')->0->'ratings'->>'punctuality') = '5', 'one review per person per month, edited');
select t.fails(format($q$select review_save(%L, '2026-12-01', '{"punctuality":6}'::jsonb, null)$q$, :'e1'), 'ratings are 1 to 5', 'rating range');
select t.fails(format($q$select review_save(%L, '2026-12-01', '{"speed":3}'::jsonb, null)$q$, :'e1'), 'ratings are 1 to 5', 'unknown criterion');
select t.as_user(:'uh');
select t.fails($q$select review_get('2026-12-01')$q$, 'only the owner or a manager', 'staff cannot read reviews');

-- hiring
select t.as_user(:'um');
select hiring_opening_save('{"title":"Housekeeping attendant","department":"housekeeping","positions":2}'::jsonb) as o1 \gset
select hiring_candidate_save(format('{"opening_id":"%s","name":"Asha","phone":"9811100003","source":"Walk-in"}', :'o1')::jsonb) as c1 \gset
select hiring_candidate_stage(:'c1', 'interview');
select t.ok((hiring_get()->'candidates'->0->>'stage') = 'interview', 'stage moved');
select t.fails(format($q$select hiring_candidate_stage(%L, 'hired')$q$, :'c1'), 'invalid stage', 'unknown stage');
select t.fails($q$select hiring_opening_save('{"title":" "}'::jsonb)$q$, 'job title is required', 'title required');
select t.as_user(:'ub');
select t.ok(jsonb_array_length(hiring_get()->'openings') = 0, 'other hotel sees no openings');
select t.as_user(:'um');
select hiring_opening_delete(:'o1');
select t.ok(jsonb_array_length(hiring_get()->'candidates') = 0, 'deleting an opening removes its candidates');
