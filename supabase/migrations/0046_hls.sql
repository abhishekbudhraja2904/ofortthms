-- 0046: HLS (Hotel Lock Software). A hotel with the "hls" tick uses only the lock software: check-in and key cards, card desk and staff cards,
-- rooms setup, and the Service tab. Everything else (billing, reservations, reports ...) is the HMS. A hotel without the tick is a full HMS hotel,
-- exactly as before, so existing hotels do not change.
-- For an HLS hotel check-out is simple: no bill has to be settled first (the bill is closed with the stay, empty).

alter table licences drop constraint if exists licences_features_known;
alter table licences add constraint licences_features_known check (features <@ array['restaurant','banquet','phone_keys','hls']::text[]);

create or replace function admin_set_features(p_hotel uuid, p_plan text, p_features text[]) returns void
language plpgsql security definer set search_path = public as $$
declare l licences;
begin
  if not is_platform_admin() then raise exception 'not allowed: platform owner only'; end if;
  if exists (select 1 from unnest(coalesce(p_features, '{}')) f where f <> all (array['restaurant','banquet','phone_keys','hls'])) then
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

create or replace function stay_before_update() returns trigger
language plpgsql set search_path = public as $$
begin
  if old.status = 'in_house' and new.status = 'checked_out' then
    if hotel_has(new.hotel_id, 'hls') then
      -- lock software only: there is no billing to settle
      update folios set status = 'closed' where stay_id = new.id and status <> 'closed';
    elsif exists (select 1 from folios where stay_id = new.id and status <> 'closed') then
      raise exception 'settle and invoice the bill before check-out';
    end if;
    new.checked_out_at := coalesce(new.checked_out_at, now());
  end if;
  return new;
end $$;
