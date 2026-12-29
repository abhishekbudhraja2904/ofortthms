-- 0062: people and HR, part 2. Payroll (owner only), monthly reviews, hiring.
-- Salary is private: only the owner can read or change pay. A person can read their own finished payslips.
-- Managers (and the owner) keep reviews and hiring. All access is through these functions.

create table if not exists hr_pay_profiles (
  employee_id  uuid primary key references employees(id) on delete cascade,
  hotel_id     uuid not null references hotels(id) on delete cascade,
  pay_type     text not null default 'monthly' check (pay_type in ('monthly','daily')),
  basic        numeric(12,2) not null default 0 check (basic >= 0),
  hra          numeric(12,2) not null default 0 check (hra >= 0),
  other        numeric(12,2) not null default 0 check (other >= 0),
  pf           boolean not null default false,
  esi          boolean not null default false,
  pt           boolean not null default false,
  ot_eligible  boolean not null default false,
  bank_holder  text check (bank_holder is null or length(bank_holder) <= 120),
  bank_account text check (bank_account is null or length(bank_account) <= 40),
  bank_ifsc    text check (bank_ifsc is null or length(bank_ifsc) <= 20)
);
create table if not exists hr_pay_settings (
  hotel_id       uuid primary key references hotels(id) on delete cascade,
  settings       jsonb not null default '{}'::jsonb
);
create table if not exists hr_advances (
  id           uuid primary key default gen_random_uuid(),
  hotel_id     uuid not null references hotels(id) on delete cascade,
  employee_id  uuid not null references employees(id) on delete cascade,
  amount       numeric(12,2) not null check (amount > 0),
  given_on     date not null default current_date,
  monthly      numeric(12,2) not null check (monthly > 0),
  recovered    numeric(12,2) not null default 0,
  note         text check (note is null or length(note) <= 200),
  closed       boolean not null default false
);
create table if not exists hr_payruns (
  id          uuid primary key default gen_random_uuid(),
  hotel_id    uuid not null references hotels(id) on delete cascade,
  month       date not null,
  status      text not null default 'final' check (status in ('final','paid')),
  paid_on     date,
  totals      jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),
  created_by  uuid default auth.uid(),
  unique (hotel_id, month)
);
create table if not exists hr_payslips (
  id           uuid primary key default gen_random_uuid(),
  run_id       uuid not null references hr_payruns(id) on delete cascade,
  hotel_id     uuid not null references hotels(id) on delete cascade,
  employee_id  uuid not null references employees(id) on delete cascade,
  data         jsonb not null,
  net          numeric(12,2) not null,
  unique (run_id, employee_id)
);
create table if not exists hr_reviews (
  id           uuid primary key default gen_random_uuid(),
  hotel_id     uuid not null references hotels(id) on delete cascade,
  employee_id  uuid not null references employees(id) on delete cascade,
  month        date not null,
  ratings      jsonb not null default '{}'::jsonb,
  note         text check (note is null or length(note) <= 1000),
  by_name      text,
  updated_at   timestamptz not null default now(),
  unique (employee_id, month)
);
create table if not exists hr_openings (
  id          uuid primary key default gen_random_uuid(),
  hotel_id    uuid not null references hotels(id) on delete cascade,
  title       text not null check (length(trim(title)) between 1 and 100),
  department  text not null default 'other' check (department in ('front_desk','housekeeping','restaurant','kitchen','maintenance','security','accounts','management','other')),
  positions   int not null default 1 check (positions between 1 and 100),
  status      text not null default 'open' check (status in ('open','closed')),
  notes       text check (notes is null or length(notes) <= 1000),
  created_at  timestamptz not null default now()
);
create table if not exists hr_candidates (
  id          uuid primary key default gen_random_uuid(),
  hotel_id    uuid not null references hotels(id) on delete cascade,
  opening_id  uuid not null references hr_openings(id) on delete cascade,
  name        text not null check (length(trim(name)) between 1 and 120),
  phone       text check (phone is null or length(phone) <= 30),
  source      text check (source is null or length(source) <= 80),
  stage       text not null default 'applied' check (stage in ('applied','shortlisted','interview','offer','joined','rejected')),
  interview_on date,
  expected_pay text check (expected_pay is null or length(expected_pay) <= 60),
  notes       text check (notes is null or length(notes) <= 1000),
  created_at  timestamptz not null default now()
);
create index if not exists hr_candidates_opening on hr_candidates (opening_id);
alter table hr_pay_profiles enable row level security; alter table hr_pay_settings enable row level security; alter table hr_advances enable row level security;
alter table hr_payruns enable row level security; alter table hr_payslips enable row level security; alter table hr_reviews enable row level security;
alter table hr_openings enable row level security; alter table hr_candidates enable row level security;
revoke all on hr_pay_profiles, hr_pay_settings, hr_advances, hr_payruns, hr_payslips, hr_reviews, hr_openings, hr_candidates from public, anon, authenticated;

