-- 0043: phone keys, step 3: staff keys. A master key (every lock the hotel has) and a housekeeping key (guest rooms on chosen floors).
-- One TTLock key per lock, so a staff key is a "batch" of rows. Only the owner and manager can send or remove them.
-- Needs the "phone_keys" feature (0040) and locks given to the hotel (0041). The RFID card system is not touched.

create table if not exists staff_phone_keys (
  id              uuid primary key default gen_random_uuid(),
  hotel_id        uuid not null references hotels(id) on delete cascade,
  batch_id        uuid not null,
  kind            text not null check (kind in ('master', 'housekeeping')),
  holder          text not null check (length(trim(holder)) > 0),
  receiver        text not null check (length(trim(receiver)) > 0),
  floors          int[],
  deadbolt        boolean not null default false,     -- sent as a TTLock authorized admin key, to try opening a locked deadbolt (master keys only)
  ttlock_lock_id  bigint not null,
  ttlock_key_id   bigint not null,
  ends_at         timestamptz not null,
  status          text not null default 'active' check (status in ('active', 'removed')),
  created_at      timestamptz not null default now(),
  created_by      uuid default auth.uid(),
  removed_at      timestamptz,
  foreign key (hotel_id, ttlock_lock_id) references hotel_ttlocks (hotel_id, ttlock_lock_id) on delete cascade
);
create index if not exists staff_phone_keys_batch on staff_phone_keys (batch_id);
alter table staff_phone_keys enable row level security;
revoke all on staff_phone_keys from public, anon;
drop policy if exists staff_phone_keys_read on staff_phone_keys;
create policy staff_phone_keys_read on staff_phone_keys for select using (app_role(hotel_id) = any ('{owner,manager}'::text[]));
grant select on staff_phone_keys to authenticated;     -- written only by the functions below

create or replace function pk_staff_hotel() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare h uuid;
begin
  select hotel_id into h from hotel_members where user_id = auth.uid() and active and role in ('owner','manager') limit 1;
  if h is null then raise exception 'not allowed: owner or manager only'; end if;
  if not hotel_has(h, 'phone_keys') then raise exception 'Phone keys are not in this hotel''s plan'; end if;
  if hotel_read_only(h) then raise exception 'The subscription has ended, so changes are on hold'; end if;
  return h;
end $$;

-- Which locks a staff key covers, and until when.
create or replace function staff_key_prepare(p_kind text, p_floors int[], p_days int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare h uuid := pk_staff_hotel(); locks bigint[];
begin
  if p_kind not in ('master', 'housekeeping') then raise exception 'Choose master or housekeeping'; end if;
  if p_days is null or p_days < 1 or p_days > 90 then raise exception 'A staff key can last 1 to 90 days'; end if;
  if p_kind = 'master' then
    select array_agg(ttlock_lock_id order by ttlock_lock_id) into locks from hotel_ttlocks where hotel_id = h;
  else
    if p_floors is null or cardinality(p_floors) = 0 then raise exception 'Choose at least one floor'; end if;
    select array_agg(p.ttlock_lock_id order by p.ttlock_lock_id) into locks
      from phone_locks p join rooms r on r.id = p.room_id where p.hotel_id = h and r.floor = any (p_floors);
  end if;
  if locks is null or cardinality(locks) = 0 then raise exception 'No phone locks found for that choice. Give locks to the hotel and set them on rooms first.'; end if;
  return jsonb_build_object('locks', to_jsonb(locks),
    'start_ms', (extract(epoch from now()) * 1000)::bigint,
    'end_ms', (extract(epoch from now() + make_interval(days => p_days)) * 1000)::bigint);
end $$;

create or replace function staff_key_record_many(p_batch uuid, p_kind text, p_holder text, p_receiver text, p_floors int[], p_end_ms bigint, p_items jsonb, p_deadbolt boolean default false) returns int
language plpgsql security definer set search_path = public as $$
declare h uuid := pk_staff_hotel(); it jsonb; n int := 0;
begin
  if p_kind not in ('master', 'housekeeping') then raise exception 'Choose master or housekeeping'; end if;
  for it in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    if not exists (select 1 from hotel_ttlocks where hotel_id = h and ttlock_lock_id = (it ->> 'lock')::bigint) then raise exception 'A lock in the list does not belong to this hotel'; end if;
    insert into staff_phone_keys (hotel_id, batch_id, kind, holder, receiver, floors, deadbolt, ttlock_lock_id, ttlock_key_id, ends_at)
    values (h, p_batch, p_kind, trim(p_holder), trim(p_receiver), case when p_kind = 'housekeeping' then p_floors end, coalesce(p_deadbolt, false) and p_kind = 'master', (it ->> 'lock')::bigint, (it ->> 'key')::bigint, to_timestamp(p_end_ms / 1000.0));
    n := n + 1;
  end loop;
  return n;
end $$;

-- Removing: a chunk of the batch's active keys, and how many are left.
create or replace function staff_keys_to_remove(p_batch uuid, p_limit int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare h uuid := pk_staff_hotel();
begin
  return jsonb_build_object(
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'key_id', x.ttlock_key_id)) from (select id, ttlock_key_id from staff_phone_keys where batch_id = p_batch and hotel_id = h and status = 'active' order by created_at limit greatest(1, least(coalesce(p_limit, 25), 50))) x), '[]'::jsonb),
    'remaining', (select count(*) from staff_phone_keys where batch_id = p_batch and hotel_id = h and status = 'active'));
end $$;

create or replace function staff_key_mark_removed_many(p_ids uuid[]) returns int
language plpgsql security definer set search_path = public as $$
declare h uuid := pk_staff_hotel(); n int;
begin
  update staff_phone_keys set status = 'removed', removed_at = now() where id = any (coalesce(p_ids, '{}')) and hotel_id = h and status = 'active';
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function pk_staff_hotel(), staff_key_prepare(text, int[], int), staff_key_record_many(uuid, text, text, text, int[], bigint, jsonb, boolean), staff_keys_to_remove(uuid, int), staff_key_mark_removed_many(uuid[]) from public;
grant execute on function staff_key_prepare(text, int[], int), staff_key_record_many(uuid, text, text, text, int[], bigint, jsonb, boolean), staff_keys_to_remove(uuid, int), staff_key_mark_removed_many(uuid[]) to authenticated;
