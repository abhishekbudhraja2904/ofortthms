-- Stage 1.16: a password set for someone else is temporary. The person must choose their own at the next sign-in.
-- The app reads the flag `must_change_password` from the login's user data and blocks the app until it is changed
-- (changing it clears the flag). This is a reminder for the person, not a security lock.

create or replace function admin_reset_password(p_user uuid, p_password text) returns void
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
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')), updated_at = now(),
    raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || '{"must_change_password": true}'::jsonb
  where id = p_user;
  -- sign them out everywhere (tables exist on Supabase; skipped where they do not)
  if to_regclass('auth.refresh_tokens') is not null then execute 'delete from auth.refresh_tokens where user_id = $1::text' using p_user; end if;
  if to_regclass('auth.sessions') is not null then execute 'delete from auth.sessions where user_id = $1' using p_user; end if;
  if h is not null then
    insert into audit_log (hotel_id, actor, action, entity, details) values (h, auth.uid(), 'password_reset', 'hotel_members', jsonb_build_object('user', p_user));
  end if;
end $$;

