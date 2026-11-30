# Stage 1.2: setup wizard, room board, reservations

## Run it
- Tests: `bash supabase/tests/run.sh` (database, 100+ checks) and `node --experimental-strip-types --no-warnings app/test/data.test.ts` (11 checks)
- Regenerate the wizard-to-database test: `node --experimental-strip-types --no-warnings app/test/gen-setup-sql.ts`
- Try the app with sample data, no server: `cd app && node build.mjs dev`, open `app/dist/dev/index.html`

## What is tested here and what is not
- Tested: all database rules, the wizard's real output through `create_hotel_from_setup`, the in-browser data layer, and the screens driven in Chrome (setup, board, out of order, booking, double-booking, cancel, mobile).
- NOT tested: `app/src/data/supabase.ts` and `app/src/main.tsx` (sign-in) against a live Supabase project. This workspace cannot install `@supabase/supabase-js`. First live run: create a Supabase project, run the four migrations in order, set `SUPABASE_URL` and `SUPABASE_ANON_KEY`, `npm install`, `node build.mjs prod`.
- Screens are not type-checked (no React type packages here).

## Known gaps
- Check-in, key cards, billing, housekeeping, reports are greyed out in the menu (Stages 1.3 to 1.6).
- Area-by-area key access is collected in setup but the encoder cannot write it yet (see `lock-sdk-notes.md`).
- No offline mode yet (Stage 1.7). No Hindi yet (Stage 1.8).
