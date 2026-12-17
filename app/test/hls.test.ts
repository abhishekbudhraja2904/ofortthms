import assert from "node:assert/strict";
import { HLS_PAGES, HMS_BLURB, hlsLocked, isHls } from "../src/domain/hls.ts";

assert.equal(isHls(["hls"]), true); assert.equal(isHls(["restaurant"]), false); assert.equal(isHls(null), false); assert.equal(isHls(undefined), false);
// the lock-software pages work, every HMS page is locked
for (const p of ["desk", "keys", "carddesk", "staffcards", "rooms", "service", "lockcare", "svcguides", "svcrooms", "svcyearly", "svcrefer", "help", "guide", "phonekeys"]) assert.equal(hlsLocked(p), false, p + " is in HLS");
for (const p of ["today", "home", "tape", "reservations", "guests", "housekeeping", "restaurant", "banquet", "billing", "invoices", "dayclose", "reports", "rates", "formc", "bookreq", "guestids", "approvals", "cashhand", "maintenance", "lostfound"]) {
  assert.equal(hlsLocked(p), true, p + " is the HMS");
  assert.ok(HMS_BLURB[p], p + " has a one-line description for the buy message");
}
assert.ok(HLS_PAGES.includes("hotelstaff" as never), "owner can still add staff logins");
console.log("hls: ok");

// the rooms tab in a lock-software hotel
import { checkHlsBooking, hlsRoomState } from "../src/domain/hls.ts";
assert.equal(hlsRoomState("ready"), "free"); assert.equal(hlsRoomState("cleaning"), "free", "cleaning is the HMS, so the room is free");
assert.equal(hlsRoomState("arriving"), "booked"); assert.equal(hlsRoomState("in_house"), "in_house"); assert.equal(hlsRoomState("out_of_order"), "out_of_order");
const bk = { name: "Asha", arrive: "2026-12-17", leave: "2026-12-18", today: "2026-12-17" };
assert.equal(checkHlsBooking(bk), "");
assert.match(checkHlsBooking({ ...bk, name: "  " }), /name/);
assert.match(checkHlsBooking({ ...bk, arrive: "2026-12-16" }), /before today/);
assert.match(checkHlsBooking({ ...bk, leave: "2026-12-17" }), /after the arrival/);
assert.equal(checkHlsBooking({ ...bk, arrive: "2026-12-20", leave: "2026-12-22" }), "", "a later arrival is a booking too");
console.log("hls rooms: ok");
