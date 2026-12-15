-- 0039: restaurant plus. Tables and a table map, kitchen order tickets (KOT), discounts and offers, split and merge bills,
-- restaurant stock, and a restaurant sales report. Everything here needs the "restaurant" feature (0027/0028).
-- Money rules are unchanged: a discount is a negative line on the bill, split per GST rate, so GST is worked out on the
-- discounted value and the invoice, exports and totals need no change.

-- ───────── tables and offers (setup: owner and manager; everyone on the team can read) ─────────
create table if not exists restaurant_tables (
  id       uuid primary key default gen_random_uuid(),
  hotel_id uuid not null references hotels(id) on delete cascade,
  name     text not null check (length(trim(name)) > 0),
  seats    int check (seats is null or seats > 0),
  active   boolean not null default true,
  sort     int not null default 0,
  unique (hotel_id, name)
);
create table if not exists restaurant_offers (
  id       uuid primary key default gen_random_uuid(),
  hotel_id uuid not null references hotels(id) on delete cascade,
  code     text not null check (length(trim(code)) > 0),
  kind     text not null check (kind in ('percent', 'flat')),
  value    numeric(12,2) not null check (value > 0),
  active   boolean not null default true,
  check (kind <> 'percent' or value < 100),
  unique (hotel_id, code)
);
alter table folios add column if not exists table_id uuid references restaurant_tables(id);
create unique index if not exists folios_table_open on folios (table_id) where kind = 'restaurant' and status = 'open' and table_id is not null;

-- ───────── stock ─────────
create table if not exists stock_items (
  id       uuid primary key default gen_random_uuid(),
  hotel_id uuid not null references hotels(id) on delete cascade,
  name     text not null check (length(trim(name)) > 0),
  unit     text not null default 'pcs' check (length(trim(unit)) > 0),
  on_hand  numeric(12,3) not null default 0,
  low_at   numeric(12,3) not null default 0 check (low_at >= 0),
  active   boolean not null default true,
  unique (hotel_id, name)
);
create table if not exists menu_stock (            -- what one serving of a dish uses
  hotel_id      uuid not null references hotels(id) on delete cascade,
  menu_item_id  uuid not null references menu_items(id) on delete cascade,
  stock_item_id uuid not null references stock_items(id) on delete cascade,
  qty           numeric(12,3) not null check (qty > 0),
  primary key (menu_item_id, stock_item_id)
);
create table if not exists restaurant_kots (
  id         uuid primary key default gen_random_uuid(),
  hotel_id   uuid not null references hotels(id) on delete cascade,
  folio_id   uuid not null references folios(id),
  kot_no     int not null,
  day        date not null,
  lines      jsonb not null,                       -- [{ name, qty, amount, menu_item_id }]
  note       text,
  client_ref text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  unique (hotel_id, day, kot_no),
  unique (hotel_id, client_ref)
);
create index if not exists restaurant_kots_day on restaurant_kots (hotel_id, day);
create table if not exists stock_moves (
  id            uuid primary key default gen_random_uuid(),
  hotel_id      uuid not null references hotels(id) on delete cascade,
  stock_item_id uuid not null references stock_items(id) on delete cascade,
  change        numeric(12,3) not null,
  reason        text not null check (reason in ('sale', 'received', 'wasted', 'count')),
  note          text,
  kot_id        uuid references restaurant_kots(id),
  by_user       uuid default auth.uid(),
  at            timestamptz not null default now()
);
create index if not exists stock_moves_item on stock_moves (stock_item_id, at desc);

-- feature guard for the setup tables
create or replace function rest_feature_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not hotel_has(new.hotel_id, 'restaurant') then raise exception 'Restaurant is not in this hotel''s plan'; end if;
  return new;
end $$;
do $$ declare t text; begin
  foreach t in array array['restaurant_tables', 'restaurant_offers', 'stock_items'] loop
    execute format('drop trigger if exists %I on %I', t || '_guard', t);
    execute format('create trigger %I before insert on %I for each row execute function rest_feature_guard()', t || '_guard', t);
  end loop;
end $$;

