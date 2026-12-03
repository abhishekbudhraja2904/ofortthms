-- Stage 1.18: who may enter lock numbers, and removing staff.
--
-- Lock numbers are set by the hotel owner only. The owner may also allow managers to do it (a switch on the hotel).
-- Nobody else can set or change a lock number. This is enforced here in the database, not just on the screen.
--
-- An owner can also remove a person from the hotel altogether (their login stays in Supabase but has no hotel).

alter table hotels add column if not exists managers_set_locks boolean not null default false;

create function can_set_lock_numbers(h uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is null or is_platform_admin() or exists (
    select 1 from hotel_members m join hotels x on x.id = m.hotel_id
    where m.hotel_id = h and m.user_id = auth.uid() and m.active
      and (m.role = 'owner' or (m.role = 'manager' and x.managers_set_locks)))
$$;

create function rooms_lock_guard() returns trigger language plpgsql as $$
begin
  if (tg_op = 'INSERT' and new.lock_no is not null) or (tg_op = 'UPDATE' and new.lock_no is distinct from old.lock_no) then
    if not can_set_lock_numbers(new.hotel_id) then
      raise exception 'not allowed: only the owner can set lock numbers';
    end if;
  end if;
  return new;
end $$;
create trigger rooms_lock_guard before insert or update on rooms for each row execute function rooms_lock_guard();
grant execute on function can_set_lock_numbers(uuid) to authenticated;

-- Owner only. Removes the person from the hotel; cleaning tasks given to them become unassigned.
create function remove_hotel_member(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare h uuid := owner_hotel(); r text;
begin
  if h is null then raise exception 'not allowed: only the owner can remove staff'; end if;
  select role into r from hotel_members where hotel_id = h and user_id = p_user;
  if r is null then raise exception 'person not found'; end if;
  if p_user = auth.uid() then raise exception 'you cannot remove yourself'; end if;
  if r = 'owner' and (select count(*) from hotel_members where hotel_id = h and role = 'owner' and active and user_id <> p_user) = 0 then
    raise exception 'the hotel must keep at least one active owner';
  end if;
  update housekeeping_tasks set assigned_to = null where hotel_id = h and assigned_to = p_user and status in ('todo', 'in_progress');
  delete from hotel_members where hotel_id = h and user_id = p_user;
  insert into audit_log (hotel_id, actor, action, entity, details) values (h, auth.uid(), 'staff_removed', 'hotel_members', jsonb_build_object('user', p_user, 'role', r));
end $$;
revoke all on function remove_hotel_member(uuid) from public;
grant execute on function remove_hotel_member(uuid) to authenticated;
