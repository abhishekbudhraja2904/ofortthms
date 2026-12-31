import assert from "node:assert/strict";
import { HLS_PAGES, HMS_BLURB, featuresOf, guestCardsOff, hlsLocked, isHls, modulesOf, moduleRows } from "../src/domain/hls.ts";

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

// modules: HLS always on; HMS, restaurant, banquet and phone keys on top
assert.deepEqual(modulesOf([]), { hms: true, restaurant: false, banquet: false, phoneKeys: false });
assert.deepEqual(modulesOf(["hls"]), { hms: false, restaurant: false, banquet: false, phoneKeys: false });
assert.deepEqual(modulesOf(["hls", "restaurant", "phone_keys"]), { hms: false, restaurant: false, banquet: false, phoneKeys: true }, "restaurant needs the HMS");
assert.deepEqual(featuresOf({ hms: false, restaurant: true, banquet: true, phoneKeys: false }), ["hls"], "switching the HMS off drops restaurant and banquet");
assert.deepEqual(featuresOf({ hms: true, restaurant: true, banquet: false, phoneKeys: true }), ["restaurant", "phone_keys"]);
for (const f of [[], ["hls"], ["restaurant", "banquet"], ["hls", "phone_keys"], ["banquet", "phone_keys"]] as const) assert.deepEqual(featuresOf(modulesOf(f)).sort(), [...f].sort(), "round trip " + f.join());
assert.equal(guestCardsOff(["phone_keys"]), true); assert.equal(guestCardsOff(["restaurant"]), false); assert.equal(guestCardsOff(null), false);
assert.deepEqual(moduleRows(["hls", "phone_keys"]).map((r) => r.key + (r.on ? "+" : "-")), ["hls+", "hms-", "restaurant-", "banquet-", "phone_keys+"]);
console.log("modules: ok");
