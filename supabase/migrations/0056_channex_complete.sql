-- Channex completion: stay rules, limits, room count and adults, and the money booking sites owe the hotel.

-- ───────── room capacity: how many adults one room of this type holds (Channex is told, and told again when it changes)
alter table room_types add column max_adults int not null default 2 check (max_adults between 1 and 10);
drop trigger room_types_channex_dirty on room_types;
create trigger room_types_channex_dirty after update of base_rate, max_adults or delete on room_types for each row execute function channex_mark_dirty();

create or replace function channex_hotel_data(p_hotel uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare h hotels%rowtype;
begin
  if not is_platform_admin() then raise exception 'not allowed: platform owner only'; end if;
  select * into h from hotels where id = p_hotel;
  if not found then raise exception 'hotel not found'; end if;
  return jsonb_build_object(
    'hotel_id', h.id, 'name', h.name, 'timezone', h.timezone, 'property_id', h.channex_property_id,
    'room_types', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'name', t.name, 'base_rate', t.base_rate, 'max_adults', t.max_adults,
        'count', (select count(*) from rooms r where r.room_type_id = t.id),
        'channex_room_type_id', t.channex_room_type_id, 'channex_rate_plan_id', t.channex_rate_plan_id) order by t.sort, t.name)
      from room_types t where t.hotel_id = h.id), '[]'::jsonb));
end $$;

-- ───────── the job: a full resend at most once in 24 hours; room count and adults are handed over with each room type
create or replace function channex_job_claim(p_token text, p_limit int default 8) returns jsonb
language plpgsql security definer set search_path = public as $$
declare out jsonb := '[]'::jsonb; r record; today date; one jsonb;
begin
  if not channex_token_ok(p_token) then raise exception 'not allowed'; end if;
  for r in
    select h.id, h.name, h.timezone, h.channex_property_id, h.pricing, s.dirty_seq, s.snapshot, s.last_full_at,
           (s.last_full_at is null or s.last_full_at < now() - interval '24 hours') as needs_full
    from channex_sync s join hotels h on h.id = s.hotel_id
    where h.channex_property_id is not null
      and (s.dirty_seq > s.synced_seq or s.last_full_at is null or s.last_full_at < now() - interval '24 hours')
      and (s.last_attempt_at is null
           or (s.last_error is null and s.last_attempt_at < now() - interval '90 seconds')
           or (s.last_error is not null and s.last_attempt_at < now() - interval '10 minutes'))
    order by s.last_attempt_at nulls first
    limit greatest(1, least(coalesce(p_limit, 8), 20))
  loop
    update channex_sync set last_attempt_at = now() where hotel_id = r.id;
    today := (now() at time zone r.timezone)::date;
    one := jsonb_build_object(
      'hotel_id', r.id, 'name', r.name, 'property_id', r.channex_property_id, 'seq', r.dirty_seq,
      'full', r.needs_full, 'from', today, 'days', 365,
      'pricing', r.pricing, 'snapshot', case when r.needs_full then null else r.snapshot end,
      'room_types', coalesce((
        select jsonb_agg(jsonb_build_object('id', t.id, 'base_rate', t.base_rate, 'max_adults', t.max_adults, 'count', (select count(*) from rooms rr where rr.room_type_id = t.id),
          'channex_room_type_id', t.channex_room_type_id, 'channex_rate_plan_id', t.channex_rate_plan_id,
          'avail', (select jsonb_agg(a.avail order by a.day) from channex_availability(r.id, today, 365) a where a.room_type_id = t.id)) order by t.sort, t.name)
        from room_types t where t.hotel_id = r.id and t.channex_room_type_id is not null and t.channex_rate_plan_id is not null), '[]'::jsonb));
    out := out || jsonb_build_array(one);
  end loop;
  return out;
end $$;

