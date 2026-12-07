# proRFL.DLL (proUSB Interface V0921): what it can and cannot do

Source: the vendor's own pack (Explanation.doc, Delphi and VB6 sample code, DLL export list).
Nothing was disassembled or run. Verified against the sample code.

## Shape
- 32-bit Windows DLL, `stdcall`, loaded by the front-desk helper. So the helper must be built as **x86 (32-bit)**.
- Needs `d12.dll`, `d12c.dll`, `AESDIT.dll` next to it. `MFC42D.DLL` / `MSVCRTD.DLL` in the samples are
  debug runtimes: do not ship them.
- Everything is synchronous and works on **the card currently sitting on the encoder**.
- Buffers: 128-char C strings. Dates `YYMMDDHHMM`. Return 0 = success.

## Calls we need
| Our action | DLL call | Notes |
|---|---|---|
| Connect | `initializeUSB(1)` (proUSB) | Call once before anything. `CloseUSB` to release. |
| Beep | `Buzzer(1, t)` | t in 10 ms units |
| Read card on encoder | `ReadCard(1, buf)` | Must start with `551501`. Card ID = chars 25-32. |
| Hotel ID (coID) | derived from a door-opening card | `coID = hex(chars 9-10) * 65536 + hex(chars 11-14) mod 16384`. All-F card ID = blank card. |
| Issue guest card | `GuestCard(1, coID, cardNo, dai, deadbolt, publicDoors, begin, end, lockNo, outHex)` | Returns the card hex string. |
| Verify | `ReadCard` about 1 s later, compare with `outHex` | Vendor says the write may not have happened even on success. Helper must verify. |
| Check a card | `GetCardTypeByCardDataStr`, `GetGuestLockNoByCardDataStr`, `GetGuestETimeByCardDataStr` | Return codes 1 invalid, 2 not this hotel, 3 not a guest card. |
| Erase card | `CardErase(1, coID, outHex)` | Physical card must be on the encoder. |
| Lost card | `LimitCard(1, coID, cardNo, dai, begin, lostCardIdBytes, outHex)` | Writes a "lost card" onto a card. See below. Declared in the VB6 file only, not in the manual. |
| Door logs | `ReadRecord`, `GetOpenRecordByDataStr` | Reads a handheld **recorder**, not live doors. 224 records per lock. |

## Rules that shape our design
1. **No remote cancel.** Locks are offline. A card stops working only when:
   - a newer card for the same room with a different **dai** is used at that door ("overwrite"), or
   - a **lost-card** (`LimitCard`) card carrying the old card's ID is shown at that door, or
   - the card expires (the check-out time written on it).
   So early check-out and lost cards are *not* instant. UI wording must say so. `lockEnforcement` stays `unconfirmed`.
2. **Dai per room.** Dai is 0-255. All keys of one stay in one room share the same dai. A replacement for a lost
   key gets a *different* dai (that is what kills the old key once the new one is used). We must store the
   current dai per room and per stay. Whether the lock compares "different" or "newer" is for the maker to confirm.
3. **Lock number** is 8 digits from the vendor's lock management system, example `01020399` = building 01,
   floor 02, room 03 (the last two digits unexplained). Each room needs its `lock_no`, entered once at setup.
4. **Card slot** `cardNo` 0-15, "at most 16 cards in one minute". The helper rotates it and rate-limits.
5. **Access options are only**: deadbolt yes/no, public doors yes/no. Nothing per area. Our card groups and
   per-area access (lift, gym ...) cannot be written with this DLL. Floor, building, group, master and emergency cards
   exist as exports (`FloorCard`, `BuildingCard`, `GroupCard` ...) but are undocumented. Do not use until the maker documents them.
6. **Check-out time is on the card.** Expiry is the only automatic cutoff.
7. **Door logs** need someone to carry a recorder to the door. No live "who opened" feed in v1.

