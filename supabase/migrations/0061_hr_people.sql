-- 0061: people and HR, part 1. Employee records, shifts and roster, attendance, leave.
-- Owner and manager manage everything. The accountant can read names, jobs, attendance and leave (for payroll later), not private details.
-- Anyone else only sees their own record, once the owner links their login to an employee. All access is through these functions.

create table if not exists employees (
  id              uuid primary key default gen_random_uuid(),
  hotel_id        uuid not null references hotels(id) on delete cascade,
  code            text not null,
  name            text not null check (length(trim(name)) between 1 and 120),
  phone           text check (phone is null or length(phone) <= 30),
  email           text check (email is null or length(email) <= 200),
  address         text check (address is null or length(address) <= 500),
  emergency_name  text check (emergency_name is null or length(emergency_name) <= 120),
  emergency_phone text check (emergency_phone is null or length(emergency_phone) <= 30),
  title           text check (title is null or length(title) <= 80),
  department      text not null default 'other' check (department in ('front_desk','housekeeping','restaurant','kitchen','maintenance','security','accounts','management','other')),
  employment      text not null default 'permanent' check (employment in ('permanent','daily_wage','contract')),
  joined_on       date,
  left_on         date,
  status          text not null default 'active' check (status in ('active','notice','left')),
  user_id         uuid,
  docs            jsonb not null default '[]'::jsonb,
  notes           text check (notes is null or length(notes) <= 1000),
  created_at      timestamptz not null default now(),
  unique (hotel_id, code)
);
create unique index if not exists employees_user on employees (hotel_id, user_id) where user_id is not null;
create table if not exists hr_shifts (
  id        uuid primary key default gen_random_uuid(),
  hotel_id  uuid not null references hotels(id) on delete cascade,
  name      text not null check (length(trim(name)) between 1 and 40),
  starts    time not null,
  ends      time not null,
  department text check (department is null or department in ('front_desk','housekeeping','restaurant','kitchen','maintenance','security','accounts','management','other'))
);
create table if not exists hr_roster (
  hotel_id    uuid not null references hotels(id) on delete cascade,
  employee_id uuid not null references employees(id) on delete cascade,
  day         date not null,
  shift_id    uuid references hr_shifts(id) on delete cascade,
  off         boolean not null default false,
  primary key (employee_id, day),
  check (off or shift_id is not null)
);
create index if not exists hr_roster_day on hr_roster (hotel_id, day);
create table if not exists hr_attendance (
  hotel_id    uuid not null references hotels(id) on delete cascade,
  employee_id uuid not null references employees(id) on delete cascade,
  day         date not null,
  status      text not null default 'present' check (status in ('present','half_day','absent')),
  clock_in    timestamptz,
  clock_out   timestamptz,
  source      text not null default 'self' check (source in ('self','manager')),
  note        text check (note is null or length(note) <= 300),
  updated_by  uuid default auth.uid(),
  updated_at  timestamptz not null default now(),
  primary key (employee_id, day)
);
create index if not exists hr_attendance_day on hr_attendance (hotel_id, day);
create table if not exists hr_leaves (
  id          uuid primary key default gen_random_uuid(),
  hotel_id    uuid not null references hotels(id) on delete cascade,
  employee_id uuid not null references employees(id) on delete cascade,
  kind        text not null check (kind in ('casual','sick','earned','unpaid')),
  from_day    date not null,
  to_day      date not null,
  half        boolean not null default false,
  days        numeric(5,1) not null,
  reason      text check (reason is null or length(reason) <= 500),
  status      text not null default 'pending' check (status in ('pending','approved','rejected','cancelled')),
  decided_by  uuid,
  decided_at  timestamptz,
  decision_note text check (decision_note is null or length(decision_note) <= 500),
  created_at  timestamptz not null default now(),
  check (to_day >= from_day),
  check (not half or from_day = to_day)
);
create index if not exists hr_leaves_emp on hr_leaves (employee_id, from_day);
create table if not exists hr_settings (
  hotel_id        uuid primary key references hotels(id) on delete cascade,
  leave_allowance jsonb not null default '{"casual":12,"sick":6,"earned":15}'::jsonb,
  late_grace_min  int not null default 15 check (late_grace_min between 0 and 120)
);
alter table employees enable row level security;
alter table hr_shifts enable row level security;
alter table hr_roster enable row level security;
alter table hr_attendance enable row level security;
alter table hr_leaves enable row level security;
alter table hr_settings enable row level security;
revoke all on employees, hr_shifts, hr_roster, hr_attendance, hr_leaves, hr_settings from public, anon, authenticated;

