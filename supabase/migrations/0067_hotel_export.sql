-- "Download all my data": the owner, a manager or the accountant can take a copy of the hotel's records as an Excel file.
-- The app asks for one set at a time (guests, bookings, bills, payments, invoices, rooms), a page of rows per call, so a big hotel is never cut off.
-- Guest ID numbers are left out on purpose: the file is meant for the hotel's own books and can travel by email.

alter table hotels add column last_export_at timestamptz;

-- p_set: guests | bookings | charges | payments | invoices | rooms.  Returns { columns: [...], rows: [[...], ...], done: bool }.
create function hotel_export_rows(p_set text, p_offset int default 0, p_limit int default 5000) returns jsonb
language plpgsql stable set search_path = public as $$
declare hs uuid[] := app_hotels(array['owner','manager','accountant']);
        lim int := least(greatest(coalesce(p_limit, 5000), 1), 5000);
        off int := greatest(coalesce(p_offset, 0), 0);
        cols jsonb; rws jsonb;
begin
  if coalesce(array_length(hs, 1), 0) = 0 then raise exception 'only the owner, a manager or the accountant can download the hotel data'; end if;
  if p_set = 'guests' then
    cols := '["Name","Phone","Nationality","ID on file","Notes","Do not book","Added on"]';
    select coalesce(jsonb_agg(r), '[]') into rws from (
      select jsonb_build_array(g.name, g.phone, g.nationality, case when g.id_type is not null and g.id_number is not null then 'Yes' else 'No' end,
                               g.notes, case when g.do_not_book then 'Yes' else '' end, (g.created_at at time zone 'Asia/Kolkata')::date) as r
        from guests g where g.hotel_id = any(hs) order by g.created_at, g.id offset off limit lim) q;
  elsif p_set = 'bookings' then
    cols := '["Check-in","Check-out","Nights","Guest","Phone","Room type","Room","Status","Source","Rate per night","Advance expected","Adults","Notes","Booked on"]';
    select coalesce(jsonb_agg(r), '[]') into rws from (
      select jsonb_build_array(x.check_in, x.check_out, x.check_out - x.check_in, g.name, g.phone, rt.name, rm.number, x.status, x.source,
                               x.nightly_rate, x.advance_expected, x.adults, x.notes, (x.created_at at time zone 'Asia/Kolkata')::date) as r
        from reservations x join guests g on g.id = x.guest_id join room_types rt on rt.id = x.room_type_id left join rooms rm on rm.id = x.room_id
       where x.hotel_id = any(hs) order by x.check_in, x.id offset off limit lim) q;
  elsif p_set = 'charges' then
    cols := '["Date","Room","Guest","Category","Description","Amount before tax","GST %","GST amount","Voided","Void reason"]';
    select coalesce(jsonb_agg(r), '[]') into rws from (
      select jsonb_build_array(coalesce(c.charge_date, (c.created_at at time zone 'Asia/Kolkata')::date),
                               coalesce(rm.number, case f.kind when 'restaurant' then 'Restaurant' when 'banquet' then 'Banquet' end), g.name,
                               c.category, c.description, c.amount, c.gst_rate, round(c.amount * c.gst_rate / 100, 2),
                               case when c.voided_at is not null then 'Yes' else '' end, c.void_reason) as r
        from folio_charges c join folios f on f.id = c.folio_id left join stays s on s.id = f.stay_id
        left join reservations x on x.id = s.reservation_id left join guests g on g.id = x.guest_id left join rooms rm on rm.id = s.room_id
       where c.hotel_id = any(hs) order by coalesce(c.charge_date, (c.created_at at time zone 'Asia/Kolkata')::date), c.created_at, c.id offset off limit lim) q;
  elsif p_set = 'payments' then
    cols := '["Date","Time","Room","Guest","Type","Mode","Amount","Reference"]';
    select coalesce(jsonb_agg(r), '[]') into rws from (
      select jsonb_build_array((p.received_at at time zone 'Asia/Kolkata')::date, to_char(p.received_at at time zone 'Asia/Kolkata', 'HH24:MI'),
                               coalesce(rm.number, case f.kind when 'restaurant' then 'Restaurant' when 'banquet' then 'Banquet' end), g.name,
                               case p.kind when 'refund' then 'Refund' else 'Payment' end, p.mode, case p.kind when 'refund' then -p.amount else p.amount end, p.reference) as r
        from payments p join folios f on f.id = p.folio_id left join stays s on s.id = f.stay_id
        left join reservations x on x.id = s.reservation_id left join guests g on g.id = x.guest_id left join rooms rm on rm.id = s.room_id
       where p.hotel_id = any(hs) order by p.received_at, p.id offset off limit lim) q;
  elsif p_set = 'invoices' then
    cols := '["Invoice no","Date","Customer","Customer GSTIN","Taxable value","CGST","SGST","IGST","Total"]';
    select coalesce(jsonb_agg(r), '[]') into rws from (
      select jsonb_build_array(i.invoice_no, (i.issued_at at time zone 'Asia/Kolkata')::date, i.customer_name, i.customer_gstin, i.taxable, i.cgst, i.sgst, coalesce(i.igst, 0), i.total) as r
        from invoices i where i.hotel_id = any(hs) order by i.issued_at, i.id offset off limit lim) q;
  elsif p_set = 'rooms' then
    cols := '["Room","Floor","Type","Listed rate","Out of order"]';
    select coalesce(jsonb_agg(r), '[]') into rws from (
      select jsonb_build_array(rm.number, rm.floor, rt.name, rt.base_rate, case when rm.out_of_order then 'Yes' else '' end) as r
        from rooms rm join room_types rt on rt.id = rm.room_type_id where rm.hotel_id = any(hs) order by rm.number, rm.id offset off limit lim) q;
  else
    raise exception 'unknown data set: %', p_set;
  end if;
  return jsonb_build_object('columns', cols, 'rows', rws, 'done', jsonb_array_length(rws) < lim);
end $$;
revoke all on function hotel_export_rows(text, int, int) from public, anon;
grant execute on function hotel_export_rows(text, int, int) to authenticated;

-- Remembers when a copy was last downloaded, so the app can remind the owner once a week.
create function note_hotel_export() returns void
language plpgsql security definer set search_path = public as $$
declare hs uuid[] := app_hotels(array['owner','manager','accountant']);
begin
  if coalesce(array_length(hs, 1), 0) = 0 then raise exception 'only the owner, a manager or the accountant can do this'; end if;
  update hotels set last_export_at = now() where id = any(hs);
end $$;
revoke all on function note_hotel_export() from public, anon;
grant execute on function note_hotel_export() to authenticated;

create function hotel_export_status() returns timestamptz
language sql stable security definer set search_path = public as $$
  select max(last_export_at) from hotels where id = any(app_hotels(array['owner','manager','accountant']))
$$;
revoke all on function hotel_export_status() from public, anon;
grant execute on function hotel_export_status() to authenticated;
