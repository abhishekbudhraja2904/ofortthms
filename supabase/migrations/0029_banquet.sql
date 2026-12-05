-- 0029: Banquet halls and events. An event's money lives on a folio of kind 'banquet', so advances, payments,
-- approvals, cash counts and credit notes work as for rooms. Banquet invoices use their own series "BQ".
-- Only confirmed events block a hall; enquiries on the same time only show as a warning in the app.

alter table folios drop constraint if exists folios_kind_ok;
alter table folios add constraint folios_kind_ok check (kind in ('stay', 'restaurant', 'banquet'));

-- New restaurant or banquet bills and new lines on them need the feature. Old records stay readable.
create or replace function restaurant_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare k text;
begin
  if tg_table_name = 'folios' then k := new.kind; else select kind into k from folios where id = new.folio_id; end if;
  if k = 'restaurant' and not hotel_has(new.hotel_id, 'restaurant') then
    raise exception 'Restaurant is not in this hotel''s plan';
  end if;
  if k = 'banquet' and not hotel_has(new.hotel_id, 'banquet') then
    raise exception 'Banquet is not in this hotel''s plan';
  end if;
  return new;
end $$;

-- ───────── halls ─────────
create table if not exists halls (
  id         uuid primary key default gen_random_uuid(),
  hotel_id   uuid not null references hotels(id) on delete cascade,
  name       text not null check (length(trim(name)) > 0),
  capacity   int check (capacity is null or capacity > 0),
  active     boolean not null default true,
  sort       int not null default 0,
  created_at timestamptz not null default now(),
  unique (hotel_id, name),
  unique (id, hotel_id)
);

create or replace function banquet_feature_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not hotel_has(new.hotel_id, 'banquet') then raise exception 'Banquet is not in this hotel''s plan'; end if;
  return new;
end $$;
drop trigger if exists halls_guard on halls;
create trigger halls_guard before insert or update on halls for each row execute function banquet_feature_guard();

alter table halls enable row level security;
drop policy if exists halls_read on halls;
drop policy if exists halls_write on halls;
drop policy if exists halls_sub_ins on halls;
drop policy if exists halls_sub_upd on halls;
drop policy if exists halls_sub_del on halls;
create policy halls_read on halls for select
  using (app_role(hotel_id) = any ('{owner,manager,front_desk,accountant,housekeeping}'::text[]));
create policy halls_write on halls for all
  using (app_role(hotel_id) = any ('{owner,manager}'::text[]))
  with check (app_role(hotel_id) = any ('{owner,manager}'::text[]));
create policy halls_sub_ins on halls as restrictive for insert with check (not hotel_read_only(hotel_id));
create policy halls_sub_upd on halls as restrictive for update using (not hotel_read_only(hotel_id)) with check (not hotel_read_only(hotel_id));
create policy halls_sub_del on halls as restrictive for delete using (not hotel_read_only(hotel_id));
grant select, insert, update, delete on halls to authenticated;

-- ───────── events ─────────
create table if not exists banquet_events (
  id            uuid primary key default gen_random_uuid(),
  hotel_id      uuid not null references hotels(id) on delete cascade,
  hall_id       uuid not null,
  folio_id      uuid not null unique references folios(id),
  event_date    date not null,
  slot          text not null check (slot in ('morning', 'evening', 'full_day')),
  start_time    time not null,
  end_time      time not null,
  name          text not null check (length(trim(name)) > 0),
  event_type    text,
  customer_name text not null check (length(trim(customer_name)) > 0),
  phone         text,
  guests        int check (guests is null or guests > 0),
  status        text not null default 'enquiry' check (status in ('enquiry', 'confirmed', 'cancelled')),
  notes         text,
  client_ref    text,
  created_by    uuid default auth.uid(),
  created_at    timestamptz not null default now(),
  check (end_time > start_time),
  unique (hotel_id, client_ref),
  foreign key (hall_id, hotel_id) references halls (id, hotel_id)
);
create index if not exists banquet_events_day on banquet_events (hotel_id, hall_id, event_date);

-- Two confirmed events can't share a hall at the same time.
create or replace function banquet_clash_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare other banquet_events;
begin
  if not hotel_has(new.hotel_id, 'banquet') then raise exception 'Banquet is not in this hotel''s plan'; end if;
  if new.status = 'confirmed' then
    select * into other from banquet_events e
     where e.hotel_id = new.hotel_id and e.hall_id = new.hall_id and e.event_date = new.event_date
       and e.status = 'confirmed' and e.id <> new.id
       and e.start_time < new.end_time and new.start_time < e.end_time
     limit 1;
    if found then raise exception 'HALL_TAKEN: the hall is already booked then for %', other.name; end if;
  end if;
  return new;
end $$;
drop trigger if exists banquet_events_guard on banquet_events;
create trigger banquet_events_guard before insert or update on banquet_events for each row execute function banquet_clash_guard();

