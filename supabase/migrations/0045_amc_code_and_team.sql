-- 0045: every hotel under AMC gets an AMC code that goes into its WhatsApp messages to OFORT, and each hotel can have
-- its own sales executive and service executive (name + WhatsApp number) so problems reach the right person.
-- Only the platform owner writes any of this. Hotel staff can read it (they see their own code and their two contacts).

alter table service_state
  add column if not exists amc_code      text,
  add column if not exists sales_name    text,
  add column if not exists sales_phone   text,
  add column if not exists service_name  text,
  add column if not exists service_phone text;
create unique index if not exists service_state_amc_code_uq on service_state (amc_code) where amc_code is not null;

-- Contacts typed while the owner's login is made, before the hotel exists. They move onto the hotel when the owner creates it.
create table if not exists pending_team (
  user_id       uuid primary key,
  sales_name    text, sales_phone text,
  service_name  text, service_phone text,
  created_at    timestamptz not null default now()
);
alter table pending_team enable row level security;
revoke all on pending_team from public, anon, authenticated;

-- A WhatsApp number as digits with country code. 10 digits are Indian. Empty is allowed (means "not set").
create or replace function norm_wa_number(p text) returns text
language plpgsql immutable as $$
declare d text := regexp_replace(coalesce(p, ''), '\D', '', 'g');
begin
  if d = '' then return null; end if;
  if length(d) = 10 then return '91' || d; end if;
  if length(d) = 11 and left(d, 1) = '0' then return '91' || substr(d, 2); end if;
  if length(d) between 11 and 15 then return d; end if;
  raise exception 'Enter a proper WhatsApp number, for example 98xxxxxxxx';
end $$;

create or replace function new_amc_code() returns text
language plpgsql volatile as $$
declare alpha text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; c text; i int;
begin
  loop
    c := 'AMC-';
    for i in 1..4 loop c := c || substr(alpha, 1 + floor(random() * length(alpha))::int, 1); end loop;
    exit when not exists (select 1 from service_state where amc_code = c);
  end loop;
  return c;
end $$;

-- Switching AMC on gives the hotel a code, once. Switching it off keeps the code (so a lapsed hotel is still recognised).
create or replace function service_set_amc(p_hotel uuid, p_live boolean, p_until date) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_platform_admin() then raise exception 'Only the platform owner can do that.' using errcode = '42501'; end if;
  insert into service_state (hotel_id, amc_live, amc_until, amc_code) values (p_hotel, p_live, p_until, case when p_live then new_amc_code() end)
    on conflict (hotel_id) do update set amc_live = excluded.amc_live, amc_until = excluded.amc_until, updated_at = now(),
      amc_code = coalesce(service_state.amc_code, case when excluded.amc_live then new_amc_code() end);
end $$;

create or replace function service_set_amc_code(p_hotel uuid, p_code text) returns void
language plpgsql security definer set search_path = public as $$
declare c text := upper(trim(coalesce(p_code, '')));
begin
  if not is_platform_admin() then raise exception 'Only the platform owner can do that.' using errcode = '42501'; end if;
  if c !~ '^[A-Z0-9-]{4,20}$' then raise exception 'The AMC code must be 4 to 20 letters, numbers or dashes'; end if;
  if exists (select 1 from service_state where amc_code = c and hotel_id <> p_hotel) then raise exception 'That AMC code is already used by another hotel'; end if;
  insert into service_state (hotel_id, amc_code) values (p_hotel, c) on conflict (hotel_id) do update set amc_code = c, updated_at = now();
end $$;

create or replace function service_set_team(p_hotel uuid, p_sales_name text, p_sales_phone text, p_service_name text, p_service_phone text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_platform_admin() then raise exception 'Only the platform owner can do that.' using errcode = '42501'; end if;
  if length(coalesce(p_sales_name, '')) > 60 or length(coalesce(p_service_name, '')) > 60 then raise exception 'Names can be up to 60 letters'; end if;
  insert into service_state (hotel_id, sales_name, sales_phone, service_name, service_phone)
  values (p_hotel, nullif(trim(p_sales_name), ''), norm_wa_number(p_sales_phone), nullif(trim(p_service_name), ''), norm_wa_number(p_service_phone))
  on conflict (hotel_id) do update set sales_name = excluded.sales_name, sales_phone = excluded.sales_phone,
    service_name = excluded.service_name, service_phone = excluded.service_phone, updated_at = now();
end $$;

create or replace function service_set_pending_team(p_user uuid, p_sales_name text, p_sales_phone text, p_service_name text, p_service_phone text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_platform_admin() then raise exception 'Only the platform owner can do that.' using errcode = '42501'; end if;
  if length(coalesce(p_sales_name, '')) > 60 or length(coalesce(p_service_name, '')) > 60 then raise exception 'Names can be up to 60 letters'; end if;
  insert into pending_team (user_id, sales_name, sales_phone, service_name, service_phone)
  values (p_user, nullif(trim(p_sales_name), ''), norm_wa_number(p_sales_phone), nullif(trim(p_service_name), ''), norm_wa_number(p_service_phone))
  on conflict (user_id) do update set sales_name = excluded.sales_name, sales_phone = excluded.sales_phone,
    service_name = excluded.service_name, service_phone = excluded.service_phone;
end $$;

-- Everything the platform owner sees for one hotel's AMC card.
create or replace function service_get_admin(p_hotel uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s service_state;
begin
  if not is_platform_admin() then raise exception 'Only the platform owner can do that.' using errcode = '42501'; end if;
  select * into s from service_state where hotel_id = p_hotel;
  return jsonb_build_object('live', coalesce(s.amc_live, false), 'until', s.amc_until, 'code', s.amc_code,
    'sales_name', s.sales_name, 'sales_phone', s.sales_phone, 'service_name', s.service_name, 'service_phone', s.service_phone);
end $$;

-- When an owner creates the hotel, the contacts typed at login time move onto it.
create or replace function pending_team_to_hotel() returns trigger
language plpgsql security definer set search_path = public as $$
declare p pending_team;
begin
  if new.role <> 'owner' then return null; end if;
  select * into p from pending_team where user_id = new.user_id;
  if not found then return null; end if;
  insert into service_state (hotel_id, sales_name, sales_phone, service_name, service_phone)
  values (new.hotel_id, p.sales_name, p.sales_phone, p.service_name, p.service_phone)
  on conflict (hotel_id) do update set sales_name = excluded.sales_name, sales_phone = excluded.sales_phone,
    service_name = excluded.service_name, service_phone = excluded.service_phone;
  delete from pending_team where user_id = new.user_id;
  return null;
end $$;
drop trigger if exists hotel_members_pending_team on hotel_members;
create trigger hotel_members_pending_team after insert on hotel_members for each row execute function pending_team_to_hotel();

revoke all on function norm_wa_number(text), new_amc_code(), service_set_amc(uuid, boolean, date), service_set_amc_code(uuid, text), service_set_team(uuid, text, text, text, text),
  service_set_pending_team(uuid, text, text, text, text), service_get_admin(uuid), pending_team_to_hotel() from public, anon;
grant execute on function service_set_amc(uuid, boolean, date), service_set_amc_code(uuid, text), service_set_team(uuid, text, text, text, text),
  service_set_pending_team(uuid, text, text, text, text), service_get_admin(uuid) to authenticated;
