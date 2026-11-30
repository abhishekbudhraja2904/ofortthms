# Stage 1.6: reports, and clearer sign-in errors

No new SQL.

## Reports page
Pick Today, Yesterday, Last 7 days, This month, or any two dates (India time). Shows:
- Rooms right now: occupancy (in house out of rooms in service), arriving today, leaving today, ready, being cleaned, out of order.
- Money collected in the period, by cash / UPI / card / other, refunds taken off.
- Sales before tax, by category (room tariff, food, laundry ...), from charges that were not voided, by the day they were posted.
- GST invoices issued in the period: count, taxable value, CGST, SGST, total, and the list of invoice numbers.
- Unpaid bills of guests in house, with the total due.
Print button prints the report only.

All sums come from one pure function (`app/src/domain/report.ts`) used by the demo and the live database.
Reads: payments, folio_charges, invoices, folio_summary, room_board, reservation_list (existing access rules).

## Sign-in messages
Wrong password, unconfirmed email, invalid API key, no internet, too many tries and switched-off accounts now each say so.

## Not built
Export to Excel/CSV, per-user collection report (who took the cash), cancelled-booking and no-show reports, day close and cash-drawer reconciliation, credit notes.

## Tested
Data layer 28 checks (report adds up for two guests with mixed payments, empty period, bad dates; sign-in messages). Headless browser at phone size.
NOT tested against live Supabase: the report queries (date filters on payments and invoices).
