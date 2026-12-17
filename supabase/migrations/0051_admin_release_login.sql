-- 0051: the platform owner can take a login out of its hotel's staff entirely (so the email is free again, for example to own another hotel).
-- The login itself stays; only its place in the hotel goes. Cleaning tasks given to that person become unassigned.
create or replace function admin_release_login(p_user uuid) returns text
language plpgsql security definer set search_path = public as $$
declare m record;
begin
  if not is_platform_admin() then raise exception 'not allowed: platform owner only'; end if;
  select hm.hotel_id, hm.role, t.name into m from hotel_members hm join hotels t on t.id = hm.hotel_id where hm.user_id = p_user limit 1;
  if not found then raise exception 'That login is not on any hotel''s staff'; end if;
  update housekeeping_tasks set assigned_to = null where hotel_id = m.hotel_id and assigned_to = p_user and status in ('todo', 'in_progress');
  delete from hotel_members where user_id = p_user;
  insert into audit_log (hotel_id, actor, action, entity, details)
  values (m.hotel_id, auth.uid(), 'staff_removed_by_admin', 'hotel_members', jsonb_build_object('user', p_user, 'role', m.role));
  return m.name;
end $$;
revoke all on function admin_release_login(uuid) from public, anon;
grant execute on function admin_release_login(uuid) to authenticated;
