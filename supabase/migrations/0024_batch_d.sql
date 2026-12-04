-- Batch D: guest notes and the do-not-book list, maintenance tickets, lost and found.

-- ───────── guest notes and do-not-book ─────────
alter table guests add column if not exists notes text;
alter table guests add column if not exists do_not_book boolean not null default false;
alter table guests add column if not exists do_not_book_reason text;

-- Only the owner or a manager may put a guest on the list or take them off, even by editing the row directly.
create function guests_flag_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if (new.do_not_book is distinct from old.do_not_book or new.do_not_book_reason is distinct from old.do_not_book_reason)
     and coalesce(app_role(new.hotel_id), '') not in ('owner', 'manager') then
    raise exception 'only the owner or a manager can change the do-not-book list';
  end if;
  return new;
end $$;
create trigger guests_flag_guard before update on guests for each row execute function guests_flag_guard();

create function set_guest_flags(p_guest uuid, p_notes text, p_block boolean, p_reason text) returns void
language plpgsql set search_path = public as $$
declare g guests;
begin
  select * into g from guests where id = p_guest;
  if not found then raise exception 'guest not found'; end if;
  if coalesce(app_role(g.hotel_id), '') not in ('owner', 'manager', 'front_desk') then raise exception 'not allowed'; end if;
  if coalesce(p_block, false) and trim(coalesce(p_reason, '')) = '' then
    raise exception 'a reason is required to put a guest on the do-not-book list';
  end if;
  update guests set notes = nullif(trim(coalesce(p_notes, '')), ''),
                    do_not_book = coalesce(p_block, false),
                    do_not_book_reason = case when coalesce(p_block, false) then trim(p_reason) end
   where id = p_guest;
end $$;

-- A booking for a guest on the list is refused (matched by guest, or by the same phone number).
create or replace function create_reservation(p jsonb) returns uuid
language plpgsql set search_path = public as $$
declare h uuid; gid uuid; rid uuid; gname text; gphone text; why text;
begin
  select hotel_id into h from room_types where id = (p->>'room_type_id')::uuid;
  if h is null then raise exception 'room type not found'; end if;

  gid := nullif(p->>'guest_id', '')::uuid;
  gphone := nullif(trim(coalesce(p->'guest'->>'phone', '')), '');
  if gid is null then
    gname := trim(coalesce(p->'guest'->>'name', ''));
    if gname = '' then raise exception 'guest name is required'; end if;
    if gphone is not null then
      select id into gid from guests where hotel_id = h and phone = gphone and lower(name) = lower(gname) limit 1;
    end if;
  end if;

  select coalesce(do_not_book_reason, 'no reason given') into why from guests
   where hotel_id = h and do_not_book and (id = gid or (gphone is not null and phone = gphone)) limit 1;
  if why is not null then raise exception 'this guest is on the do-not-book list: %', why; end if;

  if gid is null then
    insert into guests (hotel_id, name, phone) values (h, gname, gphone) returning id into gid;
  end if;

  insert into reservations (hotel_id, guest_id, room_type_id, room_id, source, external_ref, check_in, check_out, adults,
                            nightly_rate, advance_expected, notes, client_ref, created_by)
  values (h, gid, (p->>'room_type_id')::uuid, nullif(p->>'room_id', '')::uuid,
          coalesce(p->>'source', 'phone'), nullif(trim(coalesce(p->>'external_ref', '')), ''),
          (p->>'check_in')::date, (p->>'check_out')::date,
          coalesce((p->>'adults')::int, 1), (p->>'nightly_rate')::numeric,
          coalesce((p->>'advance_expected')::numeric, 0), nullif(p->>'notes', ''), nullif(p->>'client_ref', ''), auth.uid())
  returning id into rid;
  return rid;
end $$;

-- ───────── maintenance tickets ─────────
create table maintenance_tickets (
  id          uuid primary key default gen_random_uuid(),
  hotel_id    uuid not null references hotels(id) on delete cascade,
  room_id     uuid,
  place       text,                       -- for things that are not a room: lobby lift, pool
  title       text not null,
  detail      text,
  priority    text not null default 'normal' check (priority in ('low', 'normal', 'urgent')),
  status      text not null default 'open' check (status in ('open', 'in_progress', 'done')),
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  done_at     timestamptz,
  done_note   text,
  foreign key (room_id, hotel_id) references rooms (id, hotel_id)
);
create index on maintenance_tickets (hotel_id, status);

-- ───────── lost and found ─────────
create table lost_found (
  id           uuid primary key default gen_random_uuid(),
  hotel_id     uuid not null references hotels(id) on delete cascade,
  item         text not null,
  found_where  text,
  found_on     date not null default current_date,
  status       text not null default 'kept' check (status in ('kept', 'returned', 'discarded')),
  returned_to  text,
  closed_on    date,
  notes        text,
  created_by   uuid default auth.uid(),
  created_at   timestamptz not null default now()
);
create index on lost_found (hotel_id, status);

do $$
declare r record;
begin
  for r in select * from (values
    ('maintenance_tickets', '{owner,manager,front_desk,housekeeping}', '{owner,manager,front_desk,housekeeping}'),
    ('lost_found',          '{owner,manager,front_desk,housekeeping}', '{owner,manager,front_desk}')
  ) as v(tbl, read_roles, write_roles) loop
    execute format('alter table %I enable row level security', r.tbl);
    execute format('create policy %I on %I for select using (app_role(hotel_id) = any (%L::text[]))', r.tbl || '_read', r.tbl, r.read_roles);
    execute format('create policy %I on %I for insert with check (app_role(hotel_id) = any (%L::text[]))', r.tbl || '_ins', r.tbl, r.write_roles);
    execute format('create policy %I on %I for update using (app_role(hotel_id) = any (%L::text[])) with check (app_role(hotel_id) = any (%L::text[]))', r.tbl || '_upd', r.tbl, r.write_roles, r.write_roles);
  end loop;
end $$;
-- Housekeeping may report lost items, but only the front desk and above close them.
drop policy lost_found_ins on lost_found;
create policy lost_found_ins on lost_found for insert with check (app_role(hotel_id) = any ('{owner,manager,front_desk,housekeeping}'::text[]));

grant select, insert, update on maintenance_tickets, lost_found to authenticated;
grant execute on function set_guest_flags(uuid, text, boolean, text), create_reservation(jsonb) to authenticated;

-- ───────── who took each payment (for "collected by staff") ─────────
create or replace view export_payments with (security_invoker = true) as
select p.hotel_id, p.id, (p.received_at at time zone h.timezone)::date as day,
       to_char(p.received_at at time zone h.timezone, 'HH24:MI') as time,
       r.number as room, g.name as guest, p.kind, p.mode, p.amount, coalesce(p.reference, '') as reference,
       coalesce(m.display_name, '') as staff
from payments p
join hotels h on h.id = p.hotel_id
join folios f on f.id = p.folio_id
join stays s on s.id = f.stay_id
join rooms r on r.id = s.room_id
join reservations rs on rs.id = s.reservation_id
join guests g on g.id = rs.guest_id
left join hotel_members m on m.hotel_id = p.hotel_id and m.user_id = p.received_by;
