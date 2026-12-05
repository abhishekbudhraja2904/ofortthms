-- 0027: features per hotel (restaurant, banquet, ...), switched on by the platform owner.
-- Plans are sold as bundles outside the system; here the platform owner types a plan name and ticks features.
-- Existing hotels start with no extra features. Nothing else changes.

alter table licences add column if not exists features text[] not null default '{}';
alter table licences drop constraint if exists licences_features_known;
alter table licences add constraint licences_features_known check (features <@ array['restaurant','banquet']::text[]);

-- Does this hotel have the feature? Used by the app and, later, by the restaurant and banquet functions to refuse writes.
create or replace function hotel_has(p_hotel uuid, p_feature text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select p_feature = any (l.features) from licences l where l.hotel_id = p_hotel order by l.created_at desc limit 1), false)
$$;
revoke all on function hotel_has(uuid, text) from public;
grant execute on function hotel_has(uuid, text) to authenticated;

-- The signed-in person's hotel: plan name and features. Any staff member may read it.
create or replace function my_features() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare h uuid; l licences;
begin
  select hotel_id into h from hotel_members where user_id = auth.uid() and active limit 1;
  if h is null then return null; end if;
  select * into l from licences where hotel_id = h order by created_at desc limit 1;
  return jsonb_build_object('plan_code', l.plan_code, 'features', to_jsonb(coalesce(l.features, '{}'::text[])));
end $$;
revoke all on function my_features() from public;
grant execute on function my_features() to authenticated;

-- Platform owner only: set the plan name and the features of a hotel.
create or replace function admin_set_features(p_hotel uuid, p_plan text, p_features text[]) returns void
language plpgsql security definer set search_path = public as $$
declare l licences;
begin
  if not is_platform_admin() then raise exception 'not allowed: platform owner only'; end if;
  if exists (select 1 from unnest(coalesce(p_features, '{}')) f where f <> all (array['restaurant','banquet'])) then
    raise exception 'unknown feature';
  end if;
  select * into l from licences where hotel_id = p_hotel order by created_at desc limit 1;
  if l.id is null then
    insert into licences (hotel_id, plan_code, status, features)
    values (p_hotel, coalesce(nullif(trim(p_plan), ''), 'standard'), 'active', coalesce(p_features, '{}'));
  else
    update licences set plan_code = coalesce(nullif(trim(p_plan), ''), plan_code), features = coalesce(p_features, '{}') where id = l.id;
  end if;
end $$;
revoke all on function admin_set_features(uuid, text, text[]) from public;
grant execute on function admin_set_features(uuid, text, text[]) to authenticated;

-- The platform list gains a features column (same as 0015 otherwise).
drop function admin_list_hotels();
create function admin_list_hotels() returns table (
  hotel_id uuid, name text, city text, owner_user_id uuid, owner_name text, owner_email text, rooms bigint,
  plan_code text, monthly numeric, valid_until date, warn_days int, grace_days int, status text, message text,
  state text, days_left int, features text[])
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_platform_admin() then raise exception 'not allowed: platform owner only'; end if;
  return query
    select h.id, h.name, h.city,
           (select m.user_id from hotel_members m where m.hotel_id = h.id and m.role = 'owner' and m.active order by m.created_at limit 1),
           (select m.display_name from hotel_members m where m.hotel_id = h.id and m.role = 'owner' and m.active order by m.created_at limit 1),
           (select m.email from hotel_members m where m.hotel_id = h.id and m.role = 'owner' and m.active order by m.created_at limit 1),
           (select count(*) from rooms r where r.hotel_id = h.id),
           l.plan_code, nullif(l.price ->> 'monthly', '')::numeric, l.valid_until, l.warn_days, l.grace_days, l.status, l.message,
           subscription_info(h.id) ->> 'state', (subscription_info(h.id) ->> 'days_left')::int,
           coalesce(l.features, '{}'::text[])
    from hotels h
    left join lateral (select * from licences x where x.hotel_id = h.id order by x.created_at desc limit 1) l on true
    order by h.name;
end $$;
revoke all on function admin_list_hotels() from public;
grant execute on function admin_list_hotels() to authenticated;
