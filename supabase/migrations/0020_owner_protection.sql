-- OFORTT HMS · owner protection
--  1. Approvals: when the owner has switched it on, anyone but the owner who voids a charge, gives a refund or
--     issues a credit note is stopped, and the request goes to the owner. The owner approves or rejects it;
--     approving carries the action out.
--  2. Cash handover: at shift end, a person counts their cash; the system shows what it expected.
--  3. Owner feed: today's money and the things an owner should look at.
-- The rule sits in database triggers, so it holds whatever screen or tool is used.

alter table hotels add column if not exists approvals_required boolean not null default true;

create table approval_requests (
  id           uuid primary key default gen_random_uuid(),
  hotel_id     uuid not null references hotels(id) on delete cascade,
  kind         text not null check (kind in ('void_charge','refund','credit_note')),
  payload      jsonb not null,
  summary      text not null,
  requested_by uuid not null,
  requested_at timestamptz not null default now(),
  status       text not null default 'pending' check (status in ('pending','approved','rejected','failed')),
  decided_by   uuid,
  decided_at   timestamptz,
  decision_note text,
  result       text
);
create index on approval_requests (hotel_id, status, requested_at desc);
alter table approval_requests enable row level security;   -- no policies: read and written only through the functions below

create table cash_handovers (
  id          uuid primary key default gen_random_uuid(),
  hotel_id    uuid not null references hotels(id) on delete cascade,
  user_id     uuid not null,
  at          timestamptz not null default now(),
  since       timestamptz not null,
  expected    numeric(12,2) not null,
  counted     numeric(12,2) not null check (counted >= 0),
  difference  numeric(12,2) not null,
  note        text
);
create index on cash_handovers (hotel_id, at desc);
alter table cash_handovers enable row level security;

-- ---- the guard -----------------------------------------------------------------------------------------------
create function approval_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare req boolean; r text;
begin
  if coalesce(current_setting('hms.approved', true), '') = 'on' then return new; end if;
  if auth.uid() is null then return new; end if;
  select approvals_required into req from hotels where id = new.hotel_id;
  if not coalesce(req, false) then return new; end if;
  r := app_role(new.hotel_id);
  if r is null or r = 'owner' then return new; end if;
  raise exception 'NEEDS_APPROVAL';
end $$;

create trigger void_charge_guard before update of voided_at on folio_charges
  for each row when (old.voided_at is null and new.voided_at is not null) execute function approval_guard();
create trigger credit_note_guard before insert on credit_notes
  for each row execute function approval_guard();
create trigger refund_guard before insert on payments
  for each row when (new.kind = 'refund') execute function approval_guard();

-- ---- asking and deciding ------------------------------------------------------------------------------------
create function request_approval(p_kind text, p_payload jsonb, p_summary text) returns uuid
language plpgsql security definer set search_path = public as $$
declare h uuid; id uuid;
begin
  select hotel_id into h from hotel_members where user_id = auth.uid() and active limit 1;
  if h is null then raise exception 'not allowed'; end if;
  if hotel_read_only(h) then raise exception 'This hotel''s subscription has ended, so it is read-only.'; end if;
  if trim(coalesce(p_summary, '')) = '' then raise exception 'summary is required'; end if;
  insert into approval_requests (hotel_id, kind, payload, summary, requested_by)
  values (h, p_kind, coalesce(p_payload, '{}'), trim(p_summary), auth.uid()) returning approval_requests.id into id;
  insert into audit_log (hotel_id, actor, action, entity, entity_id, details)
  values (h, auth.uid(), 'approval_requested', 'approval_requests', id, jsonb_build_object('kind', p_kind, 'summary', p_summary));
  return id;
end $$;

