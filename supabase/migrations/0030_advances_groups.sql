-- 0030: advances held before check-in, simpler group billing, events linked to a group of rooms.
--
-- Money rules:
--  * An advance is real money received on the day it is taken: it counts in that day's cash, UPI and card totals
--    and in the exports (table advances: kinds 'advance' and 'refund').
--  * At check-in it moves onto the guest's bill as a payment of mode 'advance'. That payment is only a transfer:
--    the day close and the exports leave it out, so the money is never counted twice.
--  * 'applied' rows record the transfers; 'kept' rows record an advance the hotel kept after a cancellation.
--    Held = advance - refund - applied - kept.
--  * Giving money back (refund) or keeping it follows the same owner-approval rule as other refunds.

alter table payments drop constraint if exists payments_mode_check;
alter table payments add constraint payments_mode_check check (mode in ('cash', 'upi', 'card', 'other', 'advance'));

-- Moving an advance onto a bill is not new money, so a closed day does not block it.
create or replace function freeze_payments() returns trigger language plpgsql as $$
begin
  if new.mode = 'advance' then return new; end if;
  perform assert_day_open(new.hotel_id, (new.received_at at time zone (select timezone from hotels where id = new.hotel_id))::date);
  return new;
end $$;

-- ───────── groups: who pays ─────────
alter table booking_groups add column if not exists billing text not null default 'each' check (billing in ('each', 'lead'));
alter table booking_groups add column if not exists lead_reservation_id uuid;

