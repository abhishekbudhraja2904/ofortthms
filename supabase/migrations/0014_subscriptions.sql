-- Stage 1.14: subscription control, run by hand by the platform owner (OFORT / Daftar Labs).
--
-- Uses the existing `licences` table: one row per hotel is the hotel's subscription.
--   valid_until   the last day the hotel has paid for
--   status        'suspended' or 'cancelled' stops the hotel at once (read-only)
--   price         {"monthly": 4999} is just a note for the platform owner
-- New columns: warn_days (reminder starts this many days before valid_until), grace_days (after valid_until the
-- hotel keeps working with a warning; after that it becomes read-only) and message (an optional note on their screen).
--
-- States: ok, due_soon, overdue, read_only. No licence row, or no valid_until, means ok (nothing to enforce).
-- Read-only is enforced here in the database, so the app cannot be used to get round it. Reading is never blocked.
-- Cleaning tasks and staff management stay available, so a hotel is never trapped with dirty rooms or locked-out staff.
--
-- A platform admin is a login listed in platform_admins (it need not belong to any hotel). Add yourself once:
--   insert into platform_admins select id from auth.users where lower(email) = lower('YOUR-EMAIL');

alter table licences add column if not exists warn_days  int  not null default 7  check (warn_days between 0 and 90);
alter table licences add column if not exists grace_days int  not null default 14 check (grace_days between 0 and 180);
alter table licences add column if not exists message    text;

create function ist_today() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;

-- The newest licence of a hotel, worked out into a state.
create function subscription_info(h uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l licences; left_days int; st text;
begin
  select * into l from licences where hotel_id = h order by created_at desc limit 1;
  if not found then return jsonb_build_object('state', 'ok', 'days_left', null, 'valid_until', null, 'message', null, 'grace_days', 14); end if;
  if l.status in ('suspended', 'cancelled') then st := 'read_only';
  elsif l.valid_until is null then st := 'ok';
  else
    left_days := l.valid_until - ist_today();
    if left_days > l.warn_days then st := 'ok';
    elsif left_days >= 0 then st := 'due_soon';
    elsif -left_days <= l.grace_days then st := 'overdue';
    else st := 'read_only';
    end if;
  end if;
  return jsonb_build_object('state', st, 'days_left', left_days, 'valid_until', l.valid_until, 'message', l.message,
                            'grace_days', l.grace_days, 'stopped', l.status in ('suspended', 'cancelled'));
end $$;

create function hotel_read_only(h uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select subscription_info(h) ->> 'state' = 'read_only'
$$;

-- What the signed-in person's own hotel should be told. Any member may ask.
create function my_subscription() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare h uuid;
begin
  select hotel_id into h from hotel_members where user_id = auth.uid() and active limit 1;
  if h is null then return null; end if;
  return subscription_info(h);
end $$;

-- ───────── read-only enforcement ─────────
-- Restrictive policies are added on top of the existing rules: a write must pass both.
do $$
declare r record;
begin
  for r in
    select c.table_name as tbl from information_schema.columns c
    join pg_tables t on t.schemaname = c.table_schema and t.tablename = c.table_name
    where c.table_schema = 'public' and c.column_name = 'hotel_id'
      and c.table_name not in ('hotel_members', 'licences', 'audit_log', 'invoice_series', 'housekeeping_tasks')
  loop
    execute format('create policy %I on %I as restrictive for insert with check (not hotel_read_only(hotel_id))', r.tbl || '_sub_ins', r.tbl);
    execute format('create policy %I on %I as restrictive for update using (not hotel_read_only(hotel_id)) with check (not hotel_read_only(hotel_id))', r.tbl || '_sub_upd', r.tbl);
    execute format('create policy %I on %I as restrictive for delete using (not hotel_read_only(hotel_id))', r.tbl || '_sub_del', r.tbl);
  end loop;
end $$;

-- The hotel's own details (name, GSTIN) stay editable by the owner; only the platform owner's controls below matter.

-- ───────── platform owner's controls ─────────
create function am_platform_admin() returns boolean
language sql stable security definer set search_path = public as $$ select is_platform_admin() $$;

create function admin_list_hotels() returns table (
  hotel_id uuid, name text, city text, owner_name text, owner_email text, rooms bigint,
  plan_code text, monthly numeric, valid_until date, warn_days int, grace_days int, status text, message text,
  state text, days_left int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_platform_admin() then raise exception 'not allowed: platform owner only'; end if;
  return query
    select h.id, h.name, h.city,
           (select m.display_name from hotel_members m where m.hotel_id = h.id and m.role = 'owner' and m.active order by m.created_at limit 1),
           (select m.email from hotel_members m where m.hotel_id = h.id and m.role = 'owner' and m.active order by m.created_at limit 1),
           (select count(*) from rooms r where r.hotel_id = h.id),
           l.plan_code, nullif(l.price ->> 'monthly', '')::numeric, l.valid_until, l.warn_days, l.grace_days, l.status, l.message,
           subscription_info(h.id) ->> 'state', (subscription_info(h.id) ->> 'days_left')::int
    from hotels h
    left join lateral (select * from licences x where x.hotel_id = h.id order by x.created_at desc limit 1) l on true
    order by h.name;
end $$;

-- p: { plan_code?, monthly?, valid_until?, warn_days?, grace_days?, status?, message? } — only keys that are present change.
-- A key set to null (or an empty message) clears it.
create function admin_save_subscription(p_hotel uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare l licences; st text;
begin
  if not is_platform_admin() then raise exception 'not allowed: platform owner only'; end if;
  if not exists (select 1 from hotels where id = p_hotel) then raise exception 'hotel not found'; end if;
  st := coalesce(p ->> 'status', null);
  if st is not null and st not in ('trial', 'active', 'suspended', 'cancelled') then raise exception 'unknown status'; end if;
  select * into l from licences where hotel_id = p_hotel order by created_at desc limit 1;
  if not found then
    insert into licences (hotel_id, plan_code, status) values (p_hotel, coalesce(nullif(p ->> 'plan_code', ''), 'standard'), 'active') returning * into l;
  end if;
  update licences set
    plan_code   = case when p ? 'plan_code' then coalesce(nullif(p ->> 'plan_code', ''), plan_code) else plan_code end,
    price       = case when p ? 'monthly' then jsonb_set(price, '{monthly}', coalesce(to_jsonb(nullif(p ->> 'monthly', '')::numeric), 'null'::jsonb)) else price end,
    valid_until = case when p ? 'valid_until' then nullif(p ->> 'valid_until', '')::date else valid_until end,
    warn_days   = case when p ? 'warn_days' then (p ->> 'warn_days')::int else warn_days end,
    grace_days  = case when p ? 'grace_days' then (p ->> 'grace_days')::int else grace_days end,
    status      = coalesce(st, status),
    message     = case when p ? 'message' then nullif(trim(p ->> 'message'), '') else message end
  where id = l.id;
  insert into audit_log (hotel_id, actor, action, entity, details) values (p_hotel, auth.uid(), 'subscription_changed', 'licences', p);
end $$;

revoke all on function admin_list_hotels(), admin_save_subscription(uuid, jsonb), am_platform_admin(), my_subscription(), subscription_info(uuid) from public;
grant execute on function admin_list_hotels(), admin_save_subscription(uuid, jsonb), am_platform_admin(), my_subscription() to authenticated;
-- hotel_read_only() is called from the access rules for every signed-in person.
grant execute on function hotel_read_only(uuid), ist_today() to authenticated;
