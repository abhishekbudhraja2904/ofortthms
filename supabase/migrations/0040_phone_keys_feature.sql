-- 0040: "Phone keys" becomes a feature the platform owner switches on per hotel, separate from the RFID card system.
-- A hotel without it sees nothing about phone keys. Existing hotels are unchanged (they start with it off).

alter table licences drop constraint if exists licences_features_known;
alter table licences add constraint licences_features_known check (features <@ array['restaurant','banquet','phone_keys']::text[]);

create or replace function admin_set_features(p_hotel uuid, p_plan text, p_features text[]) returns void
language plpgsql security definer set search_path = public as $$
declare l licences;
begin
  if not is_platform_admin() then raise exception 'not allowed: platform owner only'; end if;
  if exists (select 1 from unnest(coalesce(p_features, '{}')) f where f <> all (array['restaurant','banquet','phone_keys'])) then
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
