# Channex (online booking sites) — plan and status (8 Dec 2026)

Why Channex: white-label channel manager API for PMS makers. Flat 130 USD/month plus a small per-property fee (verify on channex.io/pricing). Free staging server. Going live needs testing, Channex certification and OTA authorization. MakeMyTrip/Goibibo have a mapping guide in their docs (docs.channex.io/channel-mapping-guides/mmt). Alternatives researched: SiteMinder (public PMS partner route, pmsXchange API, fees unknown), eZee (partner-gated, a competitor PMS), RateGain (business deal), STAAH (contact them).

## Design decisions
- ONE Channex key for the whole platform, held as a Cloudflare SECRET `CHANNEX_API_KEY`. Never in the browser, the repo or the database.
- A small Worker (`app/worker/index.ts`) sits next to the static app (`wrangler.jsonc`: `main`, `run_worker_first: ["/api/*"]`). Everything not under /api/ goes to the app files as before.
- The Worker checks the caller by asking our Supabase `am_platform_admin` with the caller's own login. Only the platform owner can use /api/channex/*.
- `CHANNEX_BASE_URL` var is the STAGING site until certification; change it (and the key) for live.
- Their guide: create property, room types and rate plans via API (not by hand), push availability and rates as separate messages (changes at once, batched every 30-60 s per property, full update nightly, each under 10 MB), poll the booking revision feed and acknowledge every booking. A rate plan cannot have more persons than its room type; deleting a mapped room/rate plan fails.

## Built
- Migration 0033 (links: hotels.channex_property_id, room_types.channex_room_type_id / channex_rate_plan_id; only the platform owner can change them; `channex_hotel_data`, `channex_link`). Tests: supabase/tests/stage1_32.sql.
- `POST /api/channex/sync-hotel`: creates the property, one Channex room type per HMS room type (2 adults, no children), one rate plan each at price 0 ("<type> Standard"). Idempotent: only fills gaps. Button "Connect to Channex" in Platform > hotel > Details. Prices and availability are NOT sent yet (step 2). Live URL is secure.channex.io/api/v1 (staging is staging.channex.io).
- `POST /api/channex/test`: read-only, lists properties on our Channex account. Button "Test Channex connection" on the Platform page. Tests: app/test/channex.test.ts.

- Step 2 (migration 0034, tests stage1_33.sql, app/test/ari.test.ts and channex.test.ts): free rooms and prices go to Channex.
  - DB: `channex_sync` (one row per linked hotel: dirty_seq / synced_seq, last snapshot, last error), triggers on reservations, rooms, room_types and hotels.pricing mark a hotel dirty; `channex_availability(hotel, from, days)` = rooms in service minus active bookings of that type per night (check-out day is free). Job functions `channex_job_claim` / `channex_job_done` are callable only by the anon role and only with the job token (hash in `channex_settings`; make it with `select channex_new_job_token();` in the SQL editor, never committed). `channex_sync_status()` is for the platform owner.
  - Worker: cron every 2 minutes (wrangler `triggers.crons`) runs `runJob`: claims up to 4 due hotels (dirty, or no full send for 23 h; after an error it waits 10 min), works out free rooms and prices with the hotel's own rules (app/src/domain/pricing.ts `nightRate`), sends ONLY changed nights (diff against the stored snapshot; consecutive equal values joined into ranges; prices as "3000.00" strings, 0 never sent; 500 values per request), reports back. Channex answers 200 with `meta.warnings` for rejected values; that counts as an error. 429 stops the run. `POST /api/channex/run-now` (platform owner) runs it now; "Send to Channex now" button and per-hotel status on the Platform page.
  - Window: today to today+364 in the hotel's time zone; snapshot is aligned by date so the window moving forward only sends the new last night.
  - Cloudflare secrets needed at runtime: CHANNEX_API_KEY, CHANNEX_JOB_TOKEN, SUPABASE_ANON_KEY (the public key). Runtime vars are in wrangler.jsonc.
  - Known gap: the room type's `count_of_rooms` at Channex is set when the hotel is connected; if rooms are added later in the HMS, availability above the old count is rejected as a warning (shows as an error on the Platform page). Updating count_of_rooms is a follow-up.