-- Who is asking: their hotel, job and own employee record (if linked).
create or replace function hr_who(out o_hotel uuid, out o_role text, out o_emp uuid)
language plpgsql stable security definer set search_path = public as $$
begin
  select m.hotel_id, m.role into o_hotel, o_role from hotel_members m where m.user_id = auth.uid() and m.active limit 1;
  if o_hotel is null then raise exception 'not allowed'; end if;
  select e.id into o_emp from employees e where e.hotel_id = o_hotel and e.user_id = auth.uid() and e.status <> 'left';
end $$;
create or replace function hr_manager() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare w record;
begin
  select * into w from hr_who();
  if w.o_role not in ('owner','manager') then raise exception 'only the owner or a manager can do this'; end if;
  return w.o_hotel;
end $$;
create or replace function hr_today() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;

create or replace function hr_get(p_from date, p_to date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare w record; wide boolean; is_mgr boolean; y date;
begin
  select * into w from hr_who();
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then raise exception 'invalid dates'; end if;
  wide := w.o_role in ('owner','manager','accountant');
  is_mgr := w.o_role in ('owner','manager');
  y := make_date(extract(year from p_to)::int, 1, 1);
  insert into hr_settings (hotel_id) values (w.o_hotel) on conflict do nothing;
  return jsonb_build_object(
    'me', jsonb_build_object('role', w.o_role, 'employee_id', w.o_emp, 'manage', is_mgr, 'today', hr_today()),
    'settings', (select jsonb_build_object('leave_allowance', leave_allowance, 'late_grace_min', late_grace_min) from hr_settings where hotel_id = w.o_hotel),
    'shifts', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'starts', to_char(s.starts, 'HH24:MI'), 'ends', to_char(s.ends, 'HH24:MI'), 'department', s.department) order by s.starts) from hr_shifts s where s.hotel_id = w.o_hotel), '[]'::jsonb),
    'employees', coalesce((select jsonb_agg(jsonb_build_object(
        'id', e.id, 'code', e.code, 'name', e.name, 'phone', e.phone, 'title', e.title, 'department', e.department, 'employment', e.employment,
        'joined_on', e.joined_on, 'left_on', e.left_on, 'status', e.status, 'user_id', case when is_mgr then e.user_id end,
        'email', case when is_mgr or e.id = w.o_emp then e.email end,
        'address', case when is_mgr or e.id = w.o_emp then e.address end,
        'emergency_name', case when is_mgr or e.id = w.o_emp then e.emergency_name end,
        'emergency_phone', case when is_mgr or e.id = w.o_emp then e.emergency_phone end,
        'docs', case when is_mgr or e.id = w.o_emp then e.docs else '[]'::jsonb end,
        'notes', case when is_mgr then e.notes end) order by e.status = 'left', e.name)
      from employees e where e.hotel_id = w.o_hotel and (wide or e.id = w.o_emp)), '[]'::jsonb),
    'roster', coalesce((select jsonb_agg(jsonb_build_object('employee_id', r.employee_id, 'day', r.day, 'shift_id', r.shift_id, 'off', r.off)) from hr_roster r where r.hotel_id = w.o_hotel and r.day between p_from and p_to and (wide or r.employee_id = w.o_emp)), '[]'::jsonb),
    'attendance', coalesce((select jsonb_agg(jsonb_build_object('employee_id', a.employee_id, 'day', a.day, 'status', a.status, 'clock_in', a.clock_in, 'clock_out', a.clock_out, 'source', a.source, 'note', a.note)) from hr_attendance a where a.hotel_id = w.o_hotel and a.day between p_from and p_to and (wide or a.employee_id = w.o_emp)), '[]'::jsonb),
    'leaves', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'employee_id', l.employee_id, 'kind', l.kind, 'from_day', l.from_day, 'to_day', l.to_day, 'half', l.half, 'days', l.days, 'reason', l.reason, 'status', l.status, 'decision_note', l.decision_note, 'created_at', l.created_at) order by l.from_day desc) from hr_leaves l where l.hotel_id = w.o_hotel and l.to_day >= least(y, p_from) and l.from_day <= greatest(p_to, make_date(extract(year from p_to)::int, 12, 31)) and (wide or l.employee_id = w.o_emp)), '[]'::jsonb));
