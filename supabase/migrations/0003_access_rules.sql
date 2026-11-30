-- OFORTT HMS · Stage 1.1 · who can see and change what (row level security)
-- Roles: owner, manager, front_desk, housekeeping, accountant.
-- A row is visible only to members of its hotel, and only to the roles listed below.

do $$
declare r record;
begin
  for r in select * from (values
    -- table                read roles                                                  write ops  write roles
    ('room_types',         '{owner,manager,front_desk,housekeeping,accountant}',        'iud',     '{owner,manager}'),
    ('rooms',              '{owner,manager,front_desk,housekeeping,accountant}',        'iud',     '{owner,manager}'),
    ('lock_areas',         '{owner,manager,front_desk}',                                'iud',     '{owner,manager}'),
    ('card_groups',        '{owner,manager,front_desk}',                                'iud',     '{owner,manager}'),
    ('card_group_access',  '{owner,manager,front_desk}',                                'iud',     '{owner,manager}'),
    ('guest_area_access',  '{owner,manager,front_desk}',                                'iud',     '{owner,manager}'),
    ('guests',             '{owner,manager,front_desk,accountant}',                     'iu',      '{owner,manager,front_desk}'),
    -- housekeeping can see bookings and stays (no personal details) so the board shows who is arriving
    ('reservations',       '{owner,manager,front_desk,accountant,housekeeping}',        'iu',      '{owner,manager,front_desk}'),
    ('stays',              '{owner,manager,front_desk,accountant,housekeeping}',        'iu',      '{owner,manager,front_desk}'),
    ('folios',             '{owner,manager,front_desk,accountant}',                     'iu',      '{owner,manager,front_desk}'),
    ('folio_charges',      '{owner,manager,front_desk,accountant}',                     'iu',      '{owner,manager,front_desk}'),
    ('payments',           '{owner,manager,front_desk,accountant}',                     'i',       '{owner,manager,front_desk}'),
    ('invoices',           '{owner,manager,front_desk,accountant}',                     'i',       '{owner,manager,front_desk}'),
    ('key_cards',          '{owner,manager,front_desk}',                                'iu',      '{owner,manager,front_desk}'),
    ('housekeeping_tasks', '{owner,manager,front_desk,housekeeping}',                   'iu',      '{owner,manager,front_desk}'),
    ('day_closes',         '{owner,manager,front_desk,accountant}',                     'i',       '{owner,manager,front_desk}'),
    ('audit_log',          '{owner,manager}',                                           '',        '{}')
  ) as v(tbl, read_roles, ops, write_roles) loop
    execute format('alter table %I enable row level security', r.tbl);
    execute format('create policy %I on %I for select using (app_role(hotel_id) = any (%L::text[]))',
                   r.tbl || '_read', r.tbl, r.read_roles);
    if position('i' in r.ops) > 0 then
      execute format('create policy %I on %I for insert with check (app_role(hotel_id) = any (%L::text[]))',
                     r.tbl || '_ins', r.tbl, r.write_roles);
    end if;
    if position('u' in r.ops) > 0 then
      execute format('create policy %I on %I for update using (app_role(hotel_id) = any (%L::text[])) with check (app_role(hotel_id) = any (%L::text[]))',
                     r.tbl || '_upd', r.tbl, r.write_roles, r.write_roles);
    end if;
    if position('d' in r.ops) > 0 then
      execute format('create policy %I on %I for delete using (app_role(hotel_id) = any (%L::text[]))',
                     r.tbl || '_del', r.tbl, r.write_roles);
    end if;
  end loop;
end $$;

-- The front desk can also mark a room out of order or back in service.
create policy rooms_front_desk_upd on rooms for update
  using (app_role(hotel_id) = 'front_desk') with check (app_role(hotel_id) = 'front_desk');

-- Hotels are created only through create_hotel_from_setup(); only the owner edits settings.
alter table hotels enable row level security;
create policy hotels_read on hotels for select using (app_role(id) is not null);
create policy hotels_owner_upd on hotels for update using (app_role(id) = 'owner') with check (app_role(id) = 'owner');

alter table hotel_members enable row level security;
create policy members_read  on hotel_members for select using (app_role(hotel_id) is not null);
create policy members_owner on hotel_members for all
  using (app_role(hotel_id) = 'owner') with check (app_role(hotel_id) = 'owner');

-- Invoice counters are touched only by next_invoice_number().
alter table invoice_series enable row level security;

-- Licences: hotel owners and managers can read theirs; only OFORT's support staff change them.
alter table platform_admins enable row level security;
alter table licences enable row level security;
create policy licences_read on licences for select using (app_role(hotel_id) in ('owner','manager'));
create policy licences_support on licences for all
  using (is_platform_admin()) with check (is_platform_admin());

-- Table rights for signed-in users (rows are still limited by the policies above).
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
revoke update, delete, truncate on audit_log, payments, invoices from authenticated;
revoke all on invoice_series, platform_admins from authenticated;
grant select on room_board to authenticated;
grant execute on function create_hotel_from_setup(jsonb), post_room_charges(uuid),
  issue_invoice(uuid, text, text), hk_start(uuid), hk_finish(uuid) to authenticated;