alter table banquet_events enable row level security;
drop policy if exists banquet_events_read on banquet_events;
drop policy if exists banquet_events_write on banquet_events;
drop policy if exists banquet_events_sub_ins on banquet_events;
drop policy if exists banquet_events_sub_upd on banquet_events;
create policy banquet_events_read on banquet_events for select
  using (app_role(hotel_id) = any ('{owner,manager,front_desk,accountant}'::text[]));
-- Writes go through the functions below; no direct delete.
create policy banquet_events_write on banquet_events for update
  using (app_role(hotel_id) = any ('{owner,manager,front_desk}'::text[]))
  with check (app_role(hotel_id) = any ('{owner,manager,front_desk}'::text[]));
create policy banquet_events_sub_upd on banquet_events as restrictive for update using (not hotel_read_only(hotel_id)) with check (not hotel_read_only(hotel_id));
grant select, update on banquet_events to authenticated;

-- p: { id?, hall_id, event_date, slot, start_time, end_time, name, event_type?, customer_name, phone?, guests?, notes?, client_ref? }
-- Creates (as an enquiry, with its bill) or updates an event. Returns the event id; the same client_ref returns the same id.
create or replace function save_banquet_event(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare h uuid; e banquet_events; fid uuid; eid uuid; ref text := nullif(p->>'client_ref', '');
begin
  select hotel_id into h from halls where id = (p->>'hall_id')::uuid;
  if h is null then raise exception 'hall not found'; end if;
  if coalesce(app_role(h), '') not in ('owner', 'manager', 'front_desk') then raise exception 'not allowed'; end if;
  if hotel_read_only(h) then raise exception 'subscription on hold'; end if;
  if not hotel_has(h, 'banquet') then raise exception 'Banquet is not in this hotel''s plan'; end if;

  if nullif(p->>'id', '') is not null then
    select * into e from banquet_events where id = (p->>'id')::uuid and hotel_id = h;
    if not found then raise exception 'event not found'; end if;
    if e.status = 'cancelled' then raise exception 'this event is cancelled'; end if;
    update banquet_events set hall_id = (p->>'hall_id')::uuid, event_date = (p->>'event_date')::date, slot = p->>'slot',
           start_time = (p->>'start_time')::time, end_time = (p->>'end_time')::time, name = trim(p->>'name'),
           event_type = nullif(trim(p->>'event_type'), ''), customer_name = trim(p->>'customer_name'),
           phone = nullif(trim(p->>'phone'), ''), guests = nullif(p->>'guests', '')::int, notes = nullif(trim(p->>'notes'), '')
     where id = e.id;
    update folios set label = trim(p->>'name') where id = e.folio_id;
    return e.id;
  end if;

  if ref is not null then
    select id into eid from banquet_events where hotel_id = h and client_ref = ref;
    if eid is not null then return eid; end if;
  end if;
  insert into folios (hotel_id, kind, label, client_ref) values (h, 'banquet', trim(p->>'name'), case when ref is null then null else 'bq-' || ref end)
  returning id into fid;
  insert into banquet_events (hotel_id, hall_id, folio_id, event_date, slot, start_time, end_time, name, event_type, customer_name, phone, guests, notes, client_ref)
  values (h, (p->>'hall_id')::uuid, fid, (p->>'event_date')::date, p->>'slot', (p->>'start_time')::time, (p->>'end_time')::time,
          trim(p->>'name'), nullif(trim(p->>'event_type'), ''), trim(p->>'customer_name'), nullif(trim(p->>'phone'), ''),
          nullif(p->>'guests', '')::int, nullif(trim(p->>'notes'), ''), ref)
  returning id into eid;
  return eid;
end $$;

-- Confirm (blocks the hall) or cancel. A cancelled event with money taken keeps its payments for the refund.
create or replace function set_banquet_status(p_event uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare e banquet_events; f folios;
begin
  select * into e from banquet_events where id = p_event;
  if not found then raise exception 'event not found'; end if;
  if coalesce(app_role(e.hotel_id), '') not in ('owner', 'manager', 'front_desk') then raise exception 'not allowed'; end if;
  if hotel_read_only(e.hotel_id) then raise exception 'subscription on hold'; end if;
  if p_status not in ('enquiry', 'confirmed', 'cancelled') then raise exception 'unknown status'; end if;
  select * into f from folios where id = e.folio_id;
  if f.status = 'closed' and p_status = 'cancelled' then raise exception 'the final bill is already made; issue a credit note instead'; end if;
  update banquet_events set status = p_status where id = e.id;
end $$;

create or replace view banquet_list with (security_invoker = true) as
select e.id, e.hotel_id, e.hall_id, hl.name as hall, e.folio_id, e.event_date, e.slot, e.start_time, e.end_time, e.name, e.event_type,
       e.customer_name, e.phone, e.guests, e.status, e.notes, e.created_at, f.status as bill_status,
       s.taxable, s.tax, s.total, s.paid, s.balance, i.invoice_no
from banquet_events e
join halls hl on hl.id = e.hall_id
join folios f on f.id = e.folio_id
join folio_summary s on s.folio_id = f.id
left join invoices i on i.folio_id = f.id;
grant select on banquet_list to authenticated;

-- ───────── invoices: RS for restaurant, BQ for banquet ─────────
create or replace function issue_invoice(p_folio uuid, p_series text default 'A', p_customer_gstin text default null, p_customer_name text default null) returns uuid
language plpgsql set search_path = public as $$
declare f folios; h hotels; res reservations; g guests; st stays; ev banquet_events;
  lines jsonb; taxable numeric; tax numeric; cg numeric; sg numeric; tot numeric; paid numeric;
  fyv text; num int; inv uuid; ser text := p_series;
begin
  if p_series !~ '^[A-Z0-9]{1,4}$' then raise exception 'series must be 1 to 4 capital letters or digits'; end if;
  select * into f from folios where id = p_folio;
  if not found then raise exception 'bill not found'; end if;
  if f.kind = 'restaurant' then ser := 'RS'; elsif ser = 'RS' then raise exception 'series RS is for restaurant bills'; end if;
  if f.kind = 'banquet' then ser := 'BQ'; elsif ser = 'BQ' then raise exception 'series BQ is for banquet bills'; end if;
  if f.status = 'closed' then raise exception 'bill is already invoiced'; end if;
  select * into h   from hotels where id = f.hotel_id;
  if f.stay_id is not null then
    select * into st  from stays where id = f.stay_id;
    select * into res from reservations where id = st.reservation_id;
    select * into g   from guests where id = res.guest_id;
  end if;
  if f.kind = 'banquet' then select * into ev from banquet_events where folio_id = f.id; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'description', case when c.folio_id <> f.id and r.number is not null then 'Room ' || r.number || ': ' || c.description else c.description end,
           'category', c.category, 'amount', c.amount, 'gst_rate', c.gst_rate, 'tax', round(c.amount * c.gst_rate / 100, 2)) order by c.created_at), '[]'),
         coalesce(sum(c.amount), 0), coalesce(sum(round(c.amount * c.gst_rate / 100, 2)), 0)
    into lines, taxable, tax
    from folio_charges c
    join folios cf on cf.id = c.folio_id
    left join stays cs on cs.id = cf.stay_id
    left join rooms r on r.id = cs.room_id
   where coalesce(c.bill_to, c.folio_id) = f.id and c.voided_at is null;
  if taxable = 0 then raise exception 'nothing to invoice'; end if;

  cg := round(tax / 2, 2); sg := tax - cg; tot := taxable + tax;
  select coalesce(sum(case kind when 'payment' then amount else -amount end), 0) into paid from payments where folio_id = f.id;
  if paid < tot then raise exception 'balance due: %', tot - paid; end if;

  fyv := india_fy((now() at time zone h.timezone)::date);
  num := next_invoice_number(h.id, ser, fyv);
  insert into invoices (hotel_id, folio_id, series, fy, number, invoice_no, issued_by, customer_name, customer_gstin,
                        lines, taxable, cgst, sgst, total)
  values (h.id, f.id, ser, fyv, num, h.invoice_prefix || '/' || fyv || '/' || ser || lpad(num::text, 4, '0'),
          auth.uid(), coalesce(nullif(trim(p_customer_name), ''), g.name, ev.customer_name, 'Cash customer'), p_customer_gstin, lines, taxable, cg, sg, tot)
  returning id into inv;
  update folios set status = 'closed' where id = f.id;
  return inv;
