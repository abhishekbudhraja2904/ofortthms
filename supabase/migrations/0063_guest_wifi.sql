-- 0063: guest wifi. A guest logs in to the hotel wifi with their room number and a secret (their surname, or a short
-- code the front desk gives them). The wifi gateway asks us whether that is a guest who is staying right now.
-- Access ends at check-out time (plus a grace period set by the hotel). Visitors and events get staff-made vouchers.
-- The gateway never sees the database: it calls the Worker, the Worker calls the functions below with the hotel's key.
-- Guessing is limited, per 15 minutes: 8 wrong tries on one room from one device, 20 from one device in all, 40 on one room from anywhere.

create table if not exists wifi_settings (
  hotel_id     uuid primary key references hotels(id) on delete cascade,
  enabled      boolean not null default false,
  mode         text not null default 'surname' check (mode in ('surname', 'code')),
  max_devices  int not null default 3 check (max_devices between 1 and 10),
  grace_hours  int not null default 2 check (grace_hours between 0 and 24),
  login_url    text check (login_url is null or (length(login_url) <= 500 and login_url ~* '^https?://')),
  welcome      text check (welcome is null or length(welcome) <= 300),
  key_hash     text,                       -- sha256 of the gateway key; the key itself is shown once and never kept
  portal_code  text unique,                -- public; makes the guest login page address
  updated_at   timestamptz not null default now()
);
create table if not exists wifi_attempts (
  id        bigserial primary key,
  hotel_id  uuid not null references hotels(id) on delete cascade,
  who       text not null,
  ok        boolean not null,
  ip        text,
  at        timestamptz not null default now()
);
create index if not exists wifi_attempts_hotel on wifi_attempts (hotel_id, at desc);
create index if not exists wifi_attempts_fail_who on wifi_attempts (hotel_id, who, at) where not ok;
create index if not exists wifi_attempts_fail_ip on wifi_attempts (hotel_id, ip, at) where not ok and ip is not null;
create table if not exists wifi_vouchers (
  id          uuid primary key default gen_random_uuid(),
  hotel_id    uuid not null references hotels(id) on delete cascade,
  label       text not null check (length(trim(label)) between 1 and 80),
  username    text not null check (length(username) between 2 and 40),     -- stored without spaces or symbols, lower case
  secret      text not null check (length(secret) between 4 and 60),
  expires_at  timestamptz not null,
  revoked     boolean not null default false,
  created_at  timestamptz not null default now(),
  created_by  uuid default auth.uid(),
  unique (hotel_id, username)
);
alter table wifi_settings enable row level security;
alter table wifi_attempts enable row level security;
alter table wifi_vouchers enable row level security;
revoke all on wifi_settings, wifi_attempts, wifi_vouchers from public, anon, authenticated;
revoke all on sequence wifi_attempts_id_seq from public, anon, authenticated;

-- ------------------------------------------------------------------ small helpers
create or replace function wifi_norm(t text) returns text language sql immutable set search_path = public as $$
  select lower(regexp_replace(coalesce(t, ''), '[^[:alnum:]]', '', 'g'))
$$;
create or replace function wifi_surname(n text) returns text language sql immutable set search_path = public as $$
  select coalesce((regexp_match(trim(coalesce(n, '')), '(\S+)$'))[1], '')
$$;
/** The short code for a stay: six letters and digits made from the booking. The front desk reads it off the Wifi page. */
create or replace function wifi_stay_code(p_res uuid) returns text language sql immutable set search_path = public as $$
  select upper(substr(md5('wifi' || p_res::text), 1, 6))
$$;
create or replace function wifi_until(p_checkout date, p_hotel uuid, p_grace int) returns timestamptz language sql stable set search_path = public as $$
  select ((p_checkout + h.checkout_time) at time zone h.timezone) + make_interval(hours => p_grace) from hotels h where h.id = p_hotel
$$;
revoke all on function wifi_norm(text), wifi_surname(text), wifi_stay_code(uuid), wifi_until(date, uuid, int) from public, anon, authenticated;

-- Which hotel the caller works at; the second flag asks for owner or manager.
create or replace function wifi_who(p_admin boolean) returns uuid language plpgsql stable security definer set search_path = public as $$
declare h uuid;
begin
  select hotel_id into h from hotel_members where user_id = auth.uid() and active
    and role = any (case when p_admin then array['owner', 'manager'] else array['owner', 'manager', 'front_desk'] end) limit 1;
  if h is null then raise exception 'not allowed'; end if;
  return h;
end $$;
revoke all on function wifi_who(boolean) from public, anon;
grant execute on function wifi_who(boolean) to authenticated;

