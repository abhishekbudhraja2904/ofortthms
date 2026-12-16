-- 0042: phone keys, step 2: a record of every phone key sent for a stay, and the checks the server piece needs.
-- The key is sent by TTLock (Worker); this database only says who may send one, for which lock and until when, and remembers it.
-- Needs the "phone_keys" feature (0040) and a lock on the room (0041). The RFID card system is not touched.

create table if not exists phone_keys (
  id              uuid primary key default gen_random_uuid(),
  hotel_id        uuid not null references hotels(id) on delete cascade,
  stay_id         uuid not null,
  room_id         uuid not null,
  ttlock_lock_id  bigint not null,
  ttlock_key_id   bigint not null,
  receiver        text not null check (length(trim(receiver)) > 0),
  ends_at         timestamptz not null,
  status          text not null default 'active' check (status in ('active', 'removed')),
  created_at      timestamptz not null default now(),
  created_by      uuid default auth.uid(),
  removed_at      timestamptz,
  foreign key (stay_id, hotel_id) references stays (id, hotel_id),
  foreign key (room_id, hotel_id) references rooms (id, hotel_id)
);
create index if not exists phone_keys_stay on phone_keys (stay_id);
alter table phone_keys enable row level security;
revoke all on phone_keys from public, anon;
drop policy if exists phone_keys_read on phone_keys;
create policy phone_keys_read on phone_keys for select using (app_role(hotel_id) = any ('{owner,manager,front_desk}'::text[]));
grant select on phone_keys to authenticated;      -- written only by the functions below

-- Who may work with phone keys right now: owner, manager or front desk, in a hotel that has the feature and a live subscription.
create or replace function pk_hotel() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare h uuid;
begin
  select hotel_id into h from hotel_members where user_id = auth.uid() and active and role in ('owner','manager','front_desk') limit 1;
  if h is null then raise exception 'not allowed'; end if;
  if not hotel_has(h, 'phone_keys') then raise exception 'Phone keys are not in this hotel''s plan'; end if;
  if hotel_read_only(h) then raise exception 'The subscription has ended, so changes are on hold'; end if;
  return h;
end $$;

-- Before sending: which lock, from when, until when. The key lasts until the stay's expected check-out (at least one hour).
create or replace function phone_key_prepare(p_stay uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare h uuid := pk_hotel(); s stays; lk bigint; r rooms;
begin
  select * into s from stays where id = p_stay and hotel_id = h;
  if s.id is null then raise exception 'Stay not found'; end if;
  if s.status <> 'in_house' then raise exception 'The guest is not checked in'; end if;
  select * into r from rooms where id = s.room_id;
  select ttlock_lock_id into lk from phone_locks where room_id = s.room_id and hotel_id = h;
  if lk is null then raise exception 'Room % has no phone lock yet. Set it in Rooms and floors.', r.number; end if;
  return jsonb_build_object('lock_id', lk, 'room', r.number,
    'start_ms', (extract(epoch from now()) * 1000)::bigint,
    'end_ms', (extract(epoch from greatest(s.expected_out_at, now() + interval '1 hour')) * 1000)::bigint);
end $$;

create or replace function phone_key_record(p_stay uuid, p_lock bigint, p_key bigint, p_receiver text, p_end_ms bigint) returns uuid
language plpgsql security definer set search_path = public as $$
declare h uuid := pk_hotel(); s stays; new_id uuid;
begin
  select * into s from stays where id = p_stay and hotel_id = h;
  if s.id is null then raise exception 'Stay not found'; end if;
  if not exists (select 1 from phone_locks where room_id = s.room_id and hotel_id = h and ttlock_lock_id = p_lock) then raise exception 'That lock is not on this room'; end if;
  insert into phone_keys (hotel_id, stay_id, room_id, ttlock_lock_id, ttlock_key_id, receiver, ends_at)
  values (h, p_stay, s.room_id, p_lock, p_key, trim(p_receiver), to_timestamp(p_end_ms / 1000.0)) returning phone_keys.id into new_id;
  return new_id;
end $$;

-- For removing: the active keys of a stay.
create or replace function phone_keys_to_remove(p_stay uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare h uuid := pk_hotel();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'key_id', k.ttlock_key_id)) from phone_keys k where k.stay_id = p_stay and k.hotel_id = h and k.status = 'active'), '[]'::jsonb);
end $$;

create or replace function phone_key_mark_removed(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid := pk_hotel();
begin
  update phone_keys set status = 'removed', removed_at = now() where id = p_id and hotel_id = h and status = 'active';
end $$;

revoke all on function pk_hotel(), phone_key_prepare(uuid), phone_key_record(uuid, bigint, bigint, text, bigint), phone_keys_to_remove(uuid), phone_key_mark_removed(uuid) from public;
grant execute on function phone_key_prepare(uuid), phone_key_record(uuid, bigint, bigint, text, bigint), phone_keys_to_remove(uuid), phone_key_mark_removed(uuid) to authenticated;
