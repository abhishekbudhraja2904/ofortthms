-- OFORTT HMS · Stage 1.9 · register of staff cards, and an ID record for every guest
--
-- Staff cards: a REGISTER only. It records which master, housekeeping, floor or other card is held by whom,
-- what it is meant to open, and whether it is active, returned or lost. It does not make cards and does not
-- talk to the locks. A lost master card cannot be blocked at the doors (the lock maker has confirmed that
-- an old master card is never blocked, even after a new one is made), so the screens say so plainly.
-- Only the owner and managers can see or change this register.
--
-- Guest IDs: every guest, Indian or foreign, gets an ID record (type and number). The ID is kept for the hotel's
-- own retention period after check-out and is then cleared by purge_expired_ids().
-- OPEN: the legal retention period and the foreign-guest (Form C) reporting are the hotel's concern, not decided here.
-- The default of 180 days is a setting the owner can change.

-- ───────── staff cards ─────────
create table staff_cards (
  id                uuid primary key default gen_random_uuid(),
  hotel_id          uuid not null references hotels(id) on delete cascade,
  holder            text not null check (length(trim(holder)) > 0),
  card_type         text not null check (card_type in ('master','building','floor','group','emergency','housekeeping','other')),
  label             text,                                  -- e.g. "Night supervisor", for housekeeping / other
  card_id           text check (card_id is null or length(trim(card_id)) between 4 and 16),   -- the ID the encoder reads from the card
  floor             int,
  valid_until       date,
  hours_from        time,
  hours_to          time,
  public_doors      boolean not null default false,
  deadbolt          boolean not null default false,
  memo              text,
  status            text not null default 'active' check (status in ('active','returned','lost')),
  status_note       text,
  status_changed_at timestamptz,
  status_changed_by uuid,
  created_at        timestamptz not null default now(),
  created_by        uuid default auth.uid(),
  check (card_type <> 'floor' or floor is not null),
  check ((hours_from is null) = (hours_to is null))
);
create index on staff_cards (hotel_id, status);

create function staff_cards_stamp() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    new.status_changed_at := now();
    new.status_changed_by := auth.uid();
  end if;
  return new;
end $$;
create trigger staff_cards_stamp before insert or update on staff_cards for each row execute function staff_cards_stamp();
create trigger staff_cards_audit after insert or update on staff_cards for each row execute function audit_row();

alter table staff_cards enable row level security;
create policy staff_cards_read on staff_cards for select using (app_role(hotel_id) in ('owner','manager'));
create policy staff_cards_ins  on staff_cards for insert with check (app_role(hotel_id) in ('owner','manager'));
create policy staff_cards_upd  on staff_cards for update using (app_role(hotel_id) in ('owner','manager')) with check (app_role(hotel_id) in ('owner','manager'));
grant select, insert, update on staff_cards to authenticated;

-- ───────── guest IDs ─────────
alter table hotels add column id_retention_days int not null default 180 check (id_retention_days between 1 and 3650);

-- p: { id_type, id_number, is_foreign?, nationality? }. Needed for every guest, Indian or foreign.
-- Runs with the rights of the function owner so it can write the audit log; the caller's role is checked here.
-- The ID number itself is never copied into the audit log.
create function save_guest_id(p_guest uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid; itype text := nullif(trim(coalesce(p->>'id_type', '')), ''); inum text := nullif(trim(coalesce(p->>'id_number', '')), '');
        frn boolean := coalesce((p->>'is_foreign')::boolean, false); nat text := nullif(trim(coalesce(p->>'nationality', '')), '');
begin
  select hotel_id into h from guests where id = p_guest;
  if h is null or app_role(h) not in ('owner','manager','front_desk') then raise exception 'not allowed'; end if;
  if itype is null or itype not in ('aadhaar','passport','driving_licence','voter_id','other') then raise exception 'id_type is required'; end if;
  if inum is null then raise exception 'id_number is required'; end if;
  update guests set id_type = itype, id_number = inum, is_foreign = frn, nationality = nat, retain_until = null where id = p_guest;
  insert into audit_log (hotel_id, actor, action, entity, entity_id, details)
  values (h, auth.uid(), 'save_guest_id', 'guests', p_guest, jsonb_build_object('id_type', itype, 'is_foreign', frn));
end $$;

-- After check-out the ID is kept for the hotel's retention period, counted from the check-out day.
create function stay_checkout_retention() returns trigger
language plpgsql security definer set search_path = public as $$
declare gid uuid; h hotels; keep date;
begin
  if new.status = 'checked_out' and old.status is distinct from 'checked_out' then
    select * into h from hotels where id = new.hotel_id;
    select guest_id into gid from reservations where id = new.reservation_id;
    keep := (now() at time zone h.timezone)::date + h.id_retention_days;
    update guests set retain_until = greatest(coalesce(retain_until, keep), keep)
     where id = gid and (id_number is not null or id_photo_path is not null);
  end if;
  return new;
end $$;
create trigger stays_checkout_retention after update on stays for each row execute function stay_checkout_retention();

-- Clears ID type, number and photo for guests whose retention date has passed. Owner or manager. Returns how many guests.
create function purge_expired_ids() returns int
language plpgsql security definer set search_path = public as $$
declare h uuid; tz text; n int;
begin
  select hotel_id into h from hotel_members where user_id = auth.uid() and role in ('owner','manager') order by hotel_id limit 1;
  if h is null then raise exception 'not allowed'; end if;
  select timezone into tz from hotels where id = h;
  update guests set id_type = null, id_number = null, id_photo_path = null, retain_until = null
   where hotel_id = h and retain_until is not null and retain_until < (now() at time zone tz)::date;
  get diagnostics n = row_count;
  insert into audit_log (hotel_id, actor, action, entity, details) values (h, auth.uid(), 'purge_expired_ids', 'guests', jsonb_build_object('guests', n));
  return n;
end $$;

-- Guests in house now and whether their ID is on file. Housekeeping sees nothing (they cannot read guests).
create view guest_id_status with (security_invoker = true) as
select s.hotel_id, s.id as stay_id, g.id as guest_id, g.name as guest_name, r.number as room,
       (g.id_number is not null) as has_id, g.id_type, g.is_foreign, g.nationality
from stays s
join reservations rs on rs.id = s.reservation_id
join guests g on g.id = rs.guest_id
join rooms r on r.id = s.room_id
where s.status = 'in_house';

-- Counts for the Guest IDs page: how many IDs are past their retention date.
create function expired_id_count() returns int
language sql stable set search_path = public as $$
  select count(*)::int from guests g join hotels h on h.id = g.hotel_id
   where g.retain_until is not null and g.retain_until < (now() at time zone h.timezone)::date;
$$;

grant select on guest_id_status to authenticated;
grant execute on function save_guest_id(uuid, jsonb), purge_expired_ids(), expired_id_count() to authenticated;
