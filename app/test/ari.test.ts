// What gets sent to Channex: free rooms and prices per night, and only the nights that changed (app/worker/ari.ts).
import assert from "node:assert/strict";
import { changes, chunk, desired, type JobHotel, type Snapshot } from "../worker/ari.ts";

const t = async (name: string, f: () => unknown | Promise<unknown>) => {
  try { await f(); console.log("ok  ", name); } catch (e) { console.log("FAIL", name, "\n   ", (e as Error).message); process.exitCode = 1; }
};

// 2026-12-08 is a Tuesday. Weekdays: 0 = Sunday ... 6 = Saturday, so Friday = 5 and Saturday = 6 are 2026-12-11 and 2026-12-12.
const hotel = (over: Partial<JobHotel> = {}): JobHotel => ({
  hotel_id: "h1", name: "Test", property_id: "P", seq: 3, full: false, from: "2026-12-08", days: 10,
  pricing: { rules: [], meals: [] }, snapshot: null,
  room_types: [{ id: "t1", base_rate: 3000, channex_room_type_id: "R1", channex_rate_plan_id: "RP1", avail: [2, 2, 2, 1, 1, 2, 2, 2, 2, 2] }],
  ...over,
});

await t("a first send covers every night, joined into runs of equal values", () => {
  const h = hotel();
  const c = changes(h, desired(h));
  assert.deepEqual(c.availability, [
    { property_id: "P", room_type_id: "R1", date_from: "2026-12-08", date_to: "2026-12-10", availability: 2 },
    { property_id: "P", room_type_id: "R1", date_from: "2026-12-11", date_to: "2026-12-12", availability: 1 },
    { property_id: "P", room_type_id: "R1", date_from: "2026-12-13", date_to: "2026-12-17", availability: 2 },
  ]);
  assert.deepEqual(c.restrictions, [{ property_id: "P", rate_plan_id: "RP1", date_from: "2026-12-08", date_to: "2026-12-17", rate: "3000.00" }]);
});

await t("prices follow the hotel's own rules (a weekend rate)", () => {
  const h = hotel({ pricing: { rules: [{ id: "w", kind: "weekend", name: "Weekend", days: [5, 6], mode: "fixed", value: 4500 }], meals: [] } });
  const want = desired(h);
  assert.deepEqual(want.r.t1, [3000, 3000, 3000, 4500, 4500, 3000, 3000, 3000, 3000, 3000]);
  const rates = changes(h, want).restrictions.map((x) => [x.date_from, x.date_to, x.rate]);
  assert.deepEqual(rates, [["2026-12-08", "2026-12-10", "3000.00"], ["2026-12-11", "2026-12-12", "4500.00"], ["2026-12-13", "2026-12-17", "3000.00"]]);
});

await t("nothing changed means nothing is sent", () => {
  const h = hotel();
  const snap = desired(h);
  const c = changes(hotel({ snapshot: snap }), desired(h));
  assert.equal(c.availability.length + c.restrictions.length, 0);
});

await t("one booking sends only the nights it touched", () => {
  const before = desired(hotel());
  const h2 = hotel({ snapshot: before, room_types: [{ id: "t1", base_rate: 3000, channex_room_type_id: "R1", channex_rate_plan_id: "RP1", avail: [2, 2, 2, 1, 0, 2, 2, 2, 2, 2] }] });
  const c = changes(h2, desired(h2));
  assert.deepEqual(c.availability, [{ property_id: "P", room_type_id: "R1", date_from: "2026-12-12", date_to: "2026-12-12", availability: 0 }]);
  assert.equal(c.restrictions.length, 0);
});

await t("a price change sends only the prices", () => {
  const before = desired(hotel());
  const h2 = hotel({ snapshot: before, room_types: [{ id: "t1", base_rate: 3500, channex_room_type_id: "R1", channex_rate_plan_id: "RP1", avail: [2, 2, 2, 1, 1, 2, 2, 2, 2, 2] }] });
  const c = changes(h2, desired(h2));
  assert.equal(c.availability.length, 0);
  assert.deepEqual(c.restrictions.map((x) => x.rate), ["3500.00"]);
});

await t("a full send ignores the old snapshot", () => {
  const h = hotel({ full: true, snapshot: desired(hotel()) });
  const c = changes(h, desired(h));
  assert.ok(c.availability.length > 0 && c.restrictions.length > 0);
});

await t("the window moving forward a day only sends the new last night", () => {
  const old = desired(hotel());                                   // 8 to 17 Dec
  const h2 = hotel({ from: "2026-12-09", snapshot: old, room_types: [{ id: "t1", base_rate: 3000, channex_room_type_id: "R1", channex_rate_plan_id: "RP1", avail: [2, 2, 1, 1, 2, 2, 2, 2, 2, 2] }] });
  const c = changes(h2, desired(h2));
  assert.deepEqual(c.availability, [{ property_id: "P", room_type_id: "R1", date_from: "2026-12-18", date_to: "2026-12-18", availability: 2 }]);
  assert.deepEqual(c.restrictions.map((x) => [x.date_from, x.date_to]), [["2026-12-18", "2026-12-18"]]);
});

await t("a price of zero is never sent", () => {
  const h = hotel({ room_types: [{ id: "t1", base_rate: 0, channex_room_type_id: "R1", channex_rate_plan_id: "RP1", avail: [1, 1] }], days: 2 });
  assert.equal(changes(h, desired(h)).restrictions.length, 0);
});

await t("free rooms are whole numbers, never below zero", () => {
  const h = hotel({ days: 3, room_types: [{ id: "t1", base_rate: 3000, channex_room_type_id: "R1", channex_rate_plan_id: "RP1", avail: [-1, 2.7, 1] }] });
  assert.deepEqual((desired(h) as Snapshot).a.t1, [0, 2, 1]);
});

await t("two room types are sent separately with their own Channex ids", () => {
  const h = hotel({ days: 2, room_types: [
    { id: "t1", base_rate: 3000, channex_room_type_id: "R1", channex_rate_plan_id: "RP1", avail: [2, 2] },
    { id: "t2", base_rate: 6000, channex_room_type_id: "R2", channex_rate_plan_id: "RP2", avail: [1, 0] },
  ] });
  const c = changes(h, desired(h));
  assert.deepEqual(c.availability.map((x) => [x.room_type_id, x.date_from, x.date_to, x.availability]), [["R1", "2026-12-08", "2026-12-09", 2], ["R2", "2026-12-08", "2026-12-08", 1], ["R2", "2026-12-09", "2026-12-09", 0]]);
  assert.deepEqual(c.restrictions.map((x) => [x.rate_plan_id, x.rate]), [["RP1", "3000.00"], ["RP2", "6000.00"]]);
});

await t("chunk splits a list", () => {
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(chunk([], 2), []);
});
