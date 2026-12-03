-- Stage 1.17: a record of every subscription payment the platform owner receives, and the totals.
-- Recording a payment also moves the hotel's paid-until date forward and clears its reminder message.
-- Only the platform owner can read or write any of this.

create table subscription_payments (
  id          uuid primary key default gen_random_uuid(),
  hotel_id    uuid not null references hotels(id) on delete cascade,
  amount      numeric(12,2) not null check (amount >= 0),
  months      int not null check (months between 1 and 60),
  paid_on     date not null default ist_today(),
  period_to   date not null,
  note        text,
  created_by  uuid,
  created_at  timestamptz not null default now()
);
create index on subscription_payments (hotel_id, paid_on);
alter table subscription_payments enable row level security;
revoke all on subscription_payments from authenticated;

-- Pays for p_months more months. The new period starts when the old one ends, or today if that has already passed.
-- Returns the new paid-until date.
create function admin_record_payment(p_hotel uuid, p_amount numeric, p_months int, p_paid_on date default null, p_note text default null) returns date
language plpgsql security definer set search_path = public as $$
declare l licences; start_day date; to_day date;
begin
  if not is_platform_admin() then raise exception 'not allowed: platform owner only'; end if;
  if not exists (select 1 from hotels where id = p_hotel) then raise exception 'hotel not found'; end if;
  if p_amount is null or p_amount < 0 then raise exception 'the amount must be zero or more'; end if;
  if p_months is null or p_months < 1 or p_months > 60 then raise exception 'months must be between 1 and 60'; end if;
  select * into l from licences where hotel_id = p_hotel order by created_at desc limit 1;
  if not found then
    insert into licences (hotel_id, plan_code, status) values (p_hotel, 'standard', 'active') returning * into l;
  end if;
  start_day := case when l.valid_until is not null and l.valid_until > ist_today() then l.valid_until else ist_today() end;
  to_day := (start_day + make_interval(months => p_months))::date;
  update licences set valid_until = to_day, status = 'active', message = null where id = l.id;
  insert into subscription_payments (hotel_id, amount, months, paid_on, period_to, note, created_by)
    values (p_hotel, p_amount, p_months, coalesce(p_paid_on, ist_today()), to_day, nullif(trim(p_note), ''), auth.uid());
  insert into audit_log (hotel_id, actor, action, entity, details)
    values (p_hotel, auth.uid(), 'subscription_payment', 'licences', jsonb_build_object('amount', p_amount, 'months', p_months, 'paid_until', to_day));
  return to_day;
end $$;

-- Totals for the money-earned box, and the latest payments.
create function admin_payment_summary() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare today date := ist_today(); fy text := india_fy(ist_today()); r jsonb;
begin
  if not is_platform_admin() then raise exception 'not allowed: platform owner only'; end if;
  select jsonb_build_object(
    'total', coalesce(sum(amount), 0),
    'fy_label', fy,
    'fy_total', coalesce(sum(amount) filter (where india_fy(paid_on) = fy), 0),
    'month_total', coalesce(sum(amount) filter (where date_trunc('month', paid_on) = date_trunc('month', today)), 0),
    'payments', count(*),
    'paying_hotels', count(distinct hotel_id)
  ) into r from subscription_payments;
  return r || jsonb_build_object('recent', coalesce((
    select jsonb_agg(jsonb_build_object('id', x.id, 'hotel', x.name, 'amount', x.amount, 'months', x.months, 'paid_on', x.paid_on, 'note', x.note) order by x.paid_on desc, x.created_at desc)
    from (select p.id, h.name, p.amount, p.months, p.paid_on, p.note, p.created_at
          from subscription_payments p join hotels h on h.id = p.hotel_id order by p.paid_on desc, p.created_at desc limit 12) x
  ), '[]'::jsonb));
end $$;

-- Removes a wrongly entered payment from the record. It does not change the hotel's paid-until date (do that in Details).
create function admin_delete_payment(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_platform_admin() then raise exception 'not allowed: platform owner only'; end if;
  delete from subscription_payments where id = p_id;
end $$;

revoke all on function admin_record_payment(uuid, numeric, int, date, text), admin_payment_summary(), admin_delete_payment(uuid) from public;
grant execute on function admin_record_payment(uuid, numeric, int, date, text), admin_payment_summary(), admin_delete_payment(uuid) to authenticated;
