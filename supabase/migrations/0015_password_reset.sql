-- Stage 1.15: resetting a password for someone who forgot it.
--
-- A hotel owner can set a new password for anyone at their own hotel; the platform owner can do it for anyone.
-- The person is signed out everywhere and must sign in with the new password. Nobody can read a password back:
-- it is stored scrambled (bcrypt), the same way Supabase stores it for a normal sign-up.
-- The platform owner's hotel list also gains the owner's user id, so the owner's password can be reset from there.

create function admin_reset_password(p_user uuid, p_password text) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid;
begin
  if length(coalesce(p_password, '')) < 8 then raise exception 'the password must be at least 8 characters'; end if;
  select hotel_id into h from hotel_members where user_id = p_user limit 1;
  if not (
    is_platform_admin()
    or (h is not null and exists (select 1 from hotel_members me where me.hotel_id = h and me.user_id = auth.uid() and me.role = 'owner' and me.active))
  ) then raise exception 'not allowed: only the owner can reset a password'; end if;
  if not exists (select 1 from auth.users where id = p_user) then raise exception 'person not found'; end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')), updated_at = now() where id = p_user;
  -- sign them out everywhere (tables exist on Supabase; skipped where they do not)
  if to_regclass('auth.refresh_tokens') is not null then execute 'delete from auth.refresh_tokens where user_id = $1::text' using p_user; end if;
  if to_regclass('auth.sessions') is not null then execute 'delete from auth.sessions where user_id = $1' using p_user; end if;
  if h is not null then
    insert into audit_log (hotel_id, actor, action, entity, details) values (h, auth.uid(), 'password_reset', 'hotel_members', jsonb_build_object('user', p_user));
  end if;
end $$;

revoke all on function admin_reset_password(uuid, text) from public;
grant execute on function admin_reset_password(uuid, text) to authenticated;

drop function admin_list_hotels();
create function admin_list_hotels() returns table (
  hotel_id uuid, name text, city text, owner_user_id uuid, owner_name text, owner_email text, rooms bigint,
  plan_code text, monthly numeric, valid_until date, warn_days int, grace_days int, status text, message text,
  state text, days_left int)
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
           subscription_info(h.id) ->> 'state', (subscription_info(h.id) ->> 'days_left')::int
    from hotels h
    left join lateral (select * from licences x where x.hotel_id = h.id order by x.created_at desc limit 1) l on true
    order by h.name;
end $$;
revoke all on function admin_list_hotels() from public;
grant execute on function admin_list_hotels() to authenticated;
