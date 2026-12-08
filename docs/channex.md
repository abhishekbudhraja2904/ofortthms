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

## Test account (staging.channex.io)
Property "Moonshine Alaska" with a placeholder room type "hotel" (22 rooms, 50 adults) and rate plan "standard" (2500 INR). Placeholders only; the HMS will create the real ones.

## Next
1. DONE (see Built). Open: room type capacity (the HMS has none; every room type is sent as 2 adults) and rate plan occupancy.
2. Push availability and rates (every booking, cancel, block, check-out triggers an update; nightly full update; retry and alert on failure).
3. Poll and acknowledge bookings; reservation gets source, OTA booking number, prepaid or pay-at-hotel. Changes and cancellations update the existing reservation.
4. OTA money: what each OTA owes the hotel, commission per booking.
5. Channex certification, then a real hotel. Ask Channex support the certification tests and whether MakeMyTrip/Goibibo work for Indian hotels.
