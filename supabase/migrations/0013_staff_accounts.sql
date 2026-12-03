-- OFORTT HMS · Stage 1.13 · staff accounts
-- The owner adds, changes and switches off staff from the app. A person who is switched off cannot see anything.
-- The login itself (email and password) is made by Supabase Auth; these functions link that login to the hotel.

alter table hotel_members add column if not exists email  text;
alter table hotel_members add column if not exists active boolean not null default true;

-- A switched-off person has no role, so every access rule that uses app_role() stops working for them.
create or replace function app_role(h uuid) returns text
language sql stable security definer set search_path = public as $$
  select role from hotel_members where hotel_id = h and user_id = auth.uid() and active
$$;

-- The hotel of the signed-in owner; null for anyone else.
create or replace function owner_hotel() returns uuid
language sql stable security definer set search_path = public as $$
  select hotel_id from hotel_members where user_id = auth.uid() and role = 'owner' and active limit 1
$$;

-- Links an existing login (by email) to the owner's hotel. Makes the person, or updates them if already linked.
create function add_hotel_member(p_email text, p_name text, p_role text) returns uuid
language plpgsql security definer set search_path = public as $$
declare h uuid; u uuid; e text := lower(trim(coalesce(p_email, '')));
begin
  h := owner_hotel();
  if h is null then raise exception 'not allowed: only the owner can add staff'; end if;
  if length(trim(coalesce(p_name, ''))) = 0 then raise exception 'name is required'; end if;
  if p_role not in ('owner', 'manager', 'front_desk', 'housekeeping', 'accountant') then raise exception 'unknown role'; end if;
  select id into u from auth.users where lower(email) = e;
  if u is null then raise exception 'NO_LOGIN: no login exists for %', e; end if;
  if exists (select 1 from hotel_members where user_id = u and hotel_id <> h) then
    raise exception 'that login already belongs to another hotel';
  end if;
  insert into hotel_members (hotel_id, user_id, display_name, role, email, active)
    values (h, u, trim(p_name), p_role, e, true)
  on conflict (hotel_id, user_id) do update
    set display_name = excluded.display_name, role = excluded.role, email = excluded.email, active = true;
  return u;
end $$;

-- Changes a person's name, role, or switches them off or on. The hotel always keeps at least one active owner.
create function update_hotel_member(p_user uuid, p_name text, p_role text, p_active boolean) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid;
begin
  h := owner_hotel();
  if h is null then raise exception 'not allowed: only the owner can change staff'; end if;
  if not exists (select 1 from hotel_members where hotel_id = h and user_id = p_user) then raise exception 'person not found'; end if;
  if length(trim(coalesce(p_name, ''))) = 0 then raise exception 'name is required'; end if;
  if p_role not in ('owner', 'manager', 'front_desk', 'housekeeping', 'accountant') then raise exception 'unknown role'; end if;
  update hotel_members set display_name = trim(p_name), role = p_role, active = coalesce(p_active, true)
    where hotel_id = h and user_id = p_user;
  if not exists (select 1 from hotel_members where hotel_id = h and role = 'owner' and active) then
    raise exception 'the hotel must keep at least one active owner';
  end if;
end $$;

revoke all on function add_hotel_member(text, text, text) from public;
revoke all on function update_hotel_member(uuid, text, text, boolean) from public;
grant execute on function add_hotel_member(text, text, text) to authenticated;
grant execute on function update_hotel_member(uuid, text, text, boolean) to authenticated;

-- The hotel's street address, printed on invoices.
alter table hotels add column if not exists address text;
