-- OFORTT HMS · Stage 1.8 · day close, and export views
-- Closing a day freezes the money records of that day. Table day_closes already exists (0001) and only
-- allows inserts (0003), so a closed day cannot be edited or deleted by the app; only reopen_day (owner) can undo it,
-- and that is written to the audit log.
-- "Day" is the hotel's own calendar day (hotels.timezone).
-- What is frozen after a close: new payments, new invoices and new extra charges dated that day.
-- Not frozen: the room tariff (posted by the system the first time a bill is opened, so a guest can still be
-- looked at after a close), voiding a charge, and reading anything.

-- The day's figures, worked out from the records. Runs as the caller, so the access rules apply.
create function day_summary(h uuid, d date) returns jsonb
language plpgsql stable set search_path = public as $$
declare tz text; modes jsonb; cats jsonb; inv jsonb; rec numeric; ref numeric; tax numeric;
begin
  select timezone into tz from hotels where id = h;
  if tz is null then raise exception 'hotel not found'; end if;

  select coalesce(jsonb_agg(jsonb_build_object('mode', mode, 'amount', net) order by net desc, mode), '[]')
    into modes
    from (select mode, sum(case kind when 'payment' then amount else -amount end) as net
            from payments where hotel_id = h and (received_at at time zone tz)::date = d group by mode) x;

  select coalesce(sum(amount) filter (where kind = 'payment'), 0), coalesce(sum(amount) filter (where kind = 'refund'), 0)
    into rec, ref from payments where hotel_id = h and (received_at at time zone tz)::date = d;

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

-- The audit log has no insert rule for people (only triggers write to it), so a small trusted helper does it.
create function write_audit(h uuid, act text, details jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if app_role(h) is null then raise exception 'not allowed'; end if;
  insert into audit_log (hotel_id, actor, action, entity, details) values (h, auth.uid(), act, 'day_closes', details);
end $$;

-- p: { business_date, counted_cash, note? }
-- Closes one day for the caller's hotel. The summary (money by mode, sales, invoices, cash expected,
-- cash counted and the difference, what guests in house still owe) is stored with it.
-- Expected cash = cash received minus cash refunded that day. There is no opening float or petty cash yet.
create function close_day(p jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare h uuid; hrole text; tz text; d date; today date; counted numeric; expected numeric; s jsonb; dues numeric; at_ timestamptz;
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

  s := day_summary(h, d);
  expected := coalesce((select (e->>'amount')::numeric from jsonb_array_elements(s->'by_mode') e where e->>'mode' = 'cash'), 0);
  select coalesce(sum(balance), 0) into dues
    from folio_summary fs join stays st on st.id = fs.stay_id where fs.hotel_id = h and st.status = 'in_house' and fs.balance > 0;
  s := s || jsonb_build_object('expected_cash', expected, 'counted_cash', counted, 'difference', counted - expected,
                               'dues_at_close', dues, 'note', nullif(trim(coalesce(p->>'note', '')), ''));
  insert into day_closes (hotel_id, business_date, closed_by, summary) values (h, d, auth.uid(), s) returning closed_at into at_;
  perform write_audit(h, 'close_day', jsonb_build_object('business_date', d, 'difference', counted - expected));
  return jsonb_build_object('business_date', d, 'closed_at', at_, 'summary', s);
end $$;

-- Owner only. Removes the close so the day can be changed again, and says why in the audit log.
create function reopen_day(p_date date, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid; old jsonb;
begin
  select hotel_id into h from hotel_members where user_id = auth.uid() and role = 'owner' order by hotel_id limit 1;
  if h is null then raise exception 'only the owner can reopen a day'; end if;
  if trim(coalesce(p_reason, '')) = '' then raise exception 'a reason is required to reopen a day'; end if;
  select summary into old from day_closes where hotel_id = h and business_date = p_date;
  if old is null then raise exception 'day % is not closed', p_date; end if;
  delete from day_closes where hotel_id = h and business_date = p_date;
  insert into audit_log (hotel_id, actor, action, entity, details)
  values (h, auth.uid(), 'reopen_day', 'day_closes', jsonb_build_object('business_date', p_date, 'reason', trim(p_reason), 'was', old));
end $$;

-- ───────── the freeze ─────────
create function assert_day_open(h uuid, d date) returns void
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from day_closes where hotel_id = h and business_date = d) then
    raise exception 'day % is already closed: no more payments, invoices or charges can be recorded for it', d;
  end if;
end $$;

create function freeze_payments() returns trigger language plpgsql as $$
begin
  perform assert_day_open(new.hotel_id, (new.received_at at time zone (select timezone from hotels where id = new.hotel_id))::date);
  return new;
end $$;
create trigger payments_day_open before insert on payments for each row execute function freeze_payments();

create function freeze_invoices() returns trigger language plpgsql as $$
begin
  perform assert_day_open(new.hotel_id, (new.issued_at at time zone (select timezone from hotels where id = new.hotel_id))::date);
  return new;
end $$;
create trigger invoices_day_open before insert on invoices for each row execute function freeze_invoices();

create function freeze_charges() returns trigger language plpgsql as $$
begin
  if new.category <> 'room' then perform assert_day_open(new.hotel_id, new.charge_date); end if;
  return new;
end $$;
create trigger folio_charges_day_open before insert on folio_charges for each row execute function freeze_charges();

-- ───────── export views (for the CSV downloads). Rows carry room and guest names. ─────────
create view export_payments with (security_invoker = true) as
select p.hotel_id, p.id, (p.received_at at time zone h.timezone)::date as day,
       to_char(p.received_at at time zone h.timezone, 'HH24:MI') as time,
       r.number as room, g.name as guest, p.kind, p.mode, p.amount, coalesce(p.reference, '') as reference
from payments p
join hotels h on h.id = p.hotel_id
join folios f on f.id = p.folio_id
join stays s on s.id = f.stay_id
join rooms r on r.id = s.room_id
join reservations rs on rs.id = s.reservation_id
join guests g on g.id = rs.guest_id;

create view export_charges with (security_invoker = true) as
select c.hotel_id, c.id, c.charge_date as day, r.number as room, g.name as guest, c.category, c.description,
       c.amount, c.gst_rate, round(c.amount * c.gst_rate / 100, 2) as tax, (c.voided_at is not null) as voided
from folio_charges c
join folios f on f.id = c.folio_id
join stays s on s.id = f.stay_id
join rooms r on r.id = s.room_id
join reservations rs on rs.id = s.reservation_id
join guests g on g.id = rs.guest_id;

create view export_invoices with (security_invoker = true) as
select i.hotel_id, i.id, (i.issued_at at time zone h.timezone)::date as day, i.invoice_no, r.number as room,
       i.customer_name as guest, coalesce(i.customer_gstin, '') as gstin, i.taxable, i.cgst, i.sgst, i.igst, i.total
from invoices i
join hotels h on h.id = i.hotel_id
join folios f on f.id = i.folio_id
join stays s on s.id = f.stay_id
join rooms r on r.id = s.room_id;

grant select on export_payments, export_charges, export_invoices to authenticated;
grant execute on function day_summary(uuid, date), close_day(jsonb), reopen_day(date, text), assert_day_open(uuid, date), write_audit(uuid, text, jsonb) to authenticated;