-- p_billing 'lead': one room pays for all. p_lead_res picks the paying booking; leave it empty and the first room
-- checked in becomes the paying room. Rooms already checked in are moved onto the paying room's bill.
create or replace function set_group_billing(p_group uuid, p_billing text, p_lead_res uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare g booking_groups; lead stays; r record;
begin
  select * into g from booking_groups where id = p_group;
  if not found then raise exception 'group not found'; end if;
  if coalesce(app_role(g.hotel_id), '') not in ('owner', 'manager', 'front_desk') then raise exception 'not allowed'; end if;
  if hotel_read_only(g.hotel_id) then raise exception 'subscription on hold'; end if;
  if p_billing not in ('each', 'lead') then raise exception 'billing must be each or lead'; end if;
  if p_lead_res is not null and not exists (select 1 from reservations where id = p_lead_res and group_id = p_group) then
    raise exception 'that booking is not in this group';
  end if;
  update booking_groups set billing = p_billing, lead_reservation_id = case when p_billing = 'lead' then p_lead_res else null end where id = p_group;
  if p_billing = 'lead' and p_lead_res is not null then
    select s.* into lead from stays s where s.reservation_id = p_lead_res and s.status = 'in_house';
    if found then
      for r in select s.id from stays s join reservations x on x.id = s.reservation_id
                where x.group_id = p_group and s.status = 'in_house' and s.id <> lead.id loop
        perform set_pay_to(r.id, lead.id);
      end loop;
    end if;
  end if;
end $$;

-- ───────── advances ─────────
create table if not exists advances (
  id             uuid primary key default gen_random_uuid(),
  hotel_id       uuid not null references hotels(id) on delete cascade,
  reservation_id uuid,
  group_id       uuid,
  kind           text not null check (kind in ('advance', 'refund', 'applied', 'kept')),
  mode           text check (mode in ('cash', 'upi', 'card', 'other')),
  amount         numeric(12,2) not null check (amount > 0),
  reference      text,
  receipt_no     text,
  folio_id       uuid,
  note           text,
  received_at    timestamptz not null default now(),
  received_by    uuid default auth.uid(),
  client_ref     text,
  foreign key (reservation_id) references reservations (id),
  foreign key (group_id, hotel_id) references booking_groups (id, hotel_id),
  check ((reservation_id is not null) <> (group_id is not null)),
  check ((kind in ('advance', 'refund')) = (mode is not null)),
  unique (hotel_id, client_ref)
);
create index if not exists advances_res on advances (reservation_id) where reservation_id is not null;
create index if not exists advances_grp on advances (group_id) where group_id is not null;

create or replace function freeze_advances() returns trigger language plpgsql as $$
begin
  if new.kind in ('advance', 'refund') then
    perform assert_day_open(new.hotel_id, (new.received_at at time zone (select timezone from hotels where id = new.hotel_id))::date);
  end if;
  return new;
end $$;
drop trigger if exists advances_day_open on advances;
create trigger advances_day_open before insert on advances for each row execute function freeze_advances();
drop trigger if exists advances_refund_guard on advances;
create trigger advances_refund_guard before insert on advances for each row when (new.kind in ('refund', 'kept')) execute function approval_guard();

alter table advances enable row level security;
drop policy if exists advances_read on advances;
create policy advances_read on advances for select
  using (app_role(hotel_id) = any ('{owner,manager,front_desk,accountant}'::text[]));
grant select on advances to authenticated;

create or replace view advance_held with (security_invoker = true) as
select hotel_id, reservation_id, group_id,
       sum(case kind when 'advance' then amount else -amount end) as held
from advances group by hotel_id, reservation_id, group_id;
grant select on advance_held to authenticated;

-- p: { reservation_id | group_id, mode, amount, reference?, client_ref?, at? }  →  the receipt number
create or replace function take_advance(p jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare h uuid; res reservations; gid uuid := nullif(p->>'group_id', '')::uuid; rid uuid := nullif(p->>'reservation_id', '')::uuid;
        amt numeric := coalesce((p->>'amount')::numeric, 0); ref text := nullif(p->>'client_ref', ''); rno text; fyv text; n int; tz text; old advances;
begin
  if (gid is null) = (rid is null) then raise exception 'give a booking or a group'; end if;
  if rid is not null then
    select * into res from reservations where id = rid;
    if not found then raise exception 'booking not found'; end if;
    h := res.hotel_id;
    if res.status <> 'booked' then raise exception 'advances are taken before check-in; this booking is %', res.status; end if;
  else
    select hotel_id into h from booking_groups where id = gid;
    if h is null then raise exception 'group not found'; end if;
    if not exists (select 1 from reservations where group_id = gid and status = 'booked') then raise exception 'no open rooms in this group'; end if;
  end if;
  if coalesce(app_role(h), '') not in ('owner', 'manager', 'front_desk') then raise exception 'not allowed'; end if;
  if hotel_read_only(h) then raise exception 'subscription on hold'; end if;
  if ref is not null then
    select * into old from advances where hotel_id = h and client_ref = ref;
    if found then return old.receipt_no; end if;
  end if;
  if amt <= 0 then raise exception 'amount must be more than zero'; end if;
  if p->>'mode' not in ('cash', 'upi', 'card', 'other') then raise exception 'mode must be cash, upi, card or other'; end if;
  select timezone into tz from hotels where id = h;
  fyv := india_fy((now() at time zone tz)::date);
  n := next_invoice_number(h, 'ADV', fyv);
  rno := (select invoice_prefix from hotels where id = h) || '/' || fyv || '/ADV' || lpad(n::text, 4, '0');
  insert into advances (hotel_id, reservation_id, group_id, kind, mode, amount, reference, receipt_no, client_ref, received_at)
  values (h, rid, gid, 'advance', p->>'mode', amt, nullif(p->>'reference', ''), rno, ref, device_time(p));
  return rno;
end $$;

-- Gives held money back (p_keep = false) or keeps it after a cancellation (p_keep = true).
create or replace function settle_advance(p_res uuid, p_group uuid, p_amount numeric, p_keep boolean, p_mode text default 'cash',
                                          p_reference text default null, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid; held numeric;
begin
  if (p_res is null) = (p_group is null) then raise exception 'give a booking or a group'; end if;
  if p_res is not null then select hotel_id into h from reservations where id = p_res; else select hotel_id into h from booking_groups where id = p_group; end if;
  if h is null then raise exception 'booking not found'; end if;
  if coalesce(app_role(h), '') not in ('owner', 'manager', 'front_desk') then raise exception 'not allowed'; end if;
  if hotel_read_only(h) then raise exception 'subscription on hold'; end if;
  if not (p_amount > 0) then raise exception 'amount must be more than zero'; end if;
  select coalesce(sum(case kind when 'advance' then amount else -amount end), 0) into held
    from advances where hotel_id = h and reservation_id is not distinct from p_res and group_id is not distinct from p_group;
  if p_amount > held then raise exception 'only % is held', held; end if;
  if p_keep then
    insert into advances (hotel_id, reservation_id, group_id, kind, amount, note) values (h, p_res, p_group, 'kept', p_amount, nullif(trim(p_note), ''));
  else
    if p_mode not in ('cash', 'upi', 'card', 'other') then raise exception 'mode must be cash, upi, card or other'; end if;
    insert into advances (hotel_id, reservation_id, group_id, kind, mode, amount, reference, note)
    values (h, p_res, p_group, 'refund', p_mode, p_amount, nullif(p_reference, ''), nullif(trim(p_note), ''));
  end if;
end $$;

-- Moves held advance money onto a bill (payment of mode 'advance'). Internal.
create or replace function move_advance(p_h uuid, p_res uuid, p_group uuid, p_amount numeric, p_folio uuid) returns numeric
language plpgsql security definer set search_path = public as $$
declare pid uuid; refs text;
begin
  if p_amount <= 0 then return 0; end if;
  select string_agg(receipt_no, ', ' order by received_at) into refs from advances
   where hotel_id = p_h and kind = 'advance' and reservation_id is not distinct from p_res and group_id is not distinct from p_group;
  insert into payments (hotel_id, folio_id, kind, mode, amount, reference, received_by)
  values (p_h, p_folio, 'payment', 'advance', p_amount, 'Advance ' || coalesce(refs, ''), auth.uid()) returning id into pid;
  insert into advances (hotel_id, reservation_id, group_id, kind, amount, folio_id) values (p_h, p_res, p_group, 'applied', p_amount, p_folio);
  return p_amount;
end $$;

-- Called after a check-in. Puts the booking's own advance, and the group's advance when this room is the paying room,
-- onto the right bill. Safe to call again: only money still held moves. Returns the amount moved.
create or replace function apply_advances_for_stay(p_stay uuid) returns numeric
language plpgsql security definer set search_path = public as $$
declare st stays; res reservations; g booking_groups; f folios; target folios; lead stays; hv numeric; moved numeric := 0; lead_group boolean := false;
begin
  select * into st from stays where id = p_stay;
  if not found then raise exception 'stay not found'; end if;
  if coalesce(app_role(st.hotel_id), '') not in ('owner', 'manager', 'front_desk') then raise exception 'not allowed'; end if;
  if st.status <> 'in_house' then return 0; end if;
  select * into res from reservations where id = st.reservation_id;

  if res.group_id is not null then
    select * into g from booking_groups where id = res.group_id for update;
    lead_group := g.billing = 'lead';
    if lead_group then
      if g.lead_reservation_id is not null and g.lead_reservation_id <> res.id then
        select * into lead from stays where reservation_id = g.lead_reservation_id and status = 'in_house';
        if not found then g.lead_reservation_id := null; end if;
      end if;
      if g.lead_reservation_id is null then
        update booking_groups set lead_reservation_id = res.id where id = g.id;
        g.lead_reservation_id := res.id;
      end if;
      if g.lead_reservation_id <> res.id then
        select * into f from folios where stay_id = st.id;
        if not found or f.pay_to is null then perform set_pay_to(st.id, lead.id); end if;
      end if;
    end if;
  end if;

  perform post_room_charges(st.id);
  select * into f from folios where stay_id = st.id;
  target := f;
  if f.pay_to is not null then select * into target from folios where id = f.pay_to; end if;
  if target.status <> 'open' then return 0; end if;

  select coalesce(max(held), 0) into hv from advance_held where reservation_id = res.id;
  moved := moved + move_advance(st.hotel_id, res.id, null, hv, target.id);

  if lead_group and g.lead_reservation_id = res.id then
    select coalesce(max(held), 0) into hv from advance_held where group_id = g.id;
    moved := moved + move_advance(st.hotel_id, null, g.id, hv, target.id);
  end if;
  return moved;
end $$;

-- For a group where each room pays for itself: moves some of the group's held advance onto one room's bill.
create or replace function apply_group_advance(p_group uuid, p_stay uuid, p_amount numeric) returns void
language plpgsql security definer set search_path = public as $$
declare g booking_groups; st stays; f folios; hv numeric;
begin
  select * into g from booking_groups where id = p_group;
  if not found then raise exception 'group not found'; end if;
  if coalesce(app_role(g.hotel_id), '') not in ('owner', 'manager', 'front_desk') then raise exception 'not allowed'; end if;
  select s.* into st from stays s join reservations r on r.id = s.reservation_id where s.id = p_stay and r.group_id = p_group and s.status = 'in_house';
  if not found then raise exception 'that room is not checked in from this group'; end if;
  perform post_room_charges(st.id);
  select * into f from folios where stay_id = st.id;
  if f.pay_to is not null then select * into f from folios where id = f.pay_to; end if;
  if f.status <> 'open' then raise exception 'that bill is already invoiced'; end if;
  select coalesce(max(held), 0) into hv from advance_held where group_id = p_group;
  if not (p_amount > 0) or p_amount > hv then raise exception 'only % is held', hv; end if;
  perform move_advance(g.hotel_id, null, p_group, p_amount, f.id);
end $$;

-- ───────── day close and exports count advances on the day they were received ─────────
create or replace function day_summary(h uuid, d date) returns jsonb
language plpgsql stable set search_path = public as $$
declare tz text; modes jsonb; cats jsonb; inv jsonb; rec numeric; ref numeric; tax numeric;
begin
  select timezone into tz from hotels where id = h;
  if tz is null then raise exception 'hotel not found'; end if;

  with m as (
    select mode, case kind when 'payment' then amount else -amount end as amt
      from payments where hotel_id = h and mode <> 'advance' and (received_at at time zone tz)::date = d
    union all
    select mode, case kind when 'advance' then amount else -amount end
      from advances where hotel_id = h and kind in ('advance', 'refund') and (received_at at time zone tz)::date = d)
  select coalesce(jsonb_agg(jsonb_build_object('mode', mode, 'amount', net) order by net desc, mode), '[]')
    into modes from (select mode, sum(amt) as net from m group by mode) x;

  with m as (
    select kind, amount from payments where hotel_id = h and mode <> 'advance' and (received_at at time zone tz)::date = d
    union all
    select case kind when 'advance' then 'payment' else 'refund' end, amount
      from advances where hotel_id = h and kind in ('advance', 'refund') and (received_at at time zone tz)::date = d)
  select coalesce(sum(amount) filter (where kind = 'payment'), 0), coalesce(sum(amount) filter (where kind = 'refund'), 0) into rec, ref from m;

  select coalesce(jsonb_agg(jsonb_build_object('category', category, 'taxable', t) order by t desc, category), '[]'), coalesce(sum(t), 0)
    into cats, tax
    from (select category, sum(amount) as t from folio_charges
           where hotel_id = h and charge_date = d and voided_at is null group by category) y;

  select jsonb_build_object('count', count(*), 'taxable', coalesce(sum(taxable), 0), 'cgst', coalesce(sum(cgst), 0),
                            'sgst', coalesce(sum(sgst), 0), 'igst', coalesce(sum(igst), 0), 'total', coalesce(sum(total), 0))
    into inv from invoices where hotel_id = h and (issued_at at time zone tz)::date = d;

  return jsonb_build_object('by_mode', modes, 'received', rec, 'refunded', ref, 'net', rec - ref,
                            'sales', cats, 'sales_taxable', tax, 'invoices', inv);
end $$;

create or replace view export_payments with (security_invoker = true) as
select p.hotel_id, p.id, (p.received_at at time zone h.timezone)::date as day,
       to_char(p.received_at at time zone h.timezone, 'HH24:MI') as time,
       coalesce(r.number, case f.kind when 'banquet' then 'Banquet' else 'Restaurant' end) as room, coalesce(g.name, f.label, '') as guest,
       p.kind, p.mode, p.amount, coalesce(p.reference, '') as reference,
       coalesce(m.display_name, '') as staff
from payments p
join hotels h on h.id = p.hotel_id
join folios f on f.id = p.folio_id
left join stays s on s.id = f.stay_id
left join rooms r on r.id = s.room_id
left join reservations rs on rs.id = s.reservation_id
left join guests g on g.id = rs.guest_id
left join hotel_members m on m.hotel_id = p.hotel_id and m.user_id = p.received_by
where p.mode <> 'advance'
union all
select a.hotel_id, a.id, (a.received_at at time zone h.timezone)::date, to_char(a.received_at at time zone h.timezone, 'HH24:MI'),
       'Advance', coalesce(g.name, bg.name, ''), case a.kind when 'advance' then 'payment' else 'refund' end, a.mode, a.amount,
       coalesce(a.receipt_no, a.reference, ''), coalesce(m.display_name, '')
from advances a
join hotels h on h.id = a.hotel_id
left join reservations rs on rs.id = a.reservation_id
left join guests g on g.id = rs.guest_id
left join booking_groups bg on bg.id = a.group_id
left join hotel_members m on m.hotel_id = a.hotel_id and m.user_id = a.received_by
where a.kind in ('advance', 'refund');

-- ───────── events with rooms ─────────
alter table banquet_events add column if not exists group_id uuid;
alter table banquet_events drop constraint if exists banquet_events_group_fk;
alter table banquet_events add constraint banquet_events_group_fk foreign key (group_id, hotel_id) references booking_groups (id, hotel_id);

create or replace function link_event_group(p_event uuid, p_group uuid) returns void
language plpgsql security definer set search_path = public as $$
declare e banquet_events;
begin
  select * into e from banquet_events where id = p_event;
  if not found then raise exception 'event not found'; end if;
  if coalesce(app_role(e.hotel_id), '') not in ('owner', 'manager', 'front_desk') then raise exception 'not allowed'; end if;
  if hotel_read_only(e.hotel_id) then raise exception 'subscription on hold'; end if;
  if p_group is not null and not exists (select 1 from booking_groups where id = p_group and hotel_id = e.hotel_id) then raise exception 'group not found'; end if;
  update banquet_events set group_id = p_group where id = e.id;
end $$;

create or replace view banquet_list with (security_invoker = true) as
select e.id, e.hotel_id, e.hall_id, hl.name as hall, e.folio_id, e.event_date, e.slot, e.start_time, e.end_time, e.name, e.event_type,
       e.customer_name, e.phone, e.guests, e.status, e.notes, e.created_at, f.status as bill_status,
       s.taxable, s.tax, s.total, s.paid, s.balance, i.invoice_no, e.group_id
from banquet_events e
join halls hl on hl.id = e.hall_id
join folios f on f.id = e.folio_id
join folio_summary s on s.folio_id = f.id
left join invoices i on i.folio_id = f.id;
grant select on banquet_list to authenticated;


-- ───────── owner money screens and cash handovers also count advances ─────────
-- One list of money received or given back: bill payments (without the advance transfers) plus advances.
create or replace view money_events with (security_invoker = true) as
select hotel_id, kind, mode, amount, received_at, received_by, reference from payments where mode <> 'advance'
union all
select hotel_id, case kind when 'advance' then 'payment' else 'refund' end, mode, amount, received_at, received_by, coalesce(receipt_no, reference)
from advances where kind in ('advance', 'refund');
grant select on money_events to authenticated;

create or replace function record_cash_handover(p_counted numeric, p_note text default null) returns jsonb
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
    from money_events where hotel_id = h and mode = 'cash' and received_by = auth.uid() and received_at > s;
  insert into cash_handovers (hotel_id, user_id, since, expected, counted, difference, note)
  values (h, auth.uid(), s, exp, p_counted, p_counted - exp, nullif(trim(coalesce(p_note, '')), '')) returning * into rec;
  insert into audit_log (hotel_id, actor, action, entity, entity_id, details)
  values (h, auth.uid(), 'cash_handover', 'cash_handovers', rec.id, jsonb_build_object('expected', exp, 'counted', p_counted));
  return jsonb_build_object('id', rec.id, 'at', rec.at, 'since', rec.since, 'expected', rec.expected, 'counted', rec.counted, 'difference', rec.difference);
end $$;

create or replace function cash_expected() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare h uuid; s timestamptz; exp numeric;
begin
  select hotel_id into h from hotel_members where user_id = auth.uid() and active limit 1;
  if h is null then return jsonb_build_object('since', null, 'expected', 0); end if;
  select max(at) into s from cash_handovers where hotel_id = h and user_id = auth.uid();
  s := coalesce(s, (ist_today()::timestamp at time zone 'Asia/Kolkata'));
  select coalesce(sum(case kind when 'payment' then amount else -amount end), 0) into exp
    from money_events where hotel_id = h and mode = 'cash' and received_by = auth.uid() and received_at > s;
  return jsonb_build_object('since', s, 'expected', exp);
end $$;

create or replace function owner_today(p_day date default null) returns jsonb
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
    into money from money_events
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
      from money_events p where p.hotel_id = h and p.kind = 'refund' and p.received_at >= w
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

revoke all on function set_group_billing(uuid, text, uuid), take_advance(jsonb), settle_advance(uuid, uuid, numeric, boolean, text, text, text),
  move_advance(uuid, uuid, uuid, numeric, uuid), apply_advances_for_stay(uuid), apply_group_advance(uuid, uuid, numeric), link_event_group(uuid, uuid) from public;
grant execute on function set_group_billing(uuid, text, uuid), take_advance(jsonb), settle_advance(uuid, uuid, numeric, boolean, text, text, text),
  apply_advances_for_stay(uuid), apply_group_advance(uuid, uuid, numeric), link_event_group(uuid, uuid) to authenticated;
