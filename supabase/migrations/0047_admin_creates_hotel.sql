-- 0047: the platform owner creates the hotel (name, city, phone, GSTIN) when adding the owner's login, so the hotel is in the list
-- at once. At first login the owner only chooses floors and rooms (complete_hotel_setup). create_hotel_from_setup stays for the old path.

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
  insert into hotel_members (hotel_id, user_id, display_name, role, email) values (h, p_owner, coalesce(nullif(trim(p->>'owner_name'), ''), who), 'owner', mail);
  insert into audit_log (hotel_id, actor, action, entity, entity_id, details)
  values (h, auth.uid(), 'hotel_created_by_admin', 'hotels', h, jsonb_build_object('owner', p_owner));
  return h;
end $$;

-- The owner's first login: rooms (and the usual defaults) for the hotel the platform owner already made.
create or replace function complete_hotel_setup(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); h uuid; x jsonb; tid uuid; gid uuid; aid uuid; a text; fl int; i int := 0;
begin
  if u is null then raise exception 'not signed in'; end if;
  select m.hotel_id into h from hotel_members m join hotels t on t.id = m.hotel_id
   where m.user_id = u and m.role = 'owner' and m.active and not t.setup_done limit 1;
  if h is null then raise exception 'there is no hotel waiting to be set up'; end if;
  if jsonb_array_length(coalesce(p->'types', '[]')) = 0 then raise exception 'add at least one room type'; end if;
  if jsonb_array_length(coalesce(p->'rooms', '[]')) = 0 then raise exception 'add at least one room'; end if;

  update hotels set invoice_prefix = coalesce(nullif(trim(p->>'invoice_prefix'), ''), invoice_prefix), setup_done = true where id = h;
  if p ? 'tax' then
    update hotels set tax_rules = jsonb_build_object(
      'room_slab', jsonb_build_object('threshold_per_night', (p->'tax'->>'thr')::numeric,
                                      'rate_up_to', (p->'tax'->>'low')::numeric, 'rate_above', (p->'tax'->>'high')::numeric),
      'other_services', (p->'tax'->>'other')::numeric) where id = h;
  end if;
  if nullif(trim(p->>'owner_name'), '') is not null then
    update hotel_members set display_name = trim(p->>'owner_name') where hotel_id = h and user_id = u;
  end if;

  for x in select * from jsonb_array_elements(p->'types') loop
    i := i + 1;
    insert into room_types (hotel_id, name, base_rate, sort) values (h, x->>'name', (x->>'rate')::numeric, i);
  end loop;
  for x in select * from jsonb_array_elements(p->'rooms') loop
    select id into tid from room_types where hotel_id = h and name = x->>'type';
    if tid is null then raise exception 'room % uses unknown type %', x->>'number', x->>'type'; end if;
    insert into rooms (hotel_id, room_type_id, number, floor) values (h, tid, x->>'number', (x->>'floor')::int);
  end loop;
  for a in select jsonb_array_elements_text(coalesce(p->'areas', '[]')) loop
    insert into lock_areas (hotel_id, name) values (h, a);
  end loop;
  for a in select jsonb_array_elements_text(coalesce(p->'guest_areas', '[]')) loop
    select id into aid from lock_areas where hotel_id = h and name = a;
    if aid is null then raise exception 'guest area % is not a lock area', a; end if;
    insert into guest_area_access (hotel_id, area_id) values (h, aid);
  end loop;
  for x in select * from jsonb_array_elements(coalesce(p->'groups', '[]')) loop
    insert into card_groups (hotel_id, name) values (h, x->>'name') returning id into gid;
    for fl in select (jsonb_array_elements_text(coalesce(x->'floors', '[]')))::int loop
      insert into card_group_access (hotel_id, group_id, floor) values (h, gid, fl);
    end loop;
    for a in select jsonb_array_elements_text(coalesce(x->'areas', '[]')) loop
      select id into aid from lock_areas where hotel_id = h and name = a;
      if aid is null then raise exception 'group % uses unknown area %', x->>'name', a; end if;
      insert into card_group_access (hotel_id, group_id, area_id) values (h, gid, aid);
    end loop;
  end loop;
  insert into audit_log (hotel_id, actor, action, entity, entity_id, details)
  values (h, u, 'setup', 'hotels', h, jsonb_build_object('rooms', jsonb_array_length(p->'rooms'), 'quick', true));
  return h;
end $$;

revoke all on function admin_create_hotel(uuid, jsonb), complete_hotel_setup(jsonb) from public, anon;
grant execute on function admin_create_hotel(uuid, jsonb), complete_hotel_setup(jsonb) to authenticated;
