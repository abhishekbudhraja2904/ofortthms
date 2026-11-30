-- OFORTT HMS · Stage 1.1 · core tables
-- One shared database; every row carries hotel_id. Access rules are in 0003.
-- Money is rupees, numeric(12,2). Tax rates are stored per charge so old bills never change.

create extension if not exists pgcrypto;
create extension if not exists btree_gist;

-- ───────── tenants, people, licences ─────────
create table hotels (
  id               uuid primary key default gen_random_uuid(),
  name             text not null check (length(trim(name)) > 0),
  city             text,
  phone            text,
  gstin            text check (gstin is null or gstin ~ '^[0-9A-Z]{15}$'),
  checkin_time     time not null default '14:00',
  checkout_time    time not null default '12:00',
  timezone         text not null default 'Asia/Kolkata',
  invoice_prefix   text not null default 'INV',
  language         text not null default 'en' check (language in ('en','hi')),
  -- Settings, not code. Demo values; confirm with the hotel's accountant.
  tax_rules        jsonb not null default
    '{"room_slab":{"threshold_per_night":7500,"rate_up_to":5,"rate_above":18},"other_services":18}',
  setup_done       boolean not null default false,
  created_at       timestamptz not null default now()
);

create table hotel_members (
  hotel_id     uuid not null references hotels(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  display_name text not null,
  role         text not null check (role in ('owner','manager','front_desk','housekeeping','accountant')),
  created_at   timestamptz not null default now(),
  primary key (hotel_id, user_id)
);
create index on hotel_members (user_id);

-- OFORT staff who run the support console (Phase 3).
create table platform_admins (user_id uuid primary key references auth.users(id) on delete cascade);

-- Pricing is undecided (per room / by size / setup + monthly), so it is data, not code.
create table licences (
  id             uuid primary key default gen_random_uuid(),
  hotel_id       uuid not null references hotels(id) on delete cascade,
  plan_code      text not null,
  pricing_model  text not null default 'custom'
                 check (pricing_model in ('per_room','by_size','setup_plus_monthly','custom')),
  rooms_limit    int,
  price          jsonb not null default '{}',
  valid_until    date,
  status         text not null default 'trial' check (status in ('trial','active','suspended','cancelled')),
  created_at     timestamptz not null default now()
);
create index on licences (hotel_id);

-- ───────── rooms ─────────
create table room_types (
  id         uuid primary key default gen_random_uuid(),
  hotel_id   uuid not null references hotels(id) on delete cascade,
  name       text not null,
  base_rate  numeric(12,2) not null check (base_rate >= 0),
  sort       int not null default 0,
  unique (hotel_id, name),
  unique (id, hotel_id)
);

create table rooms (
  id             uuid primary key default gen_random_uuid(),
  hotel_id       uuid not null references hotels(id) on delete cascade,
  room_type_id   uuid not null,
  number         text not null,
  floor          int not null,
  -- Whether the room is clean. "In house" and "arriving" are worked out from stays and bookings.
  hk_status      text not null default 'ready' check (hk_status in ('ready','dirty','in_progress')),
  out_of_order   boolean not null default false,
  unique (hotel_id, number),
  unique (id, hotel_id),
  foreign key (room_type_id, hotel_id) references room_types (id, hotel_id)
);
create index on rooms (hotel_id, floor);

-- ───────── locks and card groups ─────────
create table lock_areas (            -- common areas that have a lock (lift, gym, main entrance ...)
  id        uuid primary key default gen_random_uuid(),
  hotel_id  uuid not null references hotels(id) on delete cascade,
  name      text not null,
  unique (hotel_id, name),
  unique (id, hotel_id)
);

create table card_groups (           -- Housekeeping, Manager, Maintenance, Security ...
  id        uuid primary key default gen_random_uuid(),
  hotel_id  uuid not null references hotels(id) on delete cascade,
  name      text not null,
  unique (hotel_id, name),
  unique (id, hotel_id)
);

create table card_group_access (     -- a group opens a whole floor OR one common area
  hotel_id  uuid not null references hotels(id) on delete cascade,
  group_id  uuid not null,
  floor     int,
  area_id   uuid,
  check ((floor is not null) <> (area_id is not null)),
  foreign key (group_id, hotel_id) references card_groups (id, hotel_id) on delete cascade,
  foreign key (area_id, hotel_id)  references lock_areas (id, hotel_id) on delete cascade
);
create unique index card_group_access_floor_uq on card_group_access (group_id, floor) where floor is not null;
create unique index card_group_access_area_uq  on card_group_access (group_id, area_id) where area_id is not null;

create table guest_area_access (     -- common areas a guest card opens, besides the guest's own room
  hotel_id  uuid not null references hotels(id) on delete cascade,
  area_id   uuid not null,
  primary key (hotel_id, area_id),
  foreign key (area_id, hotel_id) references lock_areas (id, hotel_id) on delete cascade
);

-- ───────── guests, bookings, stays ─────────
create table guests (
  id             uuid primary key default gen_random_uuid(),
  hotel_id       uuid not null references hotels(id) on delete cascade,
  name           text not null,
  phone          text,
  is_foreign     boolean not null default false,
  nationality    text,
  id_type        text check (id_type in ('aadhaar','passport','driving_licence','voter_id','other')),
  id_number      text,
  id_photo_path  text,
  -- OPEN QUESTION: how long ID copies may be kept, and Form C reporting for foreign guests,
  -- must be confirmed with OFORT or an expert before the pilot. Nothing here decides it.
  retain_until   date,
  created_at     timestamptz not null default now(),
  unique (id, hotel_id)
);
create index on guests (hotel_id, name);
create index on guests (hotel_id, phone);

create table reservations (
  id               uuid primary key default gen_random_uuid(),
  hotel_id         uuid not null references hotels(id) on delete cascade,
  guest_id         uuid not null,
  room_type_id     uuid not null,
  room_id          uuid,
  status           text not null default 'booked'
                   check (status in ('booked','checked_in','checked_out','cancelled','no_show')),
  source           text not null default 'phone' check (source in ('walk_in','phone','online','other')),
  external_ref     text,                              -- OTA / channel manager booking id, later
  check_in         date not null,
  check_out        date not null,
  adults           int not null default 1 check (adults > 0),
  nightly_rate     numeric(12,2) not null check (nightly_rate >= 0),
  advance_expected numeric(12,2) not null default 0 check (advance_expected >= 0),
  notes            text,
  client_ref       text,                              -- id made on the device, so offline sync is safe to repeat
  created_by       uuid,
  created_at       timestamptz not null default now(),
  check (check_out > check_in),
  unique (hotel_id, client_ref),
  unique (id, hotel_id),
  foreign key (guest_id, hotel_id)     references guests (id, hotel_id),
  foreign key (room_type_id, hotel_id) references room_types (id, hotel_id),
  foreign key (room_id, hotel_id)      references rooms (id, hotel_id),
  -- A room cannot be promised twice. Check-out day is free for the next arrival.
  exclude using gist (room_id with =, daterange(check_in, check_out, '[)') with &&)
    where (room_id is not null and status in ('booked','checked_in'))
);
create index on reservations (hotel_id, check_in);
create index on reservations (hotel_id, status);

create table stays (                 -- the actual occupation of a room
  id                uuid primary key default gen_random_uuid(),
  hotel_id          uuid not null references hotels(id) on delete cascade,
  reservation_id    uuid not null,
  room_id           uuid not null,
  status            text not null default 'in_house' check (status in ('in_house','checked_out')),
  checked_in_at     timestamptz not null default now(),
  expected_out_at   timestamptz not null,
  checked_out_at    timestamptz,
  client_ref        text,
  unique (hotel_id, client_ref),
  unique (id, hotel_id),
  foreign key (reservation_id, hotel_id) references reservations (id, hotel_id),
  foreign key (room_id, hotel_id)        references rooms (id, hotel_id)
);
create unique index one_stay_in_house_per_room on stays (room_id) where status = 'in_house';
create index on stays (hotel_id, status);

-- ───────── bills ─────────
create table folios (
  id        uuid primary key default gen_random_uuid(),
  hotel_id  uuid not null references hotels(id) on delete cascade,
  stay_id   uuid not null,
  status    text not null default 'open' check (status in ('open','closed')),
  created_at timestamptz not null default now(),
  unique (stay_id),
  unique (id, hotel_id),
  foreign key (stay_id, hotel_id) references stays (id, hotel_id)
);

create table folio_charges (
  id           uuid primary key default gen_random_uuid(),
  hotel_id     uuid not null references hotels(id) on delete cascade,
  folio_id     uuid not null,
  category     text not null default 'other' check (category in ('room','food','laundry','minibar','service','other')),
  description  text not null,
  amount       numeric(12,2) not null check (amount >= 0),   -- before tax
  gst_rate     numeric(5,2) not null check (gst_rate >= 0),  -- rate that applied when posted
  charge_date  date not null default current_date,
  created_by   uuid,
  created_at   timestamptz not null default now(),
  voided_at    timestamptz,                                  -- corrections are voids, never deletes
  void_reason  text,
  client_ref   text,
  unique (hotel_id, client_ref),
  foreign key (folio_id, hotel_id) references folios (id, hotel_id)
);
create index on folio_charges (folio_id);

create table payments (               -- append-only; a refund is its own row
  id           uuid primary key default gen_random_uuid(),
  hotel_id     uuid not null references hotels(id) on delete cascade,
  folio_id     uuid not null,
  kind         text not null default 'payment' check (kind in ('payment','refund')),
  mode         text not null check (mode in ('cash','upi','card','other')),
  amount       numeric(12,2) not null check (amount > 0),
  reference    text,
  received_at  timestamptz not null default now(),
  received_by  uuid,
  client_ref   text,
  unique (hotel_id, client_ref),
  foreign key (folio_id, hotel_id) references folios (id, hotel_id)
);
create index on payments (folio_id);

-- GST invoice numbers must run in sequence. Each front-desk PC can have its own series
-- (so offline invoices never clash), and every series restarts in each financial year.
create table invoice_series (
  hotel_id     uuid not null references hotels(id) on delete cascade,
  series       text not null,
  fy           text not null,
  next_number  int  not null default 1,
  primary key (hotel_id, series, fy)
);

create table invoices (
  id             uuid primary key default gen_random_uuid(),
  hotel_id       uuid not null references hotels(id) on delete cascade,
  folio_id       uuid not null unique,
  series         text not null,
  fy             text not null,
  number         int  not null,
  invoice_no     text not null,
  issued_at      timestamptz not null default now(),
  issued_by      uuid,
  customer_name  text not null,
  customer_gstin text,
  lines          jsonb not null,            -- snapshot of the bill as issued
  taxable        numeric(12,2) not null,
  cgst           numeric(12,2) not null,
  sgst           numeric(12,2) not null,
  igst           numeric(12,2) not null default 0,
  total          numeric(12,2) not null,
  unique (hotel_id, series, fy, number),
  foreign key (folio_id, hotel_id) references folios (id, hotel_id)
);

-- ───────── key cards ─────────
create table key_cards (
  id               uuid primary key default gen_random_uuid(),
  hotel_id         uuid not null references hotels(id) on delete cascade,
  client_ref       text not null,           -- same reference twice = same card (safe to retry)
  card_type        text not null check (card_type in ('guest','staff','master')),
  room_id          uuid,
  stay_id          uuid,
  group_id         uuid,
  area_label       text,
  holder           text not null,
  valid_from       timestamptz not null,
  valid_until      timestamptz not null,
  status           text not null default 'active' check (status in ('active','cancelled','expired')),
  lock_card_ref    text,                    -- id the lock software gave the card, if it gives one
  -- Cancelling in the HMS does not prove the lock refuses the card. Offline locks may keep
  -- accepting it until the replacement is used or the lock is synced. Never show "instant".
  lock_enforcement text not null default 'unconfirmed' check (lock_enforcement in ('unconfirmed','confirmed')),
  issued_by        uuid,
  issued_at        timestamptz not null default now(),
  cancelled_at     timestamptz,
  cancelled_by     uuid,
  cancel_reason    text,
  replaced_by      uuid references key_cards(id),
  check (valid_until > valid_from),
  check (card_type <> 'guest' or room_id is not null),
  unique (hotel_id, client_ref),
  foreign key (room_id, hotel_id)  references rooms (id, hotel_id),
  foreign key (stay_id, hotel_id)  references stays (id, hotel_id),
  foreign key (group_id, hotel_id) references card_groups (id, hotel_id)
);
create index on key_cards (hotel_id, status);
create index on key_cards (hotel_id, room_id);

-- ───────── housekeeping, day close, audit ─────────
create table housekeeping_tasks (
  id          uuid primary key default gen_random_uuid(),
  hotel_id    uuid not null references hotels(id) on delete cascade,
  room_id     uuid not null,
  status      text not null default 'todo' check (status in ('todo','in_progress','done','cancelled')),
  note        text,
  created_at  timestamptz not null default now(),
  started_at  timestamptz,
  done_at     timestamptz,
  done_by     uuid,
  foreign key (room_id, hotel_id) references rooms (id, hotel_id)
);
create index on housekeeping_tasks (hotel_id, status);

create table day_closes (
  hotel_id       uuid not null references hotels(id) on delete cascade,
  business_date  date not null,
  closed_by      uuid,
  closed_at      timestamptz not null default now(),
  summary        jsonb not null default '{}',
  primary key (hotel_id, business_date)
);

create table audit_log (
  id         bigint generated always as identity primary key,
  hotel_id   uuid not null references hotels(id) on delete cascade,
  at         timestamptz not null default now(),
  actor      uuid,
  action     text not null,
  entity     text not null,
  entity_id  uuid,
  details    jsonb not null default '{}'
);
create index on audit_log (hotel_id, at desc);
create index on audit_log (hotel_id, entity, entity_id);
