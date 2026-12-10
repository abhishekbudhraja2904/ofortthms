# OFORTT HMS: where things stand (1 Dec 2026)

Owner: Abhishek (Daftar Labs), for OFORT Technologies. UI stays English only (decided).

## Live
- Code: github.com/abhishekbudhraja2904/ofortthms (branch main). Claude can push to it.
- Hosting: Cloudflare Workers (static assets), project `ofortthms`, builds from main on every push.
  Settings there: root dir `app`, build `npm install && node build.mjs prod`, deploy `npx wrangler deploy`,
  build variables SUPABASE_URL and SUPABASE_ANON_KEY (publishable key only).
- Address: ofortthms.abhishekbudhraja1.workers.dev (kept for now).
  Wanted later: ofortthms.daftarlabs.in. daftarlabs.in is NOT on Cloudflare, and a Worker custom domain needs Cloudflare DNS for the zone.
  Moving the whole zone could break Hermora, the company site and demo sites, so do it only with every DNS record listed first. Decided 30 Nov: not now.
- Database: Supabase project houhqfzjlmtjssiapxhh; migrations 0001 to 0006 all run. **0007 (offline) is written and tested locally but NOT yet run on Supabase.**

## Built and checked on the live hotel
Setup wizard (per-floor room counts), bookings, check-in and key panel, billing, GST invoice, check-out,
change check-out date, housekeeping, rooms and floors editor, reports, clear sign-in errors.
Docs per stage: docs/stage-1-2.md to stage-1-6.md. Lock rules: docs/lock-sdk-notes.md.

## Working style the user wants
One step per message. Paste-ready commands, no downloads where avoidable. He is a designer on Windows (cmd), not deeply technical.

## Stage 1.7 offline mode: live on main (user confirmed it works on the live hotel, 1 Dec)
Details and limits: docs/stage-1-7.md.

## Stage 1.9 staff card register and guest IDs: LIVE (migration 0009 run, merged to main, checked on the live site 1 Dec 2026)
Details and limits: docs/stage-1-9.md.
Note: the app is cached on the PC, so a new version may need a hard refresh (Ctrl+Shift+R) to appear.
Linking to OFORT's lock software is by ROOM NUMBER (lock number stays inside their software); see docs/lock-sdk-notes.md.

## Stage 1.8 day close and CSV export: built on branch `stage-1-8-dayclose`, not on main yet
Details and limits: docs/stage-1-8.md.
To go live: (1) run supabase/migrations/0008_day_close.sql in the Supabase SQL editor, (2) merge the branch into main (`git push origin stage-1-8-dayclose:main`), (3) try Day close and the three CSV buttons on the live hotel.
Not tested against live Supabase: close_day / reopen_day / export views over the API (they are tested in local Postgres).

## Next
- Confirm with an accountant that provisional bill then later GST invoice is acceptable.
- Real Windows key-card helper (.NET 8, 32-bit DLL): needs answers from the lock maker (docs/lock-sdk-notes.md).
- Built 2 Dec 2026 (see docs/stage-1-10-to-1-12.md): credit notes, assigning housekeeping tasks to people, opening float / petty cash in day close. Migrations 0010 to 0012 must be run before the app is merged to main.
- Later, decide with OFORT first: online payments. eZee has a booking engine with payment gateways; our HMS has none, so staff enter UPI/card/online payments by hand. Would need a public booking page, a gateway (e.g. Razorpay) and automatic recording on the bill.

## Pricing and build order (decided 1 Dec, from the user's eZee price screenshots; verify on eZee's own page)
- eZee: PMS only about 2,500 rupees/month (Classic). PMS + booking engine + channel manager about 8,850/month (Champion). Newer plans start at 7,200/month for 1-5 rooms and scale with rooms. Classic includes the Indian police inquiry form (Form C).
- Our HMS today is at the PMS-only level. To charge 7,000+ we need the booking engine and channel manager.
- Our edge: door key card integration (eZee has none) and offline mode. Test with OFORT's hotels whether they pay extra for it.
- Price by room count, like eZee.
- Build order: (1) Form C / police form for foreign guests, (2) public booking page with payment gateway, (3) channel manager via a partner API, not built from scratch, (4) credit notes, housekeeping assignment, opening float, (5) POS and accounting only if hotels ask. The Windows key-card helper still waits on the lock maker's answers.
- Decided 1 Dec: HMS should hold a register of staff, master, housekeeping and other cards (who holds which). Making those cards from the HMS waits for OFORT's instructions for the housekeeping and common-area commands (see docs/lock-sdk-notes.md). A lost master card used to be unblockable; from 7 Dec OFORT's newest software has "Override all of the previous Master Cards" (see docs/lock-sdk-notes.md). Until the DLL support is confirmed, keep the serious warning.
- Decided 1 Dec: collect an ID record for every guest, Indian too (ID type and number), not only foreign guests.

## Bulk lock numbers (Rooms and floors)
Paste `room lock-number` lines; every line is checked (unknown room, not 8 digits, duplicate room/lock number, number held by another room); saved only if all are clean. Logic in app/src/domain/lockbulk.ts, tested in app/test/lockbulk.test.ts. Lock numbers still must be read from OFORT's software by hand.

## 8 Dec 2026: events and rooms, cancelled events
- Event sheet: "Book rooms for this event" (new group, prefilled) or "Link a group already booked" (room block; one group per event). SQL 0030 `link_event_group`, `listGroups()` in the data layer.
- Cancelled event with money held: Banquet > "Money held on cancelled events" list; the event sheet has "Give back or keep". Give back = a refund on the bill (record_payment kind refund, owner approval rule); keep = SQL 0032 `keep_banquet_money` (banquet_events.kept_amount, owner approval rule). Held = paid minus kept. A kept amount has no tax or revenue treatment yet (accountant question).


## 8 Dec 2026: Channex (online booking sites)
Chosen as the channel manager route. Plan, design and status in docs/channex.md. Secret `CHANNEX_API_KEY` is set in Cloudflare (staging key). Connection-test button built on the Platform page; the rest is not built yet.
Step 1 (connect a hotel, SQL 0033) and step 2 (free rooms and prices sent by a cron job, SQL 0034) are built; see docs/channex.md. Next: receiving OTA bookings.


## Channex step 3 (10 Dec 2026): bookings come in (built, NOT pushed, SQL 0035 not run)
See docs/channex.md > Built > Step 3. Staging only; nothing is paid to Channex until the first client is live.
