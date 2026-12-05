-- 0028: restaurant. A restaurant bill is a bill (folio) with no room, so charges, payments, refunds, voids,
-- approvals, cash counts and credit notes work exactly as for rooms. Restaurant invoices use their own series "RS".
-- Only hotels with the "restaurant" feature (0027) can make new restaurant bills or menu items.

-- ───────── bills without a room ─────────
alter table folios alter column stay_id drop not null;
alter table folios add column if not exists kind text not null default 'stay';
alter table folios add column if not exists order_type text;
alter table folios add column if not exists label text;
alter table folios add column if not exists for_stay uuid;
alter table folios add column if not exists client_ref text;
alter table folios add column if not exists created_by uuid default auth.uid();
alter table folios drop constraint if exists folios_kind_ok;
alter table folios add constraint folios_kind_ok check (kind in ('stay', 'restaurant'));
alter table folios drop constraint if exists folios_kind_stay;
alter table folios add constraint folios_kind_stay check ((kind = 'stay') = (stay_id is not null));
alter table folios drop constraint if exists folios_order_type_ok;
alter table folios add constraint folios_order_type_ok check (order_type is null or order_type in ('dine_in', 'parcel', 'room'));
alter table folios drop constraint if exists folios_for_stay_fk;
alter table folios add constraint folios_for_stay_fk foreign key (for_stay, hotel_id) references stays (id, hotel_id);
alter table folios drop constraint if exists folios_client_ref_key;
alter table folios add constraint folios_client_ref_key unique (hotel_id, client_ref);
create index if not exists folios_restaurant_open on folios (hotel_id, created_at) where kind = 'restaurant' and status = 'open';

-- New restaurant bills and new lines on them need the feature. Old records stay readable.
create or replace function restaurant_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare k text;
begin
  if tg_table_name = 'folios' then k := new.kind; else select kind into k from folios where id = new.folio_id; end if;
  if k = 'restaurant' and not hotel_has(new.hotel_id, 'restaurant') then
    raise exception 'Restaurant is not in this hotel''s plan';
  end if;
  return new;
end $$;
drop trigger if exists folios_restaurant_guard on folios;
create trigger folios_restaurant_guard before insert on folios for each row execute function restaurant_guard();
drop trigger if exists folio_charges_restaurant_guard on folio_charges;
create trigger folio_charges_restaurant_guard before insert on folio_charges for each row execute function restaurant_guard();

-- ───────── menu ─────────
create table if not exists menu_items (
  id         uuid primary key default gen_random_uuid(),
  hotel_id   uuid not null references hotels(id) on delete cascade,
  section    text not null default 'Other' check (length(trim(section)) > 0),
  name       text not null check (length(trim(name)) > 0),
  price      numeric(12,2) not null check (price >= 0),          -- before GST
  gst_rate   numeric(5,2) check (gst_rate >= 0 and gst_rate <= 40), -- null until the hotel sets it
  available  boolean not null default true,
  sort       int not null default 0,
  created_at timestamptz not null default now(),
  unique (hotel_id, section, name)
);
create index if not exists menu_items_hotel on menu_items (hotel_id, section, sort);

create or replace function menu_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not hotel_has(new.hotel_id, 'restaurant') then raise exception 'Restaurant is not in this hotel''s plan'; end if;
  return new;
end $$;
drop trigger if exists menu_items_guard on menu_items;
create trigger menu_items_guard before insert or update on menu_items for each row execute function menu_guard();

alter table menu_items enable row level security;
drop policy if exists menu_items_read on menu_items;
drop policy if exists menu_items_write on menu_items;
drop policy if exists menu_items_sub_ins on menu_items;
drop policy if exists menu_items_sub_upd on menu_items;
drop policy if exists menu_items_sub_del on menu_items;
create policy menu_items_read on menu_items for select
  using (app_role(hotel_id) = any ('{owner,manager,front_desk,accountant,housekeeping}'::text[]));
create policy menu_items_write on menu_items for all
  using (app_role(hotel_id) = any ('{owner,manager}'::text[]))
  with check (app_role(hotel_id) = any ('{owner,manager}'::text[]));
create policy menu_items_sub_ins on menu_items as restrictive for insert with check (not hotel_read_only(hotel_id));
create policy menu_items_sub_upd on menu_items as restrictive for update using (not hotel_read_only(hotel_id)) with check (not hotel_read_only(hotel_id));
create policy menu_items_sub_del on menu_items as restrictive for delete using (not hotel_read_only(hotel_id));
grant select, insert, update, delete on menu_items to authenticated;