create function decide_approval(p_id uuid, p_approve boolean, p_note text default null) returns text
language plpgsql security definer set search_path = public as $$
declare h uuid := owner_hotel(); a approval_requests; res text; st text;
begin
  if h is null then raise exception 'only the owner can decide this'; end if;
  if hotel_read_only(h) then raise exception 'This hotel''s subscription has ended, so it is read-only.'; end if;
  select * into a from approval_requests where id = p_id and hotel_id = h for update;
  if not found then raise exception 'request not found'; end if;
  if a.status <> 'pending' then raise exception 'this request was already decided'; end if;

  if not p_approve then
    update approval_requests set status = 'rejected', decided_by = auth.uid(), decided_at = now(), decision_note = nullif(trim(coalesce(p_note, '')), '') where id = a.id;
    insert into audit_log (hotel_id, actor, action, entity, entity_id, details) values (h, auth.uid(), 'approval_rejected', 'approval_requests', a.id, jsonb_build_object('summary', a.summary));
    return 'rejected';
  end if;

  begin
    perform set_config('hms.approved', 'on', true);
    if a.kind = 'void_charge' then
      perform void_charge((a.payload->>'charge_id')::uuid, a.payload->>'reason'); res := 'done';
    elsif a.kind = 'refund' then
      res := record_payment(a.payload || '{"kind":"refund"}'::jsonb)::text;
      -- the refund came out of the requester's drawer, so it counts against their cash
      update payments set received_by = a.requested_by where id = res::uuid;
    else
      res := issue_credit_note(a.payload);
    end if;
    perform set_config('hms.approved', 'off', true);
    st := 'approved';
  exception when others then
    perform set_config('hms.approved', 'off', true);
    st := 'failed'; res := sqlerrm;
  end;
  update approval_requests set status = st, decided_by = auth.uid(), decided_at = now(), result = res,
         decision_note = nullif(trim(coalesce(p_note, '')), '') where id = a.id;
  insert into audit_log (hotel_id, actor, action, entity, entity_id, details)
  values (h, auth.uid(), 'approval_' || st, 'approval_requests', a.id, jsonb_build_object('summary', a.summary, 'result', res));
  return st;
end $$;

-- Pending requests (owner: all; others: their own) and the last 30 decided ones.
create function list_approvals() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare h uuid; r text;
begin
  select hotel_id, role into h, r from hotel_members where user_id = auth.uid() and active limit 1;
  if h is null then return '[]'; end if;
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.requested_at desc) from (
      select a.id, a.kind, a.summary, a.status, a.requested_at, a.decided_at, a.decision_note, a.result,
             (select display_name from hotel_members m where m.user_id = a.requested_by and m.hotel_id = h) as requested_by_name
        from approval_requests a
       where a.hotel_id = h and (r = 'owner' or a.requested_by = auth.uid())
         and (a.status = 'pending' or a.decided_at > now() - interval '30 days')
       order by (a.status = 'pending') desc, a.requested_at desc limit 40) x
  ), '[]');
end $$;

-- ---- cash handover -------------------------------------------------------------------------------------------
create function record_cash_handover(p_counted numeric, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare h uuid; r text; s timestamptz; exp numeric; rec cash_handovers;
begin
  select hotel_id, role into h, r from hotel_members where user_id = auth.uid() and active limit 1;
  if h is null or r = 'housekeeping' then raise exception 'not allowed'; end if;
  if hotel_read_only(h) then raise exception 'This hotel''s subscription has ended, so it is read-only.'; end if;
  if p_counted is null or p_counted < 0 then raise exception 'counted cash must be zero or more'; end if;
  select max(at) into s from cash_handovers where hotel_id = h and user_id = auth.uid();
  s := coalesce(s, (ist_today()::timestamp at time zone 'Asia/Kolkata'));
  select coalesce(sum(case kind when 'payment' then amount else -amount end), 0) into exp
    from payments where hotel_id = h and mode = 'cash' and received_by = auth.uid() and received_at > s;
  insert into cash_handovers (hotel_id, user_id, since, expected, counted, difference, note)
  values (h, auth.uid(), s, exp, p_counted, p_counted - exp, nullif(trim(coalesce(p_note, '')), '')) returning * into rec;
  insert into audit_log (hotel_id, actor, action, entity, entity_id, details)
  values (h, auth.uid(), 'cash_handover', 'cash_handovers', rec.id, jsonb_build_object('expected', exp, 'counted', p_counted));
  return jsonb_build_object('id', rec.id, 'at', rec.at, 'since', rec.since, 'expected', rec.expected, 'counted', rec.counted, 'difference', rec.difference);
end $$;

-- What this person has collected in cash since their last handover (to show before they count).
create function cash_expected() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare h uuid; s timestamptz; exp numeric;
begin
  select hotel_id into h from hotel_members where user_id = auth.uid() and active limit 1;
  if h is null then return jsonb_build_object('since', null, 'expected', 0); end if;
  select max(at) into s from cash_handovers where hotel_id = h and user_id = auth.uid();
  s := coalesce(s, (ist_today()::timestamp at time zone 'Asia/Kolkata'));
  select coalesce(sum(case kind when 'payment' then amount else -amount end), 0) into exp
    from payments where hotel_id = h and mode = 'cash' and received_by = auth.uid() and received_at > s;
  return jsonb_build_object('since', s, 'expected', exp);
end $$;

create function list_cash_handovers(p_days int default 14) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare h uuid; r text;
begin
  select hotel_id, role into h, r from hotel_members where user_id = auth.uid() and active limit 1;
  if h is null then return '[]'; end if;
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.at desc) from (
      select c.id, c.at, c.since, c.expected, c.counted, c.difference, c.note,
             (select display_name from hotel_members m where m.user_id = c.user_id and m.hotel_id = h) as name
        from cash_handovers c
       where c.hotel_id = h and (r = 'owner' or c.user_id = auth.uid()) and c.at > now() - make_interval(days => greatest(p_days, 1))
       order by c.at desc limit 100) x
  ), '[]');
