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
| `POST /v1/cards/lost` | Write a lost-card card: `{ reference, dai, validFrom, lostCardIds[] }` (exactly ONE id per card: the DLL names one card). Works for guest keys and master cards. Needs a blank card. Idempotent on `reference`. Reply carries `lockEnforcement: "unconfirmed"` |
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
- The real helper is helper/KeyCardHelper.cs (C# 5, 32-bit, built with the compiler that ships with Windows, see helper/build.bat). It calls the lock maker's proRFL.DLL directly, which is the route eZee uses. Proven on a real lock with helper/KeyCardTest.exe on 1 Dec 2026.
- v0.1.0 does: status, issue (guest cards only), cancel (record only, `lockEnforcement: "unconfirmed"`), replace (issue + cancel record), list. It refuses to write over a card that is not blank or a guest card. It reads every card back and returns `verified: true` only when lock number and expiry match (the card keeps the year modulo 16, so the year is compared modulo 16).
- `POST /v1/cards/lost` (7 Dec 2026): written but NOT yet tested through the helper. OFORT's own software did it for a master card at a door (Lost Card button, ID typed in "Card No."). Test with the test tool, menu 11, before trusting it.
- Setup: `SetupHelper.bat` learns the hotel number from a door-opening card and creates the pairing code (kept in helper-config.txt next to the program, never in the repo). The HMS pairs with the code on the Check-in and keys page; it is stored in that browser only.
- The helper listens on 127.0.0.1 only and answers CORS preflights (including Private Network Access). Chrome may ask the user to allow the site to reach devices on the local network; they must allow it.
- Never reverse-engineer card formats; use only the lock maker's DLL.

## Staff cards (added 2 Dec 2026, UNVERIFIED at a door)
`POST /v1/cards/issue` also takes `cardType: "master"`, or `cardType: "staff"` with `staffKind: "floor" | "building"`, `building` (0-15), `floor` (0-98, floor cards), optional `hoursFrom`/`hoursTo` (`HH:MM`, default all day), `deadbolt`, `publicDoors`, `dai` (default 1). The helper writes the card with the DLL's FloorCard, BuildingCard or MasterCard and reads it back; `verified: true` means only that the card reads back as the right KIND. The lock maker has not documented these calls: the number of details was read from the DLL, and what each one means is a best guess. What the card opens, and when, must be checked once at a door.

## Check-out card (added 2 Dec 2026, UNVERIFIED at a door)
`cardType: "checkout"` (needs only `reference` and `issuedBy`) writes a Check-out (terminate) card with the DLL's CheckOutCard (6 details read from the DLL: slot, dai, a time, output). The time is now; the guess is that guest cards made before it stop opening a door where this card is swiped. Verified only as "reads back as a terminate card".

## Card desk (added 2 Dec 2026)
`POST /v1/cards/read` (body `{}`) reads the card on the encoder and changes nothing. It returns `encoderCardId`, `kind` (blank, guest, master, floor, building, emergency, checkout, lost, setting, other), `kindName`, for guest cards `lockNo` and `validUntil`, and `record` when the helper made the card. Errors: `ENCODER_NOT_CONNECTED`, `NO_CARD_ON_ENCODER`.
`POST /v1/cards/erase` (body `{}`) wipes the card on the encoder with the DLL's CardErase, reads it back and only succeeds if it reads as blank, then closes the helper's own record of that card. Never touches any card that is not on the encoder.