-- ───────── stay rules (minimum stay, longest stay, stop sell, no arrival, no departure) live in the hotel's pricing under "stay".
-- This is the same check the app makes (domain/pricing.ts stayProblem); the hotel's own online booking uses it.
create function stay_limits(p_pricing jsonb, p_type uuid, p_day date) returns table (min_stay int, max_stay int, stop_sell boolean, no_arrival boolean, no_departure boolean)
language sql stable set search_path = public as $$
  select coalesce(max(greatest(1, coalesce((r ->> 'minStay')::numeric, 1)))::int, 1),
         coalesce(min(nullif(greatest(0, coalesce((r ->> 'maxStay')::numeric, 0)), 0))::int, 0),
         coalesce(bool_or(coalesce((r ->> 'stopSell')::boolean, false)), false),
         coalesce(bool_or(coalesce((r ->> 'noArrival')::boolean, false)), false),
         coalesce(bool_or(coalesce((r ->> 'noDeparture')::boolean, false)), false)
  from jsonb_array_elements(case when jsonb_typeof(p_pricing -> 'stay') = 'array' then p_pricing -> 'stay' else '[]'::jsonb end) r
  where (r ->> 'typeId' is null or r ->> 'typeId' = '' or r ->> 'typeId' = p_type::text)
    and (r ->> 'from') <= p_day::text and p_day::text <= (r ->> 'to')
$$;

create function stay_problem(p_pricing jsonb, p_type uuid, p_in date, p_out date) returns text
language plpgsql stable set search_path = public as $$
declare n int := p_out - p_in; d date; l record;
begin
  if n < 1 then return ''; end if;
  for d in select g::date from generate_series(p_in::timestamp, (p_out - 1)::timestamp, interval '1 day') g loop
    select * into l from stay_limits(p_pricing, p_type, d);
    if l.stop_sell then return 'Not available for these dates.'; end if;
  end loop;
  select * into l from stay_limits(p_pricing, p_type, p_in);
  if l.no_arrival then return 'Guests cannot arrive on ' || p_in || '.'; end if;
  if l.min_stay > n then return format('Minimum stay is %s nights for these dates.', l.min_stay); end if;
  if l.max_stay > 0 and n > l.max_stay then return format('Maximum stay is %s nights for these dates.', l.max_stay); end if;
  select * into l from stay_limits(p_pricing, p_type, p_out);
  if l.no_departure then return 'Guests cannot leave on ' || p_out || '.'; end if;
  return '';
end $$;
revoke all on function stay_limits(jsonb, uuid, date), stay_problem(jsonb, uuid, date, date) from public, anon, authenticated;

