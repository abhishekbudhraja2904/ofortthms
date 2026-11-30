# OFORTT HMS: where things stand (30 Nov 2026)

Owner: Abhishek (Daftar Labs), for OFORT Technologies. UI stays English only (decided).

## Live
- Code: github.com/abhishekbudhraja2904/ofortthms (branch main). Claude can push to it.
- Hosting: Cloudflare Workers (static assets), project `ofortthms`, builds from main on every push.
  Settings there: root dir `app`, build `npm install && node build.mjs prod`, deploy `npx wrangler deploy`,
  build variables SUPABASE_URL and SUPABASE_ANON_KEY (publishable key only).
- Address: ofortthms.abhishekbudhraja1.workers.dev (kept for now).
  Wanted later: ofortthms.daftarlabs.in. daftarlabs.in is NOT on Cloudflare, and a Worker custom domain needs Cloudflare DNS for the zone.
  Moving the whole zone could break Hermora, the company site and demo sites, so do it only with every DNS record listed first. Decided 30 Nov: not now.
- Database: Supabase project houhqfzjlmtjssiapxhh; migrations 0001 to 0006 all run.

## Built and checked on the live hotel
Setup wizard (per-floor room counts), bookings, check-in and key panel, billing, GST invoice, check-out,
change check-out date, housekeeping, rooms and floors editor, reports, clear sign-in errors.
Docs per stage: docs/stage-1-2.md to stage-1-6.md. Lock rules: docs/lock-sdk-notes.md.

## Working style the user wants
One step per message. Paste-ready commands, no downloads where avoidable. He is a designer on Windows (cmd), not deeply technical.

## Next
- Stage 1.7 offline mode (not started): front desk keeps working without internet, syncs later.
  Existing hooks: client_ref idempotency on bookings, check-ins, charges and payments; invoice series per PC.
- Real Windows key-card helper (.NET 8, 32-bit DLL): needs answers from the lock maker (docs/lock-sdk-notes.md).
- Not built: credit notes, CSV export, day close, assigning housekeeping tasks to people.
