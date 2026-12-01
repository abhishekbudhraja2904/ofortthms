-- OFORTT HMS · Stage 1.7 · offline mode
-- A front-desk PC without internet keeps working and sends its changes later. Three things have to
-- come from the PC, not from the server, or the result would be wrong:
--   * the dai written on a key card (the card is already in the guest's hand),
--   * when a check-in, charge or payment really happened (so reports land on the right day),
--   * a retry must be safe: client_ref (already in 0004 to 0006) keeps doing that.
-- Nothing else changes. The tax, invoice-numbering and check-out rules are exactly as before:
-- the official GST invoice is still numbered by the server, when the PC reconnects.

-- The time the PC says something happened. Accepted only if it is within the last 14 days and not
-- in the future (10 minutes of clock drift allowed); otherwise the server's own time is used.
create function device_time(p jsonb) returns timestamptz
language plpgsql stable set search_path = public as $$
declare t timestamptz;
begin
  begin t := nullif(p->>'at', '')::timestamptz; exception when others then t := null; end;
  if t is null or t < now() - interval '14 days' or t > now() + interval '10 minutes' then return now(); end if;
  return t;
end $$;

-- p: { reservation_id, room_id?, allow_dirty?, client_ref?, dai?, at? }
-- Same as 0005, plus: dai (0-255) is used as given when the PC already wrote a key with it, and the
-- room remembers it; at is when the guest really arrived.
create or replace function check_in(p jsonb) returns uuid
language plpgsql set search_path = public as $$
declare res reservations; h hotels; rm rooms; sid uuid; rid uuid; ref text := nullif(p->>'client_ref', '');
        dv int := nullif(p->>'dai', '')::int;
begin
  if dv is not null and (dv < 0 or dv > 255) then raise exception 'dai must be 0 to 255'; end if;
  select * into res from reservations where id = (p->>'reservation_id')::uuid;
  if not found then raise exception 'booking not found'; end if;
  if ref is not null then
    select id into sid from stays where hotel_id = res.hotel_id and client_ref = ref;
    if sid is not null then return sid; end if;
  end if;
  if res.status <> 'booked' then raise exception 'booking is %, not open for check-in', res.status; end if;
  select * into h from hotels where id = res.hotel_id;
  if res.check_in > (now() at time zone h.timezone)::date then
    raise exception 'this booking starts on %, not today', res.check_in;
  end if;

  rid := coalesce(nullif(p->>'room_id', '')::uuid, res.room_id);
  if rid is null then raise exception 'choose a room before check-in'; end if;
  select * into rm from rooms where id = rid and hotel_id = res.hotel_id for update;
  if not found then raise exception 'room not found'; end if;
  if rm.hk_status <> 'ready' and coalesce((p->>'allow_dirty')::boolean, false) is not true then
    raise exception 'room % is not clean yet (%)', rm.number, rm.hk_status;
  end if;

  insert into stays (hotel_id, reservation_id, room_id, expected_out_at, client_ref, dai, checked_in_at)
  values (res.hotel_id, res.id, rm.id,
          ((res.check_out + h.checkout_time)::timestamp at time zone h.timezone), ref,
          coalesce(dv, bump_room_dai(rm.id)), device_time(p))
  returning id into sid;
  if dv is not null then update rooms set last_dai = dv where id = rm.id; end if;
  return sid;
end $$;

-- p_dai: the dai the PC already wrote on a key (offline). Leave it out and the server picks the next one.
-- The old one-argument version is replaced, or a call with one argument would be ambiguous.
drop function rekey_stay(uuid);
create function rekey_stay(p_stay uuid, p_dai int default null) returns int
language plpgsql set search_path = public as $$
declare st stays; d int;
begin
  select * into st from stays where id = p_stay and status = 'in_house';
  if not found then raise exception 'stay not found, or the guest has checked out'; end if;
  if p_dai is not null and (p_dai < 0 or p_dai > 255) then raise exception 'dai must be 0 to 255'; end if;
  if p_dai is null then
    d := bump_room_dai(st.room_id);
  else
    d := p_dai;
    update rooms set last_dai = d where id = st.room_id;
  end if;
  update stays set dai = d where id = st.id;
  return d;
end $$;

-- p: { folio_id, category, description, amount, gst_rate?, client_ref?, at? }
create or replace function add_charge(p jsonb) returns uuid
language plpgsql set search_path = public as $$
declare f folios; cid uuid; ref text := nullif(p->>'client_ref', ''); rate numeric; cat text := coalesce(p->>'category', 'other');
        tz text;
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
  select timezone into tz from hotels where id = f.hotel_id;
  rate := coalesce((p->>'gst_rate')::numeric, (select (tax_rules->>'other_services')::numeric from hotels where id = f.hotel_id));
  insert into folio_charges (hotel_id, folio_id, category, description, amount, gst_rate, charge_date, created_by, client_ref)
  values (f.hotel_id, f.id, cat, trim(p->>'description'), (p->>'amount')::numeric, rate,
          (device_time(p) at time zone tz)::date, auth.uid(), ref)
  returning id into cid;
  return cid;
end $$;

-- p: { folio_id, kind?, mode, amount, reference?, client_ref?, at? }
create or replace function record_payment(p jsonb) returns uuid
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
  insert into payments (hotel_id, folio_id, kind, mode, amount, reference, received_by, client_ref, received_at)
  values (f.hotel_id, f.id, k, p->>'mode', amt, nullif(p->>'reference', ''), auth.uid(), ref, device_time(p))
  returning id into pid;
  return pid;
end $$;

grant execute on function device_time(jsonb), rekey_stay(uuid, int) to authenticated;