end $$;

-- ---- the owner's feed ------------------------------------------------------------------------------------
-- Money collected on a day, and what to look at over the last week. Owner only.
create function owner_today(p_day date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare h uuid := owner_hotel(); d date := coalesce(p_day, ist_today()); w timestamptz; money jsonb; flags jsonb; pend int;
begin
  if h is null then raise exception 'only the owner can see this'; end if;
  w := ((d - 6)::timestamp at time zone 'Asia/Kolkata');
  select jsonb_build_object(
    'cash',    coalesce(sum(case when mode = 'cash' then case kind when 'payment' then amount else -amount end end), 0),
    'upi',     coalesce(sum(case when mode = 'upi'  then case kind when 'payment' then amount else -amount end end), 0),
    'card',    coalesce(sum(case when mode = 'card' then case kind when 'payment' then amount else -amount end end), 0),
    'other',   coalesce(sum(case when mode = 'other' then case kind when 'payment' then amount else -amount end end), 0),
    'refunds', coalesce(sum(case when kind = 'refund' then amount end), 0))
    into money from payments
   where hotel_id = h and (received_at at time zone 'Asia/Kolkata')::date = d;
  select count(*) into pend from approval_requests where hotel_id = h and status = 'pending';

  select coalesce(jsonb_agg(f order by (f->>'at') desc), '[]') into flags from (select f from (
    select jsonb_build_object('kind', 'void', 'at', c.voided_at, 'amount', c.amount,
             'text', 'Charge voided: ' || c.description || ' (' || coalesce(c.void_reason, 'no reason') || ')',
             'who', (select display_name from hotel_members m where m.user_id = c.created_by and m.hotel_id = h)) as f
      from folio_charges c where c.hotel_id = h and c.voided_at >= w
    union all
    select jsonb_build_object('kind', 'refund', 'at', p.received_at, 'amount', p.amount,
             'text', 'Refund given by ' || p.mode || coalesce(' (' || p.reference || ')', ''),
             'who', (select display_name from hotel_members m where m.user_id = p.received_by and m.hotel_id = h))
      from payments p where p.hotel_id = h and p.kind = 'refund' and p.received_at >= w
    union all
    select jsonb_build_object('kind', 'credit_note', 'at', n.issued_at, 'amount', n.total,
             'text', 'Credit note ' || n.note_no || ': ' || n.reason,
             'who', (select display_name from hotel_members m where m.user_id = n.issued_by and m.hotel_id = h))
      from credit_notes n where n.hotel_id = h and n.issued_at >= w
    union all
    select jsonb_build_object('kind', 'cash_difference', 'at', c.at, 'amount', c.difference,
             'text', 'Cash handover ' || case when c.difference < 0 then 'short' else 'over' end || ' (expected ' || c.expected || ', counted ' || c.counted || ')',
             'who', (select display_name from hotel_members m where m.user_id = c.user_id and m.hotel_id = h))
      from cash_handovers c where c.hotel_id = h and c.at >= w and c.difference <> 0
    union all
    select jsonb_build_object('kind', 'below_rate', 'at', r.created_at, 'amount', t.base_rate - r.nightly_rate,
             'text', 'Booked below the listed rate: ' || r.nightly_rate || ' instead of ' || t.base_rate || ' (' || t.name || ', ' || r.source || ')',
             'who', (select display_name from hotel_members m where m.user_id = r.created_by and m.hotel_id = h))
      from reservations r join room_types t on t.id = r.room_type_id
     where r.hotel_id = h and r.created_at >= w and r.nightly_rate < t.base_rate and r.source in ('walk_in','phone','other','website','travel_agent')
  ) u order by (f->>'at') desc limit 60) q;
  return jsonb_build_object('day', d, 'money', money, 'pending_approvals', pend, 'flags', flags);
end $$;

grant execute on function request_approval(text, jsonb, text), decide_approval(uuid, boolean, text), list_approvals(),
  record_cash_handover(numeric, text), cash_expected(), list_cash_handovers(int), owner_today(date) to authenticated;
