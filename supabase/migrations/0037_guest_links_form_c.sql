-- OFORTT HMS · 0037 · Form C details, booking request link, guest self check-in link
--
-- 1. Form C: the extra details a hotel must report for every foreign guest (passport, visa, arrival). The HMS only
--    keeps and prints them; the hotel files the report itself on the FRRO portal within 24 hours of check-in.
-- 2. Booking request link: each hotel has a public link where a guest sends dates and details. It makes NO booking and takes
--    NO payment: the request waits in the hotel's inbox and the front desk replies.
-- 3. Self check-in link: each booking has a private link (a long random token) where the guest enters ID and arrival time.
--
-- The public pages are not signed in. They can call ONLY the four functions at the bottom, which are security definer,
-- check everything they are given, and return the least possible.

alter table hotels       add column public_slug text unique check (public_slug is null or public_slug ~ '^[a-z0-9-]{3,60}$');
alter table guests       add column form_c jsonb;
alter table reservations add column checkin_token text not null default replace(gen_random_uuid()::text, '-', '');
alter table reservations add column pre_checkin jsonb;
create unique index reservations_checkin_token on reservations (checkin_token);

create table booking_requests (
  id           uuid primary key default gen_random_uuid(),
  hotel_id     uuid not null references hotels(id) on delete cascade,
  name         text not null check (length(trim(name)) between 1 and 80),
  phone        text not null check (length(trim(phone)) between 6 and 20),
  email        text check (email is null or length(email) <= 120),
  check_in     date not null,
  check_out    date not null,
  adults       int not null default 1 check (adults between 1 and 20),
  room_type_id uuid,
  note         text check (note is null or length(note) <= 500),
  status       text not null default 'new' check (status in ('new','replied','booked','declined')),
  created_at   timestamptz not null default now(),
  check (check_out > check_in),
  foreign key (room_type_id, hotel_id) references room_types (id, hotel_id)
);
create index on booking_requests (hotel_id, status, created_at desc);
alter table booking_requests enable row level security;
create policy booking_requests_read on booking_requests for select using (app_role(hotel_id) in ('owner','manager','front_desk'));
create policy booking_requests_upd  on booking_requests for update using (app_role(hotel_id) in ('owner','manager','front_desk')) with check (app_role(hotel_id) in ('owner','manager','front_desk'));
revoke all on booking_requests from anon, authenticated;
grant select on booking_requests to authenticated;
grant update (status) on booking_requests to authenticated;

-- ───────── staff side ─────────
-- The hotel's public link name. Made once from the hotel name plus a short random part, then kept.
create function ensure_public_slug() returns text
language plpgsql security definer set search_path = public as $$
declare h uuid; s text; base text;
begin
  select hotel_id into h from hotel_members where user_id = auth.uid() and role in ('owner','manager') order by hotel_id limit 1;
  if h is null then raise exception 'not allowed'; end if;
  select public_slug, left(regexp_replace(lower(name), '[^a-z0-9]+', '-', 'g'), 40) into s, base from hotels where id = h;
  if s is null then
    base := trim(both '-' from coalesce(nullif(base, ''), 'hotel'));
    s := base || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 5);
    update hotels set public_slug = s where id = h;
  end if;
  return s;
end $$;

-- Foreign guests' extra details. p holds only the keys below; anything else is ignored.
create function form_c_clean(p jsonb) returns jsonb language sql immutable as $$
  select coalesce(jsonb_object_agg(k, left(trim(v), 200)) filter (where trim(v) <> ''), '{}'::jsonb)
  from (select key as k, value #>> '{}' as v from jsonb_each(coalesce(p, '{}'::jsonb))
        where key in ('dob','passport_issue_place','passport_issue_date','passport_expiry','visa_no','visa_type','visa_issue_place','visa_issue_date','visa_expiry',
                      'arrived_from','arrival_date','arrival_port','purpose','next_destination','home_address','profession') and jsonb_typeof(value) = 'string') x
