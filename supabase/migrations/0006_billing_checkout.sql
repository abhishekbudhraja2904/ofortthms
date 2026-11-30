-- OFORTT HMS · Stage 1.4 · bill, payments, check-out, change of check-out date
-- Everything runs as the signed-in user, so the access rules in 0003 still apply.
-- Already in 0002: post_room_charges, issue_invoice (GST, gapless numbers), and the rule that
-- check-out is refused until the bill is invoiced and paid.

-- One row per bill with the totals the screens need. Tax is worked out per line, the same way
-- issue_invoice does it, so the screen and the invoice always agree.
create view folio_summary with (security_invoker = true) as
select f.id as folio_id, f.hotel_id, f.stay_id, f.status,
       coalesce(c.taxable, 0) as taxable,
       coalesce(c.tax, 0) as tax,
       coalesce(c.taxable, 0) + coalesce(c.tax, 0) as total,
       coalesce(p.paid, 0) as paid,
       coalesce(c.taxable, 0) + coalesce(c.tax, 0) - coalesce(p.paid, 0) as balance
from folios f
left join (select folio_id, sum(amount) as taxable, sum(round(amount * gst_rate / 100, 2)) as tax
           from folio_charges where voided_at is null group by folio_id) c on c.folio_id = f.id
left join (select folio_id, sum(case kind when 'payment' then amount else -amount end) as paid
           from payments group by folio_id) p on p.folio_id = f.id;

-- p: { folio_id, category, description, amount, gst_rate?, client_ref? }
-- Adds a charge (food, laundry, minibar, service, other) to an open bill. The room tariff is only
-- posted by post_room_charges. gst_rate defaults to the hotel's "other services" rate.
create function add_charge(p jsonb) returns uuid
language plpgsql set search_path = public as $$
declare f folios; cid uuid; ref text := nullif(p->>'client_ref', ''); rate numeric; cat text := coalesce(p->>'category', 'other');
begin
  select * into f from folios where id = (p->>'folio_id')::uuid;
  if not found then raise exception 'bill not found'; end if;
  if ref is not null then
    select id into cid from folio_charges where hotel_id = f.hotel_id and client_ref = ref;
    if cid is not null then return cid; end if;
  end if;
  if f.status <> 'open' then raise exception 'bill is already invoiced'; end if;
  if cat = 'room' then raise exception 'the room tariff is posted by the system, not added by hand'; end if;
  if trim(coalesce(p->>'description', '')) = '' then raise exception 'description is required'; end if;
  if coalesce((p->>'amount')::numeric, 0) <= 0 then raise exception 'amount must be more than zero'; end if;
  rate := coalesce((p->>'gst_rate')::numeric, (select (tax_rules->>'other_services')::numeric from hotels where id = f.hotel_id));
  insert into folio_charges (hotel_id, folio_id, category, description, amount, gst_rate, created_by, client_ref)
  values (f.hotel_id, f.id, cat, trim(p->>'description'), (p->>'amount')::numeric, rate, auth.uid(), ref)
  returning id into cid;
  return cid;
end $$;

-- A correction is a void with a reason, never a delete.
create function void_charge(p_charge uuid, p_reason text) returns void
language plpgsql set search_path = public as $$
declare c folio_charges; f folios;
begin
  select * into c from folio_charges where id = p_charge;
  if not found then raise exception 'charge not found'; end if;
  select * into f from folios where id = c.folio_id;
  if f.status <> 'open' then raise exception 'bill is already invoiced'; end if;
  if c.voided_at is not null then raise exception 'charge is already voided'; end if;
  if trim(coalesce(p_reason, '')) = '' then raise exception 'a reason is required to void a charge'; end if;
  update folio_charges set voided_at = now(), void_reason = trim(p_reason) where id = c.id;
end $$;

-- p: { folio_id, kind?, mode, amount, reference?, client_ref? }
-- Payments need an open bill. A refund can also follow the invoice, but never takes the bill below
-- what the invoice asks for.
create function record_payment(p jsonb) returns uuid
language plpgsql set search_path = public as $$
declare f folios; s folio_summary; pid uuid; ref text := nullif(p->>'client_ref', ''); k text := coalesce(p->>'kind', 'payment');
        amt numeric := coalesce((p->>'amount')::numeric, 0); floor_amt numeric;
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
    floor_amt := case when f.status = 'closed' then s.total else 0 end;
    if amt > s.paid - floor_amt then
      raise exception 'refund is more than the bill allows (paid %, bill %)', s.paid, s.total;
    end if;
  end if;
  insert into payments (hotel_id, folio_id, kind, mode, amount, reference, received_by, client_ref)
  values (f.hotel_id, f.id, k, p->>'mode', amt, nullif(p->>'reference', ''), auth.uid(), ref)
  returning id into pid;
  return pid;
end $$;

-- Moves the check-out day (a later date for an extension, an earlier one for an early departure).
-- The booking, the stay's end time and the room charge follow. Keys already written keep their old
-- end time: make a new key. It refuses if another booking needs the room, or if the bill is invoiced.
create function change_stay_checkout(p_stay uuid, p_new_out date) returns void
language plpgsql set search_path = public as $$
declare st stays; res reservations; h hotels; f folios; n int;
begin
  select * into st from stays where id = p_stay and status = 'in_house';
  if not found then raise exception 'stay not found, or the guest has checked out'; end if;
  select * into res from reservations where id = st.reservation_id;
  select * into h from hotels where id = st.hotel_id;
  select * into f from folios where stay_id = st.id;
  if f.status <> 'open' then raise exception 'bill is already invoiced'; end if;
  if p_new_out <= res.check_in then raise exception 'check-out must be after check-in'; end if;
  if p_new_out < (now() at time zone h.timezone)::date then raise exception 'check-out cannot be in the past'; end if;

  update reservations set check_out = p_new_out where id = res.id;          -- another booking in the way raises 23P01
  update stays set expected_out_at = ((p_new_out + h.checkout_time)::timestamp at time zone h.timezone) where id = st.id;

  update folio_charges set voided_at = now(), void_reason = 'Stay dates changed'
   where folio_id = f.id and category = 'room' and voided_at is null;
  get diagnostics n = row_count;
  if n > 0 then perform post_room_charges(st.id); end if;
end $$;

-- Checks the guest out. The database refuses unless the bill is invoiced and paid (see 0002).
-- The room becomes dirty, housekeeping gets a task, and the guest's keys are marked ended in our records.
create function check_out(p_stay uuid) returns void
language plpgsql set search_path = public as $$
declare n int;
begin
  update stays set status = 'checked_out' where id = p_stay and status = 'in_house';
  get diagnostics n = row_count;
  if n = 0 then raise exception 'stay not found, or the guest has already checked out'; end if;
end $$;

grant select on folio_summary to authenticated;
grant execute on function add_charge(jsonb), void_charge(uuid, text), record_payment(jsonb),
  change_stay_checkout(uuid, date), check_out(uuid) to authenticated;
