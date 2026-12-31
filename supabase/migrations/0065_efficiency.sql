-- 0065: database efficiency.
-- 1. An index for every foreign key that had none, so "all charges of this bill" style lookups stay fast as data grows.
-- 2. A primary key for card_group_access.
-- 3. One permission rule per action instead of two overlapping ones (the database checked both on every read).
--    Who may do what is unchanged: where the write rule covered "all" actions it is split into insert/update/delete,
--    and the read rule already covered every role the write rule allowed (licences and rooms are merged by hand below).

create index if not exists advances_group_id_hotel_id_fk on public.advances (group_id, hotel_id);
create index if not exists banquet_events_group_id_hotel_id_fk on public.banquet_events (group_id, hotel_id);
create index if not exists banquet_events_hall_id_hotel_id_fk on public.banquet_events (hall_id, hotel_id);
create index if not exists booking_groups_contact_guest_id_hotel_id_fk on public.booking_groups (contact_guest_id, hotel_id);
create index if not exists booking_requests_room_type_id_hotel_id_fk on public.booking_requests (room_type_id, hotel_id);
create index if not exists card_group_access_area_id_hotel_id_fk on public.card_group_access (area_id, hotel_id);
create index if not exists card_group_access_group_id_hotel_id_fk on public.card_group_access (group_id, hotel_id);
create index if not exists card_group_access_hotel_id_fk on public.card_group_access (hotel_id);
create index if not exists channex_booking_log_hotel_id_fk on public.channex_booking_log (hotel_id);
create index if not exists channex_bookings_reservation_id_fk on public.channex_bookings (reservation_id);
create index if not exists folio_charges_bill_to_hotel_id_fk on public.folio_charges (bill_to, hotel_id);
create index if not exists folio_charges_folio_id_hotel_id_fk on public.folio_charges (folio_id, hotel_id);
create index if not exists folios_for_stay_hotel_id_fk on public.folios (for_stay, hotel_id);
create index if not exists folios_pay_to_hotel_id_fk on public.folios (pay_to, hotel_id);
create index if not exists folios_stay_id_hotel_id_fk on public.folios (stay_id, hotel_id);
create index if not exists guest_area_access_area_id_hotel_id_fk on public.guest_area_access (area_id, hotel_id);
create index if not exists guest_notes_guest_id_hotel_id_fk on public.guest_notes (guest_id, hotel_id);
create index if not exists guest_profiles_guest_id_hotel_id_fk on public.guest_profiles (guest_id, hotel_id);
create index if not exists guest_profiles_hotel_id_fk on public.guest_profiles (hotel_id);
create index if not exists housekeeping_tasks_room_id_hotel_id_fk on public.housekeeping_tasks (room_id, hotel_id);
create index if not exists hr_advances_employee_id_fk on public.hr_advances (employee_id);
create index if not exists hr_advances_hotel_id_fk on public.hr_advances (hotel_id);
create index if not exists hr_candidates_hotel_id_fk on public.hr_candidates (hotel_id);
create index if not exists hr_leaves_hotel_id_fk on public.hr_leaves (hotel_id);
create index if not exists hr_openings_hotel_id_fk on public.hr_openings (hotel_id);
create index if not exists hr_pay_profiles_hotel_id_fk on public.hr_pay_profiles (hotel_id);
create index if not exists hr_payslips_employee_id_fk on public.hr_payslips (employee_id);
create index if not exists hr_payslips_hotel_id_fk on public.hr_payslips (hotel_id);
create index if not exists hr_reviews_hotel_id_fk on public.hr_reviews (hotel_id);
create index if not exists hr_roster_shift_id_fk on public.hr_roster (shift_id);
create index if not exists hr_shifts_hotel_id_fk on public.hr_shifts (hotel_id);
create index if not exists invoices_folio_id_hotel_id_fk on public.invoices (folio_id, hotel_id);
create index if not exists key_cards_group_id_hotel_id_fk on public.key_cards (group_id, hotel_id);
create index if not exists key_cards_replaced_by_fk on public.key_cards (replaced_by);
create index if not exists key_cards_room_id_hotel_id_fk on public.key_cards (room_id, hotel_id);
create index if not exists key_cards_stay_id_hotel_id_fk on public.key_cards (stay_id, hotel_id);
create index if not exists maintenance_tickets_room_id_hotel_id_fk on public.maintenance_tickets (room_id, hotel_id);
create index if not exists menu_stock_hotel_id_fk on public.menu_stock (hotel_id);
create index if not exists menu_stock_stock_item_id_fk on public.menu_stock (stock_item_id);
create index if not exists payments_folio_id_hotel_id_fk on public.payments (folio_id, hotel_id);
create index if not exists phone_keys_hotel_id_fk on public.phone_keys (hotel_id);
create index if not exists phone_keys_room_id_hotel_id_fk on public.phone_keys (room_id, hotel_id);
create index if not exists phone_keys_stay_id_hotel_id_fk on public.phone_keys (stay_id, hotel_id);
create index if not exists phone_locks_hotel_id_ttlock_lock_id_fk on public.phone_locks (hotel_id, ttlock_lock_id);
create index if not exists phone_locks_room_id_hotel_id_fk on public.phone_locks (room_id, hotel_id);
create index if not exists push_queue_hotel_id_fk on public.push_queue (hotel_id);
create index if not exists reservations_group_id_hotel_id_fk on public.reservations (group_id, hotel_id);
create index if not exists reservations_guest_id_hotel_id_fk on public.reservations (guest_id, hotel_id);
create index if not exists reservations_room_id_hotel_id_fk on public.reservations (room_id, hotel_id);
create index if not exists reservations_room_type_id_hotel_id_fk on public.reservations (room_type_id, hotel_id);
create index if not exists restaurant_kots_folio_id_fk on public.restaurant_kots (folio_id);
create index if not exists rooms_room_type_id_hotel_id_fk on public.rooms (room_type_id, hotel_id);
create index if not exists staff_phone_keys_hotel_id_fk on public.staff_phone_keys (hotel_id);
create index if not exists staff_phone_keys_hotel_id_ttlock_lock_id_fk on public.staff_phone_keys (hotel_id, ttlock_lock_id);
create index if not exists stay_cards_hotel_id_fk on public.stay_cards (hotel_id);
create index if not exists stay_cards_room_id_hotel_id_fk on public.stay_cards (room_id, hotel_id);
create index if not exists stay_cards_stay_id_hotel_id_fk on public.stay_cards (stay_id, hotel_id);
create index if not exists stays_reservation_id_hotel_id_fk on public.stays (reservation_id, hotel_id);
create index if not exists stays_room_id_hotel_id_fk on public.stays (room_id, hotel_id);
create index if not exists stock_moves_hotel_id_fk on public.stock_moves (hotel_id);
create index if not exists stock_moves_kot_id_fk on public.stock_moves (kot_id);

