-- The Service tab: what the OFORTT customer app gives a hotel (problem reports, lock care reminders, card stock, room notes,
-- referrals) kept per hotel so lock and software work as one ecosystem.
-- The hotel's own staff write the day to day record (data). The free AMC is switched on by OFORTT only (amc_live, amc_until):
-- authenticated users can read those two columns but cannot write them.
create table service_state (
  hotel_id   uuid primary key references hotels(id) on delete cascade,
  data       jsonb not null default '{}'::jsonb,
  amc_live   boolean not null default false,
  amc_until  date,
  updated_at timestamptz not null default now()
);
alter table service_state enable row level security;
create policy service_state_read on service_state for select using (app_role(hotel_id) = any ('{owner,manager,front_desk}'::text[]));
create policy service_state_ins on service_state for insert with check (app_role(hotel_id) = any ('{owner,manager,front_desk}'::text[]));
create policy service_state_upd on service_state for update using (app_role(hotel_id) = any ('{owner,manager,front_desk}'::text[]))
  with check (app_role(hotel_id) = any ('{owner,manager,front_desk}'::text[]));
revoke all on service_state from authenticated;
grant select on service_state to authenticated;
grant insert (hotel_id, data, updated_at) on service_state to authenticated;
grant update (data, updated_at) on service_state to authenticated;

-- Only the platform owner (OFORTT) switches a hotel's AMC on or off.
create function service_set_amc(p_hotel uuid, p_live boolean, p_until date) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_platform_admin() then raise exception 'Only the platform owner can do that.' using errcode = '42501'; end if;
  insert into service_state (hotel_id, amc_live, amc_until) values (p_hotel, p_live, p_until)
    on conflict (hotel_id) do update set amc_live = excluded.amc_live, amc_until = excluded.amc_until, updated_at = now();
end $$;
create or replace function service_get_amc(p_hotel uuid) returns table (amc_live boolean, amc_until date)
language plpgsql security definer set search_path = public as $$
begin
  if not is_platform_admin() then raise exception 'Only the platform owner can do that.' using errcode = '42501'; end if;
  return query select coalesce(s.amc_live,false), s.amc_until from (select 1) x left join service_state s on s.hotel_id = p_hotel;
end $$;
revoke all on function service_get_amc(uuid) from public, anon;
grant execute on function service_get_amc(uuid) to authenticated;
revoke all on function service_set_amc(uuid, boolean, date) from public, anon;
grant execute on function service_set_amc(uuid, boolean, date) to authenticated;
