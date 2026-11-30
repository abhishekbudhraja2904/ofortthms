# Front-desk helper: HTTP contract (v1.1)

The HMS (in the browser) talks to the helper on `http://127.0.0.1:8765`. The mock
(`helper-mock/server.mjs`) and the real Windows helper must both follow this.
`test/lock-contract.test.ts` is the executable version of this document.

Auth: `Authorization: Bearer <pairing token>` on every call. The token is created when the
helper is paired with a hotel. The helper listens on localhost only.

| Call | Purpose |
|---|---|
| `GET /v1/status` | Helper version, encoder connected, lock software reachable |
| `POST /v1/cards/issue` | Write a guest card, read it back, return it. Idempotent on `reference`. Needs `room`, `lockNo` (8 digits), `dai` (0-255); optional `cardSlot` (0-15, the helper picks one if left out), `deadbolt`, `publicDoors`. The reply has `encoderCardId` and `verified: true` |
| `POST /v1/cards/lost` | Write a lost-card card: `{ reference, dai, validFrom, lostCardIds[] }`. Idempotent on `reference`. Reply carries `lockEnforcement: "unconfirmed"` |
| `POST /v1/cards/cancel` | Mark a card cancelled |
| `POST /v1/cards/replace` | Issue a new card and cancel the old one in one step |
| `GET /v1/cards?since=<iso>` | Cards the helper has issued; used to sync the card log to the cloud |

Errors: `{ "error": { "code", "message" } }` with codes `ENCODER_NOT_CONNECTED`,
`NO_CARD_ON_ENCODER`, `INVALID_REQUEST`, `CARD_NOT_FOUND`, `LOCK_SOFTWARE_ERROR`, `CARD_VERIFY_FAILED` (written but did not read back: nothing is recorded, use a fresh card), `RATE_LIMITED` (encoder takes at most 16 cards a minute).
The client adds `HELPER_UNREACHABLE` when nothing answers.

## Rules
- v1.1 follows `lock-sdk-notes.md`: one `dai` per stay shared by all its keys; a replacement key gets a different `dai`.
  The HMS asks the database for the stay's dai, writes the card through the helper, and records the card
  (`register_card`) only after the helper says `verified: true`.
- Cancel and replace return `lockEnforcement: "unconfirmed"`. Offline locks may keep
  accepting the old card until the replacement is used or the lock is synced by handheld.
  This is to be confirmed with the lock maker. Never show "instant cancel" in the UI.
  The same caution applies to early check-out.
- Never reverse-engineer card formats. The real adapter only calls the lock maker's
  official API (document still to be obtained from OFORT / the lock maker).
- The helper is the only component that touches the lock software. If the official API
  turns out to be cloud-hosted rather than local, the same `LockProvider` interface is
  implemented directly in the cloud and the helper shrinks to encoder access only.
- No .NET SDK is installed in this workspace, so the real helper (planned: .NET 8) cannot
  be compiled here. It is built after the API document arrives.