end $$;

-- ───────── exports name banquet bills ─────────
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
left join hotel_members m on m.hotel_id = p.hotel_id and m.user_id = p.received_by;

create or replace view export_charges with (security_invoker = true) as
select c.hotel_id, c.id, c.charge_date as day, coalesce(r.number, case f.kind when 'banquet' then 'Banquet' else 'Restaurant' end) as room,
       coalesce(g.name, f.label, '') as guest, c.category, c.description,
       c.amount, c.gst_rate, round(c.amount * c.gst_rate / 100, 2) as tax, (c.voided_at is not null) as voided
from folio_charges c
join folios f on f.id = c.folio_id
left join stays s on s.id = f.stay_id
left join rooms r on r.id = s.room_id
left join reservations rs on rs.id = s.reservation_id
left join guests g on g.id = rs.guest_id;

create or replace view export_invoices with (security_invoker = true) as
select i.hotel_id, i.id, (i.issued_at at time zone h.timezone)::date as day, i.invoice_no,
       coalesce(r.number, case f.kind when 'banquet' then 'Banquet' else 'Restaurant' end) as room,
       i.customer_name as guest, coalesce(i.customer_gstin, '') as gstin, i.taxable, i.cgst, i.sgst, i.igst, i.total
from invoices i
join hotels h on h.id = i.hotel_id
join folios f on f.id = i.folio_id
left join stays s on s.id = f.stay_id
left join rooms r on r.id = s.room_id;

revoke all on function save_banquet_event(jsonb), set_banquet_status(uuid, text) from public;
grant execute on function save_banquet_event(jsonb), set_banquet_status(uuid, text) to authenticated;
