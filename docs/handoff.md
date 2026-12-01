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

## Stage 1.7 offline mode: built on branch `stage-1-7-offline`, not on main yet
Details and limits: docs/stage-1-7.md. Decided 1 Dec: core desk work plus check-out offline; provisional bill offline, real GST invoice numbered by the server on sync.
To go live: (1) run supabase/migrations/0007_offline.sql in the Supabase SQL editor, (2) merge the branch into main (Cloudflare then builds it), (3) try it on the live hotel with the browser's offline switch (DevTools, Network, Offline).
Not tested against live Supabase: snapshot queries, rekey_stay over the API, the built app's service worker on Cloudflare.

## Next
- Confirm with an accountant that provisional bill then later GST invoice is acceptable.
- Real Windows key-card helper (.NET 8, 32-bit DLL): needs answers from the lock maker (docs/lock-sdk-notes.md).
- Not built: credit notes, CSV export, day close, assigning housekeeping tasks to people.
