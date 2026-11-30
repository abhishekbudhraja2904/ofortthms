# Stage 1.4: bill, payments, GST invoice, check-out, change of check-out date

## Run it
- Database: `bash supabase/tests/run.sh` (200 checks, 53 of them in `stage1_4.sql`)
- Data layer: `cd app && node --experimental-strip-types --no-warnings test/data.test.ts` (24 checks)
- Try it: `cd app && node build.mjs dev`, open `app/dist/dev/index.html`
- Live Supabase: run `supabase/migrations/0006_billing_checkout.sql` in the SQL editor, then rebuild with `node build.mjs prod`.

## What it does
- **Bill** (Billing page, or "Bill and check-out" on an in-house room): opens with the room tariff posted once
  (`post_room_charges`). Add food, laundry, minibar, service or other charges; GST defaults to the hotel's
  "other services" rate and can be changed per charge. A mistake is a **void with a reason**, never a delete.
- **Payments**: cash, UPI, card, other, with an optional reference. Safe to retry. A refund is its own row,
  allowed only up to what was paid (after the invoice: only what is above the invoice total).
- **GST invoice**: needs the bill paid in full. Tax is split into CGST and SGST; numbers run gapless per
  series per financial year (series `A` from the screen). Printable.
- **Check-out**: refused until the bill is invoiced and paid (database rule from 1.1). Then the room becomes
  dirty, housekeeping gets a task, and the guest's keys are marked ended in our records.
- **Change check-out date**: later (extension) or earlier (early departure). The booking, the stay end time and
  the room charge follow; the old room charge stays as a void. Refused if another booking needs the room or the bill is invoiced.

## Wording rule kept
Keys are offline. After an early check-out or a date change the screen says the lock still accepts the
keys until their original end time, and that new keys are needed for a longer stay. `lock_enforcement` stays `unconfirmed`.

## What is tested and what is not
- Tested: all database rules and roles (housekeeping sees no bills, accountant reads but cannot write), the
  in-browser data layer, and the screens in headless Chrome (charge, void, date change, payment, invoice,
  check-out, room shows cleaning).
- Live Supabase: sign-in, setup, booking, check-in, lock number and the key panel were confirmed by hand on a real
  project in Stage 1.3. The 1.4 queries in `supabase.ts` (`getFolio` and the new calls) have run only against local Postgres until you try them.
- Screens are not type-checked (no React type packages here).

## Decisions I made (change any of them)
- Invoice series is always `A` from the screen; a second front-desk PC will need its own series later (offline stage).
- Room charge is re-posted on a date change by voiding the old one, the "void and repost" noted in `data-model.md`.
- Changing the date after the invoice is refused. A corrected invoice (credit note) is not built.
- Overpayment is allowed: the invoice needs paid >= total. The surplus can be refunded (Refund button) before or after the invoice.

## Known gaps
- No credit notes, no per-line GST report, no day close yet (Stage 1.6).
- Housekeeping task list for phones is Stage 1.5 (the task is created at check-out, nothing shows it yet).
- Invoice has no hotel header (name, address, GSTIN) yet; the print layout is plain.