alter table card_group_access add column id uuid primary key default gen_random_uuid();

drop policy halls_write on halls;
create policy halls_write_ins on halls for insert with check (app_role(hotel_id) = ANY ('{owner,manager}'::text[]));
create policy halls_write_upd on halls for update using (app_role(hotel_id) = ANY ('{owner,manager}'::text[])) with check (app_role(hotel_id) = ANY ('{owner,manager}'::text[]));
create policy halls_write_del on halls for delete using (app_role(hotel_id) = ANY ('{owner,manager}'::text[]));
drop policy menu_items_write on menu_items;
create policy menu_items_write_ins on menu_items for insert with check (app_role(hotel_id) = ANY ('{owner,manager}'::text[]));
create policy menu_items_write_upd on menu_items for update using (app_role(hotel_id) = ANY ('{owner,manager}'::text[])) with check (app_role(hotel_id) = ANY ('{owner,manager}'::text[]));
create policy menu_items_write_del on menu_items for delete using (app_role(hotel_id) = ANY ('{owner,manager}'::text[]));
drop policy menu_stock_write on menu_stock;
create policy menu_stock_write_ins on menu_stock for insert with check (app_role(hotel_id) = ANY ('{owner,manager}'::text[]));
create policy menu_stock_write_upd on menu_stock for update using (app_role(hotel_id) = ANY ('{owner,manager}'::text[])) with check (app_role(hotel_id) = ANY ('{owner,manager}'::text[]));
create policy menu_stock_write_del on menu_stock for delete using (app_role(hotel_id) = ANY ('{owner,manager}'::text[]));
drop policy phone_locks_write on phone_locks;
create policy phone_locks_write_ins on phone_locks for insert with check ((app_role(hotel_id) = ANY ('{owner,manager}'::text[])) AND hotel_has(hotel_id, 'phone_keys'::text));
create policy phone_locks_write_upd on phone_locks for update using (app_role(hotel_id) = ANY ('{owner,manager}'::text[])) with check ((app_role(hotel_id) = ANY ('{owner,manager}'::text[])) AND hotel_has(hotel_id, 'phone_keys'::text));
create policy phone_locks_write_del on phone_locks for delete using (app_role(hotel_id) = ANY ('{owner,manager}'::text[]));
drop policy restaurant_offers_write on restaurant_offers;
create policy restaurant_offers_write_ins on restaurant_offers for insert with check (app_role(hotel_id) = ANY ('{owner,manager}'::text[]));
create policy restaurant_offers_write_upd on restaurant_offers for update using (app_role(hotel_id) = ANY ('{owner,manager}'::text[])) with check (app_role(hotel_id) = ANY ('{owner,manager}'::text[]));
create policy restaurant_offers_write_del on restaurant_offers for delete using (app_role(hotel_id) = ANY ('{owner,manager}'::text[]));
drop policy restaurant_tables_write on restaurant_tables;
create policy restaurant_tables_write_ins on restaurant_tables for insert with check (app_role(hotel_id) = ANY ('{owner,manager}'::text[]));
create policy restaurant_tables_write_upd on restaurant_tables for update using (app_role(hotel_id) = ANY ('{owner,manager}'::text[])) with check (app_role(hotel_id) = ANY ('{owner,manager}'::text[]));
create policy restaurant_tables_write_del on restaurant_tables for delete using (app_role(hotel_id) = ANY ('{owner,manager}'::text[]));
drop policy stock_items_write on stock_items;
create policy stock_items_write_ins on stock_items for insert with check (app_role(hotel_id) = ANY ('{owner,manager}'::text[]));
create policy stock_items_write_upd on stock_items for update using (app_role(hotel_id) = ANY ('{owner,manager}'::text[])) with check (app_role(hotel_id) = ANY ('{owner,manager}'::text[]));
create policy stock_items_write_del on stock_items for delete using (app_role(hotel_id) = ANY ('{owner,manager}'::text[]));
drop policy members_owner on hotel_members;
create policy members_owner_ins on hotel_members for insert with check (app_role(hotel_id) = 'owner'::text);
create policy members_owner_upd on hotel_members for update using (app_role(hotel_id) = 'owner'::text) with check (app_role(hotel_id) = 'owner'::text);
create policy members_owner_del on hotel_members for delete using (app_role(hotel_id) = 'owner'::text);
drop policy licences_support on licences;
create policy licences_support_ins on licences for insert with check (is_platform_admin());
create policy licences_support_upd on licences for update using (is_platform_admin()) with check (is_platform_admin());
create policy licences_support_del on licences for delete using (is_platform_admin());
-- licences: the platform admin keeps reading everything, through the one read rule.
alter policy licences_read on licences using ((app_role(hotel_id) = ANY (ARRAY['owner'::text, 'manager'::text])) OR is_platform_admin());
-- rooms: owner/manager and front desk updates become one rule.
drop policy rooms_front_desk_upd on rooms;
alter policy rooms_upd on rooms using (app_role(hotel_id) = ANY ('{owner,manager,front_desk}'::text[]))
  with check (app_role(hotel_id) = ANY ('{owner,manager,front_desk}'::text[]));