## Open questions for the lock maker
1. Does a newer card (different dai) cancel older ones only after it is first used at that door? Any other way?
2. Is `LimitCard` the supported way to blacklist a lost card, and how does it reach each door?
3. Documentation for `FloorCard`, `BuildingCard`, `GroupCard`: can we issue floor or common-area cards?
4. Licence: may OFORT ship this DLL inside OFORTT HMS for every hotel? Any per-hotel fee or key?
5. Meaning of the `pdoors` flag and of the last two digits of the lock number.
6. A 64-bit build, or is x86 only for good?
7. Is a technical contact available for the first test at a real door?

## Changes this causes in our plan
- Helper contract v1.1: `issue` takes `dai`, `lockNo`, `cardSlot`, `deadbolt`, `publicDoors`; add `POST /v1/cards/lost` (writes a lost-card card);
  `cancel` becomes "mark in our records, tell staff what is still needed at the door".
- Schema: add `rooms.lock_no`, `stays.dai`, `key_cards.card_id`, `key_cards.card_slot`; keep area access as "not supported by encoder" for now.
- Helper config holds `coID`, learned once from a door-opening card.

## Confirmed by OFORT, 1 Dec 2026 (told to the user in conversation)
- Lost card: when a new card is assigned for the room, the lock forgets the old card.
- Additional cards, the master card and the housekeeping card keep working. A lost-card replacement does not touch them.
- This matches how the HMS works: a new dai for the stay cancels earlier guest cards with a different dai; cards with the same dai (extra keys) stay active; master and housekeeping cards are not guest cards and are never touched.
- Confirmed by OFORT, 1 Dec: the old card is blocked once the new card is used at that door. Until then the old card can still open it. So the HMS must keep showing lost cards as "not confirmed" until the new card has been used at the door, and must never claim instant cancel.

## More answers from OFORT, 1 Dec 2026 (told to the user in conversation; software seen: PCLMS-V9.27C, "Card Lock Management System")
- Their software menu: Reception, Door Lock Configuration, System Parameter Management, Building Management, Card Key for Staffs, Report, USB Help.
- Lost master card: it cannot be deactivated. The only remedy is to issue a new master card. (Not yet asked: does the new master card have to be used at each door, like a guest replacement? How does the old one get blocked?)
- Their software can make guest, housekeeping and common-area cards. No specific instructions are available for the housekeeping and common-area commands, so we do not write those from the HMS yet.
- A card can open only some areas. A housekeeping card can be limited to certain hours or days.
- Lost-card command (`LimitCard`) is the supported way to block a lost guest card and issue a new one.
- To set up a new lock in the software and encoder, a system card is needed, and if required a clock card and a guest card.
- A card's end date can be changed. (To confirm: by rewriting the same card at the encoder.)
- Both programs (HMS and the card-writing software) go to the hotel. A special code syncs the encoder to the software. (To confirm: is this the hotel code (coID) in the notes above, or something else?)
- Only a 32-bit build exists. Helper must be x86.
- Technical contact: OFORT's own technical person (name still to be filled in).
- Indian guests also need an ID record, not only foreign guests.
- Support for the HMS: the user (Abhishek, Daftar Labs).

## Answers from OFORT, 1 Dec 2026 (second round)
- An old master card is never blocked, even after a new master card is issued. A lost master card stays dangerous for good. The HMS must say so plainly.
- The "special code" that syncs the encoder to the software starts with 01C6 (full value not shared, and it should not be pasted into chat or stored in the repo). It is NOT in these notes. The DLL's own hotel number (coID) is worked out from a door-opening card, not typed in. Unknown yet whether 01C6... is that card data or a separate code. To find out: where the code is entered, how long it is.
- Decisions by the user: pricing is his call; the police form is the hotel's own legal duty and is not built; ID retention will follow what eZee does (not verified), kept as a per-hotel setting.

