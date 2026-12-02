-- OFORTT HMS · Stage 1.11 · housekeeping tasks can be given to a named staff member
-- assigned_to: who the task was given to (optional). started_by / done_by: who actually did it.
-- The assigned person is a member of this hotel (not an accountant). Only owner, manager and front desk can assign.
alter table housekeeping_tasks add column assigned_to uuid, add column started_by uuid;

create function hk_assign(p_task uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t housekeeping_tasks; r text;
begin
  select * into t from housekeeping_tasks where id = p_task;
  if not found then raise exception 'not allowed'; end if;
  r := app_role(t.hotel_id);
  if r is null or r not in ('owner', 'manager', 'front_desk') then raise exception 'not allowed: your role cannot assign cleaning'; end if;
  if t.status in ('done', 'cancelled') then raise exception 'this room is already cleaned'; end if;
  if p_user is not null and not exists (
       select 1 from hotel_members where hotel_id = t.hotel_id and user_id = p_user and role <> 'accountant') then
    raise exception 'that person cannot be given cleaning work';
  end if;
  update housekeeping_tasks set assigned_to = p_user where id = p_task;
end $$;

-- Same as before, and it also remembers who started the cleaning.
create or replace function hk_start(p_task uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t housekeeping_tasks;
begin
  select * into t from housekeeping_tasks where id = p_task;
  if not found or app_role(t.hotel_id) is null or app_role(t.hotel_id) = 'accountant' then
    raise exception 'not allowed'; end if;
  update housekeeping_tasks set status = 'in_progress', started_at = now(), started_by = auth.uid() where id = p_task and status = 'todo';
  update rooms set hk_status = 'in_progress' where id = t.room_id and hk_status = 'dirty';
end $$;

grant execute on function hk_assign(uuid, uuid) to authenticated;
