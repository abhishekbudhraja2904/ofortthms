import assert from "node:assert/strict";
import { batteryState, buildReport, describeEvent, reportCsv, reverseCard, sameCard, type LockReportRaw } from "../src/domain/lockReport.ts";

assert.equal(reverseCard("4208256054"), "920966394");
assert.equal(reverseCard("920966394"), "4208256054");
assert.equal(reverseCard("abc"), null);
assert.ok(sameCard("4208256054", "920966394") && sameCard("920966394", "920966394") && !sameCard("1", "2") && !sameCard("", "1"));
assert.equal(describeEvent(7).kind, "open"); assert.equal(describeEvent(44).kind, "alert"); assert.match(describeEvent(999).label, /code 999/);
assert.equal(batteryState(15), "low"); assert.equal(batteryState(35), "watch"); assert.equal(batteryState(90), "ok"); assert.equal(batteryState(null), "unknown");

const raw: LockReportRaw = {
  ok: true, message: "", days: 7,
  locks: [{ lock_id: 1, room: "101", battery: 80, seen: true }, { lock_id: 2, room: "102", battery: 12, seen: true }, { lock_id: 3, room: "103", battery: null, seen: false }],
  records: [
    { lockId: 1, type: 7, ok: true, who: "", number: "4208256054", at: 3000 },
    { lockId: 1, type: 7, ok: false, who: "", number: "555500", at: 2000 },
    { lockId: 2, type: 44, ok: true, who: "", number: "", at: 4000 },
    { lockId: 2, type: 30, ok: true, who: "", number: "", at: 1000 },
  ],
  cut: [], failed_locks: 0,
  base: { locks: [{ lock_id: 1, room: "101" }, { lock_id: 2, room: "102" }], cards: [{ id: "c1", room: "101", lock_id: 1, card_number: "920966394", guest: "A Guest", created_at: "2026-12-29T01:00:00Z", ends_at: "2026-12-30T01:00:00Z", status: "active", removed_at: null }], phone_keys: [{ id: "k1", room: "102", lock_id: 2, receiver: "g@x.com", guest: "B Guest", created_at: "2026-12-29T02:00:00Z", ends_at: "2026-12-30T02:00:00Z", status: "removed", removed_at: "2026-12-29T05:00:00Z" }] },
};
const r = buildReport(raw);
assert.equal(r.door[0].room, "102"); assert.equal(r.door[0].flag, "alert");           // newest first
assert.equal(r.door.find((d) => d.at === 3000)!.guest, "A Guest");                      // card matched to the guest in either number form
assert.equal(r.door.find((d) => d.at === 3000)!.cardEnding, "6054");
assert.equal(r.door.find((d) => d.at === 2000)!.flag, "failed");
assert.equal(r.totals.opens, 1); assert.equal(r.totals.failed, 1); assert.equal(r.totals.alerts, 1);
assert.equal(r.alerts.length, 2);
assert.equal(r.batteries[0].room, "102"); assert.equal(r.batteries[0].state, "low"); assert.equal(r.totals.low, 1);
assert.equal(r.batteries[1].state, "unknown");
assert.equal(r.issued[0].kind, "Phone key"); assert.equal(r.totals.activeKeys, 1);
assert.equal(reportCsv([["a,b", 'c"d', 1]]), '"a,b","c""d",1');
console.log("lockreport: ok");
