-- 0048: a hotel the platform owner adds starts as HLS (lock software only). When the HMS is switched on later (the HLS tick is removed),
-- the owner fills in the HMS details (room prices, GST, invoice details) in pop-ups, one step at a time.
-- Hotels that already exist, and hotels made by the old first-login wizard, are marked as having all of them done.

alter table hotels add column if not exists hms_steps text[] not null default '{}';
alter table hotels drop constraint if exists hotels_hms_steps_known;
alter table hotels add constraint hotels_hms_steps_known check (hms_steps <@ array['rates','tax','invoice']::text[]);
update hotels set hms_steps = array['rates','tax','invoice'];

-- The old wizard asks for all of it, so a hotel it makes starts complete. A hotel the platform owner makes (setup_done false) starts empty.
create or replace function hotels_set_hms_steps() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.setup_done then new.hms_steps := array['rates','tax','invoice']; end if;
  return new;
end $$;
drop trigger if exists hotels_hms_steps_ins on hotels;
create trigger hotels_hms_steps_ins before insert on hotels for each row execute function hotels_set_hms_steps();

-- admin_create_hotel: the hotel starts with the HLS tick.
create or replace function admin_create_hotel(p_owner uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare h uuid; nm text := trim(coalesce(p->>'name', '')); g text := nullif(upper(trim(coalesce(p->>'gstin', ''))), '');
        who text; mail text;
begin
  if not is_platform_admin() then raise exception 'not allowed: platform owner only'; end if;
  if nm = '' then raise exception 'hotel name is required'; end if;
  if g is not null and g !~ '^[0-9A-Z]{15}$' then raise exception 'a GSTIN has 15 letters and digits'; end if;
  select email, coalesce(nullif(trim(raw_user_meta_data ->> 'display_name'), ''), 'Owner') into mail, who from auth.users where id = p_owner;
  if not found then raise exception 'that login does not exist'; end if;
  if exists (select 1 from hotel_members where user_id = p_owner) then raise exception 'that login already belongs to a hotel'; end if;
  insert into hotels (name, city, phone, gstin, setup_done)
  values (nm, nullif(trim(coalesce(p->>'city', '')), ''), nullif(trim(coalesce(p->>'phone', '')), ''), g, false)
  returning id into h;
  insert into licences (hotel_id, plan_code, status, features) values (h, 'standard', 'active', array['hls']);
  insert into hotel_members (hotel_id, user_id, display_name, role, email) values (h, p_owner, coalesce(nullif(trim(p->>'owner_name'), ''), who), 'owner', mail);
  insert into audit_log (hotel_id, actor, action, entity, entity_id, details)
  values (h, auth.uid(), 'hotel_created_by_admin', 'hotels', h, jsonb_build_object('owner', p_owner, 'hls', true));
  return h;
end $$;

-- The owner fills in one HMS step. Returns the steps done so far.
--   rates:   { types: [{ id, rate }] }
--   tax:     { thr, low, high, other }
--   invoice: { gstin, address, phone, city, invoice_prefix }
create or replace function hms_details_save(p_step text, p jsonb) returns text[]
language plpgsql security definer set search_path = public as $$
declare h uuid; x jsonb; r numeric; g text; steps text[]; n int;
begin
  select m.hotel_id into h from hotel_members m where m.user_id = auth.uid() and m.role = 'owner' and m.active limit 1;
  if h is null then raise exception 'not allowed: owner only'; end if;
  if p_step not in ('rates', 'tax', 'invoice') then raise exception 'unknown step'; end if;
  if p_step = 'rates' then
    if jsonb_array_length(coalesce(p->'types', '[]')) = 0 then raise exception 'no room types to save'; end if;
    for x in select * from jsonb_array_elements(p->'types') loop
      r := (x->>'rate')::numeric;
      if r is null or r <= 0 then raise exception 'every room type needs a price above zero'; end if;
      update room_types set base_rate = r where id = (x->>'id')::uuid and hotel_id = h;
      get diagnostics n = row_count;
      if n = 0 then raise exception 'unknown room type'; end if;
    end loop;
  elsif p_step = 'tax' then
    if exists (select 1 from unnest(array['thr', 'low', 'high', 'other']) k where coalesce((p->>k)::numeric, -1) < 0) then
      raise exception 'tax values must be numbers, zero or more';
    end if;
    update hotels set tax_rules = jsonb_build_object(
      'room_slab', jsonb_build_object('threshold_per_night', (p->>'thr')::numeric, 'rate_up_to', (p->>'low')::numeric, 'rate_above', (p->>'high')::numeric),
      'other_services', (p->>'other')::numeric) where id = h;
  else
    g := nullif(upper(trim(coalesce(p->>'gstin', ''))), '');
    if g is not null and g !~ '^[0-9A-Z]{15}$' then raise exception 'a GSTIN has 15 letters and digits'; end if;
    update hotels set gstin = g,
      address = nullif(trim(coalesce(p->>'address', '')), ''),
      phone = nullif(trim(coalesce(p->>'phone', '')), ''),
      city = nullif(trim(coalesce(p->>'city', '')), ''),
      invoice_prefix = coalesce(nullif(trim(p->>'invoice_prefix'), ''), invoice_prefix) where id = h;
  end if;
  update hotels set hms_steps = (select array_agg(distinct s order by s) from unnest(hms_steps || p_step) s) where id = h returning hms_steps into steps;
  insert into audit_log (hotel_id, actor, action, entity, entity_id, details)
  values (h, auth.uid(), 'hms_details', 'hotels', h, jsonb_build_object('step', p_step));
  return steps;
end $$;

revoke all on function hotels_set_hms_steps(), admin_create_hotel(uuid, jsonb), hms_details_save(text, jsonb) from public, anon;
grant execute on function admin_create_hotel(uuid, jsonb), hms_details_save(text, jsonb) to authenticated;
