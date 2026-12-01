# Stage 1.8: day close and CSV export

## Day close
- Front desk, manager or owner picks a day (default today), counts the cash drawer and closes the day.
- The system stores that day's figures: money by mode, GST invoices, sales, what guests in house still owed, cash expected, cash counted, the difference, and a note.
- "Expected cash" = cash received minus cash refunded on that day.
- Closing is final for staff. Only the owner can reopen a day, and must give a reason. Reason and old figures go to the audit log.
- A "day" is the hotel's India calendar day.

## What a closed day freezes
- New payments and refunds, GST invoices, and extra charges (food, laundry, etc.) dated that day are refused.
- Room tariff postings are not frozen, because the system posts them on its own.
- Enforced in the database (triggers in 0008_day_close.sql), and the same in the in-browser demo.

## CSV files (Reports page)
Payments, GST invoices, Sales. UTF-8 with a byte-order mark and Windows line ends so Excel opens them directly. Refunds are negative. Text starting with = + - @ gets a leading apostrophe so Excel never runs it as a formula. Provisional (offline) bills are not in the invoices file.

## Known limits
- No opening float or petty cash in the expected cash.
- Closing today blocks further payments, invoices and extra charges that day.
- An offline item dated a closed day is refused when it syncs and lands in "needs attention".
- Day close and CSV downloads need the internet. The offline copy does not know about closes.
- Not tested against live Supabase yet.

## Tests
`bash supabase/tests/run.sh` (stage1_8.sql) and `npm test` in app (test/dayclose.test.ts).