-- ------------------------------------------------------------------ the check (not callable by anyone directly)
create or replace function wifi_verify(p_hotel uuid, p_user text, p_secret text, p_ip text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s wifi_settings; u text := wifi_norm(p_user); sec text := wifi_norm(p_secret); fails int; fails2 int; x record; v wifi_vouchers;
        good boolean := false; until_at timestamptz; dev text := nullif(left(trim(coalesce(p_ip, '')), 60), '');
begin
  select * into s from wifi_settings where hotel_id = p_hotel and enabled;
  if not found then return jsonb_build_object('ok', false, 'reason', 'off'); end if;
  if length(u) = 0 or length(sec) = 0 or length(u) > 40 or length(sec) > 60 then return jsonb_build_object('ok', false, 'reason', 'no_match'); end if;
  if random() < 0.02 then delete from wifi_attempts where hotel_id = p_hotel and at < now() - interval '7 days'; end if;

  -- 8 wrong tries on one room from the same device (or from the gateway, when it does not say which device) lock that pair for the window,
  -- so someone hammering a room from their own phone does not lock the real guest out; 40 from anywhere locks the room itself.
  select count(*) filter (where wifi_attempts.ip is not distinct from dev), count(*) into fails, fails2 from wifi_attempts where hotel_id = p_hotel and not ok and at > now() - interval '15 minutes' and who = u;
  if fails >= 8 or fails2 >= 40 then return jsonb_build_object('ok', false, 'reason', 'locked'); end if;
  if dev is not null then
    select count(*) into fails from wifi_attempts where hotel_id = p_hotel and not ok and at > now() - interval '15 minutes' and wifi_attempts.ip = dev;
    if fails >= 20 then return jsonb_build_object('ok', false, 'reason', 'locked'); end if;
  end if;
  select count(*) into fails from wifi_attempts where hotel_id = p_hotel and not ok and at > now() - interval '15 minutes';
  if fails >= 300 then return jsonb_build_object('ok', false, 'reason', 'locked'); end if;

  select rs.id as res_id, g.name as gname, rs.check_out into x
    from reservations rs
    join rooms rm on rm.id = rs.room_id and rm.hotel_id = rs.hotel_id
    join guests g on g.id = rs.guest_id and g.hotel_id = rs.hotel_id
   where rs.hotel_id = p_hotel and rs.status = 'checked_in' and wifi_norm(rm.number) = u limit 1;
  if found then
    until_at := wifi_until(x.check_out, p_hotel, s.grace_hours);
    if now() < until_at then
      if s.mode = 'code' then good := wifi_norm(wifi_stay_code(x.res_id)) = sec;
      else good := sec = wifi_norm(wifi_surname(x.gname)) or sec = wifi_norm(x.gname);
      end if;
    end if;
  end if;
  if good then
    insert into wifi_attempts (hotel_id, who, ok, ip) values (p_hotel, u, true, dev);
    return jsonb_build_object('ok', true, 'kind', 'guest', 'user', u, 'name', split_part(trim(x.gname), ' ', 1), 'until', until_at, 'max_devices', s.max_devices,
      'secret', case when s.mode = 'code' then lower(wifi_stay_code(x.res_id)) else lower(wifi_norm(wifi_surname(x.gname))) end);
  end if;

  select * into v from wifi_vouchers where hotel_id = p_hotel and username = u and not revoked and expires_at > now() and wifi_norm(secret) = sec;
  if found then
    insert into wifi_attempts (hotel_id, who, ok, ip) values (p_hotel, u, true, dev);
    return jsonb_build_object('ok', true, 'kind', 'voucher', 'user', u, 'name', v.label, 'until', v.expires_at, 'max_devices', s.max_devices, 'secret', lower(wifi_norm(v.secret)));
  end if;

  insert into wifi_attempts (hotel_id, who, ok, ip) values (p_hotel, u, false, dev);
  return jsonb_build_object('ok', false, 'reason', 'no_match');
end $$;
revoke all on function wifi_verify(uuid, text, text, text) from public, anon, authenticated;

-- ------------------------------------------------------------------ what the Worker calls (key or public portal code)
create or replace function wifi_hotel_by_key(p_key text) returns uuid language sql stable security definer set search_path = public as $$
  select hotel_id from wifi_settings where key_hash is not null and key_hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex') limit 1
$$;
revoke all on function wifi_hotel_by_key(text) from public, anon, authenticated;

create or replace function wifi_check_key(p_key text, p_user text, p_secret text, p_ip text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare h uuid := wifi_hotel_by_key(p_key);
begin
  if h is null then return jsonb_build_object('ok', false, 'reason', 'bad_key'); end if;
  return wifi_verify(h, p_user, p_secret, p_ip);
end $$;

create or replace function wifi_check_portal(p_code text, p_user text, p_secret text, p_ip text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare h uuid;
begin
  select hotel_id into h from wifi_settings where portal_code = p_code and enabled;
  if h is null then return jsonb_build_object('ok', false, 'reason', 'off'); end if;
  return wifi_verify(h, p_user, p_secret, p_ip);
end $$;

create or replace function wifi_portal_info(p_code text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('name', h.name, 'welcome', coalesce(s.welcome, ''), 'mode', s.mode, 'login_url', coalesce(s.login_url, ''))
    from wifi_settings s join hotels h on h.id = s.hotel_id where s.portal_code = p_code and s.enabled
$$;

/** For gateways that load a list instead of asking each time. Everyone staying now, and live vouchers, with the secret to type. */
create or replace function wifi_list_key(p_key text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare h uuid := wifi_hotel_by_key(p_key); s wifi_settings;
begin
  if h is null then return jsonb_build_object('ok', false, 'reason', 'bad_key'); end if;
  select * into s from wifi_settings where hotel_id = h and enabled;
  if not found then return jsonb_build_object('ok', false, 'reason', 'off'); end if;
  return jsonb_build_object('ok', true, 'max_devices', s.max_devices, 'mode', s.mode, 'accounts',
    coalesce((select jsonb_agg(a) from (
      select jsonb_build_object('user', wifi_norm(rm.number), 'password', case when s.mode = 'code' then lower(wifi_stay_code(rs.id)) else lower(wifi_norm(wifi_surname(g.name))) end,
                                'until', wifi_until(rs.check_out, h, s.grace_hours), 'name', split_part(trim(g.name), ' ', 1), 'kind', 'guest') as a
        from reservations rs join rooms rm on rm.id = rs.room_id and rm.hotel_id = rs.hotel_id join guests g on g.id = rs.guest_id and g.hotel_id = rs.hotel_id
       where rs.hotel_id = h and rs.status = 'checked_in' and now() < wifi_until(rs.check_out, h, s.grace_hours)
      union all
      select jsonb_build_object('user', v.username, 'password', lower(wifi_norm(v.secret)), 'until', v.expires_at, 'name', v.label, 'kind', 'voucher')
        from wifi_vouchers v where v.hotel_id = h and not v.revoked and v.expires_at > now()
    ) q), '[]'::jsonb));
end $$;
revoke all on function wifi_check_key(text, text, text, text), wifi_check_portal(text, text, text, text), wifi_portal_info(text), wifi_list_key(text) from public;
grant execute on function wifi_check_key(text, text, text, text), wifi_check_portal(text, text, text, text), wifi_portal_info(text), wifi_list_key(text) to anon, authenticated;

-- ------------------------------------------------------------------ what the staff screen calls
create or replace function wifi_get() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare h uuid := wifi_who(false); s wifi_settings;
begin
  select * into s from wifi_settings where hotel_id = h;
  return jsonb_build_object(
    'settings', jsonb_build_object('enabled', coalesce(s.enabled, false), 'mode', coalesce(s.mode, 'surname'), 'max_devices', coalesce(s.max_devices, 3), 'grace_hours', coalesce(s.grace_hours, 2),
      'login_url', coalesce(s.login_url, ''), 'welcome', coalesce(s.welcome, ''), 'portal_code', s.portal_code, 'has_key', s.key_hash is not null),
    'guests', coalesce((select jsonb_agg(jsonb_build_object('room', rm.number, 'guest', g.name, 'surname', wifi_surname(g.name), 'code', wifi_stay_code(rs.id),
        'until', wifi_until(rs.check_out, h, coalesce(s.grace_hours, 2)), 'reservation_id', rs.id) order by rm.number)
      from reservations rs join rooms rm on rm.id = rs.room_id and rm.hotel_id = rs.hotel_id join guests g on g.id = rs.guest_id and g.hotel_id = rs.hotel_id
      where rs.hotel_id = h and rs.status = 'checked_in'), '[]'::jsonb),
    'vouchers', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'label', v.label, 'username', v.username, 'secret', v.secret, 'expires_at', v.expires_at, 'revoked', v.revoked, 'created_at', v.created_at) order by v.created_at desc)
      from (select * from wifi_vouchers where hotel_id = h and (expires_at > now() - interval '3 days') order by created_at desc limit 100) v), '[]'::jsonb),
    'attempts', coalesce((select jsonb_agg(jsonb_build_object('who', a.who, 'ok', a.ok, 'at', a.at) order by a.at desc)
      from (select * from wifi_attempts where hotel_id = h order by at desc limit 40) a), '[]'::jsonb));
end $$;

create or replace function wifi_settings_save(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid := wifi_who(true); pr jsonb := coalesce(p, '{}'::jsonb); lu text := nullif(trim(coalesce(pr->>'login_url', '')), ''); wl text := nullif(trim(coalesce(pr->>'welcome', '')), '');
begin
  if coalesce(pr->>'mode', 'surname') not in ('surname', 'code') then raise exception 'invalid mode'; end if;
  if lu is not null and (length(lu) > 500 or lu !~* '^https?://') then raise exception 'the gateway login address must start with http:// or https://'; end if;
  if wl is not null and length(wl) > 300 then raise exception 'the welcome message is too long'; end if;
  insert into wifi_settings (hotel_id, enabled, mode, max_devices, grace_hours, login_url, welcome, portal_code)
  values (h, coalesce((pr->>'enabled')::boolean, false), coalesce(pr->>'mode', 'surname'), coalesce((pr->>'max_devices')::int, 3), coalesce((pr->>'grace_hours')::int, 2), lu, wl, substr(md5(random()::text || clock_timestamp()::text || h::text), 1, 10))
  on conflict (hotel_id) do update set enabled = excluded.enabled, mode = excluded.mode, max_devices = excluded.max_devices, grace_hours = excluded.grace_hours,
    login_url = excluded.login_url, welcome = excluded.welcome, updated_at = now();
end $$;

/** Makes a new gateway key and returns it once. The old key stops working. Only a fingerprint is kept. */
create or replace function wifi_new_key() returns text
language plpgsql security definer set search_path = public as $$
declare h uuid := wifi_who(true); k text := 'wk_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  insert into wifi_settings (hotel_id, key_hash, portal_code) values (h, encode(sha256(convert_to(k, 'UTF8')), 'hex'), substr(md5(random()::text || clock_timestamp()::text || h::text), 1, 10))
  on conflict (hotel_id) do update set key_hash = excluded.key_hash, updated_at = now();
  return k;
end $$;

create or replace function wifi_voucher_add(p_label text, p_hours int, p_username text default null, p_secret text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare h uuid := wifi_who(false); u text; sec text; vid uuid; n int := 0;
begin
  if p_label is null or length(trim(p_label)) = 0 then raise exception 'give the voucher a name'; end if;
  if p_hours is null or p_hours < 1 or p_hours > 24 * 31 then raise exception 'the voucher must last between 1 hour and 31 days'; end if;
  u := wifi_norm(p_username);
  if length(u) = 0 then
    loop
      u := 'v' || lpad((floor(random() * 90000) + 10000)::int::text, 5, '0'); n := n + 1;
      exit when not exists (select 1 from wifi_vouchers where hotel_id = h and username = u) or n > 20;
    end loop;
  end if;
  if length(u) < 2 or length(u) > 40 then raise exception 'the voucher user name must be 2 to 40 letters or digits'; end if;
  if exists (select 1 from reservations rs join rooms rm on rm.id = rs.room_id and rm.hotel_id = rs.hotel_id where rs.hotel_id = h and rs.status = 'checked_in' and wifi_norm(rm.number) = u) then raise exception 'that name is a room number'; end if;
  sec := coalesce(nullif(trim(p_secret), ''), lower(substr(md5(random()::text || clock_timestamp()::text), 1, 6)));
  if length(wifi_norm(sec)) < 4 then raise exception 'the voucher secret needs at least 4 letters or digits'; end if;
  insert into wifi_vouchers (hotel_id, label, username, secret, expires_at) values (h, left(trim(p_label), 80), u, left(sec, 60), now() + make_interval(hours => p_hours))
  on conflict (hotel_id, username) do update set label = excluded.label, secret = excluded.secret, expires_at = excluded.expires_at, revoked = false
  returning id into vid;
  return jsonb_build_object('id', vid, 'username', u, 'secret', left(sec, 60));
end $$;

create or replace function wifi_voucher_revoke(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid := wifi_who(false);
begin
  update wifi_vouchers set revoked = true where id = p_id and hotel_id = h;
  if not found then raise exception 'voucher not found'; end if;
end $$;

revoke all on function wifi_get(), wifi_settings_save(jsonb), wifi_new_key(), wifi_voucher_add(text, int, text, text), wifi_voucher_revoke(uuid) from public, anon;
grant execute on function wifi_get(), wifi_settings_save(jsonb), wifi_new_key(), wifi_voucher_add(text, int, text, text), wifi_voucher_revoke(uuid) to authenticated;
