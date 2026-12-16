-- 0041: phone keys, step 1: which TTLock locks belong to which hotel, and which room each lock is on.
-- All hotels share one TTLock account, so the platform owner assigns locks to a hotel (hotel_ttlocks) and a hotel can only map
-- its rooms to locks assigned to it (phone_locks). Needs the "phone_keys" feature (0040). The RFID card system is not touched.

create table if not exists hotel_ttlocks (
  hotel_id        uuid not null references hotels(id) on delete cascade,
  ttlock_lock_id  bigint not null primary key,          -- a lock belongs to one hotel at a time
  label           text,
  created_at      timestamptz not null default now(),
  unique (hotel_id, ttlock_lock_id)
);
create table if not exists phone_locks (
  id              uuid primary key default gen_random_uuid(),
  hotel_id        uuid not null references hotels(id) on delete cascade,
  room_id         uuid not null,
  ttlock_lock_id  bigint not null,
  unique (hotel_id, room_id),
  unique (ttlock_lock_id),
  foreign key (room_id, hotel_id) references rooms (id, hotel_id) on delete cascade,
  foreign key (hotel_id, ttlock_lock_id) references hotel_ttlocks (hotel_id, ttlock_lock_id) on delete cascade
);

alter table hotel_ttlocks enable row level security;
alter table phone_locks enable row level security;
revoke all on hotel_ttlocks, phone_locks from public, anon;

drop policy if exists hotel_ttlocks_read on hotel_ttlocks;
create policy hotel_ttlocks_read on hotel_ttlocks for select using (app_role(hotel_id) = any ('{owner,manager}'::text[]));   -- writes only through the platform functions below
drop policy if exists phone_locks_read on phone_locks;
create policy phone_locks_read on phone_locks for select using (app_role(hotel_id) = any ('{owner,manager,front_desk}'::text[]));
drop policy if exists phone_locks_write on phone_locks;
create policy phone_locks_write on phone_locks for all
  using (app_role(hotel_id) = any ('{owner,manager}'::text[]))
  with check (app_role(hotel_id) = any ('{owner,manager}'::text[]) and hotel_has(hotel_id, 'phone_keys'));
drop policy if exists phone_locks_sub_ins on phone_locks; drop policy if exists phone_locks_sub_upd on phone_locks; drop policy if exists phone_locks_sub_del on phone_locks;
create policy phone_locks_sub_ins on phone_locks as restrictive for insert with check (not hotel_read_only(hotel_id));
create policy phone_locks_sub_upd on phone_locks as restrictive for update using (not hotel_read_only(hotel_id)) with check (not hotel_read_only(hotel_id));
create policy phone_locks_sub_del on phone_locks as restrictive for delete using (not hotel_read_only(hotel_id));
grant select on hotel_ttlocks to authenticated;
grant select, insert, update, delete on phone_locks to authenticated;

-- Platform owner: give a lock to a hotel (the hotel must have phone keys switched on), take it back, see who has what.
create or replace function admin_assign_ttlock(p_hotel uuid, p_lock bigint, p_label text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_platform_admin() then raise exception 'not allowed: platform owner only'; end if;
  if p_lock is null or p_lock <= 0 then raise exception 'Choose a lock'; end if;
  if not hotel_has(p_hotel, 'phone_keys') then raise exception 'Switch on Phone keys for this hotel first'; end if;
  if exists (select 1 from hotel_ttlocks where ttlock_lock_id = p_lock and hotel_id <> p_hotel) then
    raise exception 'That lock already belongs to another hotel. Take it back from them first.';
  end if;
  insert into hotel_ttlocks (hotel_id, ttlock_lock_id, label) values (p_hotel, p_lock, nullif(trim(p_label), ''))
  on conflict (ttlock_lock_id) do update set label = excluded.label;
end $$;
create or replace function admin_unassign_ttlock(p_lock bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_platform_admin() then raise exception 'not allowed: platform owner only'; end if;
  delete from hotel_ttlocks where ttlock_lock_id = p_lock;       -- room mappings for it go with it
end $$;
create or replace function admin_list_ttlocks() returns table (hotel_id uuid, hotel text, ttlock_lock_id bigint, label text, room text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_platform_admin() then raise exception 'not allowed: platform owner only'; end if;
  return query
    select t.hotel_id, h.name, t.ttlock_lock_id, t.label, (select r.number from phone_locks p join rooms r on r.id = p.room_id where p.ttlock_lock_id = t.ttlock_lock_id)
    from hotel_ttlocks t join hotels h on h.id = t.hotel_id order by h.name, t.created_at;
end $$;

-- For the server piece: the lock ids the signed-in owner or manager's hotel may use (null when not allowed or feature is off).
create or replace function my_ttlock_ids() returns bigint[]
language plpgsql stable security definer set search_path = public as $$
declare h uuid;
begin
  select hotel_id into h from hotel_members where user_id = auth.uid() and active and role in ('owner','manager') limit 1;
  if h is null or not hotel_has(h, 'phone_keys') then return null; end if;
  return coalesce((select array_agg(ttlock_lock_id order by ttlock_lock_id) from hotel_ttlocks where hotel_id = h), '{}'::bigint[]);
end $$;

revoke all on function admin_assign_ttlock(uuid, bigint, text), admin_unassign_ttlock(bigint), admin_list_ttlocks(), my_ttlock_ids() from public;
grant execute on function admin_assign_ttlock(uuid, bigint, text), admin_unassign_ttlock(bigint), admin_list_ttlocks(), my_ttlock_ids() to authenticated;
