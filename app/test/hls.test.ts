import assert from "node:assert/strict";
import { HLS_PAGES, HMS_BLURB, hlsLocked, isHls } from "../src/domain/hls.ts";

assert.equal(isHls(["hls"]), true); assert.equal(isHls(["restaurant"]), false); assert.equal(isHls(null), false); assert.equal(isHls(undefined), false);
// the lock-software pages work, every HMS page is locked
for (const p of ["keys", "carddesk", "staffcards", "rooms", "service", "lockcare", "svcguides", "svcrooms", "svcyearly", "svcrefer", "help", "guide", "phonekeys"]) assert.equal(hlsLocked(p), false, p + " is in HLS");
for (const p of ["today", "home", "desk", "tape", "reservations", "guests", "housekeeping", "restaurant", "banquet", "billing", "invoices", "dayclose", "reports", "rates", "formc", "bookreq", "guestids", "approvals", "cashhand", "maintenance", "lostfound"]) {
  assert.equal(hlsLocked(p), true, p + " is the HMS");
  assert.ok(HMS_BLURB[p], p + " has a one-line description for the buy message");
}
assert.ok(HLS_PAGES.includes("hotelstaff" as never), "owner can still add staff logins");
console.log("hls: ok");
