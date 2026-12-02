# Stages 1.10 to 1.12: opening float, housekeeping assignment, credit notes

Written 2 Dec 2026. Migrations 0010, 0011, 0012 (also as one file: supabase/bundles/0010_to_0012.sql). Tests: supabase/tests/stage1_10/11/12.sql and app/test/{dayclose,housekeeping,creditnotes}.test.ts.

## 1.10 Opening float and petty cash (day close)
- close_day takes optional opening_float and petty_cash (default 0). Expected cash = float + cash taken - cash refunded - petty cash. Both are stored in the day's summary and the audit log. Older closed days have neither field and display as before.
- Screen: Day close shows two new boxes and a hint with the cash counted on the previous closed day.
- Not done: the float is not carried to the next day automatically (the hint shows yesterday's count); no petty-cash register (what it was spent on). The note box can hold that.

## 1.11 Housekeeping assignment
- housekeeping_tasks.assigned_to and started_by. hk_assign(task, user|null): owner, manager and front desk only; the person must be a member of the hotel and not an accountant; a finished task cannot be assigned. hk_start now records who started; hk_finish already recorded done_by.
- Screen: each task card shows "Given to X" and a menu to change it; a filter shows one person's rooms; finished tasks show who did them. Assigning needs the internet (starting and finishing still work offline).
- Housekeeping staff are the hotel's own login members (role housekeeping). There is no screen yet to add staff logins; they are added in the database.
- The screen shows the "give to" menu to everyone; the server refuses roles that may not assign.

## 1.12 Credit notes
- Table credit_notes (insert and read only; no edit or delete, with the audit log). Own numbers: PREFIX/FY/CN0001, gapless per financial year, from the same counter table as invoices (series CN).
- issue_credit_note({folio_id, reason, items?}): full credit of what is left, or chosen invoice lines with an amount before tax. Tax per line at the invoice line's rate, split equally into CGST and SGST (IGST is not handled, same as invoices). Cannot credit more than what is left on a line. Reason required. Owner and manager only. Refused on a closed day.
- A credit note does not move money. record_payment now lets a refund go down to (bill total - credited total), so the front desk records the refund as usual. The bill (folio_summary) itself is not changed.
- Screens: Bill window shows credit notes under the invoice, an "Issue a credit note" form, and a Refund box up to the credited amount. New page Invoices (search, open any issue invoice, also after the guest left).
- OPEN, ask an accountant: (1) credit notes are not yet in the day-close figures or the CSV exports (the refund shows as a refund payment as usual); (2) credit note against a provisional (offline) bill is refused; (3) whether the layout meets GST credit-note rules (invoice number, date and reason are shown; GSTIN of the hotel is not printed anywhere yet, same as invoices); (4) refunds recorded while offline are checked against the PC's copy, which does not know about credit notes.
- record_payment in 0012 is the 0007 version plus the credit-note rule.

## Deploy
Run supabase/bundles/0010_to_0012.sql once in Supabase (after 0009), THEN merge to main. The app reads the new columns, so deploying before the migration breaks the housekeeping page and the offline copy.
