-- Platform owner: delete a hotel completely (all its rooms, guests, bills, keys, staff logins' access to it).
-- It cannot be undone, so the caller must type the hotel's exact name, and a short record is kept of what was deleted.
create table hotel_deletions (
  id          uuid primary key default gen_random_uuid(),
  hotel_id    uuid not null,
  name        text not null,
  city        text,
  owner_email text,
  rooms       int  not null default 0,
  deleted_at  timestamptz not null default now(),
  deleted_by  uuid
);
alter table hotel_deletions enable row level security;   -- no policies: only the function below writes it


-- The audit trail stays tamper-proof: it still cannot be edited, and a row can only be deleted while its whole hotel is being deleted
-- by platform_delete_hotel (which sets a flag for the length of that one transaction).
drop trigger audit_log_no_update on audit_log;
create trigger audit_log_no_update before update on audit_log for each row execute function forbid_change();
create function audit_delete_guard() returns trigger language plpgsql as $$
begin
  if current_setting('app.deleting_hotel', true) = old.hotel_id::text then return old; end if;
  raise exception '% is append-only', tg_table_name;
end $$;
create trigger audit_log_no_delete before delete on audit_log for each row execute function audit_delete_guard();

create function platform_delete_hotel(p_hotel uuid, p_name text) returns void
language plpgsql security definer set search_path = public as $$
declare h record; owner_mail text; n int;
begin
  if not is_platform_admin() then raise exception 'not allowed: platform owner only'; end if;
  select * into h from hotels where id = p_hotel;
  if not found then raise exception 'That hotel does not exist.'; end if;
  if btrim(coalesce(p_name, '')) <> btrim(h.name) then raise exception 'The name you typed does not match this hotel. Nothing was deleted.'; end if;
  select count(*) into n from rooms where hotel_id = p_hotel;
  select u.email into owner_mail from hotel_members m join auth.users u on u.id = m.user_id where m.hotel_id = p_hotel and m.role = 'owner' order by m.created_at nulls last limit 1;
  insert into hotel_deletions (hotel_id, name, city, owner_email, rooms, deleted_by) values (h.id, h.name, h.city, owner_mail, n, auth.uid());
  perform set_config('app.deleting_hotel', p_hotel::text, true);   -- true = only for this transaction
  delete from hotels where id = p_hotel;
  perform set_config('app.deleting_hotel', '', true);
end $$;
revoke all on function platform_delete_hotel(uuid, text) from public, anon;
grant execute on function platform_delete_hotel(uuid, text) to authenticated;
