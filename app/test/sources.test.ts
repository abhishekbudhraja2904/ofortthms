// Booking sources: saved with the booking, shown in the list, and totalled for the report.
import assert from "node:assert/strict";
import { MemoryDataApi } from "../src/data/memory.ts";
import { buildSetupPayload, defaultSetup } from "../src/domain/setup.ts";
import { totalsBySource, isSite, sourceLabel } from "../src/domain/sources.ts";
import { istDay } from "../src/domain/report.ts";
import { addDays } from "../src/domain/availability.ts";

const TODAY = istDay(new Date().toISOString());
let passed = 0;
const t = async (name: string, f: () => unknown | Promise<unknown>) => {
  try { await f(); passed++; console.log("ok  ", name); }
  catch (e) { console.log("FAIL", name, "\n   ", (e as Error).message); process.exitCode = 1; }
};
const make = async () => {
  const api = new MemoryDataApi({ today: () => TODAY });
  const s = defaultSetup(); s.hotel.name = "Src Hotel"; s.ownerName = "Owner";
  await api.createHotelFromSetup(buildSetupPayload(s) as any);
  return api;
};

await t("a booking keeps its source and the site's booking id", async () => {
  const api = await make();
  const type = (await api.listRoomTypes())[0];
  const id = await api.createReservation({ guest: { name: "Asha" }, room_type_id: type.id, check_in: addDays(TODAY, 5), check_out: addDays(TODAY, 7), nightly_rate: 3000, source: "makemytrip", external_ref: " MMT-9 " });
  const row = (await api.listReservations({})).find((r) => r.id === id)!;
  assert.equal(row.source, "makemytrip"); assert.equal(row.external_ref, "MMT-9");
});

await t("the date range filter and the totals by source", async () => {
  const api = await make();
  const type = (await api.listRoomTypes())[0];
  const mk = (name: string, off: number, nights: number, source: any, rate = 3000) =>
    api.createReservation({ guest: { name }, room_type_id: type.id, check_in: addDays(TODAY, off), check_out: addDays(TODAY, off + nights), nightly_rate: rate, source });
  await mk("A", 10, 2, "booking_com"); await mk("B", 11, 1, "booking_com", 2000); await mk("C", 12, 1, "phone", 1000);
  const dead = await mk("D", 13, 3, "agoda"); await api.cancelReservation(dead, "test");
  await mk("E", 60, 1, "phone");
  const all = ["booked", "checked_in", "checked_out", "cancelled", "no_show"] as const;
  const rows = await api.listReservations({ statuses: [...all], arrivingFrom: addDays(TODAY, 10), arrivingTo: addDays(TODAY, 20) });
  assert.equal(rows.length, 4);
  const tot = totalsBySource(rows);
  assert.deepEqual(tot.map((x) => [x.source, x.bookings, x.nights, x.value]), [["booking_com", 2, 3, 8000], ["phone", 1, 1, 1000]]);
  assert.equal(tot[0].share, 89); assert.equal(tot[1].share, 11);
});

await t("labels and which sources ask for a booking id", () => {
  assert.equal(sourceLabel("booking_com"), "Booking.com"); assert.ok(isSite("goibibo")); assert.ok(!isSite("phone"));
});

console.log(`${passed} passed`);