$$;

create function save_form_c(p_guest uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid;
begin
  select hotel_id into h from guests where id = p_guest;
  if h is null or coalesce(app_role(h), '') not in ('owner','manager','front_desk') then raise exception 'not allowed'; end if;
  update guests set form_c = form_c_clean(p) where id = p_guest;
  insert into audit_log (hotel_id, actor, action, entity, entity_id, details) values (h, auth.uid(), 'save_form_c', 'guests', p_guest, '{}'::jsonb);
end $$;

-- Foreign guests in the house, or who left in the last 3 days, with what is filled in. Housekeeping sees nothing.
create view form_c_list with (security_invoker = true) as
select s.hotel_id, s.id as stay_id, g.id as guest_id, g.name as guest_name, r.number as room, g.nationality, g.id_type, g.id_number,
       s.checked_in_at, (s.status = 'in_house') as in_house, g.form_c
from stays s
join reservations rs on rs.id = s.reservation_id
join guests g on g.id = rs.guest_id
join rooms r on r.id = s.room_id
where g.is_foreign and (s.status = 'in_house' or s.checked_out_at > now() - interval '3 days');

-- The private check-in link of one booking, and whether the guest has already filled it in.
create function checkin_link(p_res uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare rs reservations;
begin
  select * into rs from reservations where id = p_res;
  if rs.id is null or coalesce(app_role(rs.hotel_id), '') not in ('owner','manager','front_desk') then raise exception 'not allowed'; end if;
  return jsonb_build_object('token', rs.checkin_token, 'done_at', rs.pre_checkin->>'at', 'arrival_time', rs.pre_checkin->>'arrival_time');
end $$;

grant select on form_c_list to authenticated;
grant execute on function ensure_public_slug(), save_form_c(uuid, jsonb), checkin_link(uuid) to authenticated;


-- Fix: save_guest_id (0009) let a signed-in user from ANOTHER hotel through, because a person who is not a member of the hotel has
-- no role (null), and "null not in (...)" is null, not true. The check now treats "no role" as not allowed.
create or replace function save_guest_id(p_guest uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid; itype text := nullif(trim(coalesce(p->>'id_type', '')), ''); inum text := nullif(trim(coalesce(p->>'id_number', '')), '');
        frn boolean := coalesce((p->>'is_foreign')::boolean, false); nat text := nullif(trim(coalesce(p->>'nationality', '')), '');
begin
  select hotel_id into h from guests where id = p_guest;
  if h is null or coalesce(app_role(h), '') not in ('owner','manager','front_desk') then raise exception 'not allowed'; end if;
  if itype is null or itype not in ('aadhaar','passport','driving_licence','voter_id','other') then raise exception 'id_type is required'; end if;
  if inum is null then raise exception 'id_number is required'; end if;
  update guests set id_type = itype, id_number = inum, is_foreign = frn, nationality = nat, retain_until = null where id = p_guest;
  insert into audit_log (hotel_id, actor, action, entity, entity_id, details)
  values (h, auth.uid(), 'save_guest_id', 'guests', p_guest, jsonb_build_object('id_type', itype, 'is_foreign', frn));
end $$;

-- ───────── public side (no sign-in) ─────────
-- What the booking page shows: the hotel's name and room types. Nothing about guests, rates or rooms.
create function public_hotel(p_slug text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('name', h.name, 'city', h.city, 'phone', h.phone,
           'room_types', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.name) from room_types t where t.hotel_id = h.id), '[]'::jsonb))
  from hotels h where h.public_slug = lower(trim(p_slug))
$$;

-- A guest asks for dates. It only adds a line to the hotel's inbox. Limits stop someone from flooding it.
create function public_book_request(p_slug text, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare h hotels; nm text := trim(coalesce(p->>'name','')); ph text := trim(coalesce(p->>'phone','')); ci date; co date; ad int; tid uuid;
begin
  select * into h from hotels where public_slug = lower(trim(p_slug));
  if h.id is null then raise exception 'This link is not valid.'; end if;
  if length(nm) < 1 or length(nm) > 80 then raise exception 'Please enter your name.'; end if;
  if ph !~ '^[0-9+ ()-]{6,20}$' then raise exception 'Please enter a valid phone number.'; end if;
  begin ci := (p->>'check_in')::date; co := (p->>'check_out')::date; exception when others then raise exception 'Please choose your dates.'; end;
  if ci < (now() at time zone h.timezone)::date or co <= ci or co - ci > 60 then raise exception 'Please choose valid dates (up to 60 nights).'; end if;
  ad := coalesce(nullif(p->>'adults','')::int, 1);
  if ad < 1 or ad > 20 then raise exception 'Please enter the number of guests.'; end if;
  if nullif(p->>'room_type_id','') is not null then
    select id into tid from room_types where id = (p->>'room_type_id')::uuid and hotel_id = h.id;
  end if;
  if (select count(*) from booking_requests where hotel_id = h.id and created_at > now() - interval '1 hour') >= 40
     or (select count(*) from booking_requests where hotel_id = h.id and phone = ph and created_at > now() - interval '1 day') >= 5 then
    raise exception 'Too many requests. Please call the hotel.';
  end if;
  insert into booking_requests (hotel_id, name, phone, email, check_in, check_out, adults, room_type_id, note)
  values (h.id, nm, ph, nullif(left(trim(coalesce(p->>'email','')), 120), ''), ci, co, ad, tid, nullif(left(trim(coalesce(p->>'note','')), 500), ''));
end $$;

-- The check-in page asks who the booking is for. It gets the hotel, the first name and the dates, and nothing else.
create function precheckin_get(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('hotel', h.name, 'guest', split_part(g.name, ' ', 1), 'check_in', rs.check_in, 'check_out', rs.check_out,
           'open', rs.status = 'booked', 'done_at', rs.pre_checkin->>'at')
  from reservations rs join hotels h on h.id = rs.hotel_id join guests g on g.id = rs.guest_id
  where rs.checkin_token = trim(p_token) and length(trim(p_token)) = 32
$$;

-- The guest sends ID and arrival details before arriving. Only for a booking that has not checked in yet.
-- p: { id_type, id_number, is_foreign?, nationality?, arrival_time?, form_c? }
create function precheckin_save(p_token text, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare rs reservations; itype text := nullif(trim(coalesce(p->>'id_type','')), ''); inum text := nullif(left(trim(coalesce(p->>'id_number','')), 40), '');
        frn boolean := coalesce((p->>'is_foreign')::boolean, false);
begin
  select * into rs from reservations where checkin_token = trim(p_token) and length(trim(p_token)) = 32;
  if rs.id is null or rs.status <> 'booked' then raise exception 'This link is no longer open. Please speak to the front desk.'; end if;
  if itype is null or itype not in ('aadhaar','passport','driving_licence','voter_id','other') then raise exception 'Please choose your ID type.'; end if;
  if inum is null then raise exception 'Please enter your ID number.'; end if;
  update guests set id_type = itype, id_number = inum, is_foreign = frn, nationality = case when frn then nullif(left(trim(coalesce(p->>'nationality','')), 60), '') end,
         form_c = case when frn then form_c_clean(p->'form_c') else form_c end, retain_until = null
   where id = rs.guest_id;
  update reservations set pre_checkin = jsonb_build_object('at', now(), 'arrival_time', nullif(left(trim(coalesce(p->>'arrival_time','')), 20), '')) where id = rs.id;
end $$;

revoke all on function public_hotel(text), public_book_request(text, jsonb), precheckin_get(text), precheckin_save(text, jsonb) from public;
grant execute on function public_hotel(text), public_book_request(text, jsonb), precheckin_get(text), precheckin_save(text, jsonb) to anon, authenticated;