- Step 3 (migration 0035, tests stage1_34.sql and the pollBookings tests in app/test/channex.test.ts): bookings from the booking sites come in.
  - Worker `pollBookings` (app/worker/index.ts): one call to the Channex Booking Revisions Feed for ALL hotels (oldest first), each message is cut down by `slimRevision` (app/worker/bookings.ts: no card details, no e-mail), saved with `channex_apply_revision`, and only then acknowledged (`POST /booking_revisions/:id/ack`). Runs every 10 minutes from the 2-minute cron, and also when the platform owner presses "Send to Channex now" (which now does bookings first, then rooms and prices).
  - A message that cannot be saved (for example a room type not connected) is NOT acknowledged, so Channex sends it again; later messages about the same booking wait in that run. A refused message changes nothing in the database (the function is all or nothing). Failing messages at the head of the feed can hold up the first page (25) until fixed.
  - DB: `channex_bookings` (Channex booking id + room slot -> reservation), `channex_booking_log` (every message handled, unique per revision so a repeat is ignored), `channex_settings` gained bookings_* columns, `channex_apply_revision`, `channex_bookings_report` (both anon + job token), `channex_bookings_status` (platform owner). Platform page shows when the feed was last checked, problems and the last 10 messages.
  - Mapping: one reservation per room of the booking, status booked, NO room number (reception assigns it), source from the site name (Booking.com, MakeMyTrip, Goibibo, Agoda, Expedia, Airbnb, else Other), external_ref = the site's booking code, nightly rate = sum of the nightly prices / nights, adults from occupancy, notes `[Paid by <site>]` when Channex says the site collected payment (payment_collect = ota; same convention as the manual form) plus `[Via Channex: <site> <code>]` and the guest's note. Guest found by phone + name or created.
  - Changes update the same reservation (dates, room type, rate, adults); a new room type clears the room number; an assigned room is kept when the new dates still fit. Cancellations cancel it. A guest already checked in / out is never changed by the site (the log says so). Rooms removed from a multi-room booking are cancelled.
  - Free rooms go back to Channex automatically: the reservation triggers mark the hotel dirty.
  - Not done: Channex webhook (instant delivery) instead of 10-minute polling; money owed by each site and commission tracking (step 4); the room type's `count_of_rooms` update gap.

- Step 4 (migration 0056, tests stage1_52.sql, app/test/ari.test.ts, channex.test.ts, pricing.test.ts): certification readiness, instant bookings, room count and adults, site money, Booking sites screen.
  - Limits: Channex allows 10 `/restrictions` and 10 `/availability` requests per minute per property. `Limiter` (app/worker/ari.ts) keeps to that (waits when needed, gives up after ~110 s and retries on the next run). A 429 waits for `Retry-After` (else the body's `retry_after`, else 60 s) and retries once. 500 values per request; prices and stay rules go in the same restriction value, so a full send of 500 days is one availability request and one restrictions request.
  - Full send: at most once every 24 hours (was 23), with 5 seconds between hotels when several are sent in full.
  - Stay rules (`pricing.stay`, edited on Rates and items): minimum stay (sent as `min_stay_arrival`), longest stay, stop sell, closed to arrival, closed to departure. They go to Channex with the prices, and the hotel's own online booking enforces them (SQL `stay_problem`, same logic as `stayProblem` in domain/pricing.ts). Staff bookings only show a warning.
  - Room count and adults: `room_types.max_adults` (default 2). `count_of_rooms` and `occ_adults` are kept in the snapshot and sent with `PUT /room_types/{id}` only when they change (min 1 each; `default_occupancy` is deprecated and not sent). Adding rooms later now updates Channex.
  - Instant bookings: `POST /api/channex/webhook` checks the `X-Channex-Webhook-Secret` header against the Cloudflare secret `CHANNEX_WEBHOOK_SECRET` (min 20 characters) and then runs `pollBookings` at once. The 10-minute poll stays as the backstop. Channex's webhook create endpoint is not in their public docs, so the webhook is added by hand in the Channex site (Organization > Webhooks > Global, event mask `booking`, callback `https://<site>/api/channex/webhook`, header `X-Channex-Webhook-Secret`).
  - Money: `reservation_site_pay` (per reservation: the site collects or the hotel collects, and the site's total), `site_payouts` (what a site has paid the hotel, entered by owner/manager). `site_money` per site: bookings, who collected, commission (percent from Rates and items) and what the site still owes (checked-out guests the site collected for, less commission, less payments).
  - Booking sites screen (Rooms > Booking sites, owner and manager): connection state, last send, room types and adults per room, the money table and payments.
  - Not built: a per-hotel list of connected channels (needs Channex's channels API), tax on site bookings, online payment (Razorpay).

## Test account (staging.channex.io)
Property "Moonshine Alaska" with a placeholder room type "hotel" (22 rooms, 50 adults) and rate plan "standard" (2500 INR). Placeholders only; the HMS will create the real ones.

## Next
1. DONE (see Built; capacity is now per room type).
2. DONE (see Built, step 2).
3. DONE (see Built, step 3).
4. DONE (see Built, step 4).
5. Channex certification (the 14 tests are listed at docs.channex.io; the code now supports them),, then a real hotel. Ask Channex support the certification tests and whether MakeMyTrip/Goibibo work for Indian hotels.
