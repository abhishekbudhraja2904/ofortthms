-- Split bills and group bills.
-- A charge stays with the room it happened in, but it can be BILLED to another room's bill
-- (for example a company pays the room, or a wedding party pays on one master bill).
--   folio_charges.bill_to : the bill this charge is billed on. Empty = its own room's bill.
--   folios.pay_to         : "send this room's whole bill to that bill", so later charges follow too.
-- Totals, invoices and "balance due" all follow bill_to. Day-close revenue does not change:
-- money is still counted on the day and in the category where it was earned.

alter table folio_charges add column if not exists bill_to uuid;
alter table folio_charges add constraint folio_charges_bill_to_fk foreign key (bill_to, hotel_id) references folios (id, hotel_id);
create index if not exists folio_charges_bill_to_idx on folio_charges (bill_to) where bill_to is not null;
alter table folios add column if not exists pay_to uuid;
alter table folios add constraint folios_pay_to_fk foreign key (pay_to, hotel_id) references folios (id, hotel_id);

-- Totals per bill follow bill_to. Same columns as before.
create or replace view folio_summary with (security_invoker = true) as
select f.id as folio_id, f.hotel_id, f.stay_id, f.status,
       coalesce(c.taxable, 0) as taxable,
       coalesce(c.tax, 0) as tax,
       coalesce(c.taxable, 0) + coalesce(c.tax, 0) as total,
       coalesce(p.paid, 0) as paid,
       coalesce(c.taxable, 0) + coalesce(c.tax, 0) - coalesce(p.paid, 0) as balance
from folios f
left join (select coalesce(bill_to, folio_id) as bill, sum(amount) as taxable, sum(round(amount * gst_rate / 100, 2)) as tax
           from folio_charges where voided_at is null group by coalesce(bill_to, folio_id)) c on c.bill = f.id
left join (select folio_id, sum(case kind when 'payment' then amount else -amount end) as paid
           from payments group by folio_id) p on p.folio_id = f.id;

-- A new charge on a room whose bill is sent elsewhere goes straight to that bill (if it is still open).
create function folio_charge_pay_to() returns trigger
language plpgsql set search_path = public as $$
declare t uuid;
begin
  if new.bill_to is null then
    select pay_to into t from folios where id = new.folio_id;
    if t is not null and exists (select 1 from folios where id = t and status = 'open') then new.bill_to := t; end if;
  end if;
  return new;
end $$;
create trigger folio_charges_pay_to before insert on folio_charges for each row execute function folio_charge_pay_to();

-- The invoice lists every charge billed to this bill. A charge from another room says which room.
create or replace function issue_invoice(p_folio uuid, p_series text default 'A', p_customer_gstin text default null, p_customer_name text default null) returns uuid
language plpgsql set search_path = public as $$
declare f folios; h hotels; res reservations; g guests; st stays;
  lines jsonb; taxable numeric; tax numeric; cg numeric; sg numeric; tot numeric; paid numeric;
  fyv text; num int; inv uuid;
begin
  if p_series !~ '^[A-Z0-9]{1,4}$' then raise exception 'series must be 1 to 4 capital letters or digits'; end if;
  select * into f from folios where id = p_folio;
  if not found then raise exception 'bill not found'; end if;
  if f.status = 'closed' then raise exception 'bill is already invoiced'; end if;
  select * into h   from hotels where id = f.hotel_id;
  select * into st  from stays where id = f.stay_id;
  select * into res from reservations where id = st.reservation_id;
  select * into g   from guests where id = res.guest_id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'description', case when c.folio_id <> f.id then 'Room ' || r.number || ': ' || c.description else c.description end,
           'category', c.category, 'amount', c.amount, 'gst_rate', c.gst_rate, 'tax', round(c.amount * c.gst_rate / 100, 2)) order by c.created_at), '[]'),
         coalesce(sum(c.amount), 0), coalesce(sum(round(c.amount * c.gst_rate / 100, 2)), 0)
    into lines, taxable, tax
    from folio_charges c
    join folios cf on cf.id = c.folio_id
    join stays cs on cs.id = cf.stay_id
    join rooms r on r.id = cs.room_id
   where coalesce(c.bill_to, c.folio_id) = f.id and c.voided_at is null;
  if taxable = 0 then raise exception 'nothing to invoice'; end if;

  cg := round(tax / 2, 2); sg := tax - cg; tot := taxable + tax;
  select coalesce(sum(case kind when 'payment' then amount else -amount end), 0) into paid from payments where folio_id = f.id;
  if paid < tot then raise exception 'balance due: %', tot - paid; end if;

  fyv := india_fy((now() at time zone h.timezone)::date);
  num := next_invoice_number(h.id, p_series, fyv);
  insert into invoices (hotel_id, folio_id, series, fy, number, invoice_no, issued_by, customer_name, customer_gstin,
                        lines, taxable, cgst, sgst, total)
  values (h.id, f.id, p_series, fyv, num, h.invoice_prefix || '/' || fyv || '/' || p_series || lpad(num::text, 4, '0'),
          auth.uid(), coalesce(nullif(trim(p_customer_name), ''), g.name), p_customer_gstin, lines, taxable, cg, sg, tot)
  returning id into inv;
  update folios set status = 'closed' where id = f.id;
  return inv;
end $$;

