# Stage 1.9: staff card register and an ID record for every guest

## Staff card register (page "Staff cards", owner and manager only)
- A record of who holds which master, housekeeping, floor, building, group, emergency or other card.
- Per card: holder, kind, optional label, optional card ID (8 characters the encoder reads), floor, valid-until date, operating hours (both ends or neither), public-doors and deadbolt flags, memo, status (active, returned, lost) with a note and the date of the change.
- It is a REGISTER ONLY. It does not make cards, does not change what a card opens, and cannot block anything at a door. Cards are made in OFORT's lock software.
- Lost master card: OFORT confirmed an old master card is never blocked, even after a new one is made. The page shows a standing red warning while any master card is marked lost.
- Floor cards need a floor. Changes are audit-logged (trigger). Front desk and housekeeping cannot see the register.

## Guest IDs (page "Guest IDs", check-in)
- Every guest, Indian or foreign, gets an ID record: type (Aadhaar, passport, driving licence, voter ID, other) and number; foreign guests also nationality.
- Check-in asks for it. The guest can be checked in without it only if the staff member ticks "I will take it later". Such guests show as "no ID yet" on the Guest IDs page.
- Without internet the ID cannot be saved, so check-in works but the ID is added later on the Guest IDs page.
- The ID number is never written to the audit log (only the type).
- Retention: after check-out the ID is kept for the hotel's retention period (default 180 days, owner can change, 1 to 3650). Then a manager presses "Clear expired IDs": type, number and photo path are removed, the guest record stays. Clearing is audit-logged.
- OPEN, not ours to decide: the right retention period (180 is a placeholder; eZee's value is unverified), police/foreign-guest reporting (Form C) is the hotel's concern and is not built.

## Database (0009_staff_cards_guest_ids.sql)
Table `staff_cards`; `hotels.id_retention_days`; functions `save_guest_id`, `purge_expired_ids`, `expired_id_count`; trigger `stays_checkout_retention`; view `guest_id_status`.

## Known limits
- IDs are stored as plain text in the database (protected by access rules, not encrypted at column level). Consider this before a pilot.
- Registers and ID screens need the internet.
- Not tested against live Supabase yet.

## Tests
`bash supabase/tests/run.sh` (stage1_9.sql) and `npm test` in app (test/cards.test.ts).
