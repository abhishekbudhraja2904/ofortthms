import assert from "node:assert/strict";
import { buildInsights, collectionsByStaff, nightsIn } from "../src/domain/insights.ts";
const ok = (n: string, f: () => void) => { f(); console.log("ok  ", n); };
const row = (o: any) => ({ id: "x", status: "checked_out", source: "walk_in", check_in: "2026-12-01", check_out: "2026-12-03", nights: 2, adults: 1, nightly_rate: 3000, advance_expected: 0, notes: null, guest_id: "g", guest_name: "G", guest_phone: null, room_type_id: "t", type_name: "Standard", room_id: "r", room_number: "101", ...o });
ok("nights inside a period are cut at the edges", () => {
  assert.equal(nightsIn(row({}), "2026-12-02", "2026-12-10"), 1);
  assert.equal(nightsIn(row({}), "2026-12-03", "2026-12-10"), 0);
  assert.equal(nightsIn(row({ check_in: "2026-11-28", check_out: "2026-12-04" }), "2026-12-01", "2026-12-02"), 2);
});
ok("average rate, revenue per room and occupancy", () => {
  const rows = [row({}), row({ nightly_rate: 5000, room_number: "102", type_name: "Deluxe", source: "booking_com" }), row({ status: "cancelled" }), row({ status: "booked" })];
  const i = buildInsights(rows, "2026-12-01", "2026-12-05", 4, { booking_com: 15, walk_in: 0 }); // 5 days x 4 rooms = 20 available
  assert.equal(i.roomNights, 4); assert.equal(i.roomRevenue, 2 * 3000 + 2 * 5000);
  assert.equal(i.adr, 4000); assert.equal(i.revpar, 800); assert.equal(i.occupancyPct, 20);
  assert.deepEqual(i.byType.map((t) => t.type), ["Deluxe", "Standard"]);
  assert.equal(i.byRoom[0].room, "102");
  assert.deepEqual(i.commission.map((c) => [c.source, c.amount]), [["booking_com", 1500]]); assert.equal(i.commissionTotal, 1500);
});
ok("nothing sold gives zeros, not NaN", () => { const i = buildInsights([], "2026-12-01", "2026-12-01", 0); assert.equal(i.adr, 0); assert.equal(i.revpar, 0); });
ok("collections by staff, refunds taken off", () => {
  const t = collectionsByStaff([{ kind: "payment", amount: 1000, staff: "Asha" }, { kind: "payment", amount: 500, staff: "Asha" }, { kind: "refund", amount: 200, staff: "Asha" }, { kind: "payment", amount: 700, staff: "Ravi" }, { kind: "payment", amount: 50 }]);
  assert.deepEqual(t.map((x) => [x.staff, x.net, x.payments]), [["Asha", 1300, 2], ["Ravi", 700, 1], ["Not recorded", 50, 1]]);
});