## How an encoder is activated (told by the user, 1 Dec 2026)
- The customer gets a download link for OFORT's lock management software. The encoder is sent by parcel.
- Each encoder has a code on its back (starts with 01C6, differs per encoder). OFORT types it into a separate OFORT-only tool, which produces a password. The customer types that password into the lock management software. That password links this encoder to that software login.
- So "01C6..." is the per-encoder code, not the hotel number the DLL works out from a card. Never store the code or the password in the repo, the HMS database or chat.
- Open for OFORT: does the activation live in the encoder itself, or in the software on that PC? After activation, can another program (our helper, through the DLL) use the same encoder, or only OFORT's software?

## IMPORTANT change to the plan (OFORT, 1 Dec 2026)
- Other software can write cards only by going through OFORT's lock system as the backend. The activation is stored in OFORT's software, not in the encoder. Moving to a new PC needs only a simple log-in.
- So the Windows helper should NOT call proRFL.DLL directly. It should talk to OFORT's lock management software. The DLL notes above stay as background on what the encoder can do.
- Unknown, to ask OFORT: how does another program talk to their lock system (an API, a local program with commands, a shared database, files)? Is there documentation or an example from another integration? Does it also cover housekeeping and common-area cards? Who is the technical contact?
- docs/helper-contract.md was written for the direct-DLL plan and must be revised once this is known.

## Files received 1 Dec 2026 (Delphi demo project of the same kit)
- Project1.* / Unit1.* are the vendor's Delphi demo of proRFL.DLL. docs/vendor-sample-Unit1.pas.txt already holds the same code. proRFL.lib only imports three names (a_hex, hex_a, proTest). No API document for talking to OFORT's lock software is in this set.
- The demo's card-type reader names the types a card can be: 0 reset, 1 record, 2 lock-number setting, 3 clock setting, 4 lost, 5 group-number setting, 6 guest, 7 terminate, 8 group, 9 and E unknown, A emergency, B master, C building, D floor, F blank. There is no "housekeeping" type: it is probably a group or floor card. Ask OFORT which.
- The demo's "public doors" flag is 0 in one copy of the sample and 1 in another, so its meaning is still unconfirmed.

## The kit archive and a likely reading (1 Dec 2026)
- The user supplied `proUSB_InterfaceV0921_DLL (EN)_1.rar`, and says eZee was given this same pack. It holds proRFL.dll, proRFL.lib, d12.dll, d12c.dll, AESDIT.dll, Explanation.doc, Delphi and VB6 demo sources and a demo Project1.exe. The sources were already in docs/. (No RAR tool in the workspace, so the archive was not unpacked here; names read from its index.)
- Likely meaning of "go through OFORT's lock system": the demo itself says lock numbers come from the Card Lock Management System (PCLMS), and the encoder is activated in PCLMS. The DLL would then write cards while PCLMS supplies the setup. Not proven.
- First real test (no door needed): on the PC where the encoder is activated, close PCLMS, unpack the kit, run the vendor's Project1.exe, press "Step 1: initialize USB" and "DLL's Version". Success means the DLL can use an activated encoder. Failure code means we need OFORT's help.

## First encoder test, 1 Dec 2026 (user's own PC)
- Vendor demo (VB6 build, "RFLock"), proUSB selected, encoder plugged in and lit: "Initialize USB failure, Error Code 1". The manual does not say what code 1 means. Without an encoder plugged in the result was the same code 1.
- OFORT's lock software (PCLMS) was NOT installed on this PC, so the encoder was not activated here. Not yet known whether activation is what is missing.
- Next test: on a PC with OFORT's software installed and the encoder activated (close PCLMS first), run the demo's "Step 1: initialize USB" and "DLL's Version". Ask the lock maker through OFORT what code 1 means.

