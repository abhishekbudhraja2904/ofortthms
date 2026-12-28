-- 0058: RFID cards for a stay, added to the room's TTLock lock through the gateway.
-- The card is added by TTLock (Worker); this database says who may add one, for which lock and until when, and remembers it.
-- It uses the same switch (phone_keys) and the same room-to-lock links as phone keys. The OFORT card encoder system is not touched.

create table if not exists stay_cards (
  id              uuid primary key default gen_random_uuid(),
  hotel_id        uuid not null references hotels(id) on delete cascade,
  stay_id         uuid not null,
  room_id         uuid not null,
  ttlock_lock_id  bigint not null,
  ttlock_card_id  bigint not null,
  card_number     text not null check (card_number ~ '^[0-9]{4,20}$'),
  ends_at         timestamptz not null,
  status          text not null default 'active' check (status in ('active', 'removed')),
  created_at      timestamptz not null default now(),
  created_by      uuid default auth.uid(),
  removed_at      timestamptz,
  foreign key (stay_id, hotel_id) references stays (id, hotel_id),
  foreign key (room_id, hotel_id) references rooms (id, hotel_id)
);
create index if not exists stay_cards_stay on stay_cards (stay_id);
-- the same card cannot be active twice on one lock
create unique index if not exists stay_cards_one_active on stay_cards (ttlock_lock_id, card_number) where status = 'active';
alter table stay_cards enable row level security;
revoke all on stay_cards from public, anon;
drop policy if exists stay_cards_read on stay_cards;
create policy stay_cards_read on stay_cards for select using (app_role(hotel_id) = any ('{owner,manager,front_desk}'::text[]));
grant select on stay_cards to authenticated;      -- written only by the functions below

-- Before adding: which lock, from when, until when. The card lasts until the stay's expected check-out (at least one hour).
create or replace function stay_card_prepare(p_stay uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare h uuid := pk_hotel(); s stays; lk bigint; r rooms;
begin
  select * into s from stays where id = p_stay and hotel_id = h;
  if s.id is null then raise exception 'Stay not found'; end if;
  if s.status <> 'in_house' then raise exception 'The guest is not checked in'; end if;
  select * into r from rooms where id = s.room_id;
  select ttlock_lock_id into lk from phone_locks where room_id = s.room_id and hotel_id = h;
  if lk is null then raise exception 'Room % has no lock linked yet. Set it in Rooms and floors.', r.number; end if;
  return jsonb_build_object('lock_id', lk, 'room', r.number,
    'start_ms', (extract(epoch from now()) * 1000)::bigint,
    'end_ms', (extract(epoch from greatest(s.expected_out_at, now() + interval '1 hour')) * 1000)::bigint);
end $$;

create or replace function stay_card_record(p_stay uuid, p_lock bigint, p_card bigint, p_number text, p_end_ms bigint) returns uuid
language plpgsql security definer set search_path = public as $$
declare h uuid := pk_hotel(); s stays; new_id uuid;
begin
  select * into s from stays where id = p_stay and hotel_id = h;
  if s.id is null then raise exception 'Stay not found'; end if;
  if not exists (select 1 from phone_locks where room_id = s.room_id and hotel_id = h and ttlock_lock_id = p_lock) then raise exception 'That lock is not on this room'; end if;
  insert into stay_cards (hotel_id, stay_id, room_id, ttlock_lock_id, ttlock_card_id, card_number, ends_at)
  values (h, p_stay, s.room_id, p_lock, p_card, trim(p_number), to_timestamp(p_end_ms / 1000.0)) returning stay_cards.id into new_id;
  return new_id;
end $$;

-- For removing: the active cards of a stay.
create or replace function stay_cards_to_remove(p_stay uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare h uuid := pk_hotel();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'card_id', c.ttlock_card_id, 'lock_id', c.ttlock_lock_id)) from stay_cards c where c.stay_id = p_stay and c.hotel_id = h and c.status = 'active'), '[]'::jsonb);
end $$;

create or replace function stay_card_mark_removed(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid := pk_hotel();
begin
  update stay_cards set status = 'removed', removed_at = now() where id = p_id and hotel_id = h and status = 'active';
end $$;

revoke all on function stay_card_prepare(uuid), stay_card_record(uuid, bigint, bigint, text, bigint), stay_cards_to_remove(uuid), stay_card_mark_removed(uuid) from public;
grant execute on function stay_card_prepare(uuid), stay_card_record(uuid, bigint, bigint, text, bigint), stay_cards_to_remove(uuid), stay_card_mark_removed(uuid) to authenticated;
