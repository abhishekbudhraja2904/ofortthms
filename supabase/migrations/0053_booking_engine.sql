-- 0053: booking engine. A guest sees the rooms that are really free, with the real price, and books on the hotel's link.
-- The price is always worked out here on the server, so a guest cannot change it. Each hotel chooses:
--   on or off, whether a booking is confirmed at once or the hotel approves it first, and how the guest pays.
-- Paying online needs the hotel's own payment gateway account; that part is added later. Until then only "pay at the hotel" works.

create table booking_engine (
  hotel_id     uuid primary key references hotels(id) on delete cascade,
  enabled      boolean not null default false,
  confirm_mode text not null default 'approve' check (confirm_mode in ('instant', 'approve')),
  pay_mode     text not null default 'hotel' check (pay_mode in ('hotel', 'online', 'both')),
  policy       text check (policy is null or length(policy) <= 600),
  updated_at   timestamptz not null default now()
);
alter table booking_engine enable row level security;
revoke all on booking_engine from public, anon, authenticated;
-- No policies on purpose: the functions below are the only way in.

-- The rate for one night, with the same rules as the app (app/src/domain/pricing.ts nightRate): a season beats a weekend rate,
-- a rule for this room type beats one for every type, and the first matching rule wins.
create function web_night_rate(p_rules jsonb, p_type uuid, p_base numeric, p_day date) returns numeric
language plpgsql immutable set search_path = public as $$
declare k text; r jsonb; v numeric; md text := to_char(p_day, 'MM-DD'); a text; b text; hit boolean;
begin
  foreach k in array array['season', 'weekend'] loop
    for r in
      select e from jsonb_array_elements(coalesce(p_rules, '[]'::jsonb)) with ordinality as t(e, o)
       where e ->> 'kind' = k and (coalesce(e ->> 'typeId', '') in ('', p_type::text))
       order by (coalesce(e ->> 'typeId', '') <> '') desc, o
    loop
      if k = 'season' then
        if coalesce(r ->> 'from', '') = '' or coalesce(r ->> 'to', '') = '' then hit := false;
        elsif coalesce((r ->> 'yearly')::boolean, false) then
          a := substr(r ->> 'from', 6, 5); b := substr(r ->> 'to', 6, 5);
          hit := case when a <= b then md >= a and md <= b else md >= a or md <= b end;
        else hit := p_day >= (r ->> 'from')::date and p_day <= (r ->> 'to')::date;
        end if;
      else
        hit := coalesce(r -> 'days', '[]'::jsonb) @> to_jsonb(extract(dow from p_day)::int);
      end if;
      if hit then
        v := case r ->> 'mode'
               when 'fixed'   then (r ->> 'value')::numeric
               when 'percent' then p_base * (1 + (r ->> 'value')::numeric / 100)
               else p_base + (r ->> 'value')::numeric end;
        return greatest(0, floor(v + 0.5));
      end if;
    end loop;
  end loop;
  return floor(p_base + 0.5);
end $$;
revoke all on function web_night_rate(jsonb, uuid, numeric, date) from public;

-- Free rooms of one type for a stay: the lowest number free on any night (rooms in service minus active bookings).
create function web_free(p_hotel uuid, p_type uuid, p_in date, p_out date) returns int
language sql stable security definer set search_path = public as $$
  select coalesce(min(greatest(0,
           (select count(*) from rooms r where r.room_type_id = p_type and r.hotel_id = p_hotel and not r.out_of_order)
         - (select count(*) from reservations x
             where x.hotel_id = p_hotel and x.room_type_id = p_type and x.status in ('booked', 'checked_in')
               and x.check_in <= g::date and x.check_out > g::date))), 0)::int
  from generate_series(p_in::timestamp, (p_out - 1)::timestamp, interval '1 day') g
$$;
revoke all on function web_free(uuid, uuid, date, date) from public;