## Second encoder test, 1 Dec 2026 (same PC, after installing OFORT's lock software)
- After installing OFORT's lock software on the PC, the vendor demo's "Initialize USB" returned success (earlier: error code 1 without it).
- So the encoder needs OFORT's software installed on the PC (probably for its driver and/or activation) before the kit can open it. Not yet known: whether a log-in or activation password was also needed, and whether the software must be closed while our helper runs.
- Hotels get OFORT's software free with the locks, so this fits: the HMS helper runs on a PC that already has it.
- Detail: the user installed OFORT's software AND logged in on that PC before "Initialize USB" succeeded. Cannot tell yet whether the install alone would be enough or the log-in (activation) is what unlocked the encoder.
- Detail: OFORT's software was OPEN while the demo's "Initialize USB" succeeded, so the demo and OFORT's software can both be running. (Only opening the reader was tested, not writing a card at the same time.)
- DLL version reported on the test PC: proUSB-V9-20110822.

## OFORT's lock software (PCLMS-V9.27C), screens seen 1 Dec 2026 (user's photos; demo data "Holiday Inn", 1 room)
- **Room status / chart:** statuses Vacant, Hour Used, Reservation, Rented Remind, Cleaning Room, Maintenance, Guest, Guest Group. Table columns: Floor No., Room No., Type, Status, Lock No. PCLMS is its own small front desk (Reception); the HMS replaces that.
- **Building Management:** list of buildings, rooms per building with Floor No., Room No., Type, Day Price, Hour Rate Start and Price, Status, Cards Num (10 in the demo), Lock No. Lock number is 8 digits (building, floor, room). The demo room shows 01010101 here but 01010199 on the room-status screen: last two digits differ (01 vs 99), meaning unknown.
- **Door Lock Configuration:** setup cards: System Card (the usual one), Room No. Setting Card, Clock Setting Card, Group No. Setting Card. Each has Card Holder and Memo. F12 shows "Cover Function (DAI=0)". Needed to set up a new lock.
- **Card key for staff:** Keys for open door: Floor, Building, Master, Emergency, Group card. Functional cards: Record, Lost, Terminate. Fields for a floor card: Holder, Building Name, Floor No., Date of Expiry, Operation Time (from-to hours, e.g. 00:00-23:59), Memo, tick boxes "Unlock Public Door" and "Unlock Deadbolt Locked". F12 on Memo reads the DAI from a card. So a housekeeping card is most likely a Floor (or Building or Group) card with operating hours: to confirm.
- **System Maintenance:** Options: Hotel Name, DB backup path, Check-Out time (12:00), VIP Check-Out (14:00), check-out goes to Vacant or Cleaning status, "Guest card can open a door whose deadbolt is locked". Tab System Registe: shows a Device No. that is told to the vendor to receive a serial entered in four boxes. Reinstalling needs a master card that opens a door on the reader. Tab Operator Management: Super Administrator, Administrator, Manager, General Operator. (The Device No. and serial are credentials: kept OUT of the repo and chat.)
- **Report of Open Door:** columns Card ID, Holder, Time, Type, Memo, DATA (records read from a handheld recorder). Other report types not seen yet.
- New questions for OFORT: (1) why the lock number's last two digits differ between screens, (2) what the Terminate Card does at a door (is it how an early check-out is done?), (3) which card type is the housekeeping card, (4) what Cards Num per room means (maximum guest cards?), (5) the other report types. Not yet photographed: the Reception screen.

## Lock number layout (user, 1 Dec 2026)
- Room numbers run 101, 102, 103 on floor 1 and 201, 202, 203 on floor 2. So in 8-digit lock number 01010101 the pairs are building 01, floor 01, room 01 (room 101), matching the vendor VB demo label ("Building 01, Floor 02, Room ID 03"). The final pair is still unexplained: 01 in Building Management but 99 on the room-status screen for the same room. Ask OFORT. Until then lock numbers are typed or imported per room, never guessed.

## How a lock learns its room (from Abhishek, 1 Dec 2026)

- A new lock is registered by showing the system card 3 times, then one guest card made for a room. The lock adopts that room's identity from the card (a card for room 101 makes the lock "room 101"; a card for 102 makes another lock "room 102").
- So the lock number lives in OFORT's software and on the cards. Nothing is typed into the lock.
- Decision at the time: link by room number. SUPERSEDED: see the Conclusion at the end (the DLL route needs the lock number).
- Installing/registering new locks stays in OFORT's software, never in the HMS (a wrong card could set a lock to the wrong room).
- Risk: room renamed in one system and not the other -> cards for the wrong door. Plan a room-list match check later.
- Open question for OFORT: when another program asks for a guest card, does it send room number or lock number? Any example from the eZee integration?