-- ───────── restaurant bills ─────────
-- p: { order_type: dine_in|parcel|room, label, for_stay?, client_ref? }  →  the new bill's id (same id again for the same client_ref)
create or replace function open_restaurant_bill(p jsonb) returns uuid
language plpgsql set search_path = public as $$
declare h uuid; fid uuid; ref text := nullif(p->>'client_ref', ''); ot text := coalesce(p->>'order_type', 'dine_in');
        st stays; lbl text := nullif(trim(coalesce(p->>'label', '')), '');
begin
  select hotel_id into h from hotel_members where user_id = auth.uid() and active limit 1;
  if h is null then raise exception 'not allowed'; end if;
  if hotel_read_only(h) then raise exception 'subscription stopped: this hotel is read-only'; end if;
  if ref is not null then
    select id into fid from folios where hotel_id = h and client_ref = ref;
    if fid is not null then return fid; end if;
  end if;
  if ot not in ('dine_in', 'parcel', 'room') then raise exception 'unknown order type'; end if;
  if ot = 'room' then
    select * into st from stays where id = (p->>'for_stay')::uuid and hotel_id = h;
    if not found or st.status <> 'in_house' then raise exception 'that guest is not staying now'; end if;
    lbl := coalesce(lbl, 'Room ' || (select number from rooms where id = st.room_id));
  end if;
  insert into folios (hotel_id, kind, order_type, label, for_stay, client_ref)
  values (h, 'restaurant', ot, coalesce(lbl, case ot when 'parcel' then 'Parcel' else 'Table' end), st.id, ref)
  returning id into fid;
  return fid;
end $$;

-- Move an unpaid restaurant bill onto a staying guest's room bill (paid at check-out).
create or replace function restaurant_to_room(p_bill uuid, p_stay uuid) returns void
language plpgsql set search_path = public as $$
declare b folios; rf folios; st stays; n int;
begin
  select * into b from folios where id = p_bill;
  if not found or b.kind <> 'restaurant' then raise exception 'restaurant bill not found'; end if;
  if b.status <> 'open' then raise exception 'this bill is already settled'; end if;
  if hotel_read_only(b.hotel_id) then raise exception 'subscription stopped: this hotel is read-only'; end if;
  if exists (select 1 from payments where folio_id = b.id) then raise exception 'money was already taken on this bill; settle it here instead'; end if;
  select * into st from stays where id = p_stay and hotel_id = b.hotel_id;
  if not found or st.status <> 'in_house' then raise exception 'that guest is not staying now'; end if;
  select * into rf from folios where stay_id = st.id;
  if not found or rf.status <> 'open' then raise exception 'that room''s bill is already settled'; end if;
  update folio_charges set folio_id = rf.id, bill_to = rf.pay_to, description = 'Restaurant: ' || description
   where folio_id = b.id and voided_at is null;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'nothing to move'; end if;
  update folios set status = 'closed', for_stay = st.id where id = b.id;
end $$;

-- Close a restaurant bill that has nothing left on it (every line removed, nothing paid).
create or replace function close_empty_restaurant_bill(p_bill uuid) returns void
language plpgsql set search_path = public as $$
declare b folios;
begin
  select * into b from folios where id = p_bill;
  if not found or b.kind <> 'restaurant' then raise exception 'restaurant bill not found'; end if;
  if b.status <> 'open' then return; end if;
  if exists (select 1 from folio_charges where folio_id = b.id and voided_at is null) then raise exception 'remove the items first'; end if;
  if exists (select 1 from payments where folio_id = b.id) then raise exception 'money was taken on this bill'; end if;
  update folios set status = 'closed' where id = b.id;
end $$;

create or replace view restaurant_bills with (security_invoker = true) as
select f.id, f.hotel_id, f.order_type, f.label, f.for_stay, r.number as room, f.status, f.created_at,
       s.taxable, s.tax, s.total, s.paid, s.balance,
       i.id as invoice_id, i.invoice_no
from folios f
join folio_summary s on s.folio_id = f.id
left join stays st on st.id = f.for_stay
left join rooms r on r.id = st.room_id
left join invoices i on i.folio_id = f.id
where f.kind = 'restaurant';
grant select on restaurant_bills to authenticated;

