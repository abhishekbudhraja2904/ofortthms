-- 0044: a hotel can connect its OWN TTLock account. The locks then belong to the hotel, not to the shared OFORT account.
-- The password is stored encrypted by the Worker (key = Cloudflare secret TTLOCK_CRYPT_KEY). The database only ever holds the ciphertext,
-- and no table grant exists for it: it is read and written only through the functions below.

alter table hotel_ttlocks add column if not exists own_account boolean not null default false;   -- true: came from the hotel's own TTLock account

create table if not exists hotel_ttlock_accounts (
  hotel_id    uuid primary key references hotels(id) on delete cascade,
  username    text not null,
  secret_enc  text not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
alter table hotel_ttlock_accounts enable row level security;
revoke all on hotel_ttlock_accounts from public, anon, authenticated;

create or replace function pk_acct_hotel(p_owner_only boolean) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare h uuid;
begin
  select hotel_id into h from hotel_members
   where user_id = auth.uid() and active and role = any (case when p_owner_only then '{owner}'::text[] else '{owner,manager}'::text[] end) limit 1;
  if h is null then raise exception 'not allowed: owner or manager of the hotel only'; end if;
  if not hotel_has(h, 'phone_keys') then raise exception 'Phone keys are not switched on for this hotel'; end if;
  return h;
end $$;

-- Whether a hotel has connected its own account, and as whom (never the password).
create or replace function ttlock_account_status() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare h uuid; u text;
begin
  h := pk_acct_hotel(false);
  select username into u from hotel_ttlock_accounts where hotel_id = h;
  return jsonb_build_object('connected', u is not null, 'username', u);
end $$;

-- For the Worker only in practice: the ciphertext, useless without the Cloudflare key. null when the hotel has no account of its own.
create or replace function ttlock_account_get() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare h uuid; r record;
begin
  h := pk_acct_hotel(false);
  select username, secret_enc into r from hotel_ttlock_accounts where hotel_id = h;
  if not found then return null; end if;
  return jsonb_build_object('username', r.username, 'secret_enc', r.secret_enc);
end $$;

create or replace function ttlock_account_save(p_username text, p_secret_enc text) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid;
begin
  h := pk_acct_hotel(true);
  if hotel_read_only(h) then raise exception 'This hotel is on hold. Phone key settings are switched off until the subscription is paid.'; end if;
  if length(trim(coalesce(p_username, ''))) < 3 or length(p_username) > 100 then raise exception 'Type the email or phone number of the TTLock account'; end if;
  if coalesce(p_secret_enc, '') = '' or length(p_secret_enc) > 2000 then raise exception 'Something went wrong saving the login'; end if;
  if exists (select 1 from hotel_ttlocks where hotel_id = h and not own_account) then
    raise exception 'OFORT has given this hotel locks from the shared account. Ask OFORT to take them back before you connect your own account.';
  end if;
  insert into hotel_ttlock_accounts (hotel_id, username, secret_enc) values (h, trim(p_username), p_secret_enc)
  on conflict (hotel_id) do update set username = excluded.username, secret_enc = excluded.secret_enc, updated_at = now();
end $$;

-- Disconnect. The locks that came from that account, and the rooms mapped to them, go too.
create or replace function ttlock_account_remove() returns void
language plpgsql security definer set search_path = public as $$
declare h uuid;
begin
  h := pk_acct_hotel(true);
  if hotel_read_only(h) then raise exception 'This hotel is on hold. Phone key settings are switched off until the subscription is paid.'; end if;
  delete from hotel_ttlocks where hotel_id = h and own_account;
  delete from hotel_ttlock_accounts where hotel_id = h;
end $$;

-- After the Worker has listed the locks in the hotel's own account: keep our list of the hotel's locks the same as that account.
create or replace function ttlock_account_sync_locks(p_locks jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare h uuid; ids bigint[]; n integer;
begin
  h := pk_acct_hotel(false);
  if not exists (select 1 from hotel_ttlock_accounts where hotel_id = h) then raise exception 'No TTLock account is connected'; end if;
  if jsonb_typeof(p_locks) <> 'array' then raise exception 'Bad lock list'; end if;
  select coalesce(array_agg((e ->> 'id')::bigint), '{}') into ids from jsonb_array_elements(p_locks) e where (e ->> 'id') ~ '^[0-9]{1,18}$';
  insert into hotel_ttlocks (hotel_id, ttlock_lock_id, label, own_account)
  select h, (e ->> 'id')::bigint, nullif(left(e ->> 'name', 60), ''), true from jsonb_array_elements(p_locks) e where (e ->> 'id') ~ '^[0-9]{1,18}$'
  on conflict (ttlock_lock_id) do update set label = excluded.label where hotel_ttlocks.hotel_id = h and hotel_ttlocks.own_account;
  delete from hotel_ttlocks where hotel_id = h and own_account and not (ttlock_lock_id = any (ids));
  select count(*) into n from hotel_ttlocks where hotel_id = h;
  return n;
end $$;

-- The platform owner cannot give shared-account locks to a hotel that runs its own account.
create or replace function admin_assign_ttlock(p_hotel uuid, p_lock bigint, p_label text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_platform_admin() then raise exception 'not allowed: platform owner only'; end if;
  if p_lock is null or p_lock <= 0 then raise exception 'Choose a lock'; end if;
  if not hotel_has(p_hotel, 'phone_keys') then raise exception 'Switch on Phone keys for this hotel first'; end if;
  if exists (select 1 from hotel_ttlock_accounts where hotel_id = p_hotel) then
    raise exception 'This hotel uses its own TTLock account. Its locks come from there.';
  end if;
  if exists (select 1 from hotel_ttlocks where ttlock_lock_id = p_lock and hotel_id <> p_hotel) then
    raise exception 'That lock already belongs to another hotel. Take it back from them first.';
  end if;
  insert into hotel_ttlocks (hotel_id, ttlock_lock_id, label) values (p_hotel, p_lock, nullif(trim(p_label), ''))
  on conflict (ttlock_lock_id) do update set label = excluded.label;
end $$;

revoke all on function pk_acct_hotel(boolean), ttlock_account_status(), ttlock_account_get(), ttlock_account_save(text, text), ttlock_account_remove(), ttlock_account_sync_locks(jsonb), admin_assign_ttlock(uuid, bigint, text) from public, anon;
grant execute on function ttlock_account_status(), ttlock_account_get(), ttlock_account_save(text, text), ttlock_account_remove(), ttlock_account_sync_locks(jsonb), admin_assign_ttlock(uuid, bigint, text) to authenticated;
