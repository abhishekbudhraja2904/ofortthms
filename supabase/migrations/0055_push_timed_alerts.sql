-- 0055: two notices that are not caused by a single click but by the clock:
--   "dayclose": yesterday's day close was not done (only hotels that use day close), told once, after the morning hour.
--   "balance":  guests due out today (or already late) still owe money, told once a day, after the late-morning hour.
-- They are found by a sweep that the Worker's job starts at most every 10 minutes. Each is told once per day (push_sent).
-- The money shown is what is posted on the bill at that moment; room tariff is added to a bill when the bill is opened or the day is closed.

alter table push_rules drop constraint push_rules_event_check;
alter table push_rules add constraint push_rules_event_check check (event in ('booking', 'approval', 'housekeeping', 'maintenance', 'dayclose', 'balance'));
alter table push_settings add column last_sweep timestamptz;

create table push_sent (
  hotel_id uuid not null references hotels(id) on delete cascade,
  kind     text not null,
  key      text not null,
  at       timestamptz not null default now(),
  primary key (hotel_id, kind, key)
);
alter table push_sent enable row level security;
revoke all on push_sent from public, anon, authenticated;

create or replace function push_default_roles(p_event text) returns text[] language sql immutable as $$
  select case p_event
    when 'booking'      then array['owner', 'manager', 'front_desk']
    when 'approval'     then array['owner', 'manager']
    when 'housekeeping' then array['housekeeping', 'manager']
    when 'maintenance'  then array['owner', 'manager']
    when 'dayclose'     then array['owner', 'manager']
    when 'balance'      then array['owner', 'manager', 'front_desk']
    else array[]::text[] end
$$;

create or replace function push_rules_get() returns jsonb
language plpgsql security definer set search_path = public as $$
declare h uuid; ev text; out jsonb := '{}'::jsonb; r text[];
begin
  select hotel_id into h from hotel_members where user_id = auth.uid() and role in ('owner', 'manager') order by hotel_id limit 1;
  if h is null then raise exception 'not allowed'; end if;
  foreach ev in array array['booking', 'approval', 'housekeeping', 'maintenance', 'dayclose', 'balance'] loop
    select roles into r from push_rules where hotel_id = h and event = ev;
    out := out || jsonb_build_object(ev, to_jsonb(coalesce(r, push_default_roles(ev))));
  end loop;
  return out;
end $$;

create or replace function push_rules_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare h uuid; ev text; r text[];
begin
  select hotel_id into h from hotel_members where user_id = auth.uid() and role in ('owner', 'manager') order by hotel_id limit 1;
  if h is null then raise exception 'not allowed'; end if;
  foreach ev in array array['booking', 'approval', 'housekeeping', 'maintenance', 'dayclose', 'balance'] loop
    if p ? ev then
      select coalesce(array_agg(distinct x), array[]::text[]) into r from jsonb_array_elements_text(p -> ev) x;
      if exists (select 1 from unnest(r) z where z not in ('owner', 'manager', 'front_desk', 'housekeeping', 'accountant')) then raise exception 'unknown job'; end if;
      insert into push_rules (hotel_id, event, roles) values (h, ev, r)
      on conflict (hotel_id, event) do update set roles = excluded.roles;
    end if;
  end loop;
  return push_rules_get();
end $$;

-- The sweep. Hours are in the hotel's own time. Only hotels with a device turned on are looked at.
create function push_sweep(p_close_hour int default 10, p_balance_hour int default 11) returns void
language plpgsql security definer set search_path = public as $$
declare h record; local_now timestamp; today date; yday date; n int; owed numeric;
begin
  for h in select id, timezone from hotels where exists (select 1 from push_devices d where d.hotel_id = hotels.id) loop
    begin
      local_now := now() at time zone h.timezone; today := local_now::date; yday := today - 1;

      if extract(hour from local_now) >= p_close_hour
         and exists (select 1 from day_closes where hotel_id = h.id)
         and not exists (select 1 from day_closes where hotel_id = h.id and business_date = yday)
         and not exists (select 1 from push_sent where hotel_id = h.id and kind = 'dayclose' and key = yday::text) then
        insert into push_sent (hotel_id, kind, key) values (h.id, 'dayclose', yday::text);
        perform push_enqueue(h.id, 'dayclose', 'Day close not done', 'Yesterday (' || to_char(yday, 'DD Mon') || ') has not been closed.', 'dayclose', null);
      end if;

      if extract(hour from local_now) >= p_balance_hour
         and not exists (select 1 from push_sent where hotel_id = h.id and kind = 'balance' and key = today::text) then
        select count(*), coalesce(sum(f.balance), 0) into n, owed
          from stays s join folio_summary f on f.stay_id = s.id
         where s.hotel_id = h.id and s.status = 'in_house' and f.balance > 0 and (s.expected_out_at at time zone h.timezone)::date <= today;
        if n > 0 then
          insert into push_sent (hotel_id, kind, key) values (h.id, 'balance', today::text);
          perform push_enqueue(h.id, 'balance', 'Leaving today with money due',
            n || case when n = 1 then ' guest owes ' else ' guests owe ' end || '₹' || round(owed)::bigint, 'billing', null);
        end if;
      end if;
    exception when others then null;
    end;
  end loop;
  delete from push_sent where at < now() - interval '30 days';
end $$;
revoke all on function push_sweep(int, int) from public, anon, authenticated;

-- The job's claim also runs the sweep, at most every 10 minutes.
create or replace function push_job_claim(p_token text, p_limit int default 20) returns jsonb
language plpgsql security definer set search_path = public as $$
declare q push_queue; out jsonb := '[]'::jsonb; devs jsonb;
begin
  if not push_token_ok(p_token) then raise exception 'not allowed'; end if;
  begin
    if exists (select 1 from push_settings where id = 1 and (last_sweep is null or last_sweep < now() - interval '10 minutes')) then
      update push_settings set last_sweep = now() where id = 1;
      perform push_sweep();
    end if;
  exception when others then null;
  end;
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
