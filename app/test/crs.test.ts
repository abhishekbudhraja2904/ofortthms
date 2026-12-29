import assert from "node:assert/strict";
import { buildCrsReport, nightsIn, crsCsv } from "../src/domain/crsReport.ts";
import type { ReservationRow } from "../src/domain/types.ts";

const R = (o: Partial<ReservationRow>): ReservationRow => ({ id: Math.random().toString(), status: "checked_out", source: "walk_in", check_in: "2026-12-10", check_out: "2026-12-12", nights: 2, adults: 2, nightly_rate: 3000, advance_expected: 0, notes: null, guest_id: "g", guest_name: "G", guest_phone: null, room_type_id: "t1", type_name: "Std", room_id: null, room_number: null, ...o } as ReservationRow);
const types = new Map([["t1", { name: "Standard", rooms: 5 }], ["t2", { name: "Deluxe", rooms: 5 }]]);

// nights inside a period
assert.equal(nightsIn({ check_in: "2026-12-28", check_out: "2027-01-03" }, "2026-12-30", "2026-12-31"), 2);
assert.equal(nightsIn({ check_in: "2026-12-28", check_out: "2026-12-30" }, "2026-12-30", "2026-12-31"), 0);
assert.equal(nightsIn({ check_in: "2026-12-30", check_out: "2027-01-02" }, "2026-12-01", "2026-12-31"), 2);

// totals, channels, commission, previous period
{
  const rows = [
    R({ source: "booking_com", check_in: "2026-12-10", check_out: "2026-12-14", nightly_rate: 3000 }),   // 4 nights 12000
    R({ source: "booking_com", check_in: "2026-12-15", check_out: "2026-12-17", nightly_rate: 3000, room_type_id: "t2" }), // 2 nights 6000
    R({ source: "walk_in", check_in: "2026-12-20", check_out: "2026-12-22", nightly_rate: 2500 }),       // 2 nights 5000
    R({ source: "booking_com", status: "cancelled", check_in: "2026-12-05", check_out: "2026-12-06" }),
    R({ source: "booking_com", status: "no_show", check_in: "2026-12-06", check_out: "2026-12-07" }),
    R({ source: "booking_com", status: "cancelled", check_in: "2026-12-07", check_out: "2026-12-08" }),
    R({ source: "walk_in", check_in: "2026-11-20", check_out: "2026-11-22", nightly_rate: 2000 }),       // previous period, 10 days before
  ];
  const r = buildCrsReport(rows, "2026-12-01", "2026-12-10", 10, types, { booking_com: 20 });
  assert.equal(r.days, 10); assert.equal(r.now.nights, 1); // only 10 Dec of the first stay falls in 1-10 Dec
  const r2 = buildCrsReport(rows, "2026-12-01", "2026-12-31", 10, types, { booking_com: 20 });
  assert.equal(r2.now.nights, 8); assert.equal(r2.now.revenue, 23000); assert.equal(r2.now.available, 310);
  assert.equal(Math.round(r2.now.adr), 2875);
  const bc = r2.channels.find((c) => c.source === "booking_com")!;
  assert.equal(bc.revenue, 18000); assert.equal(bc.commission, 3600); assert.equal(bc.net, 14400); assert.equal(bc.arrivals, 5); assert.equal(bc.lost, 3);
  assert.equal(Math.round(bc.share * 100), 78);
  assert.equal(r2.commissionTotal, 3600); assert.equal(r2.netRevenue, 19400);
  assert.equal(r2.direct.revenue, 5000);
  assert.equal(r2.types.find((t) => t.typeId === "t2")!.nights, 2);
  assert.ok(r2.tips.some((t) => /Booking.com is 78%/.test(t.title)));
  assert.ok(r2.tips.some((t) => /cancelled or no-shows/.test(t.title)));
  assert.ok(r2.tips.some((t) => /Only 22% of revenue is direct/.test(t.title)));
  assert.equal(r2.before.nights, 2);
}
// previous period is the same length just before
{
  const rows = [R({ check_in: "2026-11-20", check_out: "2026-11-22", nightly_rate: 2000 })];
  const r = buildCrsReport(rows, "2026-12-01", "2026-12-31", 10, types, {});
  assert.equal(r.before.nights, 2); assert.equal(r.before.revenue, 4000);
  assert.ok(r.tips.some((t) => /No stays/.test(t.title)));
}
// a missing commission is flagged; heavy site is not shamed without a percentage
{
  const rows = [R({ source: "makemytrip", check_in: "2026-12-02", check_out: "2026-12-12", nightly_rate: 3000 })];
  const r = buildCrsReport(rows, "2026-12-01", "2026-12-31", 10, types, {});
  assert.ok(r.tips.some((t) => /Enter the commission for MakeMyTrip/.test(t.title)));
  assert.ok(!r.tips.some((t) => /at \d+% commission/.test(t.title)));
}
// room type pressure
{
  const rows = [R({ room_type_id: "t1", check_in: "2026-12-01", check_out: "2026-12-05", nightly_rate: 3000 }), R({ room_type_id: "t1", check_in: "2026-12-01", check_out: "2026-12-05" }), R({ room_type_id: "t1", check_in: "2026-12-01", check_out: "2026-12-05" }), R({ room_type_id: "t1", check_in: "2026-12-01", check_out: "2026-12-05" }), R({ room_type_id: "t1", check_in: "2026-12-01", check_out: "2026-12-05" }), R({ room_type_id: "t2", check_in: "2026-12-01", check_out: "2026-12-02" })];
  const r = buildCrsReport(rows, "2026-12-01", "2026-12-04", 10, types, {});
  assert.ok(r.tips.some((t) => /Standard was 100% full/.test(t.title)));
  assert.equal(r.types.find((t) => t.typeId === "t1")!.occupancy, 1);
  assert.ok(r.tips.some((t) => /Deluxe was only/.test(t.title)));
}
const csv = crsCsv(buildCrsReport([R({})], "2026-12-01", "2026-12-31", 10, types, {}));
assert.ok(csv.startsWith("\uFEFF")); assert.ok(csv.includes("Channel,Bookings"));
console.log("crs: ok");