create or replace function public_availability(p_slug text, p_in date, p_out date, p_adults int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare h hotels; e booking_engine; out jsonb := '[]'::jsonb; t room_types; d date; tot numeric; nights int; free int; prob text;
begin
  select * into h from hotels where public_slug = lower(trim(p_slug));
  if h.id is null then raise exception 'This link is not valid.'; end if;
  select * into e from booking_engine where hotel_id = h.id;
  if e.hotel_id is null or not e.enabled then raise exception 'Online booking is not open for this hotel.'; end if;
  if p_in is null or p_out is null or p_in < (now() at time zone h.timezone)::date or p_out <= p_in or p_out - p_in > 30 then
    raise exception 'Please choose valid dates (up to 30 nights).';
  end if;
  if coalesce(p_adults, 0) < 1 or p_adults > 20 then raise exception 'Please enter the number of guests.'; end if;
  nights := p_out - p_in;
  for t in select * from room_types where hotel_id = h.id order by base_rate, name loop
    free := web_free(h.id, t.id, p_in, p_out);
    prob := stay_problem(h.pricing, t.id, p_in, p_out);
    if prob <> '' then free := 0; end if;
    tot := 0;
    for d in select g::date from generate_series(p_in::timestamp, (p_out - 1)::timestamp, interval '1 day') g loop
      tot := tot + web_night_rate(h.pricing -> 'rules', t.id, t.base_rate, d);
    end loop;
    out := out || jsonb_build_object('id', t.id, 'name', t.name, 'free', free, 'nights', nights,
             'total', tot, 'avg', round(tot / nights, 2), 'problem', nullif(prob, ''));
  end loop;
  return out;
end $$;


create or replace function public_book(p_slug text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare h hotels; e booking_engine; nm text := trim(coalesce(p ->> 'name', '')); ph text := trim(coalesce(p ->> 'phone', ''));
        ci date; co date; ad int; t room_types; tot numeric := 0; d date; nights int; gid uuid; rid uuid; code text; why text; em text; nt text;
begin
  select * into h from hotels where public_slug = lower(trim(p_slug));
  if h.id is null then raise exception 'This link is not valid.'; end if;
  select * into e from booking_engine where hotel_id = h.id;
  if e.hotel_id is null or not e.enabled then raise exception 'Online booking is not open for this hotel.'; end if;
  if length(nm) < 1 or length(nm) > 80 then raise exception 'Please enter your name.'; end if;
  if ph !~ '^[0-9+ ()-]{6,20}$' then raise exception 'Please enter a valid phone number.'; end if;
  begin ci := (p ->> 'check_in')::date; co := (p ->> 'check_out')::date; exception when others then raise exception 'Please choose your dates.'; end;
  if ci < (now() at time zone h.timezone)::date or co <= ci or co - ci > 30 then raise exception 'Please choose valid dates (up to 30 nights).'; end if;
  ad := coalesce(nullif(p ->> 'adults', '')::int, 1);
  if ad < 1 or ad > 20 then raise exception 'Please enter the number of guests.'; end if;
  begin select * into t from room_types where id = (p ->> 'room_type_id')::uuid and hotel_id = h.id; exception when others then t := null; end;
  if t.id is null then raise exception 'Please choose a room type.'; end if;
  em := nullif(left(trim(coalesce(p ->> 'email', '')), 120), '');
  nt := nullif(left(trim(coalesce(p ->> 'note', '')), 500), '');
  nights := co - ci;

  why := stay_problem(h.pricing, t.id, ci, co);
  if why <> '' then raise exception '%', why; end if;
  -- one booking at a time per hotel, so two guests cannot take the last room together
  perform pg_advisory_xact_lock(hashtextextended(h.id::text, 53));
  if (select count(*) from booking_requests where hotel_id = h.id and created_at > now() - interval '1 hour')
     + (select count(*) from reservations where hotel_id = h.id and source = 'website' and created_at > now() - interval '1 hour') >= 40
     or (select count(*) from booking_requests where hotel_id = h.id and phone = ph and created_at > now() - interval '1 day')
      + (select count(*) from reservations x join guests g on g.id = x.guest_id where x.hotel_id = h.id and x.source = 'website' and g.phone = ph and x.created_at > now() - interval '1 day') >= 5 then
    raise exception 'Too many requests. Please call the hotel.';
  end if;
  -- someone the hotel does not want to book gets the same answer as everyone with a problem, and no reason
  if exists (select 1 from guests where hotel_id = h.id and do_not_book and phone = ph) then
    raise exception 'We could not take this booking online. Please call the hotel.';
  end if;

  for d in select g::date from generate_series(ci::timestamp, (co - 1)::timestamp, interval '1 day') g loop
    tot := tot + web_night_rate(h.pricing -> 'rules', t.id, t.base_rate, d);
  end loop;

  if e.confirm_mode = 'approve' then
    insert into booking_requests (hotel_id, name, phone, email, check_in, check_out, adults, room_type_id, note)
    values (h.id, nm, ph, em, ci, co, ad, t.id,
            left(concat_ws(' · ', 'Quoted ₹' || tot::bigint || ' for ' || nights || ' night(s), pay at the hotel', nt), 500));
    return jsonb_build_object('status', 'requested', 'total', tot, 'nights', nights);
  end if;

  if web_free(h.id, t.id, ci, co) < 1 then raise exception 'Sorry, this room type is no longer free for these dates. Please choose other dates or a different room.'; end if;
  select id into gid from guests where hotel_id = h.id and phone = ph and lower(name) = lower(nm) limit 1;
  if gid is null then insert into guests (hotel_id, name, phone) values (h.id, nm, ph) returning id into gid; end if;
  code := 'WEB-' || upper(substr(md5(gen_random_uuid()::text), 1, 6));
  insert into reservations (hotel_id, guest_id, room_type_id, source, external_ref, check_in, check_out, adults, nightly_rate, advance_expected, notes)
  values (h.id, gid, t.id, 'website', code, ci, co, ad, round(tot / nights, 2), 0,
          left(concat_ws(' · ', '[Booked on the hotel website, pay at the hotel]', em, nt), 500))
  returning id into rid;
  return jsonb_build_object('status', 'confirmed', 'code', code, 'total', tot, 'nights', nights);
end $$;
grant execute on function public_availability(text, date, date, int), public_book(text, jsonb) to anon, authenticated;

-- ───────── money from the booking sites
-- One row per reservation that came from a site: who collects (the site pays the hotel later, or the guest pays the hotel) and the site's total.
create table reservation_site_pay (
  reservation_id uuid primary key references reservations(id) on delete cascade,
  hotel_id   uuid not null references hotels(id) on delete cascade,
  source     text not null,
  collect    text not null check (collect in ('site', 'hotel')),
  site_total numeric(12,2) not null default 0,
  currency   text
);
create index reservation_site_pay_hotel on reservation_site_pay (hotel_id, source);
alter table reservation_site_pay enable row level security;   -- only the functions below touch it

-- What a site has paid the hotel (a bank transfer the hotel received). Entered by the owner or manager.
create table site_payouts (
  id         uuid primary key default gen_random_uuid(),
  hotel_id   uuid not null references hotels(id) on delete cascade,
  source     text not null,
  amount     numeric(12,2) not null check (amount > 0),
  paid_on    date not null,
  note       text,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index site_payouts_hotel on site_payouts (hotel_id, source, paid_on);
alter table site_payouts enable row level security;


-- A booking message now also records who collects the money.
create or replace function channex_apply_revision(p_token text, p_rev jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  rev text := p_rev ->> 'id';
  prop text := p_rev ->> 'property_id';
  bid text := p_rev ->> 'booking_id';
  st text := lower(coalesce(p_rev ->> 'status', ''));
  ota text := coalesce(p_rev ->> 'ota_name', '');
  h uuid; src text; code text; paid boolean; rooms jsonb; nrooms int;
  r record; v_rt uuid; v_cin date; v_cout date; nights int; total numeric; v_rate numeric; v_adults int;
  gname text; gphone text; gid uuid; rid uuid; first_rid uuid; existing uuid; cur record; v_notes text;
  result text := ''; made int := 0; changed int := 0; kept int := 0; cancelled int := 0;
begin
  if not channex_token_ok(p_token) then raise exception 'not allowed'; end if;
  if rev is null or bid is null or prop is null then raise exception 'incomplete booking message'; end if;
  if exists (select 1 from channex_booking_log where revision_id = rev) then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;
  select id into h from hotels where channex_property_id = prop;
  if h is null then raise exception 'no hotel is connected to Channex property %', prop; end if;
  if st not in ('new', 'modified', 'cancelled') then raise exception 'unknown booking status %', st; end if;

  src := case when ota ilike '%booking.com%' then 'booking_com' when ota ilike '%makemytrip%' or ota ilike 'mmt%' then 'makemytrip'
              when ota ilike '%goibibo%' then 'goibibo' when ota ilike '%agoda%' then 'agoda'
              when ota ilike '%expedia%' then 'expedia' when ota ilike '%airbnb%' then 'airbnb' else 'other' end;
  code := coalesce(nullif(p_rev ->> 'ota_reservation_code', ''), nullif(p_rev ->> 'unique_id', ''), bid);
  paid := lower(coalesce(p_rev ->> 'payment_collect', '')) = 'ota';
  rooms := coalesce(p_rev -> 'rooms', '[]'::jsonb);
  nrooms := jsonb_array_length(rooms);

  if st = 'cancelled' then
    for r in select reservation_id from channex_bookings where hotel_id = h and channex_booking_id = bid loop
      select * into cur from reservations where id = r.reservation_id;
      if cur.status = 'booked' then
        update reservations set status = 'cancelled' where id = cur.id;
        cancelled := cancelled + 1;
      elsif cur.status <> 'cancelled' then
        kept := kept + 1;                                  -- already checked in or later: staff decide
      end if;
    end loop;
    result := case when cancelled + kept = 0 then 'cancelled at the site; nothing to cancel here'
                   else format('cancelled %s reservation(s)%s', cancelled, case when kept > 0 then format(', %s left alone because the guest is already in house', kept) else '' end) end;
  else
    if nrooms = 0 then raise exception 'booking has no rooms'; end if;
    gname := trim(coalesce(p_rev -> 'customer' ->> 'name', '') || ' ' || coalesce(p_rev -> 'customer' ->> 'surname', ''));
    if gname = '' then gname := 'Guest ' || code; end if;
    gphone := nullif(trim(coalesce(p_rev -> 'customer' ->> 'phone', '')), '');
    gid := null;
    if gphone is not null then
      select id into gid from guests where hotel_id = h and phone = gphone and lower(name) = lower(gname) limit 1;
    end if;
    if gid is null then
      insert into guests (hotel_id, name, phone) values (h, gname, gphone) returning id into gid;
    end if;
    v_notes := concat_ws(' ', case when paid then '[Paid by ' || channex_source_label(src) || ']' end,
                       '[Via Channex: ' || channex_source_label(src) || ' ' || code || ']',
                       nullif(left(coalesce(p_rev ->> 'notes', ''), 300), ''));

    for r in select value as room, ordinality::int as idx from jsonb_array_elements(rooms) with ordinality as t(value, ordinality) loop
      select id into v_rt from room_types where hotel_id = h and channex_room_type_id = r.room ->> 'room_type_id';
      if v_rt is null then raise exception 'room type % at Channex is not connected to a room type here', coalesce(r.room ->> 'room_type_id', '?'); end if;
      v_cin := coalesce(nullif(r.room ->> 'checkin_date', ''), p_rev ->> 'arrival_date')::date;
      v_cout := coalesce(nullif(r.room ->> 'checkout_date', ''), p_rev ->> 'departure_date')::date;
      if v_cin is null or v_cout is null or v_cout <= v_cin then raise exception 'booking has no valid dates'; end if;
      nights := v_cout - v_cin;
      select sum(value::numeric) into total from jsonb_each_text(coalesce(r.room -> 'days', '{}'::jsonb));
      total := coalesce(total, nullif(r.room ->> 'amount', '')::numeric, nullif(p_rev ->> 'amount', '')::numeric / nrooms, 0);
      v_rate := round(total / nights, 2);
      v_adults := greatest(1, coalesce((r.room -> 'occupancy' ->> 'adults')::int, (p_rev -> 'occupancy' ->> 'adults')::int, 1));

      select reservation_id into existing from channex_bookings where hotel_id = h and channex_booking_id = bid and slot = r.idx;
      if existing is null then
        insert into reservations (hotel_id, guest_id, room_type_id, room_id, source, external_ref, check_in, check_out, adults,
                                  nightly_rate, advance_expected, notes, client_ref)
        values (h, gid, v_rt, null, src, code, v_cin, v_cout, v_adults, v_rate, 0, v_notes, 'channex:' || bid || ':' || r.idx)
        returning id into rid;
        insert into channex_bookings (hotel_id, channex_booking_id, slot, reservation_id, last_revision_id) values (h, bid, r.idx, rid, rev);
        made := made + 1;
      else
        rid := existing;
        select * into cur from reservations where id = existing;
        if cur.status in ('checked_in', 'checked_out', 'no_show') then
          kept := kept + 1;                                -- the guest is already here: the site's change is not applied
        else
          begin
            update reservations set room_type_id = v_rt, check_in = v_cin, check_out = v_cout, adults = v_adults, nightly_rate = v_rate,
                   status = 'booked', source = src, external_ref = code,
                   room_id = case when room_type_id = v_rt then room_id else null end
             where id = existing;
          exception when exclusion_violation then
            update reservations set room_type_id = v_rt, check_in = v_cin, check_out = v_cout, adults = v_adults, nightly_rate = v_rate,
                   status = 'booked', source = src, external_ref = code, room_id = null
             where id = existing;
          end;
          changed := changed + 1;
        end if;
        update channex_bookings set last_revision_id = rev where hotel_id = h and channex_booking_id = bid and slot = r.idx;
      end if;
      -- who collects the money: the site (it pays the hotel later) or the hotel (the guest pays at the hotel)
      insert into reservation_site_pay (reservation_id, hotel_id, source, collect, site_total, currency)
      values (rid, h, src, case when paid then 'site' else 'hotel' end, round(total, 2), nullif(p_rev ->> 'currency', ''))
      on conflict (reservation_id) do update set source = excluded.source, collect = excluded.collect, site_total = excluded.site_total, currency = excluded.currency;
      first_rid := coalesce(first_rid, rid);
    end loop;

    -- rooms taken out of the booking at the site
    update reservations set status = 'cancelled'
     where status = 'booked'
       and id in (select reservation_id from channex_bookings where hotel_id = h and channex_booking_id = bid and slot > nrooms);

    result := trim(both ' ' from concat_ws('; ',
      case when made > 0 then format('%s reservation(s) created, no room number yet', made) end,
      case when changed > 0 then format('%s reservation(s) updated', changed) end,
      case when kept > 0 then format('%s left alone because the guest is already in house', kept) end));
  end if;

  insert into channex_booking_log (revision_id, hotel_id, channex_booking_id, ota_name, ota_code, status, result)
  values (rev, h, bid, nullif(ota, ''), code, st, result);
  insert into audit_log (hotel_id, actor, action, entity, entity_id, details)
  values (h, null, 'channex_booking_' || st, 'reservations', first_rid, jsonb_build_object('site', ota, 'booking', code, 'result', result));
  return jsonb_build_object('ok', true, 'hotel_id', h, 'result', result);
end $$;

create function site_hotel_id() returns uuid language sql stable security definer set search_path = public as $$
  select hotel_id from hotel_members where user_id = auth.uid() and role in ('owner', 'manager') order by hotel_id limit 1
$$;
revoke all on function site_hotel_id() from public, anon;
grant execute on function site_hotel_id() to authenticated;

-- Per site: bookings in the period, who collected, commission (the percent set under Rates), and what the site still owes.
-- "Owes" counts guests who have checked out: what the site collected, less commission, less what the site has already paid.
create function site_money(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare h uuid := site_hotel_id(); hh hotels; out jsonb := '[]'::jsonb; s record; pct numeric; per jsonb; owed numeric; paid numeric;
begin
  if h is null then raise exception 'not allowed'; end if;
  select * into hh from hotels where id = h;
  for s in select distinct source from (select source from reservation_site_pay where hotel_id = h union select source from site_payouts where hotel_id = h) u order by 1 loop
    pct := coalesce(nullif(hh.pricing -> 'commission' ->> s.source, '')::numeric, 0);
    select jsonb_build_object(
             'bookings', count(*) filter (where r.status not in ('cancelled', 'no_show')),
             'cancelled', count(*) filter (where r.status in ('cancelled', 'no_show')),
             'site_collects', coalesce(sum(p.site_total) filter (where p.collect = 'site' and r.status not in ('cancelled', 'no_show')), 0),
             'hotel_collects', coalesce(sum(p.site_total) filter (where p.collect = 'hotel' and r.status not in ('cancelled', 'no_show')), 0),
             'total', coalesce(sum(p.site_total) filter (where r.status not in ('cancelled', 'no_show')), 0))
      into per
      from reservation_site_pay p join reservations r on r.id = p.reservation_id
     where p.hotel_id = h and p.source = s.source and r.check_in between p_from and p_to;
    select coalesce(sum(p.site_total * (1 - pct / 100)), 0) into owed
      from reservation_site_pay p join reservations r on r.id = p.reservation_id
     where p.hotel_id = h and p.source = s.source and p.collect = 'site' and r.status = 'checked_out';
    select coalesce(sum(amount), 0) into paid from site_payouts where hotel_id = h and source = s.source;
    out := out || jsonb_build_array(coalesce(per, '{}'::jsonb) || jsonb_build_object(
      'source', s.source, 'label', channex_source_label(s.source), 'commission_pct', pct,
      'commission', round(coalesce((per ->> 'total')::numeric, 0) * pct / 100, 2),
      'owed_ever', round(owed, 2), 'paid_ever', paid, 'outstanding', round(owed - paid, 2)));
  end loop;
  return out;
end $$;

create function site_payouts_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare h uuid := site_hotel_id();
begin
  if h is null then raise exception 'not allowed'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'source', source, 'label', channex_source_label(source), 'amount', amount, 'paid_on', paid_on, 'note', note) order by paid_on desc, created_at desc)
                     from (select * from site_payouts where hotel_id = h order by paid_on desc, created_at desc limit 100) x), '[]'::jsonb);
end $$;

create function site_payout_add(p_source text, p_amount numeric, p_paid_on date, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid := site_hotel_id();
begin
  if h is null then raise exception 'not allowed'; end if;
  if p_source is null or not exists (select 1 from reservation_site_pay where hotel_id = h and source = p_source) then raise exception 'Choose a booking site that has sent you bookings.'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter the amount the site paid you.'; end if;
  if p_paid_on is null or p_paid_on > (now() at time zone (select timezone from hotels where id = h))::date then raise exception 'Choose the date the money arrived (not in the future).'; end if;
  insert into site_payouts (hotel_id, source, amount, paid_on, note, created_by) values (h, p_source, p_amount, p_paid_on, nullif(left(trim(coalesce(p_note, '')), 200), ''), auth.uid());
  insert into audit_log (hotel_id, actor, action, entity, details) values (h, auth.uid(), 'site_payout_added', 'site_payouts', jsonb_build_object('source', p_source, 'amount', p_amount));
end $$;

create function site_payout_delete(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid := site_hotel_id();
begin
  if h is null then raise exception 'not allowed'; end if;
  delete from site_payouts where id = p_id and hotel_id = h;
  if not found then raise exception 'Payment not found.'; end if;
  insert into audit_log (hotel_id, actor, action, entity, details) values (h, auth.uid(), 'site_payout_deleted', 'site_payouts', jsonb_build_object('id', p_id));
end $$;

-- ───────── the Booking sites screen: is this hotel connected, when was it last sent, and which sites have sent bookings
create function booking_sites_overview() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare h uuid := site_hotel_id(); hh hotels; s channex_sync;
begin
  if h is null then raise exception 'not allowed'; end if;
  select * into hh from hotels where id = h;
  select * into s from channex_sync where hotel_id = h;
  return jsonb_build_object(
    'linked', hh.channex_property_id is not null,
    'last_ok_at', s.last_ok_at, 'last_error', s.last_error, 'pending', coalesce(s.dirty_seq > s.synced_seq, false),
    'room_types', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'linked', t.channex_room_type_id is not null and t.channex_rate_plan_id is not null,
                                                               'rooms', (select count(*) from rooms r where r.room_type_id = t.id), 'max_adults', t.max_adults) order by t.sort, t.name)
                              from room_types t where t.hotel_id = h), '[]'::jsonb),
    'sites', coalesce((select jsonb_agg(jsonb_build_object('source', x.source, 'label', channex_source_label(x.source), 'bookings', x.n, 'last_at', x.last_at) order by x.last_at desc)
                         from (select source, count(*) n, max(created_at) last_at from reservations where hotel_id = h and external_ref is not null and source in ('booking_com','makemytrip','goibibo','agoda','expedia','airbnb','other') group by source) x), '[]'::jsonb));
end $$;

revoke all on function site_money(date, date), site_payouts_list(), site_payout_add(text, numeric, date, text), site_payout_delete(uuid), booking_sites_overview() from public, anon;
grant execute on function site_money(date, date), site_payouts_list(), site_payout_add(text, numeric, date, text), site_payout_delete(uuid), booking_sites_overview() to authenticated;
revoke all on function channex_apply_revision(text, jsonb) from public, authenticated;
grant execute on function channex_apply_revision(text, jsonb) to anon;