create or replace function hr_owner() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare w record;
begin
  select * into w from hr_who();
  if w.o_role <> 'owner' then raise exception 'only the owner can do this'; end if;
  return w.o_hotel;
end $$;

-- ---------------------------------------------------------------- payroll
create or replace function pay_get(p_month date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare h uuid := hr_owner(); m date := date_trunc('month', p_month)::date; r hr_payruns;
begin
  select * into r from hr_payruns where hotel_id = h and month = m;
  return jsonb_build_object(
    'settings', coalesce((select settings from hr_pay_settings where hotel_id = h), '{}'::jsonb),
    'profiles', coalesce((select jsonb_agg(to_jsonb(p) - 'hotel_id') from hr_pay_profiles p where p.hotel_id = h), '[]'::jsonb),
    'advances', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'employee_id', a.employee_id, 'amount', a.amount, 'given_on', a.given_on, 'monthly', a.monthly, 'recovered', a.recovered, 'note', a.note, 'closed', a.closed) order by a.given_on desc) from hr_advances a where a.hotel_id = h), '[]'::jsonb),
    'run', case when r.id is null then null else jsonb_build_object('id', r.id, 'month', r.month, 'status', r.status, 'paid_on', r.paid_on, 'totals', r.totals) end,
    'slips', case when r.id is null then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('employee_id', s.employee_id, 'data', s.data, 'net', s.net)) from hr_payslips s where s.run_id = r.id), '[]'::jsonb) end);
end $$;

