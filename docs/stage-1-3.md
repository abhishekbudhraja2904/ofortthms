# Stage 1.3: check-in and key cards

Stage 1.3 was not spelled out anywhere, so I took it to be the next two greyed-out menu items:
check-in and key cards. Billing, housekeeping, check-out and reports stay for 1.4 to 1.6.

## Run it
- Database: `bash supabase/tests/run.sh` (146 checks, 36 of them new in `stage1_3.sql`)
- Data layer: `cd app && node --experimental-strip-types --no-warnings test/data.test.ts` (18 checks)
- Lock helper contract: `node --experimental-strip-types --no-warnings test/lock-contract.test.ts`
- Try it: `cd app && node build.mjs dev`, open `app/dist/dev/index.html`. The dev build has a fake encoder;
  in the browser console `__lock.encoderConnected = false` or `__lock.failNextVerify = true` shows the error paths.

## What it does
- **Check-in** (Front desk arrivals list, or the new "Check-in and keys" page): opens the stay and its bill,
  picks a room if the booking has none, refuses future arrivals, out-of-order rooms and occupied rooms.
  A room that is not marked clean asks for "Check in anyway". Safe to retry.
- **Keys**: writes the card through the helper with the room's lock number and the stay's dai, waits for the
  helper to read it back, and only then records it. A card that does not read back is not recorded.
- **Lost key**: gives the stay a new dai, writes a new key, marks the older keys of the stay as replaced
  (they share the old dai), and offers to write a lost-card card. The screen says the lock still accepts the
  old key until the new one is used at that door. `lock_enforcement` stays `unconfirmed`.
- **Lock number** per room: entered once in the room's details (owner or manager; the database enforces 8 digits, unique per hotel).

## What is tested and what is not
- Tested: the database rules, the in-browser data layer, the mock helper contract, and the screens driven in
  headless Chrome (check-in, key, second key, lost key, lost-card card, encoder unplugged, failed read-back,
  stay past its check-out time).
- NOT tested: against a live Supabase project (same as 1.2; `check_in`, `rekey_stay`, `register_card` and the
  `getStay` query in `supabase.ts` run only against the local Postgres tests), and against the real DLL. The real
  Windows helper still does not exist; the HTTP contract (v1.1) is what it must follow.
- Screens are not type-checked (no React type packages here).

## Decisions I made (change any of them)
- Check-in is allowed only on or after the booking's arrival day. Early arrival needs the booking changed first.
- Keys last until the stay's check-out time at the hotel's check-out hour. No grace period.
- After a lost key, all keys of that stay are re-coded (the DLL gives them one shared dai), so the guest's other
  keys must be made again. The screen says so.
- A stay past its check-out time cannot get a new key (it would already be expired). There is no "change
  check-out time" yet, so late check-out needs that built (1.4, with billing).

## Known gaps
- Check-out, billing, housekeeping, reports: 1.4 to 1.6. Early check-out marks keys as ended in our records only.
- Helper pairing: the token is set once in the browser console (`localStorage.ofortt.helperToken`). No pairing screen.
- Cards for staff, master, floors, common areas: the DLL cannot do them until the maker documents them.
- `coID` (hotel ID) is the helper's config, learned once from a door-opening card. Not handled in the HMS.
- Still waiting on the lock maker (see `lock-sdk-notes.md`): dai overwrite behaviour, `LimitCard` delivery to doors,
  licence for shipping the DLL, 64-bit build.
