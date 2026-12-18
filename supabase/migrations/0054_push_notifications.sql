-- 0054: push notifications. A staff member turns notifications on for their phone or PC; the hotel chooses which events
-- go to which jobs. New things (a booking, an approval, a room to clean, a maintenance ticket) are put on a queue,
-- and the Worker's schedule sends them. Only the Worker's job functions (behind a secret token) can read the queue or the devices.

create table push_devices (
  id         uuid primary key default gen_random_uuid(),
  hotel_id   uuid not null references hotels(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  endpoint   text not null check (length(endpoint) between 20 and 1000),
  p256dh     text not null check (length(p256dh) between 20 and 200),
  auth       text not null check (length(auth) between 8 and 100),
  created_at timestamptz not null default now(),
  unique (hotel_id, endpoint)
);
create index on push_devices (hotel_id);
create index on push_devices (user_id);
alter table push_devices enable row level security;
revoke all on push_devices from public, anon, authenticated;

create table push_rules (
  hotel_id uuid not null references hotels(id) on delete cascade,
  event    text not null check (event in ('booking', 'approval', 'housekeeping', 'maintenance')),
  roles    text[] not null,
  primary key (hotel_id, event)
);
alter table push_rules enable row level security;
revoke all on push_rules from public, anon, authenticated;

create table push_queue (
  id         bigserial primary key,
  hotel_id   uuid not null references hotels(id) on delete cascade,
  event      text not null,
  title      text not null,
  body       text,
  go         text,                       -- the page to open when the notification is tapped
  skip_user  uuid,                       -- the person who did it does not need telling
  only_user  uuid,                       -- a test notice goes to one person's devices only
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  sent_at    timestamptz,
  tries      int not null default 0
);
create index on push_queue (created_at) where sent_at is null;
alter table push_queue enable row level security;
revoke all on push_queue from public, anon, authenticated;

create table push_settings (id int primary key check (id = 1), token_hash text not null);
alter table push_settings enable row level security;
revoke all on push_settings from public, anon, authenticated;

-- Who gets each kind of notice until the hotel chooses otherwise.
create function push_default_roles(p_event text) returns text[] language sql immutable as $$
  select case p_event
    when 'booking'      then array['owner', 'manager', 'front_desk']
    when 'approval'     then array['owner', 'manager']
    when 'housekeeping' then array['housekeeping', 'manager']
    when 'maintenance'  then array['owner', 'manager']
    else array[]::text[] end
$$;

-- ───────── staff side ─────────
create function push_device_save(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not allowed'; end if;
  if not exists (select 1 from hotel_members where user_id = me) then raise exception 'not allowed'; end if;
  delete from push_devices where endpoint = p_endpoint and user_id <> me;
  insert into push_devices (hotel_id, user_id, endpoint, p256dh, auth)
  select m.hotel_id, me, p_endpoint, p_p256dh, p_auth from hotel_members m where m.user_id = me
  on conflict (hotel_id, endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth, user_id = excluded.user_id;
end $$;

create function push_device_remove(p_endpoint text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not allowed'; end if;
  delete from push_devices where endpoint = p_endpoint and user_id = auth.uid();
end $$;

-- Is this device already on the list for the signed-in person?
create function push_device_known(p_endpoint text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from push_devices where endpoint = p_endpoint and user_id = auth.uid())
$$;

create function push_rules_get() returns jsonb
language plpgsql security definer set search_path = public as $$
declare h uuid; ev text; out jsonb := '{}'::jsonb; r text[];
begin
  select hotel_id into h from hotel_members where user_id = auth.uid() and role in ('owner', 'manager') order by hotel_id limit 1;
  if h is null then raise exception 'not allowed'; end if;
  foreach ev in array array['booking', 'approval', 'housekeeping', 'maintenance'] loop
    select roles into r from push_rules where hotel_id = h and event = ev;
    out := out || jsonb_build_object(ev, to_jsonb(coalesce(r, push_default_roles(ev))));
  end loop;
  return out;
end $$;

create function push_rules_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare h uuid; ev text; r text[];
begin
  select hotel_id into h from hotel_members where user_id = auth.uid() and role in ('owner', 'manager') order by hotel_id limit 1;
  if h is null then raise exception 'not allowed'; end if;
  foreach ev in array array['booking', 'approval', 'housekeeping', 'maintenance'] loop
    if p ? ev then
      select coalesce(array_agg(distinct x), array[]::text[]) into r from jsonb_array_elements_text(p -> ev) x;
      if exists (select 1 from unnest(r) z where z not in ('owner', 'manager', 'front_desk', 'housekeeping', 'accountant')) then raise exception 'unknown job'; end if;
      insert into push_rules (hotel_id, event, roles) values (h, ev, r)
      on conflict (hotel_id, event) do update set roles = excluded.roles;
    end if;
  end loop;
  return push_rules_get();
end $$;

-- "Send me a test": a notice for the signed-in person's own devices only.
create function push_test() returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not allowed'; end if;
  if not exists (select 1 from push_devices where user_id = me) then raise exception 'Turn notifications on for this device first.'; end if;
  insert into push_queue (hotel_id, event, title, body, go, only_user)
  select distinct on (hotel_id) hotel_id, 'test', 'Test notification', 'Notifications are working on this device.', '', me from push_devices where user_id = me;
end $$;

revoke all on function push_device_save(text, text, text), push_device_remove(text), push_device_known(text),
  push_rules_get(), push_rules_save(jsonb), push_test() from public, anon;
grant execute on function push_device_save(text, text, text), push_device_remove(text), push_device_known(text),
  push_rules_get(), push_rules_save(jsonb), push_test() to authenticated;

-- ───────── things that become notifications ─────────
-- Never lets a notification problem stop the real work: any failure here is swallowed.
create function push_enqueue(p_hotel uuid, p_event text, p_title text, p_body text, p_go text, p_skip uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from push_devices where hotel_id = p_hotel) then return; end if;
  insert into push_queue (hotel_id, event, title, body, go, skip_user) values (p_hotel, p_event, left(p_title, 80), left(p_body, 160), p_go, p_skip);
exception when others then null;
end $$;
revoke all on function push_enqueue(uuid, text, text, text, text, uuid) from public, anon, authenticated;

create function push_t_request() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform push_enqueue(new.hotel_id, 'booking', 'New booking request',
    concat_ws(' · ', new.name, to_char(new.check_in, 'DD Mon') || ' to ' || to_char(new.check_out, 'DD Mon')), 'bookreq', null);
  return new;
exception when others then return new; -- a notification problem never stops the booking, task or ticket itself
end $$;
create trigger push_booking_request after insert on booking_requests for each row execute function push_t_request();

create function push_t_website() returns trigger language plpgsql security definer set search_path = public as $$
declare g text;
begin
  if new.source = 'website' then
    select name into g from guests where id = new.guest_id;
    perform push_enqueue(new.hotel_id, 'booking', 'New website booking',
      concat_ws(' · ', g, to_char(new.check_in, 'DD Mon') || ' to ' || to_char(new.check_out, 'DD Mon'), new.external_ref), 'reservations', null);
  end if;
  return new;
exception when others then return new; -- a notification problem never stops the booking, task or ticket itself
end $$;
create trigger push_website_booking after insert on reservations for each row execute function push_t_website();

create function push_t_approval() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform push_enqueue(new.hotel_id, 'approval', 'Approval needed', new.summary, 'approvals', new.requested_by);
  return new;
exception when others then return new; -- a notification problem never stops the booking, task or ticket itself
end $$;
create trigger push_approval after insert on approval_requests for each row execute function push_t_approval();

create function push_t_clean() returns trigger language plpgsql security definer set search_path = public as $$
declare n text;
begin
  select number into n from rooms where id = new.room_id and hotel_id = new.hotel_id;
  perform push_enqueue(new.hotel_id, 'housekeeping', 'Room to clean', concat_ws(' · ', 'Room ' || n, new.note), 'housekeeping', auth.uid());
  return new;
exception when others then return new; -- a notification problem never stops the booking, task or ticket itself
end $$;
create trigger push_cleaning after insert on housekeeping_tasks for each row execute function push_t_clean();

create function push_t_ticket() returns trigger language plpgsql security definer set search_path = public as $$
declare n text;
begin
  if new.room_id is not null then select 'Room ' || number into n from rooms where id = new.room_id and hotel_id = new.hotel_id; end if;
  perform push_enqueue(new.hotel_id, 'maintenance', case when new.priority = 'urgent' then 'Urgent maintenance' else 'New maintenance ticket' end,
    concat_ws(' · ', new.title, coalesce(n, new.place)), 'maintenance', new.created_by);
  return new;
exception when others then return new; -- a notification problem never stops the booking, task or ticket itself
end $$;
create trigger push_ticket after insert on maintenance_tickets for each row execute function push_t_ticket();

-- ───────── the Worker's job ─────────
-- The secret the job uses. Run once in the SQL editor: select push_new_job_token();  Copy what it shows into Cloudflare as PUSH_JOB_TOKEN.
-- Running it again makes a new token and the old one stops working.
create function push_new_job_token() returns text language plpgsql security definer set search_path = public as $$
declare tok text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  insert into push_settings (id, token_hash) values (1, encode(sha256(convert_to(tok, 'UTF8')), 'hex'))
  on conflict (id) do update set token_hash = excluded.token_hash;
  return tok;
end $$;
revoke all on function push_new_job_token() from public, anon, authenticated;

create function push_token_ok(p_token text) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex') from push_settings where id = 1), false)
$$;
revoke all on function push_token_ok(text) from public, anon, authenticated;

-- Takes the notices that are waiting (nothing older than an hour is worth sending) with the devices each should reach.
create function push_job_claim(p_token text, p_limit int default 20) returns jsonb
language plpgsql security definer set search_path = public as $$
declare q push_queue; out jsonb := '[]'::jsonb; devs jsonb;
begin
  if not push_token_ok(p_token) then raise exception 'not allowed'; end if;
  delete from push_queue where created_at < now() - interval '3 days';
  update push_queue set sent_at = now() where sent_at is null and created_at < now() - interval '1 hour';
  for q in
    select * from push_queue
     where sent_at is null and tries < 3 and (claimed_at is null or claimed_at < now() - interval '5 minutes')
     order by id limit greatest(1, least(coalesce(p_limit, 20), 50)) for update skip locked
  loop
    select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'endpoint', d.endpoint, 'p256dh', d.p256dh, 'auth', d.auth)), '[]'::jsonb) into devs
      from push_devices d join hotel_members m on m.hotel_id = d.hotel_id and m.user_id = d.user_id
     where d.hotel_id = q.hotel_id and d.user_id is distinct from q.skip_user
       and (q.only_user is null or d.user_id = q.only_user)
       and (q.only_user is not null or m.role = any (coalesce((select r.roles from push_rules r where r.hotel_id = q.hotel_id and r.event = q.event), push_default_roles(q.event))));
    if jsonb_array_length(devs) = 0 then
      update push_queue set sent_at = now() where id = q.id;
    else
      update push_queue set claimed_at = now(), tries = tries + 1 where id = q.id;
      out := out || jsonb_build_object('id', q.id, 'title', q.title, 'body', q.body, 'go', q.go, 'devices', devs);
    end if;
  end loop;
  return out;
end $$;

-- The job reports back: these notices are finished, and these devices no longer exist (the phone said so).
create function push_job_done(p_token text, p_ids bigint[], p_dead uuid[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not push_token_ok(p_token) then raise exception 'not allowed'; end if;
  update push_queue set sent_at = now() where id = any (coalesce(p_ids, array[]::bigint[]));
  delete from push_devices where id = any (coalesce(p_dead, array[]::uuid[]));
end $$;

revoke all on function push_job_claim(text, int), push_job_done(text, bigint[], uuid[]) from public, authenticated;
grant execute on function push_job_claim(text, int), push_job_done(text, bigint[], uuid[]) to anon;