end $$;

create or replace function hr_employee_save(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare h uuid := hr_manager(); v_id uuid := nullif(p->>'id', '')::uuid; v_code text; uid uuid := nullif(p->>'user_id', '')::uuid; n int;
begin
  if length(trim(coalesce(p->>'name', ''))) = 0 then raise exception 'name is required'; end if;
  if uid is not null and not exists (select 1 from hotel_members where hotel_id = h and user_id = uid) then raise exception 'that login is not on this hotel'; end if;
  if jsonb_typeof(coalesce(p->'docs', '[]'::jsonb)) <> 'array' or length(coalesce(p->'docs', '[]'::jsonb)::text) > 5000 then raise exception 'invalid documents list'; end if;
  if v_id is null then
    select count(*) + 1 into n from employees where hotel_id = h;
    loop
      v_code := 'E' || lpad(n::text, 3, '0');
      exit when not exists (select 1 from employees where hotel_id = h and employees.code = v_code);
      n := n + 1;
    end loop;
    insert into employees (hotel_id, code, name, phone, email, address, emergency_name, emergency_phone, title, department, employment, joined_on, user_id, docs, notes)
    values (h, v_code, trim(p->>'name'), nullif(trim(p->>'phone'), ''), nullif(trim(p->>'email'), ''), nullif(trim(p->>'address'), ''), nullif(trim(p->>'emergency_name'), ''), nullif(trim(p->>'emergency_phone'), ''),
            nullif(trim(p->>'title'), ''), coalesce(nullif(p->>'department', ''), 'other'), coalesce(nullif(p->>'employment', ''), 'permanent'), nullif(p->>'joined_on', '')::date, uid, coalesce(p->'docs', '[]'::jsonb), nullif(trim(p->>'notes'), ''))
    returning employees.id into v_id;
  else
    update employees e set name = trim(p->>'name'), phone = nullif(trim(p->>'phone'), ''), email = nullif(trim(p->>'email'), ''), address = nullif(trim(p->>'address'), ''),
      emergency_name = nullif(trim(p->>'emergency_name'), ''), emergency_phone = nullif(trim(p->>'emergency_phone'), ''), title = nullif(trim(p->>'title'), ''),
      department = coalesce(nullif(p->>'department', ''), 'other'), employment = coalesce(nullif(p->>'employment', ''), 'permanent'), joined_on = nullif(p->>'joined_on', '')::date,
      user_id = uid, docs = coalesce(p->'docs', '[]'::jsonb), notes = nullif(trim(p->>'notes'), '')
    where e.id = v_id and e.hotel_id = h;
    if not found then raise exception 'employee not found'; end if;
  end if;
  return v_id;
end $$;

create or replace function hr_employee_status(p_id uuid, p_status text, p_left_on date default null) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid := hr_manager();
begin
  if p_status not in ('active','notice','left') then raise exception 'invalid status'; end if;
  update employees set status = p_status, left_on = case when p_status = 'left' then coalesce(p_left_on, hr_today()) else null end where id = p_id and hotel_id = h;
  if not found then raise exception 'employee not found'; end if;
  -- someone who has left does not stay on the future roster, and cannot clock in
  if p_status = 'left' then delete from hr_roster where employee_id = p_id and day > hr_today(); end if;
end $$;

create or replace function hr_shift_save(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare h uuid := hr_manager(); v_id uuid := nullif(p->>'id', '')::uuid;
begin
  if length(trim(coalesce(p->>'name', ''))) = 0 then raise exception 'shift name is required'; end if;
  if v_id is null then
    insert into hr_shifts (hotel_id, name, starts, ends, department) values (h, trim(p->>'name'), (p->>'starts')::time, (p->>'ends')::time, nullif(p->>'department', '')) returning hr_shifts.id into v_id;
  else
    update hr_shifts set name = trim(p->>'name'), starts = (p->>'starts')::time, ends = (p->>'ends')::time, department = nullif(p->>'department', '') where hr_shifts.id = v_id and hotel_id = h;
    if not found then raise exception 'shift not found'; end if;
  end if;
  return v_id;
end $$;
create or replace function hr_shift_delete(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid := hr_manager();
begin
  delete from hr_shifts where id = p_id and hotel_id = h;
end $$;

create or replace function hr_roster_set(p jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare h uuid := hr_manager(); x jsonb; n int := 0; e uuid; d date; s uuid; o boolean;
begin
  if jsonb_typeof(p) <> 'array' or jsonb_array_length(p) > 800 then raise exception 'invalid roster'; end if;
  for x in select * from jsonb_array_elements(p) loop
    e := (x->>'employee_id')::uuid; d := (x->>'day')::date; s := nullif(x->>'shift_id', '')::uuid; o := coalesce((x->>'off')::boolean, false);
    if not exists (select 1 from employees where id = e and hotel_id = h and status <> 'left') then raise exception 'employee not found'; end if;
    if s is not null and not exists (select 1 from hr_shifts where id = s and hotel_id = h) then raise exception 'shift not found'; end if;
    if s is null and not o then
      delete from hr_roster where employee_id = e and day = d;
    else
      insert into hr_roster (hotel_id, employee_id, day, shift_id, off) values (h, e, d, case when o then null else s end, o)
      on conflict (employee_id, day) do update set shift_id = excluded.shift_id, off = excluded.off;
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

-- Clock in or out for the caller's own employee record. A night shift can clock out the next morning.
create or replace function hr_clock(p_action text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare w record; r hr_attendance;
begin
  select * into w from hr_who();
  if w.o_emp is null then raise exception 'your login is not linked to an employee record'; end if;
  if p_action = 'in' then
    select * into r from hr_attendance where employee_id = w.o_emp and day = hr_today();
    if found and r.clock_in is not null and r.clock_out is null then raise exception 'already clocked in'; end if;
    if found and r.clock_out is not null then raise exception 'already clocked out for today'; end if;
    insert into hr_attendance (hotel_id, employee_id, day, status, clock_in, source) values (w.o_hotel, w.o_emp, hr_today(), 'present', now(), 'self')
    on conflict (employee_id, day) do update set clock_in = now(), status = 'present', source = 'self', updated_at = now();
  elsif p_action = 'out' then
    select * into r from hr_attendance where employee_id = w.o_emp and clock_in is not null and clock_out is null and clock_in > now() - interval '20 hours' order by clock_in desc limit 1;
    if not found then raise exception 'you are not clocked in'; end if;
    update hr_attendance set clock_out = now(), updated_at = now() where employee_id = w.o_emp and day = r.day;
  else raise exception 'invalid action'; end if;
  return jsonb_build_object('ok', true);
end $$;

-- A manager marks or corrects one day. Times are HH:MM in Indian time. Removing the status deletes the mark.
create or replace function hr_attendance_mark(p_employee uuid, p_day date, p_status text, p_in text default null, p_out text default null, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid := hr_manager(); ci timestamptz; co timestamptz;
begin
  if not exists (select 1 from employees where id = p_employee and hotel_id = h) then raise exception 'employee not found'; end if;
  if p_day > hr_today() then raise exception 'cannot mark a future day'; end if;
  if p_status is null or p_status = 'clear' then delete from hr_attendance where employee_id = p_employee and day = p_day; return; end if;
  if p_status not in ('present','half_day','absent') then raise exception 'invalid status'; end if;
  ci := case when nullif(p_in, '') is null then null else ((p_day::text || ' ' || p_in)::timestamp at time zone 'Asia/Kolkata') end;
  co := case when nullif(p_out, '') is null then null else ((p_day::text || ' ' || p_out)::timestamp at time zone 'Asia/Kolkata') end;
  if co is not null and ci is not null and co <= ci then co := co + interval '1 day'; end if;
  insert into hr_attendance (hotel_id, employee_id, day, status, clock_in, clock_out, source, note)
  values (h, p_employee, p_day, p_status, case when p_status = 'absent' then null else ci end, case when p_status = 'absent' then null else co end, 'manager', left(nullif(trim(p_note), ''), 300))
  on conflict (employee_id, day) do update set status = excluded.status, clock_in = excluded.clock_in, clock_out = excluded.clock_out, source = 'manager', note = excluded.note, updated_by = auth.uid(), updated_at = now();
end $$;

-- Leave. Days exclude the employee's rostered week-offs. Overlapping pending or approved leave is refused.
create or replace function hr_leave_request(p_employee uuid, p_kind text, p_from date, p_to date, p_half boolean, p_reason text) returns uuid
language plpgsql security definer set search_path = public as $$
declare w record; emp uuid; d numeric; v_id uuid; manage boolean;
begin
  select * into w from hr_who();
  manage := w.o_role in ('owner','manager');
  emp := case when manage and p_employee is not null then p_employee else w.o_emp end;
  if emp is null then raise exception 'your login is not linked to an employee record'; end if;
  if not manage and p_employee is not null and p_employee <> w.o_emp then raise exception 'not allowed'; end if;
  if not exists (select 1 from employees where id = emp and hotel_id = w.o_hotel and status <> 'left') then raise exception 'employee not found'; end if;
  if p_kind not in ('casual','sick','earned','unpaid') then raise exception 'invalid leave type'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 90 then raise exception 'invalid dates'; end if;
  if coalesce(p_half, false) and p_from <> p_to then raise exception 'a half day is one day'; end if;
  if exists (select 1 from hr_leaves where employee_id = emp and status in ('pending','approved') and from_day <= p_to and to_day >= p_from) then raise exception 'there is already leave on those days'; end if;
  d := (p_to - p_from + 1) - (select count(*) from hr_roster where employee_id = emp and off and day between p_from and p_to);
  if coalesce(p_half, false) then d := 0.5; end if;
  if d <= 0 then raise exception 'those days are all week-offs'; end if;
  insert into hr_leaves (hotel_id, employee_id, kind, from_day, to_day, half, days, reason) values (w.o_hotel, emp, p_kind, p_from, p_to, coalesce(p_half, false), d, left(nullif(trim(p_reason), ''), 500)) returning hr_leaves.id into v_id;
  return v_id;
end $$;

create or replace function hr_leave_decide(p_id uuid, p_approve boolean, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid := hr_manager();
begin
  update hr_leaves set status = case when p_approve then 'approved' else 'rejected' end, decided_by = auth.uid(), decided_at = now(), decision_note = left(nullif(trim(p_note), ''), 500)
  where id = p_id and hotel_id = h and status = 'pending';
  if not found then raise exception 'that request is not waiting for a decision'; end if;
end $$;

-- The person (while pending) or a manager (any time before it starts) can cancel.
create or replace function hr_leave_cancel(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare w record; l hr_leaves;
begin
  select * into w from hr_who();
  select * into l from hr_leaves where id = p_id and hotel_id = w.o_hotel;
  if not found then raise exception 'leave not found'; end if;
  if l.status not in ('pending','approved') then raise exception 'that leave is already closed'; end if;
  if w.o_role in ('owner','manager') then
    if l.status = 'approved' and l.from_day <= hr_today() then raise exception 'that leave has already started'; end if;
  elsif l.employee_id is distinct from w.o_emp or l.status <> 'pending' then raise exception 'not allowed';
  end if;
  update hr_leaves set status = 'cancelled' where id = p_id;
end $$;

create or replace function hr_settings_save(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid := hr_manager(); a jsonb := coalesce(p->'leave_allowance', '{}'::jsonb); k text;
begin
  for k in select jsonb_object_keys(a) loop
    if k not in ('casual','sick','earned') or jsonb_typeof(a->k) <> 'number' or (a->>k)::numeric < 0 or (a->>k)::numeric > 365 then raise exception 'invalid leave allowance'; end if;
  end loop;
  insert into hr_settings (hotel_id, leave_allowance, late_grace_min) values (h, a, coalesce((p->>'late_grace_min')::int, 15))
  on conflict (hotel_id) do update set leave_allowance = excluded.leave_allowance, late_grace_min = excluded.late_grace_min;
end $$;

revoke all on function hr_who(), hr_manager(), hr_today(), hr_get(date, date), hr_employee_save(jsonb), hr_employee_status(uuid, text, date), hr_shift_save(jsonb), hr_shift_delete(uuid),
  hr_roster_set(jsonb), hr_clock(text), hr_attendance_mark(uuid, date, text, text, text, text), hr_leave_request(uuid, text, date, date, boolean, text), hr_leave_decide(uuid, boolean, text),
  hr_leave_cancel(uuid), hr_settings_save(jsonb) from public, anon;
grant execute on function hr_get(date, date), hr_employee_save(jsonb), hr_employee_status(uuid, text, date), hr_shift_save(jsonb), hr_shift_delete(uuid), hr_roster_set(jsonb), hr_clock(text),
  hr_attendance_mark(uuid, date, text, text, text, text), hr_leave_request(uuid, text, date, date, boolean, text), hr_leave_decide(uuid, boolean, text), hr_leave_cancel(uuid), hr_settings_save(jsonb) to authenticated;
