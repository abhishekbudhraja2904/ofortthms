-- 0050: when the platform owner adds a hotel for an email that already has a login, use that login (if it is not already a hotel's owner or staff).
create or replace function admin_find_login(p_email text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare u uuid; h text;
begin
  if not is_platform_admin() then raise exception 'not allowed: platform owner only'; end if;
  select id into u from auth.users where lower(email) = lower(trim(coalesce(p_email, ''))) limit 1;
  if u is null then return null; end if;
  select t.name into h from hotel_members m join hotels t on t.id = m.hotel_id where m.user_id = u limit 1;
  return jsonb_build_object('id', u, 'hotel', h);
end $$;
revoke all on function admin_find_login(text) from public, anon;
grant execute on function admin_find_login(text) to authenticated;