create or replace function pay_profile_save(p_employee uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid := hr_owner();
begin
  if not exists (select 1 from employees where id = p_employee and hotel_id = h) then raise exception 'employee not found'; end if;
  if coalesce(p->>'pay_type', 'monthly') not in ('monthly','daily') then raise exception 'invalid pay type'; end if;
  insert into hr_pay_profiles (employee_id, hotel_id, pay_type, basic, hra, other, pf, esi, pt, ot_eligible, bank_holder, bank_account, bank_ifsc)
  values (p_employee, h, coalesce(p->>'pay_type', 'monthly'), coalesce((p->>'basic')::numeric, 0), coalesce((p->>'hra')::numeric, 0), coalesce((p->>'other')::numeric, 0),
          coalesce((p->>'pf')::boolean, false), coalesce((p->>'esi')::boolean, false), coalesce((p->>'pt')::boolean, false), coalesce((p->>'ot_eligible')::boolean, false),
          left(nullif(trim(p->>'bank_holder'), ''), 120), left(nullif(trim(p->>'bank_account'), ''), 40), left(upper(nullif(trim(p->>'bank_ifsc'), '')), 20))
  on conflict (employee_id) do update set pay_type = excluded.pay_type, basic = excluded.basic, hra = excluded.hra, other = excluded.other, pf = excluded.pf, esi = excluded.esi, pt = excluded.pt,
    ot_eligible = excluded.ot_eligible, bank_holder = excluded.bank_holder, bank_account = excluded.bank_account, bank_ifsc = excluded.bank_ifsc;
end $$;

create or replace function pay_settings_save(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid := hr_owner();
begin
  if jsonb_typeof(p) <> 'object' or length(p::text) > 2000 then raise exception 'invalid settings'; end if;
  insert into hr_pay_settings (hotel_id, settings) values (h, p) on conflict (hotel_id) do update set settings = excluded.settings;
end $$;

create or replace function pay_advance_add(p_employee uuid, p_amount numeric, p_monthly numeric, p_note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare h uuid := hr_owner(); v_id uuid;
begin
  if not exists (select 1 from employees where id = p_employee and hotel_id = h) then raise exception 'employee not found'; end if;
  if p_amount is null or p_amount <= 0 or p_monthly is null or p_monthly <= 0 then raise exception 'enter the amount and the monthly recovery'; end if;
  insert into hr_advances (hotel_id, employee_id, amount, monthly, note) values (h, p_employee, p_amount, least(p_monthly, p_amount), left(nullif(trim(p_note), ''), 200)) returning hr_advances.id into v_id;
  return v_id;
end $$;
create or replace function pay_advance_close(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid := hr_owner();
begin
  update hr_advances set closed = true where id = p_id and hotel_id = h;
end $$;

-- Keeps one finished pay run per month. The sums are checked here, so a tampered client cannot save slips that do not add up.
create or replace function pay_run_finalize(p_month date, p_slips jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare h uuid := hr_owner(); m date := date_trunc('month', p_month)::date; v_id uuid; x jsonb; adv jsonb; tn numeric := 0; tg numeric := 0; n int := 0; net numeric;
begin
  if jsonb_typeof(p_slips) <> 'array' or jsonb_array_length(p_slips) = 0 or jsonb_array_length(p_slips) > 500 then raise exception 'no payslips to save'; end if;
  if exists (select 1 from hr_payruns where hotel_id = h and month = m) then raise exception 'this month is already finalised'; end if;
  insert into hr_payruns (hotel_id, month) values (h, m) returning hr_payruns.id into v_id;
  for x in select * from jsonb_array_elements(p_slips) loop
    if not exists (select 1 from employees where id = (x->>'employee_id')::uuid and hotel_id = h) then raise exception 'employee not found'; end if;
    net := (x->>'net')::numeric;
    if net is null or net < 0 or abs((x->>'gross')::numeric - (x->>'deductions')::numeric - net) > 1 then raise exception 'a payslip does not add up'; end if;
    insert into hr_payslips (run_id, hotel_id, employee_id, data, net) values (v_id, h, (x->>'employee_id')::uuid, x, net);
    tn := tn + net; tg := tg + (x->>'gross')::numeric; n := n + 1;
    for adv in select * from jsonb_array_elements(coalesce(x->'advance_recoveries', '[]'::jsonb)) loop
      update hr_advances set recovered = recovered + (adv->>'amount')::numeric, closed = (recovered + (adv->>'amount')::numeric) >= amount
        where id = (adv->>'id')::uuid and hotel_id = h and employee_id = (x->>'employee_id')::uuid;
    end loop;
  end loop;
  update hr_payruns set totals = jsonb_build_object('gross', tg, 'net', tn, 'people', n) where id = v_id;
  return v_id;
end $$;
create or replace function pay_run_paid(p_month date, p_on date) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid := hr_owner();
begin
  update hr_payruns set status = 'paid', paid_on = coalesce(p_on, hr_today()) where hotel_id = h and month = date_trunc('month', p_month)::date and status = 'final';
  if not found then raise exception 'nothing to mark as paid'; end if;
end $$;
-- Reopen a month that has not been paid: removes its slips and gives back the advance recoveries.
create or replace function pay_run_reopen(p_month date) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid := hr_owner(); r hr_payruns; s record; adv jsonb;
begin
  select * into r from hr_payruns where hotel_id = h and month = date_trunc('month', p_month)::date;
  if not found then raise exception 'that month is not finalised'; end if;
  if r.status = 'paid' then raise exception 'a paid month cannot be reopened'; end if;
  for s in select * from hr_payslips where run_id = r.id loop
    for adv in select * from jsonb_array_elements(coalesce(s.data->'advance_recoveries', '[]'::jsonb)) loop
      update hr_advances set recovered = greatest(0, recovered - (adv->>'amount')::numeric), closed = false where id = (adv->>'id')::uuid and hotel_id = h;
    end loop;
  end loop;
  delete from hr_payruns where id = r.id;
end $$;

-- A person's own finished payslips (only once the month is finalised).
create or replace function my_payslips() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare w record;
begin
  select * into w from hr_who();
  if w.o_emp is null then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('month', r.month, 'status', r.status, 'paid_on', r.paid_on, 'data', s.data, 'net', s.net) order by r.month desc)
    from hr_payslips s join hr_payruns r on r.id = s.run_id where s.employee_id = w.o_emp and s.hotel_id = w.o_hotel), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------- reviews
create or replace function review_get(p_month date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare h uuid := hr_manager();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('employee_id', r.employee_id, 'month', r.month, 'ratings', r.ratings, 'note', r.note, 'by', r.by_name, 'updated_at', r.updated_at))
    from hr_reviews r where r.hotel_id = h and r.month between (date_trunc('month', p_month) - interval '5 months')::date and date_trunc('month', p_month)::date), '[]'::jsonb);
end $$;
create or replace function review_save(p_employee uuid, p_month date, p_ratings jsonb, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid := hr_manager(); k text; nm text;
begin
  if not exists (select 1 from employees where id = p_employee and hotel_id = h) then raise exception 'employee not found'; end if;
  if jsonb_typeof(p_ratings) <> 'object' then raise exception 'invalid ratings'; end if;
  for k in select jsonb_object_keys(p_ratings) loop
    if k not in ('punctuality','quality','attitude','teamwork') or jsonb_typeof(p_ratings->k) <> 'number' or (p_ratings->>k)::numeric not between 1 and 5 then raise exception 'ratings are 1 to 5'; end if;
  end loop;
  select display_name into nm from hotel_members where hotel_id = h and user_id = auth.uid();
  insert into hr_reviews (hotel_id, employee_id, month, ratings, note, by_name) values (h, p_employee, date_trunc('month', p_month)::date, p_ratings, left(nullif(trim(p_note), ''), 1000), nm)
  on conflict (employee_id, month) do update set ratings = excluded.ratings, note = excluded.note, by_name = excluded.by_name, updated_at = now();
end $$;

-- ---------------------------------------------------------------- hiring
create or replace function hiring_get() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare h uuid := hr_manager();
begin
  return jsonb_build_object(
    'openings', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'title', o.title, 'department', o.department, 'positions', o.positions, 'status', o.status, 'notes', o.notes, 'created_at', o.created_at) order by o.status = 'closed', o.created_at desc) from hr_openings o where o.hotel_id = h), '[]'::jsonb),
    'candidates', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'opening_id', c.opening_id, 'name', c.name, 'phone', c.phone, 'source', c.source, 'stage', c.stage, 'interview_on', c.interview_on, 'expected_pay', c.expected_pay, 'notes', c.notes, 'created_at', c.created_at) order by c.created_at desc) from hr_candidates c where c.hotel_id = h), '[]'::jsonb));
