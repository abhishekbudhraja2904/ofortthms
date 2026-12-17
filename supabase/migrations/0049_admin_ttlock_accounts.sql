-- 0049: the platform owner can see which hotels run their own TTLock account, and switch one back to OFORT's shared account.
-- (A hotel with its own account cannot be given shared locks, so before this the only way out was the hotel's own owner pressing Disconnect.)

create or replace function admin_ttlock_accounts() returns table (hotel_id uuid, hotel text, username text, locks integer)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_platform_admin() then raise exception 'not allowed: platform owner only'; end if;
  return query
    select a.hotel_id, h.name, a.username, (select count(*)::int from hotel_ttlocks t where t.hotel_id = a.hotel_id)
    from hotel_ttlock_accounts a join hotels h on h.id = a.hotel_id order by h.name;
end $$;

-- The saved login goes, and so do the locks that came from it (and which room they were on). Phone keys already sent keep working until they end.
create or replace function admin_remove_ttlock_account(p_hotel uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_platform_admin() then raise exception 'not allowed: platform owner only'; end if;
  if not exists (select 1 from hotel_ttlock_accounts where hotel_id = p_hotel) then raise exception 'This hotel has no TTLock account of its own'; end if;
  delete from hotel_ttlocks where hotel_id = p_hotel and own_account;
  delete from hotel_ttlock_accounts where hotel_id = p_hotel;
  insert into audit_log (hotel_id, actor, action, entity, entity_id, details)
  values (p_hotel, auth.uid(), 'ttlock_account_removed_by_admin', 'hotels', p_hotel, '{}'::jsonb);
end $$;

revoke all on function admin_ttlock_accounts(), admin_remove_ttlock_account(uuid) from public, anon;
grant execute on function admin_ttlock_accounts(), admin_remove_ttlock_account(uuid) to authenticated;