## OFORT answers (1 Dec 2026, via Abhishek; the room-number points are superseded by the Conclusion below)
- Someone at OFORT said another program sends the room number and OFORT's system handles the lock number. That describes OFORT's own lock software, not the DLL kit that eZee was given.
- Housekeeping card = a floor card or a building card (so no separate card type). The Staff cards register keeps "Housekeeping card" only as a convenient label.
- Terminate card stops a card from opening the locks it is assigned to. Not assumed instant: locks are offline, so it probably has to be shown at each door (to confirm). The HMS must never say "cancelled at the lock".

## Conclusion (1 Dec 2026): the integration is the direct DLL route
- OFORT does not know how eZee integrated. eZee was given only the proUSB DLL kit (proRFL.dll etc.), so the DLL kit is the integration route we use. OFORT's "room number" answer came from people who work in their own lock software and does not describe what the DLL needs.
- The DLL's GuestCard needs: hotel number (coID, learned from a door-opening card), card slot, dai, deadbolt, public doors, begin and end time, and the 8-digit LOCK NUMBER. So the HMS does need each room's lock number (rooms.lock_no): read it from PCLMS's Building Management screen. The earlier change that dropped the lock-number requirement was reverted for this reason.
- Open until tested on a real lock: whether the lock number ends 01 or 99 (PCLMS shows 01010101 on Building Management and 01010199 on Room Status for demo room 101). Try both at the door.
- Step 1 is helper/KeyCardTest.cs + helper/build.bat: a text-menu Windows tool (32-bit, built with the C# compiler that ships with Windows) to check the encoder, learn the hotel number, write a guest card with read-back verification, look at and erase cards. NOT compiled or run in this workspace (no .NET here). The kit's DLL files are not in the repo (licence question to OFORT still open).
- Step 2 (after a successful door test): the same program serves the HTTP helper contract (docs/helper-contract.md) so the HMS can make cards.

## First encoder tests (1 Dec 2026, PC with the proUSB encoder)
- helper/KeyCardTest.exe built and ran. Library version proUSB-V9-20110822. Encoder opened (the first attempt failed with code 1, a later one succeeded without any change by us; cause unknown, possibly another program holding the encoder).
- Hotel number (coID) learned from a door-opening card; kept only in keycard-test-settings.txt on that PC.
- Guest card write: GuestCard returned success. Reading the card back showed the right lock number and the right month/day/time, but the YEAR read back as 10 instead of 26. The card seems to keep the year modulo 16 (26 mod 16 = 10). Our read-back check was changed to compare the year modulo 16. An older demo card with expiry "1101251200" may therefore mean 2027, not 2011. To confirm at a real door.
- Lock number seen on the demo cards: 03010606 (maybe building 03, floor 01, room 06, then 06 again). Not understood yet.

## FIRST REAL-DOOR TEST PASSED (1 Dec 2026)
- A guest card written by helper/KeyCardTest.exe through proRFL.DLL (hotel number learned from a door-opening card, lock number taken from OFORT's software, dai 5, slot 0, deadbolt yes, public doors no, 24 hours) OPENED the test lock. The read-back check had said VERIFIED.
- So the direct DLL route is proven for guest cards. The HMS can make working guest cards.
- Not yet tested: a second card with a different dai (old card blocked after the new one is used), extra card with the same dai, lost-card card (LimitCard), erase, writing while OFORT's software is open or closed, what the lock does with the year (stored modulo 16).
- Next: turn the tool into the helper the HMS talks to (docs/helper-contract.md), with the hotel number kept in its own config.

## First HMS-made card did NOT open the lock (1 Dec 2026): begin time must be the time of issue
- Symptom: card made from the HMS (dai 1, begin = the stay's check-in time 4:02 pm, earlier than a test card written at about 4:55 pm for the same lock) did not open the door, and the lock then no longer accepted the earlier working card (the lock had registered the new card and forgotten the old one).
- Hypothesis (fits the vendor sample's comment "BTime = the time of issue card"): the lock treats the begin time as the issue time and uses it to tell a newer card from an older one. A card whose begin is OLDER than the last card it knows is refused.
- Fix: helper writes begin = now (the moment of writing), never the check-in time. To confirm at the door.
- Implication: to replace a card, write a new one now; the new begin time is later than the old one's.

## CONFIRMED (1 Dec 2026): HMS-made key card opens the real lock
- After the helper wrote the time of issue (now) as the card's start time, a card made from the HMS ("Make another key", room 201) opened the lock. So begin time = time of issue is correct, and a newer card replaces an older one.
- Whole chain proven on a real lock: HMS in the browser -> local helper (KeyCardHelper.exe) -> encoder -> card -> door.
- Still untested: lost-key flow (new dai) end to end, old card refused after the new card is used, extra card with the same dai, checkout/expiry behaviour, helper running at Windows start, lost-card card (LimitCard) and staff/master/floor cards through the helper.

## More door tests (1 Dec 2026, reported by Abhishek)
- Lost-key flow (mark lost, new key with a new dai, use it): works, old key blocked after the new one is used.
- Extra key with the same dai: reported as working ("I guess"); not carefully confirmed.
- The original OFORT-made card (lock 03010606) was blocked by our test cards (newer card wins). It was restored by making a new card for that room on the same physical card in OFORT's software. LESSON: never test HMS keys on a door where an important card must keep working.
- Helper start at Windows sign-in: helper/InstallAutoStart.bat (hidden, via the Startup folder) and RemoveAutoStart.bat. Not yet tested.

## Fresh-PC setup lessons (2 Dec 2026)
Setting up the helper in a new folder (C:\OFORT HMS) on the encoder PC, then registering a brand-new lock, worked. Things that went wrong on the way:
- **"DLL not found" in a new folder** although proRFL.dll, d12.dll, d12c.dll and AESDIT.dll were present: the lock maker's own folder holds other files the DLLs depend on. Copying every file from that folder (skip existing) fixed it. Work out which extra files are needed before giving this kit to another hotel.
- **Port 8765 already in use**: an older helper from the earlier folder was still running. End KeyCardHelper.exe in Task Manager first.
- **401 from the helper**: the browser kept an old pairing code (localStorage "ofortt.helperToken"). Clear it (console: `localStorage.removeItem("ofortt.helperToken"); location.reload()`) and paste the code from SetupHelper.bat again. The setup button is hidden while an old code is stored.
- **"Card did not read back correctly"** from the HMS while KeyCardTest.exe was open: only one program may use the encoder at a time. Close the test tool before using the HMS.
- **Hotel number** was learned (test tool option 2) from an existing guest card that no longer opened any door: the hotel number stays on a card even when it is superseded or expired. A brand-new hotel with no card yet needs OFORT's software once (system card, then one guest card) before the number can be learned.
- Open question: whether the kit can write a system card, so the HMS could register new locks with no OFORT software at all. Ask OFORT.

## Lock-number matching tests (2 Dec 2026, one lock, after a system card shown 3 times with a final extra beep)
Cards written with the test tool (all read back VERIFIED unless noted), shown at the same lock:
- 01010201 opens, 01010202 opens, 01010301 opens
- 01019999 does NOT open (verified on the card as written)
- 02020301 does NOT open
- 55555555 was NOT carried: the card read back 07555555 (first two digits seem to keep only 4 bits, 55 -> 07). Does not open. Lock numbers with a first pair above 15 are altered by the encoder.
Conclusions so far: the lock does check the lock number, but not by exact match; three different numbers opened one lock. Rule unknown (building/floor part checked? room part range? last two digits ignored?). Do NOT claim room-level separation until OFORT explains the matching rule or real room numbers show the pattern. Bulk entry should later validate first pair <= 15 once the format is confirmed.
Questions for OFORT: how is the 8-digit lock number on a guest card matched at the lock, which digits are checked, and what does the system card do to the lock.

## What OFORT's lock software text file tells us (Language_Eng_Traci.txt, 2 Dec 2026)
- Lock setting cards in their software: System Card (resets lock), Room No. Setting Card (sets the lock's building and room number), Date/Time Setting Card, Area Setting Card (area numbers 0-255). Also a "Testing Reset Card" and a "Testing Card" for engineers (purpose unknown: ask OFORT).
- Staff cards: Floor (building name + floor no.), Building, Master, Emergency, Area (area no.), plus functional cards: Record, Lost, Check-Out (ends all earlier guest cards when swiped at a lock). All can have an expiry date and "available time" hours.
- Limits stated: building number 0-15 (explains the encoder keeping only 4 bits), floor 0-98, guest room index 0-98, area 0-255. Lock number reads as building, floor, room.
- Beep codes: 1 ok; 2 setting card ok; 3 deadbolt locked inside; 6 room number mismatch; 7 time mismatch; 8 guest card overridden or ended by a check-out card; 9 reported lost; 10 system card not authorized; 11 building or floor mismatch; 12 overridden by a newer card; 15 or 30 card not recognised.
- System card not authorized (10 beeps): open the door with the mechanical key, pull the key out when the lock beeps 3 times, swipe the system card again; 2 beeps = success.
- Still unknown: the DLL calls for floor, building, master, emergency, area, check-out, system and room-number cards.
- Confirmed by the owner's side (2 Dec 2026): a housekeeping card is a Floor card (building + floor, with allowed hours). The HMS now asks for a floor on housekeeping cards.

## Lost master card: new OFORT software (7 Dec 2026, from the user)
- OFORT say the newest version of their lock software can block a lost master card. Screenshot of Card Key for Staffs > Master Card: a tick box "Override all of the previous Master Cards", next to "Unlock the Deadbolt", above Issue Card. This SUPERSEDES the 1 Dec answers above that said an old master card can never be blocked.
- Confirmed by the user: (1) like a guest replacement, a door only learns about the override when the new master card is used at that door; until then the lost card may still open it. (2) The override cancels ALL earlier master cards, so every other master card must be re-made.
- Still unknown: whether the DLL used by the HMS helper can set this tick box (otherwise it is done in OFORT's software and the HMS only records it); which software version has it; whether old locks need updating. Test on a door where nothing important depends on it.
- HMS must keep showing the lost master card as "not confirmed blocked" until the new card has been used at the doors.

## Lost master card: the user found a way (7 Dec 2026)
- In OFORT's software, Card Key for Staffs > Lost Card button: type the lost card's ID in the "Card No." box, issue the card, show it at a door. The user tested it at a door and the lock forgot the card. It works for a lost master card as well as a guest key. This is what the DLL's `LimitCard(fUSB, coID, cardNo, dai, bTime, LCardNo, outHex)` does (LCardNo = the ID).
- This supersedes the "override" tick box idea (that box needs the newer software, which we do not have).
- Built: helper `POST /v1/cards/lost` and test tool menu 11 (one lost card ID per card; UNTESTED through the helper, dai 0 is a guess for a master card). HMS: Staff cards > lost card > "Block this lost card at the doors" with a checklist of doors where the lost-card card was shown (SQL 0031). A door not ticked still accepts the lost card.
- 7 Dec 2026, found by comparing card data: OFORT's lost card holds the lost ID as 4 raw bytes (B01C3487 -> B0 1C 34 87); the first helper version passed the text, so the card held the letters (42 37 31 43 = "B71C"). Fixed: the helper and test tool now convert the 8 hex characters to bytes (byte[] parameter, zero-terminated). A 00 byte inside an ID would cut the string short (same as OFORT's own software, presumably).
