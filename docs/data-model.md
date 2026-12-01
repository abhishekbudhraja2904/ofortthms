# Data model (Stage 1.1, extended in 1.3)

Postgres (Supabase). One shared database; every row has `hotel_id`; access is enforced by
row-level security, not by the app. Run the checks with `bash supabase/tests/run.sh`.

## Migrations
- `0001_core_tables.sql`: tables
- `0002_logic.sql`: functions, triggers, `room_board` view
- `0003_access_rules.sql`: roles and row-level security
- `0004_reservation_api.sql`: reservation views and functions (Stage 1.2)
- `0005_checkin_keys.sql`: `rooms.lock_no`, `stays.dai`, card fields, `check_in`, `rekey_stay`, `register_card` (Stage 1.3)
- `0006_billing_checkout.sql`: `folio_summary` view, `add_charge`, `void_charge`, `record_payment`, `change_stay_checkout`, `check_out` (Stage 1.4)
- `0007_offline.sql`: `device_time`; `check_in` and `rekey_stay` take the dai a PC already wrote on a key; `check_in`, `add_charge`, `record_payment` take the time something really happened (Stage 1.7)
- `0008_day_close.sql`: `day_summary`, `close_day`, `reopen_day` (owner only, audit-logged), `write_audit`; closed days freeze payments, invoices and non-room charges; export views `export_payments`, `export_charges`, `export_invoices` (Stage 1.8)
- `0009_staff_cards_guest_ids.sql`: table `staff_cards` (register of master/housekeeping/other cards, owner and manager only, audit-logged); `hotels.id_retention_days`; `save_guest_id`, `purge_expired_ids`, `expired_id_count`; check-out sets the ID retention date; view `guest_id_status` (Stage 1.9)

## Tables, in the order a guest meets them
| Table | Purpose |
|---|---|
| hotels, hotel_members, licences | Tenant, its people and roles, and the pricing plan (data, not code) |
| room_types, rooms | What is sold; `hk_status` (clean?) and `out_of_order` |
| lock_areas, card_groups, card_group_access, guest_area_access | Common areas with locks, and which card group or guest card opens what |
| guests, reservations, stays | Person; the booking (with no-double-booking guarantee); the actual occupation |
| folios, folio_charges, payments, invoices, invoice_series | Bill, charges (voided, never deleted), append-only payments, GST invoice, gapless numbers per series and financial year |
| key_cards | Every card, with the device `client_ref` so retries are safe |
| housekeeping_tasks, day_closes, audit_log | Phone tasks, day close, append-only trail |

"In house", "arriving", "cleaning" are worked out by the `room_board` view, not stored.

## Rules the database enforces
- A room cannot be booked twice for overlapping nights; check-out day is free for the next arrival.
- One in-house stay per room. A booking cannot be checked in twice. No check-in to an out-of-order room.
- Check-in opens the bill. Check-out is refused until the bill is invoiced and paid.
- Invoices: tax split into CGST and SGST, numbers gapless per series per financial year
  (each front-desk PC can have its own series, so offline invoices never clash).
- Payments and invoices cannot be edited or deleted. The audit log is append-only, even for a superuser.
- Another hotel's rows are invisible. Housekeeping sees the board without guest names, and
  cannot see guests, cards or invoices.
- `create_hotel_from_setup(json)` builds a whole hotel from the first-login wizard in one step.

## Not decided, deliberately open
- **Lock enforcement.** `key_cards.lock_enforcement` is always `unconfirmed`. Cancelling or
  ending a card in the HMS does not prove the lock refuses it (offline locks). Same for early
  check-out. Never show "instant cancel". Confirm with the lock maker.
- **Form C and ID retention.** `guests.is_foreign`, `id_photo_path`, `retain_until` exist, but no
  rule is built. Confirm with OFORT or an expert before the pilot.
- **GST rates.** Stored in `hotels.tax_rules` as a setting. Demo values; confirm with an accountant.
- **Pricing for hotels.** `licences.pricing_model` supports per room, by size, setup plus monthly, or custom.
- **Code ownership and first-line support.** Ask OFORT.

## Known gaps (to do in later stages)
- Offline sync conflicts (two PCs booking the same room offline): the database refuses the second
  booking and the app lists it under "needs attention" (Stage 1.7). See docs/stage-1-7.md.
- Invites for new team members (today an owner adds a row for an existing sign-in).
- Group bookings are several one-room bookings; a group reference field can be added if needed.
