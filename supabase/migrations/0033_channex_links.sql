-- Channex (online booking sites): which Channex property, room types and rate plans belong to each hotel.
-- Only the platform owner can read the hotel data for the connection or save the links; a hotel cannot point itself at someone else's Channex property.

alter table hotels     add column if not exists channex_property_id    text;
alter table room_types add column if not exists channex_room_type_id   text;
alter table room_types add column if not exists channex_rate_plan_id   text;
create unique index if not exists hotels_channex_property_uq    on hotels (channex_property_id)   where channex_property_id   is not null;
create unique index if not exists room_types_channex_room_uq    on room_types (channex_room_type_id) where channex_room_type_id is not null;
create unique index if not exists room_types_channex_rate_uq    on room_types (channex_rate_plan_id) where channex_rate_plan_id is not null;

-- Nobody but the platform owner may change these links (even a hotel owner editing their own hotel).
create function channex_links_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'hotels' then
    if tg_op = 'INSERT' then
      if new.channex_property_id is not null and not is_platform_admin() then raise exception 'not allowed: Channex links are set by the platform owner'; end if;
    elsif new.channex_property_id is distinct from old.channex_property_id and not is_platform_admin() then
      raise exception 'not allowed: Channex links are set by the platform owner';
    end if;
  else
    if tg_op = 'INSERT' then
      if (new.channex_room_type_id is not null or new.channex_rate_plan_id is not null) and not is_platform_admin() then raise exception 'not allowed: Channex links are set by the platform owner'; end if;
    elsif (new.channex_room_type_id is distinct from old.channex_room_type_id or new.channex_rate_plan_id is distinct from old.channex_rate_plan_id) and not is_platform_admin() then
      raise exception 'not allowed: Channex links are set by the platform owner';
    end if;
  end if;
  return new;
end $$;
create trigger hotels_channex_guard     before insert or update on hotels     for each row execute function channex_links_guard();
create trigger room_types_channex_guard before insert or update on room_types for each row execute function channex_links_guard();

-- What the server piece needs to create the hotel at Channex: name, time zone, and each room type with its room count.
create function channex_hotel_data(p_hotel uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare h hotels%rowtype;
begin
  if not is_platform_admin() then raise exception 'not allowed: platform owner only'; end if;
  select * into h from hotels where id = p_hotel;
  if not found then raise exception 'hotel not found'; end if;
  return jsonb_build_object(
    'hotel_id', h.id, 'name', h.name, 'timezone', h.timezone, 'property_id', h.channex_property_id,
    'room_types', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'name', t.name, 'base_rate', t.base_rate,
        'count', (select count(*) from rooms r where r.room_type_id = t.id),
        'channex_room_type_id', t.channex_room_type_id, 'channex_rate_plan_id', t.channex_rate_plan_id) order by t.sort, t.name)
      from room_types t where t.hotel_id = h.id), '[]'::jsonb));
end $$;

-- Saves whatever the server piece managed to create. Safe to call with part of the result: already-saved links are never overwritten with nothing.
create function channex_link(p_hotel uuid, p_property text, p_types jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare x jsonb;
begin
  if not is_platform_admin() then raise exception 'not allowed: platform owner only'; end if;
  if not exists (select 1 from hotels where id = p_hotel) then raise exception 'hotel not found'; end if;
  if p_property is not null and length(trim(p_property)) > 0 then
    update hotels set channex_property_id = trim(p_property) where id = p_hotel;
  end if;
  for x in select * from jsonb_array_elements(coalesce(p_types, '[]'::jsonb)) loop
    update room_types
       set channex_room_type_id = coalesce(nullif(x ->> 'channex_room_type_id', ''), channex_room_type_id),
           channex_rate_plan_id = coalesce(nullif(x ->> 'channex_rate_plan_id', ''), channex_rate_plan_id)
     where id = (x ->> 'id')::uuid and hotel_id = p_hotel;
  end loop;
  insert into audit_log (hotel_id, actor, action, entity, details) values (p_hotel, auth.uid(), 'channex_linked', 'hotels', jsonb_build_object('property', p_property));
end $$;

revoke all on function channex_hotel_data(uuid), channex_link(uuid, text, jsonb) from public;
grant execute on function channex_hotel_data(uuid), channex_link(uuid, text, jsonb) to authenticated;