-- Bill one charge to another room's bill, or (p_to_stay = null) back to its own room.
create function move_charge(p_charge uuid, p_to_stay uuid) returns void
language plpgsql set search_path = public as $$
declare c folio_charges; own folios; cur folios; dest folios;
begin
  select * into c from folio_charges where id = p_charge;
  if not found then raise exception 'charge not found'; end if;
  if c.voided_at is not null then raise exception 'charge is already voided'; end if;
  select * into own from folios where id = c.folio_id;
  select * into cur from folios where id = coalesce(c.bill_to, c.folio_id);
  if cur.status <> 'open' then raise exception 'bill is already invoiced'; end if;
  if p_to_stay is null then
    update folio_charges set bill_to = null where id = c.id;
    return;
  end if;
  select * into dest from folios where stay_id = p_to_stay;
  if not found then raise exception 'the other bill was not found'; end if;
  if dest.hotel_id <> own.hotel_id then raise exception 'the other bill belongs to another hotel'; end if;
  if dest.status <> 'open' then raise exception 'the other bill is already invoiced'; end if;
  if dest.id = own.id then
    update folio_charges set bill_to = null where id = c.id;
  else
    update folio_charges set bill_to = dest.id where id = c.id;
  end if;
end $$;

-- Send a room's whole bill to another room's bill (a group master bill, or a company paying for a room).
-- p_to_stay = null takes it back. Charges added later follow automatically.
create function set_pay_to(p_stay uuid, p_to_stay uuid) returns void
language plpgsql set search_path = public as $$
declare f folios; dest folios;
begin
  select * into f from folios where stay_id = p_stay;
  if not found then raise exception 'bill not found'; end if;
  if f.status <> 'open' then raise exception 'bill is already invoiced'; end if;
  if p_to_stay is null then
    update folio_charges set bill_to = null
     where folio_id = f.id and bill_to is not null and bill_to = f.pay_to and voided_at is null
       and exists (select 1 from folios x where x.id = f.pay_to and x.status = 'open');
    update folios set pay_to = null where id = f.id;
    return;
  end if;
  select * into dest from folios where stay_id = p_to_stay;
  if not found then raise exception 'the other bill was not found'; end if;
  if dest.hotel_id <> f.hotel_id then raise exception 'the other bill belongs to another hotel'; end if;
  if dest.id = f.id then raise exception 'a bill cannot be sent to itself'; end if;
  if dest.status <> 'open' then raise exception 'the other bill is already invoiced'; end if;
  if dest.pay_to is not null then raise exception 'that room sends its own bill elsewhere; choose the main bill'; end if;
  if exists (select 1 from folios x where x.pay_to = f.id) then raise exception 'other rooms send their bills here, so this one cannot be sent away'; end if;
  perform post_room_charges(p_stay);   -- the room tariff must exist before it can move
  update folios set pay_to = dest.id where id = f.id;
  update folio_charges set bill_to = dest.id
   where folio_id = f.id and voided_at is null
     and (bill_to is null or exists (select 1 from folios x where x.id = bill_to and x.status = 'open'));
end $$;

-- A room whose whole bill sits on another bill has nothing to invoice. This closes it so the guest can check out.
create function close_moved_bill(p_stay uuid) returns void
language plpgsql set search_path = public as $$
declare f folios; s folio_summary;
begin
  select * into f from folios where stay_id = p_stay;
  if not found then raise exception 'bill not found'; end if;
  if f.status <> 'open' then raise exception 'bill is already invoiced'; end if;
  select * into s from folio_summary where folio_id = f.id;
  if s.total <> 0 then raise exception 'this bill still has charges of its own; invoice it instead'; end if;
  if not exists (select 1 from folio_charges where folio_id = f.id and voided_at is null and bill_to is not null and bill_to <> f.id) then
    raise exception 'nothing was sent to another bill';
  end if;
  if s.paid <> 0 then raise exception 'this bill has payments on it; refund them or take payment on the main bill'; end if;
  update folios set status = 'closed' where id = f.id;
end $$;

-- What the bill screen shows: every charge billed here, plus this room's own charges that were sent away.
create function bill_charges(p_folio uuid)
returns table(id uuid, category text, description text, amount numeric, gst_rate numeric, charge_date date,
              voided_at timestamptz, void_reason text, from_room text, billed_to_room text, billed_to_stay uuid)
language sql stable set search_path = public as $$
  select c.id, c.category, c.description, c.amount, c.gst_rate, c.charge_date, c.voided_at, c.void_reason,
         case when c.folio_id <> p_folio then r.number end,
         case when coalesce(c.bill_to, c.folio_id) <> p_folio then br.number end,
         case when coalesce(c.bill_to, c.folio_id) <> p_folio then bs.id end
    from folio_charges c
    join folios cf on cf.id = c.folio_id
    join stays cs on cs.id = cf.stay_id
    join rooms r on r.id = cs.room_id
    left join folios bf on bf.id = coalesce(c.bill_to, c.folio_id)
    left join stays bs on bs.id = bf.stay_id
    left join rooms br on br.id = bs.room_id
   where c.folio_id = p_folio or c.bill_to = p_folio
   order by c.created_at
$$;

-- Where this room's whole bill is sent, if anywhere.
create function bill_pay_to(p_folio uuid) returns table(stay_id uuid, room text)
language sql stable set search_path = public as $$
  select s.id, r.number from folios f join folios d on d.id = f.pay_to join stays s on s.id = d.stay_id join rooms r on r.id = s.room_id where f.id = p_folio
$$;

grant execute on function move_charge(uuid, uuid), set_pay_to(uuid, uuid), close_moved_bill(uuid), bill_charges(uuid), bill_pay_to(uuid),
  issue_invoice(uuid, text, text, text) to authenticated;