-- ───────── staff side ─────────
create function booking_engine_get() returns jsonb
language plpgsql security definer set search_path = public as $$
declare h uuid; e booking_engine; s text;
begin
  select hotel_id into h from hotel_members where user_id = auth.uid() and role in ('owner', 'manager') order by hotel_id limit 1;
  if h is null then raise exception 'not allowed'; end if;
  select * into e from booking_engine where hotel_id = h;
  s := ensure_public_slug();
  return jsonb_build_object('enabled', coalesce(e.enabled, false), 'confirm_mode', coalesce(e.confirm_mode, 'approve'),
                            'pay_mode', coalesce(e.pay_mode, 'hotel'), 'policy', e.policy, 'slug', s);
end $$;

create function booking_engine_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare h uuid; en boolean; cm text; pm text; po text;
begin
  select hotel_id into h from hotel_members where user_id = auth.uid() and role in ('owner', 'manager') order by hotel_id limit 1;
  if h is null then raise exception 'not allowed'; end if;
  en := coalesce((p ->> 'enabled')::boolean, false);
  cm := coalesce(p ->> 'confirm_mode', 'approve');
  pm := coalesce(p ->> 'pay_mode', 'hotel');
  po := nullif(left(trim(coalesce(p ->> 'policy', '')), 600), '');
  if cm not in ('instant', 'approve') then raise exception 'choose instant or approve'; end if;
  if pm <> 'hotel' then raise exception 'Online payment needs a payment gateway, which is not connected yet. Choose pay at the hotel.'; end if;
  if en and not exists (select 1 from room_types where hotel_id = h) then raise exception 'Add your room types first.'; end if;
  insert into booking_engine (hotel_id, enabled, confirm_mode, pay_mode, policy) values (h, en, cm, pm, po)
  on conflict (hotel_id) do update set enabled = excluded.enabled, confirm_mode = excluded.confirm_mode,
    pay_mode = excluded.pay_mode, policy = excluded.policy, updated_at = now();
  return booking_engine_get();
end $$;
revoke all on function booking_engine_get(), booking_engine_save(jsonb) from public, anon;
grant execute on function booking_engine_get(), booking_engine_save(jsonb) to authenticated;

-- ───────── public side (no sign-in) ─────────
-- The hotel page also says whether online booking is open and how.
create or replace function public_hotel(p_slug text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('name', h.name, 'city', h.city, 'phone', h.phone,
           'room_types', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.name) from room_types t where t.hotel_id = h.id), '[]'::jsonb),
           'engine', jsonb_build_object('enabled', coalesce(e.enabled, false), 'confirm_mode', coalesce(e.confirm_mode, 'approve'),
                                        'pay_mode', coalesce(e.pay_mode, 'hotel'), 'policy', e.policy))
  from hotels h left join booking_engine e on e.hotel_id = h.id
  where h.public_slug = lower(trim(p_slug))
$$;

-- Free rooms and prices for the dates a guest chose.
create function public_availability(p_slug text, p_in date, p_out date, p_adults int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare h hotels; e booking_engine; out jsonb := '[]'::jsonb; t room_types; d date; tot numeric; nights int; free int;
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
    tot := 0;
    for d in select g::date from generate_series(p_in::timestamp, (p_out - 1)::timestamp, interval '1 day') g loop
      tot := tot + web_night_rate(h.pricing -> 'rules', t.id, t.base_rate, d);
    end loop;
    out := out || jsonb_build_object('id', t.id, 'name', t.name, 'free', free, 'nights', nights,
             'total', tot, 'avg', round(tot / nights, 2));
  end loop;
  return out;
end $$;

-- A guest books. Confirmed at once if the hotel chose that and a room is free, otherwise it becomes a request for the hotel to answer.
create function public_book(p_slug text, p jsonb) returns jsonb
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

revoke all on function public_availability(text, date, date, int), public_book(text, jsonb) from public;
grant execute on function public_availability(text, date, date, int), public_book(text, jsonb) to anon, authenticated;
revoke all on function public_hotel(text) from public;
grant execute on function public_hotel(text) to anon, authenticated;
