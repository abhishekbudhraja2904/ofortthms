# Stage 1.7: offline mode

The front desk keeps working when the internet is down, and sends its changes when it is back.
Decided with Abhishek (1 Dec 2026): core desk work plus check-out offline; a **provisional bill** offline, with the
real GST invoice numbered by the server when the internet returns.

## Run it
- Database: `bash supabase/tests/run.sh` (new `stage1_7.sql`, 26 checks; all earlier stages still pass)
- Data layer: `cd app && npm test` (28 existing + 15 new in `test/offline.test.ts`)
- Try it: `cd app && node build.mjs dev`, open `app/dist/dev/index.html`. The demo has a button
  **"Demo: pretend the internet is off"** (and back on). Do a check-in, a payment, a provisional bill and a check-out,
  switch the internet back on, and watch the green notice give the official invoice number.

## One thing to do before this goes live: run migration 0007
Supabase, SQL Editor: paste `supabase/migrations/0007_offline.sql`, Run. Run it once. It replaces `rekey_stay`
(now takes an optional dai) and updates `check_in`, `add_charge`, `record_payment`; it adds `device_time`.
Without it, the app still works online, but a key written offline would fail to sync (the server would pick its own dai).

## What works offline
Check-in, key cards (the lock helper is on the PC, so it needs no internet), lost-key re-keying, new bookings, assigning
a room, cancelling, extra charges, voiding a charge, payments and refunds, the provisional bill, change of check-out date,
check-out, housekeeping start/finish, out-of-order on/off. Reads (board, bookings, bills, reports) come from this PC's copy.

## What needs the internet
First sign-in ever, hotel setup, adding or removing rooms and floors, changing a room's type, lock numbers.
The screen says so instead of queueing them.

## How it works
- While online, every call goes to Supabase. The PC also keeps a copy of the hotel's working data (rooms, open and in-house
  bookings, in-house stays with bills and keys, cleaning tasks), refreshed after changes and about every minute.
- Offline, calls are answered from that copy, which follows the same rules as the database, and each change is added to a
  queue stored on the PC (localStorage). It survives closing the browser and restarting the PC.
- When the server can be reached, the queue is sent one step at a time, in order. Every step carries a `client_ref`, so a step
  that arrives twice is stored once. The dai written on a key and the time a check-in, charge or payment really happened are
  sent too (that is what migration 0007 is for), so keys still open the door and reports land on the right day.
- A step the server refuses (for example another PC booked the same room) is removed from the queue and shown in a red
  **needs attention** box with what was done, why it was refused and what to do. Steps that depend on it (same stay, or a
  booking it created) are listed as "not sent". Nothing is silently dropped.
- Bills: the offline bill is stamped **PROVISIONAL BILL PROV-0001, not a GST invoice**. After sync the server issues the real
  invoice (gapless numbers, series A as today) and a green notice lists provisional number, guest, room and official number so
  the hotel can send each guest the real one. Guest GSTIN entered offline is kept for the real invoice.
- The app files are saved on the PC by a service worker (`public/sw.js`), so the app opens with no internet after one normal
  visit. An expired sign-in cannot be renewed offline; the app opens with the remembered sign-in and the saved copy, and renews
  it by itself when the internet is back. Signing out removes the saved copy from the PC (it asks first if changes are waiting).

## Limits you should know
- **One browser window per PC.** Two windows of the app on the same PC share one queue and would send it twice (safely, but confusingly).
- Offline, a PC sees only its own copy: another PC's newest bookings are not shown. Overlaps are caught when sending.
- Something created online in the last minute before the cable is pulled may be missing from the copy.
- The offline bill carries today's date on this PC; the official invoice carries the date it is issued (sync time). Confirm with the
  accountant that a provisional bill followed by a later invoice is acceptable for the hotel's GST practice.
- If two PCs check in the same room offline, the second is refused when sending (one in-house stay per room), and the key it wrote is for a stay that does not exist.
- Reports offline show this PC's view only.
- Late-sent updates are accepted by the database only if timed within the last 14 days.
- Storage is the browser's localStorage (about 5 MB). A hotel of a few hundred rooms fits; if it ever fills, the app says so and stops queueing instead of losing changes silently.

## Tested and not tested
- Tested: database (`stage1_7.sql`); offline layer against a cut-off stand-in server: full offline stay then sync, restart with work
  waiting, booking conflict plus held-back dependent step, double-send safety, lost-key dai, queue order while the connection comes
  back, a hanging server, no saved copy, setup refused offline, forgetting the PC, the Supabase-to-copy mapping with a stand-in
  client; screens in headless Chrome (full offline check-in, key, payment, provisional bill, check-out, back online, notice); the
  service worker opening a saved page with the network off.
- NOT tested: against a live Supabase project (the snapshot queries in `data/snapshot.ts`, `rekey_stay` over the API, `/auth/v1/health` ping),
  the production bundle with the real `@supabase/supabase-js` (compiled here with a stand-in; Cloudflare builds it), the service worker
  inside the real built app on Cloudflare, a real PC losing wifi, token renewal after a long offline spell.