-- ───────── invoices: restaurant bills use series RS ─────────
create or replace function issue_invoice(p_folio uuid, p_series text default 'A', p_customer_gstin text default null, p_customer_name text default null) returns uuid
language plpgsql set search_path = public as $$
declare f folios; h hotels; res reservations; g guests; st stays;
  lines jsonb; taxable numeric; tax numeric; cg numeric; sg numeric; tot numeric; paid numeric;
  fyv text; num int; inv uuid; ser text := p_series;
begin
  if p_series !~ '^[A-Z0-9]{1,4}$' then raise exception 'series must be 1 to 4 capital letters or digits'; end if;
  select * into f from folios where id = p_folio;
  if not found then raise exception 'bill not found'; end if;
  if f.kind = 'restaurant' then ser := 'RS'; elsif ser = 'RS' then raise exception 'series RS is for restaurant bills'; end if;
  if f.status = 'closed' then raise exception 'bill is already invoiced'; end if;
  select * into h   from hotels where id = f.hotel_id;
  if f.stay_id is not null then
    select * into st  from stays where id = f.stay_id;
    select * into res from reservations where id = st.reservation_id;
    select * into g   from guests where id = res.guest_id;
  end if;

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
          auth.uid(), coalesce(nullif(trim(p_customer_name), ''), g.name, 'Cash customer'), p_customer_gstin, lines, taxable, cg, sg, tot)
  returning id into inv;
  update folios set status = 'closed' where id = f.id;
  return inv;
end $$;

-- ───────── exports include restaurant bills ─────────
create or replace view export_payments with (security_invoker = true) as
select p.hotel_id, p.id, (p.received_at at time zone h.timezone)::date as day,
       to_char(p.received_at at time zone h.timezone, 'HH24:MI') as time,
       coalesce(r.number, 'Restaurant') as room, coalesce(g.name, f.label, '') as guest, p.kind, p.mode, p.amount, coalesce(p.reference, '') as reference,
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
select c.hotel_id, c.id, c.charge_date as day, coalesce(r.number, 'Restaurant') as room, coalesce(g.name, f.label, '') as guest, c.category, c.description,
       c.amount, c.gst_rate, round(c.amount * c.gst_rate / 100, 2) as tax, (c.voided_at is not null) as voided
from folio_charges c
join folios f on f.id = c.folio_id
left join stays s on s.id = f.stay_id
left join rooms r on r.id = s.room_id
left join reservations rs on rs.id = s.reservation_id
left join guests g on g.id = rs.guest_id;

create or replace view export_invoices with (security_invoker = true) as
select i.hotel_id, i.id, (i.issued_at at time zone h.timezone)::date as day, i.invoice_no, coalesce(r.number, 'Restaurant') as room,
       i.customer_name as guest, coalesce(i.customer_gstin, '') as gstin, i.taxable, i.cgst, i.sgst, i.igst, i.total
from invoices i
join hotels h on h.id = i.hotel_id
join folios f on f.id = i.folio_id
left join stays s on s.id = f.stay_id
left join rooms r on r.id = s.room_id;

revoke all on function open_restaurant_bill(jsonb), restaurant_to_room(uuid, uuid), close_empty_restaurant_bill(uuid) from public;
grant execute on function open_restaurant_bill(jsonb), restaurant_to_room(uuid, uuid), close_empty_restaurant_bill(uuid) to authenticated;

-- Bill lines also for bills without a room (same as 0023 otherwise).
create or replace function bill_charges(p_folio uuid)
returns table(id uuid, category text, description text, amount numeric, gst_rate numeric, charge_date date,
              voided_at timestamptz, void_reason text, from_room text, billed_to_room text, billed_to_stay uuid)
language sql stable set search_path = public as $$
  select c.id, c.category, c.description, c.amount, c.gst_rate, c.charge_date, c.voided_at, c.void_reason,
         case when c.folio_id <> p_folio then r.number end,
         case when coalesce(c.bill_to, c.folio_id) <> p_folio then br.number end,
         case when coalesce(c.bill_to, c.folio_id) <> p_folio then bs.id end
    from folio_charges c
    join folios cf on cf.id = c.folio_id
    left join stays cs on cs.id = cf.stay_id
    left join rooms r on r.id = cs.room_id
    left join folios bf on bf.id = coalesce(c.bill_to, c.folio_id)
    left join stays bs on bs.id = bf.stay_id
    left join rooms br on br.id = bs.room_id
   where c.folio_id = p_folio or c.bill_to = p_folio
   order by c.created_at
$$;
