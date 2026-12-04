-- Lets an invoice be made out to a company (name and GSTIN) instead of the guest's name.
-- Same as before, with one more optional input: the name to print on the invoice.
drop function if exists issue_invoice(uuid, text, text);

create function issue_invoice(p_folio uuid, p_series text default 'A', p_customer_gstin text default null, p_customer_name text default null) returns uuid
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

  select coalesce(jsonb_agg(jsonb_build_object('description', description, 'category', category,
           'amount', amount, 'gst_rate', gst_rate, 'tax', round(amount * gst_rate / 100, 2)) order by created_at), '[]'),
         coalesce(sum(amount), 0), coalesce(sum(round(amount * gst_rate / 100, 2)), 0)
    into lines, taxable, tax
    from folio_charges where folio_id = f.id and voided_at is null;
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

grant execute on function issue_invoice(uuid, text, text, text) to authenticated;
