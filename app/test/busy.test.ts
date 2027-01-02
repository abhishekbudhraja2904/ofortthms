// The busy demo hotel: 70 rooms, 800 bookings, a long history, and nothing that breaks the rules the real system keeps.
import assert from "node:assert/strict";
import { MemoryDataApi } from "../src/data/memory.ts";
import { buildSetupPayload, defaultSetup } from "../src/domain/setup.ts";
import { istDay } from "../src/domain/report.ts";

const TODAY = istDay(new Date().toISOString());
const api = new MemoryDataApi({ today: () => TODAY, seedDemoData: true });
const s = defaultSetup(); s.hotel.name = "Busy"; s.ownerName = "O"; s.floors = 5; s.perFloor = 14;
await api.createHotelFromSetup(buildSetupPayload(s) as any);
const before = (await api.listReservations({ statuses: ["booked", "checked_in", "checked_out", "cancelled", "no_show"] })).length;
(api as any).seedBusy(800);
const all = await api.listReservations({ statuses: ["booked", "checked_in", "checked_out", "cancelled", "no_show"] });
assert.equal((await api.listRoomBoard()).length, 70, "70 rooms");
assert.equal(all.length - before, 800, "exactly 800 bookings added");
assert.ok((await api.listGuests("", { limit: 5000 })).length > 400, "a long guest list");

// no room is double-booked (same rule the database keeps)
const live = all.filter((r) => r.room_id && (r.status === "booked" || r.status === "checked_in"));
const byRoom = new Map<string, typeof live>();
for (const r of live) byRoom.set(r.room_id!, [...(byRoom.get(r.room_id!) ?? []), r]);
for (const [room, list] of byRoom) {
  list.sort((a, b) => a.check_in.localeCompare(b.check_in));
  for (let i = 1; i < list.length; i++) assert.ok(list[i].check_in >= list[i - 1].check_out, `room ${room} overlaps: ${list[i - 1].check_in}..${list[i - 1].check_out} and ${list[i].check_in}..${list[i].check_out}`);
}

// finished stays are paid in full and invoiced; sample in-house stays still work
const out = all.filter((r) => r.status === "checked_out");
assert.ok(out.length > 500, "many finished stays");
const invs = await api.listInvoices(10000);
assert.ok(invs.length >= 500, "an invoice for each finished stay");
assert.equal(new Set(invs.map((i) => i.invoice_no)).size, invs.length, "invoice numbers are unique");
const board = await api.listRoomBoard();
const inHouse = board.filter((r) => r.stay_id).map((r) => r.stay_id!);
assert.ok(inHouse.length > 0, "guests in house");
const bal = await api.stayBalances(inHouse);
assert.equal(bal.length, inHouse.length, "balances for every guest in house");
// same history every time
const again = new MemoryDataApi({ today: () => TODAY, seedDemoData: true });
await again.createHotelFromSetup(buildSetupPayload(s) as any);
(again as any).seedBusy(800);
const a2 = await again.listReservations({ statuses: ["checked_out"] });
assert.deepEqual(a2.map((r) => [r.guest_name, r.check_in]), out.map((r) => [r.guest_name, r.check_in]), "same history each time");
console.log("busy demo tests passed");