end $$;
create or replace function hiring_opening_save(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare h uuid := hr_manager(); v_id uuid := nullif(p->>'id', '')::uuid;
begin
  if length(trim(coalesce(p->>'title', ''))) = 0 then raise exception 'job title is required'; end if;
  if v_id is null then
    insert into hr_openings (hotel_id, title, department, positions, status, notes) values (h, trim(p->>'title'), coalesce(nullif(p->>'department', ''), 'other'), coalesce((p->>'positions')::int, 1), coalesce(nullif(p->>'status', ''), 'open'), nullif(trim(p->>'notes'), '')) returning hr_openings.id into v_id;
  else
    update hr_openings set title = trim(p->>'title'), department = coalesce(nullif(p->>'department', ''), 'other'), positions = coalesce((p->>'positions')::int, 1), status = coalesce(nullif(p->>'status', ''), 'open'), notes = nullif(trim(p->>'notes'), '') where hr_openings.id = v_id and hotel_id = h;
    if not found then raise exception 'opening not found'; end if;
  end if;
  return v_id;
end $$;
create or replace function hiring_opening_delete(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid := hr_manager();
begin
  delete from hr_openings where id = p_id and hotel_id = h;
end $$;
create or replace function hiring_candidate_save(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare h uuid := hr_manager(); v_id uuid := nullif(p->>'id', '')::uuid; o uuid := (p->>'opening_id')::uuid;
begin
  if length(trim(coalesce(p->>'name', ''))) = 0 then raise exception 'name is required'; end if;
  if not exists (select 1 from hr_openings where id = o and hotel_id = h) then raise exception 'opening not found'; end if;
  if v_id is null then
    insert into hr_candidates (hotel_id, opening_id, name, phone, source, stage, interview_on, expected_pay, notes)
    values (h, o, trim(p->>'name'), nullif(trim(p->>'phone'), ''), nullif(trim(p->>'source'), ''), coalesce(nullif(p->>'stage', ''), 'applied'), nullif(p->>'interview_on', '')::date, nullif(trim(p->>'expected_pay'), ''), nullif(trim(p->>'notes'), '')) returning hr_candidates.id into v_id;
  else
    update hr_candidates set opening_id = o, name = trim(p->>'name'), phone = nullif(trim(p->>'phone'), ''), source = nullif(trim(p->>'source'), ''), stage = coalesce(nullif(p->>'stage', ''), 'applied'),
      interview_on = nullif(p->>'interview_on', '')::date, expected_pay = nullif(trim(p->>'expected_pay'), ''), notes = nullif(trim(p->>'notes'), '') where hr_candidates.id = v_id and hotel_id = h;
    if not found then raise exception 'candidate not found'; end if;
  end if;
  return v_id;
end $$;
create or replace function hiring_candidate_stage(p_id uuid, p_stage text) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid := hr_manager();
begin
  if p_stage not in ('applied','shortlisted','interview','offer','joined','rejected') then raise exception 'invalid stage'; end if;
  update hr_candidates set stage = p_stage where id = p_id and hotel_id = h;
  if not found then raise exception 'candidate not found'; end if;
end $$;
create or replace function hiring_candidate_delete(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid := hr_manager();
begin
  delete from hr_candidates where id = p_id and hotel_id = h;
end $$;

revoke all on function hr_owner(), pay_get(date), pay_profile_save(uuid, jsonb), pay_settings_save(jsonb), pay_advance_add(uuid, numeric, numeric, text), pay_advance_close(uuid), pay_run_finalize(date, jsonb),
  pay_run_paid(date, date), pay_run_reopen(date), my_payslips(), review_get(date), review_save(uuid, date, jsonb, text), hiring_get(), hiring_opening_save(jsonb), hiring_opening_delete(uuid),
  hiring_candidate_save(jsonb), hiring_candidate_stage(uuid, text), hiring_candidate_delete(uuid) from public, anon;
grant execute on function pay_get(date), pay_profile_save(uuid, jsonb), pay_settings_save(jsonb), pay_advance_add(uuid, numeric, numeric, text), pay_advance_close(uuid), pay_run_finalize(date, jsonb),
  pay_run_paid(date, date), pay_run_reopen(date), my_payslips(), review_get(date), review_save(uuid, date, jsonb, text), hiring_get(), hiring_opening_save(jsonb), hiring_opening_delete(uuid),
  hiring_candidate_save(jsonb), hiring_candidate_stage(uuid, text), hiring_candidate_delete(uuid) to authenticated;
