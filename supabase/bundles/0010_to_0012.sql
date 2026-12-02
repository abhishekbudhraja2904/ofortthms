-- Copy of migrations 0010, 0011 and 0012 in one file, so they can be run together in the Supabase SQL editor. Run ONCE, after 0009.
-- OFORTT HMS · Stage 1.10 · opening float and petty cash in the day-close cash count
-- Cash expected in the drawer = opening float + cash received - cash refunded - petty cash paid out that day.
-- Both new numbers are optional (default 0), so older callers and older closed days still work.
-- p: { business_date, counted_cash, opening_float?, petty_cash?, note? }
create or replace function close_day(p jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare h uuid; hrole text; tz text; d date; today date; counted numeric; expected numeric; s jsonb; dues numeric; at_ timestamptz;
        opening numeric; petty numeric;
begin
  select hotel_id, role into h, hrole from hotel_members where user_id = auth.uid() order by hotel_id limit 1;
  if h is null then raise exception 'not allowed'; end if;
  if hrole not in ('owner', 'manager', 'front_desk') then raise exception 'not allowed: your role cannot close a day'; end if;
  select timezone into tz from hotels where id = h;
  today := (now() at time zone tz)::date;

  d := nullif(p->>'business_date', '')::date;
  if d is null then raise exception 'business_date is required'; end if;
  if d > today then raise exception 'a day that has not started cannot be closed'; end if;
  if exists (select 1 from day_closes where hotel_id = h and business_date = d) then raise exception 'day % is already closed', d; end if;
  if p->>'counted_cash' is null or p->>'counted_cash' = '' then raise exception 'counted_cash is required (enter 0 if no cash was handled)'; end if;
  counted := (p->>'counted_cash')::numeric;
  if counted < 0 then raise exception 'counted_cash must be 0 or more'; end if;
  opening := coalesce(nullif(p->>'opening_float', '')::numeric, 0);
  petty := coalesce(nullif(p->>'petty_cash', '')::numeric, 0);
  if opening < 0 then raise exception 'opening_float must be 0 or more'; end if;
  if petty < 0 then raise exception 'petty_cash must be 0 or more'; end if;

  s := day_summary(h, d);
  expected := opening - petty + coalesce((select (e->>'amount')::numeric from jsonb_array_elements(s->'by_mode') e where e->>'mode' = 'cash'), 0);
  select coalesce(sum(balance), 0) into dues
    from folio_summary fs join stays st on st.id = fs.stay_id where fs.hotel_id = h and st.status = 'in_house' and fs.balance > 0;
  s := s || jsonb_build_object('opening_float', opening, 'petty_cash', petty,
                               'expected_cash', expected, 'counted_cash', counted, 'difference', counted - expected,
                               'dues_at_close', dues, 'note', nullif(trim(coalesce(p->>'note', '')), ''));
  insert into day_closes (hotel_id, business_date, closed_by, summary) values (h, d, auth.uid(), s) returning closed_at into at_;
  perform write_audit(h, 'close_day', jsonb_build_object('business_date', d, 'difference', counted - expected, 'opening_float', opening, 'petty_cash', petty));
  return jsonb_build_object('business_date', d, 'closed_at', at_, 'summary', s);
end $$;
-- OFORTT HMS · Stage 1.11 · housekeeping tasks can be given to a named staff member
-- assigned_to: who the task was given to (optional). started_by / done_by: who actually did it.
-- The assigned person is a member of this hotel (not an accountant). Only owner, manager and front desk can assign.
alter table housekeeping_tasks add column assigned_to uuid, add column started_by uuid;

create function hk_assign(p_task uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t housekeeping_tasks; r text;
begin
  select * into t from housekeeping_tasks where id = p_task;
  if not found then raise exception 'not allowed'; end if;
  r := app_role(t.hotel_id);
  if r is null or r not in ('owner', 'manager', 'front_desk') then raise exception 'not allowed: your role cannot assign cleaning'; end if;
  if t.status in ('done', 'cancelled') then raise exception 'this room is already cleaned'; end if;
  if p_user is not null and not exists (
       select 1 from hotel_members where hotel_id = t.hotel_id and user_id = p_user and role <> 'accountant') then
    raise exception 'that person cannot be given cleaning work';
  end if;
  update housekeeping_tasks set assigned_to = p_user where id = p_task;
end $$;

-- Same as before, and it also remembers who started the cleaning.
create or replace function hk_start(p_task uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t housekeeping_tasks;
begin
  select * into t from housekeeping_tasks where id = p_task;
  if not found or app_role(t.hotel_id) is null or app_role(t.hotel_id) = 'accountant' then
    raise exception 'not allowed'; end if;
  update housekeeping_tasks set status = 'in_progress', started_at = now(), started_by = auth.uid() where id = p_task and status = 'todo';
  update rooms set hk_status = 'in_progress' where id = t.room_id and hk_status = 'dirty';
end $$;

grant execute on function hk_assign(uuid, uuid) to authenticated;
-- OFORTT HMS · Stage 1.12 · credit notes against GST invoices
-- A credit note reduces an issued invoice, in full or per line (a discount given afterwards, a service not provided,
-- a billing mistake). It never edits the invoice. It has its own gapless numbers (series CN, per financial year),
-- keeps the reason, and is written once: no update, no delete. Tax is worked out per line like the invoice, then split
-- equally into CGST and SGST.
-- The money side stays separate: after a credit note the bill allows a refund of up to the credited total
-- (record_payment below), and the front desk records the refund as usual.
-- Only the owner and managers can issue a credit note. Everyone who can see invoices can read them.
-- A credit note dated on a closed day is refused, like a new invoice.

create table credit_notes (
  id          uuid primary key default gen_random_uuid(),
  hotel_id    uuid not null references hotels(id) on delete cascade,
  invoice_id  uuid not null references invoices(id),
  series      text not null default 'CN',
  fy          text not null,
  number      int  not null,
  note_no     text not null,
  issued_at   timestamptz not null default now(),
  issued_by   uuid,
  reason      text not null check (length(trim(reason)) > 0),
  lines       jsonb not null,       -- [{ line, description, amount, gst_rate, tax }], line = position on the invoice (from 0)
  taxable     numeric(12,2) not null check (taxable > 0),
  cgst        numeric(12,2) not null,
  sgst        numeric(12,2) not null,
  igst        numeric(12,2) not null default 0,
  total       numeric(12,2) not null,
  unique (hotel_id, series, fy, number)
);
create index on credit_notes (invoice_id);

create trigger credit_notes_audit after insert on credit_notes for each row execute function audit_row();

alter table credit_notes enable row level security;
create policy credit_notes_read on credit_notes for select using (app_role(hotel_id) in ('owner','manager','front_desk','accountant'));
create policy credit_notes_ins  on credit_notes for insert with check (app_role(hotel_id) in ('owner','manager'));
grant select, insert on credit_notes to authenticated;

create function freeze_credit_notes() returns trigger language plpgsql as $$
begin
  perform assert_day_open(new.hotel_id, (new.issued_at at time zone (select timezone from hotels where id = new.hotel_id))::date);
  return new;
end $$;
create trigger credit_notes_day_open before insert on credit_notes for each row execute function freeze_credit_notes();

-- p: { folio_id, reason, items? }  items: [{ line, amount? }]  (line = position on the invoice, from 0).
-- No items = credit everything that is left on every line. An item without amount = everything left on that line.
-- Returns the credit note number.
create function issue_credit_note(p jsonb) returns text
language plpgsql set search_path = public as $$
declare inv invoices; h hotels; items jsonb; it jsonb; idx int; ln jsonb; already numeric; remaining numeric; amt numeric; rate numeric;
        tax numeric; out_lines jsonb := '[]'; taxable numeric := 0; taxsum numeric := 0; cg numeric; sg numeric; fyv text; num int; seen int[] := '{}';
        r text; reason text := trim(coalesce(p->>'reason', '')); credit_all boolean := false;
begin
  select * into inv from invoices where folio_id = (p->>'folio_id')::uuid;
  if not found then raise exception 'there is no invoice for this bill'; end if;
  r := app_role(inv.hotel_id);
  if r is null or r not in ('owner', 'manager') then raise exception 'not allowed: only the owner or a manager can issue a credit note'; end if;
  if reason = '' then raise exception 'a reason is required for a credit note'; end if;
  select * into h from hotels where id = inv.hotel_id;

  items := p->'items';
  if items is null or jsonb_typeof(items) <> 'array' or jsonb_array_length(items) = 0 then
    credit_all := true;
    select coalesce(jsonb_agg(jsonb_build_object('line', i - 1)), '[]') into items from generate_series(1, jsonb_array_length(inv.lines)) i;
  end if;

  for it in select * from jsonb_array_elements(items) loop
    idx := (it->>'line')::int;
    if idx is null or idx < 0 or idx >= jsonb_array_length(inv.lines) then raise exception 'there is no such line on the invoice'; end if;
    if idx = any (seen) then raise exception 'the same invoice line is listed twice'; end if;
    seen := seen || idx;
    ln := inv.lines->idx;
    select coalesce(sum((e->>'amount')::numeric), 0) into already
      from credit_notes cn, jsonb_array_elements(cn.lines) e where cn.invoice_id = inv.id and (e->>'line')::int = idx;
    remaining := (ln->>'amount')::numeric - already;
    if it->>'amount' is null or it->>'amount' = '' then
      amt := remaining;
      if amt <= 0 then
        if credit_all then continue; end if;      -- credit everything: lines already fully credited are skipped
        raise exception 'nothing is left to credit on that line';
      end if;
    else
      amt := (it->>'amount')::numeric;
      if amt <= 0 then raise exception 'the amount to credit must be more than zero'; end if;
    end if;
    if amt > remaining then raise exception 'cannot credit more than what is left on the line (% left)', remaining; end if;
    rate := (ln->>'gst_rate')::numeric;
    tax := round(amt * rate / 100, 2);
    taxable := taxable + amt; taxsum := taxsum + tax;
    out_lines := out_lines || jsonb_build_object('line', idx, 'description', ln->>'description', 'amount', amt, 'gst_rate', rate, 'tax', tax);
  end loop;
  if taxable = 0 then raise exception 'nothing left to credit on this invoice'; end if;

  cg := round(taxsum / 2, 2); sg := taxsum - cg;
  fyv := india_fy((now() at time zone h.timezone)::date);
  num := next_invoice_number(h.id, 'CN', fyv);
  insert into credit_notes (hotel_id, invoice_id, series, fy, number, note_no, issued_by, reason, lines, taxable, cgst, sgst, total)
  values (h.id, inv.id, 'CN', fyv, num, h.invoice_prefix || '/' || fyv || '/CN' || lpad(num::text, 4, '0'),
          auth.uid(), reason, out_lines, taxable, cg, sg, taxable + taxsum);
  return h.invoice_prefix || '/' || fyv || '/CN' || lpad(num::text, 4, '0');
end $$;

-- Same as the version in 0007 (which keeps the time a payment was taken), with one change: after an invoice, a refund may go down to the bill's total MINUS what credit notes have credited.
create or replace function record_payment(p jsonb) returns uuid
language plpgsql set search_path = public as $$
declare f folios; s folio_summary; pid uuid; ref text := nullif(p->>'client_ref', ''); k text := coalesce(p->>'kind', 'payment');
        amt numeric := coalesce((p->>'amount')::numeric, 0); floor_amt numeric; credited numeric;
begin
  select * into f from folios where id = (p->>'folio_id')::uuid;
  if not found then raise exception 'bill not found'; end if;
  if ref is not null then
    select id into pid from payments where hotel_id = f.hotel_id and client_ref = ref;
    if pid is not null then return pid; end if;
  end if;
  if amt <= 0 then raise exception 'amount must be more than zero'; end if;
  if k not in ('payment', 'refund') then raise exception 'kind must be payment or refund'; end if;
  select * into s from folio_summary where folio_id = f.id;
  if k = 'payment' then
    if f.status <> 'open' then raise exception 'bill is already invoiced'; end if;
  else
    select coalesce(sum(cn.total), 0) into credited from credit_notes cn join invoices i on i.id = cn.invoice_id where i.folio_id = f.id;
    floor_amt := case when f.status = 'closed' then greatest(s.total - credited, 0) else 0 end;
    if amt > s.paid - floor_amt then
      raise exception 'refund is more than the bill allows (paid %, bill %)', s.paid, greatest(s.total - credited, 0);
    end if;
  end if;
  insert into payments (hotel_id, folio_id, kind, mode, amount, reference, received_by, client_ref, received_at)
  values (f.hotel_id, f.id, k, p->>'mode', amt, nullif(p->>'reference', ''), auth.uid(), ref, device_time(p))
  returning id into pid;
  return pid;
end $$;

grant execute on function issue_credit_note(jsonb), freeze_credit_notes() to authenticated;