-- ───────── access: read for the team, setup for owner and manager ─────────
do $$ declare t text; begin
  foreach t in array array['restaurant_tables', 'restaurant_offers', 'stock_items', 'menu_stock', 'restaurant_kots', 'stock_moves'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from public, anon', t);
  end loop;
end $$;
drop policy if exists restaurant_tables_read on restaurant_tables; drop policy if exists restaurant_tables_write on restaurant_tables;
create policy restaurant_tables_read on restaurant_tables for select using (app_role(hotel_id) = any ('{owner,manager,front_desk,accountant}'::text[]));
create policy restaurant_tables_write on restaurant_tables for all using (app_role(hotel_id) = any ('{owner,manager}'::text[])) with check (app_role(hotel_id) = any ('{owner,manager}'::text[]));
drop policy if exists restaurant_offers_read on restaurant_offers; drop policy if exists restaurant_offers_write on restaurant_offers;
create policy restaurant_offers_read on restaurant_offers for select using (app_role(hotel_id) = any ('{owner,manager,front_desk,accountant}'::text[]));
create policy restaurant_offers_write on restaurant_offers for all using (app_role(hotel_id) = any ('{owner,manager}'::text[])) with check (app_role(hotel_id) = any ('{owner,manager}'::text[]));
drop policy if exists stock_items_read on stock_items; drop policy if exists stock_items_write on stock_items;
create policy stock_items_read on stock_items for select using (app_role(hotel_id) = any ('{owner,manager,front_desk,accountant}'::text[]));
create policy stock_items_write on stock_items for all using (app_role(hotel_id) = any ('{owner,manager}'::text[])) with check (app_role(hotel_id) = any ('{owner,manager}'::text[]));
drop policy if exists menu_stock_read on menu_stock; drop policy if exists menu_stock_write on menu_stock;
create policy menu_stock_read on menu_stock for select using (app_role(hotel_id) = any ('{owner,manager}'::text[]));
create policy menu_stock_write on menu_stock for all using (app_role(hotel_id) = any ('{owner,manager}'::text[])) with check (app_role(hotel_id) = any ('{owner,manager}'::text[]));
drop policy if exists restaurant_kots_read on restaurant_kots;
create policy restaurant_kots_read on restaurant_kots for select using (app_role(hotel_id) = any ('{owner,manager,front_desk,accountant}'::text[]));
drop policy if exists stock_moves_read on stock_moves;
create policy stock_moves_read on stock_moves for select using (app_role(hotel_id) = any ('{owner,manager,accountant}'::text[]));
-- an ended subscription makes the setup read-only, like the rest of the app
do $$ declare t text; begin
  foreach t in array array['restaurant_tables', 'restaurant_offers', 'stock_items', 'menu_stock'] loop
    execute format('drop policy if exists %I on %I', t || '_sub_ins', t); execute format('drop policy if exists %I on %I', t || '_sub_upd', t); execute format('drop policy if exists %I on %I', t || '_sub_del', t);
    execute format('create policy %I on %I as restrictive for insert with check (not hotel_read_only(hotel_id))', t || '_sub_ins', t);
    execute format('create policy %I on %I as restrictive for update using (not hotel_read_only(hotel_id)) with check (not hotel_read_only(hotel_id))', t || '_sub_upd', t);
    execute format('create policy %I on %I as restrictive for delete using (not hotel_read_only(hotel_id))', t || '_sub_del', t);
  end loop;
end $$;
grant select, insert, update, delete on restaurant_tables, restaurant_offers, menu_stock to authenticated;
grant select on stock_items, restaurant_kots, stock_moves to authenticated;
grant insert (hotel_id, name, unit, low_at, active) on stock_items to authenticated;      -- the amount in stock changes only through the functions below
grant update (name, unit, low_at, active) on stock_items to authenticated;
grant delete on stock_items to authenticated;

-- ───────── discounts: a negative line, split per GST rate ─────────
alter table folio_charges drop constraint if exists folio_charges_category_check;
alter table folio_charges add constraint folio_charges_category_check check (category in ('room', 'food', 'laundry', 'minibar', 'service', 'other', 'discount'));
alter table folio_charges drop constraint if exists folio_charges_amount_check;
alter table folio_charges add constraint folio_charges_amount_check check ((category = 'discount' and amount < 0) or (category <> 'discount' and amount >= 0));

-- helper: the caller's hotel, if their job is one of p_roles and the hotel can use the restaurant
create or replace function rest_hotel(p_roles text[]) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare h uuid;
begin
  select hotel_id into h from hotel_members where user_id = auth.uid() and active limit 1;
  if h is null or coalesce(app_role(h), '') <> all (p_roles) then raise exception 'not allowed'; end if;
  if hotel_read_only(h) then raise exception 'subscription stopped: this hotel is read-only'; end if;
  if not hotel_has(h, 'restaurant') then raise exception 'Restaurant is not in this hotel''s plan'; end if;
  return h;
end $$;

-- the caller's open restaurant bill that has no money on it and no discount (needed to split, merge or discount)
create or replace function rest_plain_bill(p_bill uuid, h uuid, p_need_plain boolean default true) returns folios
language plpgsql stable security definer set search_path = public as $$
declare b folios;
begin
  select * into b from folios where id = p_bill and hotel_id = h and kind = 'restaurant';
  if not found then raise exception 'restaurant bill not found'; end if;
  if b.status <> 'open' then raise exception 'this bill is already settled'; end if;
  if p_need_plain then
    if exists (select 1 from payments where folio_id = b.id) then raise exception 'money was already taken on this bill'; end if;
    if exists (select 1 from folio_charges where folio_id = b.id and category = 'discount' and voided_at is null) then raise exception 'remove the discount first'; end if;
  end if;
  return b;
end $$;

-- p: { folio_id, offer_id? , kind?, value?, reason? }  An offer can be used by anyone on the team; a free discount only by owner or manager.
create or replace function apply_restaurant_discount(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid; b folios; o restaurant_offers; k text; v numeric; lbl text; gross numeric; d numeric; done numeric := 0; n int; i int := 0;
        r record; part numeric;
begin
  h := rest_hotel('{owner,manager,front_desk}');
  b := rest_plain_bill((p->>'folio_id')::uuid, h);
  if nullif(p->>'offer_id', '') is not null then
    select * into o from restaurant_offers where id = (p->>'offer_id')::uuid and hotel_id = h and active;
    if not found then raise exception 'that offer is not available'; end if;
    k := o.kind; v := o.value; lbl := o.code;
  else
    if coalesce(app_role(h), '') not in ('owner', 'manager') then raise exception 'only the owner or a manager can give a free discount; use an offer'; end if;
    k := p->>'kind'; v := (p->>'value')::numeric; lbl := trim(coalesce(p->>'reason', ''));
    if k not in ('percent', 'flat') then raise exception 'choose percent or rupees'; end if;
    if length(lbl) < 3 then raise exception 'write the reason for the discount'; end if;
  end if;
  if v is null or v <= 0 then raise exception 'enter the discount'; end if;
  select coalesce(sum(amount), 0), count(distinct gst_rate) into gross, n from folio_charges where folio_id = b.id and voided_at is null and category <> 'discount';
  if gross <= 0 then raise exception 'add items before giving a discount'; end if;
  if k = 'percent' then
    if v >= 100 then raise exception 'a discount must be less than 100 per cent'; end if;
    d := round(gross * v / 100, 2);
  else d := round(v, 2); end if;
  if d <= 0 or d >= gross then raise exception 'the discount must be more than zero and less than the bill (%)', gross; end if;
  for r in select gst_rate, sum(amount) as s from folio_charges where folio_id = b.id and voided_at is null and category <> 'discount' group by gst_rate order by gst_rate loop
    i := i + 1;
    part := case when i = n then d - done else round(r.s * d / gross, 2) end;
    if part > r.s then raise exception 'the discount is too large for this bill'; end if;
    done := done + part;
    if part > 0 then
      insert into folio_charges (hotel_id, folio_id, category, description, amount, gst_rate, created_by)
      values (h, b.id, 'discount', 'Discount: ' || lbl || case when k = 'percent' then ' (' || rtrim(rtrim(v::numeric(12,2)::text, '0'), '.') || '%)' else '' end, -part, r.gst_rate, auth.uid());
    end if;
  end loop;
  insert into audit_log (hotel_id, actor, action, entity, entity_id, details)
  values (h, auth.uid(), 'restaurant_discount', 'folios', b.id, jsonb_build_object('label', lbl, 'kind', k, 'value', v, 'amount', d));
end $$;

create or replace function remove_restaurant_discount(p_bill uuid) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid; b folios;
begin
  h := rest_hotel('{owner,manager}');
  b := rest_plain_bill(p_bill, h, false);
  if exists (select 1 from payments where folio_id = b.id) then raise exception 'money was already taken on this bill'; end if;
  update folio_charges set voided_at = now(), void_reason = 'Discount removed'
   where folio_id = b.id and category = 'discount' and voided_at is null;
end $$;

-- ───────── split and merge ─────────
create or replace function split_restaurant_bill(p_bill uuid, p_charges uuid[], p_label text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare h uuid; b folios; nf uuid; moving int; live int;
begin
  h := rest_hotel('{owner,manager,front_desk}');
  b := rest_plain_bill(p_bill, h);
  select count(*) into moving from folio_charges where folio_id = b.id and id = any (p_charges) and voided_at is null;
  select count(*) into live from folio_charges where folio_id = b.id and voided_at is null;
  if moving = 0 or moving <> coalesce(array_length(p_charges, 1), 0) then raise exception 'pick items on this bill to move'; end if;
  if moving = live then raise exception 'leave at least one item on this bill'; end if;
  insert into folios (hotel_id, kind, order_type, label, for_stay)
  values (h, 'restaurant', b.order_type, coalesce(nullif(trim(p_label), ''), b.label || ' (split)'), b.for_stay) returning id into nf;
  update folio_charges set folio_id = nf where folio_id = b.id and id = any (p_charges);
  return nf;
end $$;

create or replace function merge_restaurant_bills(p_from uuid, p_into uuid) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid; a folios; b folios;
begin
  h := rest_hotel('{owner,manager,front_desk}');
  if p_from = p_into then raise exception 'pick two different bills'; end if;
  a := rest_plain_bill(p_from, h); b := rest_plain_bill(p_into, h);
  update folio_charges set folio_id = b.id where folio_id = a.id;
  update restaurant_kots set folio_id = b.id where folio_id = a.id;
  update folios set status = 'closed' where id = a.id;
end $$;

-- ───────── open a bill (now with a table) ─────────
create or replace function open_restaurant_bill(p jsonb) returns uuid
language plpgsql set search_path = public as $$
declare h uuid; fid uuid; ref text := nullif(p->>'client_ref', ''); ot text := coalesce(p->>'order_type', 'dine_in');
        st stays; lbl text := nullif(trim(coalesce(p->>'label', '')), ''); tb restaurant_tables;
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
  if nullif(p->>'table_id', '') is not null then
    if ot <> 'dine_in' then raise exception 'only dine-in bills have a table'; end if;
    select * into tb from restaurant_tables where id = (p->>'table_id')::uuid and hotel_id = h and active;
    if not found then raise exception 'that table is not in use'; end if;
    if exists (select 1 from folios where table_id = tb.id and kind = 'restaurant' and status = 'open') then raise exception 'That table already has an open bill'; end if;
    lbl := coalesce(lbl, tb.name);
  end if;
  insert into folios (hotel_id, kind, order_type, label, for_stay, client_ref, table_id)
  values (h, 'restaurant', ot, coalesce(lbl, case ot when 'parcel' then 'Parcel' else 'Table' end), st.id, ref, tb.id)
  returning id into fid;
  return fid;
end $$;

create or replace view restaurant_bills with (security_invoker = true) as
select f.id, f.hotel_id, f.order_type, f.label, f.for_stay, r.number as room, f.status, f.created_at,
       s.taxable, s.tax, s.total, s.paid, s.balance,
       i.id as invoice_id, i.invoice_no, f.table_id
from folios f
join folio_summary s on s.folio_id = f.id
left join stays st on st.id = f.for_stay
left join rooms r on r.id = st.room_id
left join invoices i on i.folio_id = f.id
where f.kind = 'restaurant';
grant select on restaurant_bills to authenticated;

-- ───────── send to the kitchen: save the dishes, make the KOT, use up stock, all together ─────────
-- p: { folio_id, client_ref?, note?, lines: [{ menu_item_id?, name, qty, amount, gst_rate, client_ref? }] }  →  { kot_id, kot_no, day }
create or replace function send_to_kitchen(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare h uuid; b folios; k restaurant_kots; ref text := nullif(p->>'client_ref', ''); l jsonb; q numeric; mi uuid; d date; no int; kid uuid;
        arr jsonb := '[]'; ms record; tz text;
begin
  h := rest_hotel('{owner,manager,front_desk}');
  select * into b from folios where id = (p->>'folio_id')::uuid and hotel_id = h and kind = 'restaurant';
  if not found then raise exception 'restaurant bill not found'; end if;
  if ref is not null then
    select * into k from restaurant_kots where hotel_id = h and client_ref = ref;
    if found then return jsonb_build_object('kot_id', k.id, 'kot_no', k.kot_no, 'day', k.day); end if;
  end if;
  if b.status <> 'open' then raise exception 'this bill is already settled'; end if;
  if jsonb_typeof(p->'lines') <> 'array' or jsonb_array_length(p->'lines') = 0 then raise exception 'add at least one dish'; end if;
  select timezone into tz from hotels where id = h;
  d := (now() at time zone tz)::date;
  perform pg_advisory_xact_lock(hashtext('kot' || h::text));
  select coalesce(max(kot_no), 0) + 1 into no from restaurant_kots where hotel_id = h and day = d;
  insert into restaurant_kots (hotel_id, folio_id, kot_no, day, lines, note, client_ref) values (h, b.id, no, d, '[]', nullif(trim(coalesce(p->>'note', '')), ''), ref) returning id into kid;
  for l in select * from jsonb_array_elements(p->'lines') loop
    q := coalesce((l->>'qty')::numeric, 1);
    if q <= 0 or q <> trunc(q) then raise exception 'quantity must be a whole number'; end if;
    perform add_charge(jsonb_build_object('folio_id', b.id, 'category', 'food',
      'description', case when q > 1 then (l->>'name') || ' × ' || q::int else l->>'name' end,
      'amount', (l->>'amount')::numeric, 'gst_rate', (l->>'gst_rate')::numeric, 'client_ref', nullif(l->>'client_ref', '')));
    mi := nullif(l->>'menu_item_id', '')::uuid;
    arr := arr || jsonb_build_object('name', l->>'name', 'qty', q, 'amount', (l->>'amount')::numeric, 'menu_item_id', mi);
    if mi is not null then
      for ms in select stock_item_id, qty from menu_stock where menu_item_id = mi and hotel_id = h loop
        update stock_items set on_hand = on_hand - ms.qty * q where id = ms.stock_item_id;
        insert into stock_moves (hotel_id, stock_item_id, change, reason, kot_id) values (h, ms.stock_item_id, -ms.qty * q, 'sale', kid);
      end loop;
    end if;
  end loop;
  update restaurant_kots set lines = arr where id = kid;
  return jsonb_build_object('kot_id', kid, 'kot_no', no, 'day', d);
end $$;

-- ───────── stock changes ─────────
create or replace function stock_change(p_item uuid, p_amount numeric, p_reason text, p_note text default null) returns numeric
language plpgsql security definer set search_path = public as $$
declare h uuid; s stock_items; ch numeric; nv numeric;
begin
  h := rest_hotel('{owner,manager}');
  select * into s from stock_items where id = p_item and hotel_id = h;
  if not found then raise exception 'stock item not found'; end if;
  if p_reason not in ('received', 'wasted', 'count') then raise exception 'unknown reason'; end if;
  if p_amount is null or p_amount < 0 or (p_reason <> 'count' and p_amount = 0) then raise exception 'enter the amount'; end if;
  ch := case p_reason when 'received' then p_amount when 'wasted' then -p_amount else p_amount - s.on_hand end;
  nv := s.on_hand + ch;
  update stock_items set on_hand = nv where id = s.id;
  insert into stock_moves (hotel_id, stock_item_id, change, reason, note) values (h, s.id, ch, p_reason, nullif(trim(coalesce(p_note, '')), ''));
  return nv;
end $$;

-- ───────── restaurant sales report (bills paid at the restaurant; owner, manager and accountant) ─────────
create or replace function restaurant_report(p_from date, p_to date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare h uuid; tz text; days jsonb; modes jsonb; top jsonb; disc jsonb;
begin
  select hotel_id into h from hotel_members where user_id = auth.uid() and active limit 1;
  if h is null or coalesce(app_role(h), '') <> all ('{owner,manager,accountant}'::text[]) then raise exception 'not allowed'; end if;
  if p_to < p_from or p_to - p_from > 366 then raise exception 'choose a shorter period'; end if;
  select timezone into tz from hotels where id = h;
  select coalesce(jsonb_agg(jsonb_build_object('day', day, 'bills', bills, 'taxable', taxable, 'tax', tax, 'total', total) order by day), '[]') into days from (
    select (i.issued_at at time zone tz)::date as day, count(*) as bills, sum(i.taxable) as taxable, sum(i.cgst + i.sgst + i.igst) as tax, sum(i.total) as total
      from invoices i join folios f on f.id = i.folio_id and f.kind = 'restaurant'
     where i.hotel_id = h and (i.issued_at at time zone tz)::date between p_from and p_to group by 1) x;
  select coalesce(jsonb_agg(jsonb_build_object('mode', mode, 'amount', amount) order by amount desc), '[]') into modes from (
    select pm.mode, sum(case pm.kind when 'payment' then pm.amount else -pm.amount end) as amount
      from payments pm join folios f on f.id = pm.folio_id and f.kind = 'restaurant'
     where pm.hotel_id = h and (pm.received_at at time zone tz)::date between p_from and p_to group by pm.mode) x;
  select coalesce(jsonb_agg(jsonb_build_object('name', name, 'qty', qty, 'amount', amount) order by qty desc, name), '[]') into top from (
    select l->>'name' as name, sum((l->>'qty')::numeric) as qty, sum((l->>'amount')::numeric) as amount
      from restaurant_kots k, jsonb_array_elements(k.lines) l
     where k.hotel_id = h and k.day between p_from and p_to group by 1 order by 2 desc, 1 limit 10) x;
  select coalesce(jsonb_agg(jsonb_build_object('at', at, 'bill', bill, 'description', description, 'amount', amount, 'by', by_name) order by at desc), '[]') into disc from (
    select c.created_at as at, f.label as bill, c.description, -c.amount as amount, coalesce(m.display_name, '') as by_name
      from folio_charges c join folios f on f.id = c.folio_id and f.kind = 'restaurant'
      left join hotel_members m on m.hotel_id = c.hotel_id and m.user_id = c.created_by
     where c.hotel_id = h and c.category = 'discount' and c.voided_at is null and (c.created_at at time zone tz)::date between p_from and p_to
     order by c.created_at desc limit 200) x;
  return jsonb_build_object('days', days, 'modes', modes, 'top', top, 'discounts', disc);
end $$;

revoke all on function rest_hotel(text[]), rest_plain_bill(uuid, uuid, boolean), apply_restaurant_discount(jsonb), remove_restaurant_discount(uuid),
  split_restaurant_bill(uuid, uuid[], text), merge_restaurant_bills(uuid, uuid), send_to_kitchen(jsonb), stock_change(uuid, numeric, text, text),
  restaurant_report(date, date), open_restaurant_bill(jsonb), rest_feature_guard() from public, anon;
grant execute on function apply_restaurant_discount(jsonb), remove_restaurant_discount(uuid), split_restaurant_bill(uuid, uuid[], text),
  merge_restaurant_bills(uuid, uuid), send_to_kitchen(jsonb), stock_change(uuid, numeric, text, text), restaurant_report(date, date), open_restaurant_bill(jsonb) to authenticated;
