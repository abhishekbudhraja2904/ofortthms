// Split bills and group bills. Same rules as supabase/migrations/0023_split_and_group_bills.sql.
import assert from "node:assert/strict";
import { addDays } from "../src/domain/availability.ts";
import { buildSetupPayload, defaultSetup } from "../src/domain/setup.ts";
import { MemoryDataApi } from "../src/data/memory.ts";
import { istDay } from "../src/domain/report.ts";

const TODAY = istDay(new Date().toISOString());
const t = async (name: string, f: () => unknown | Promise<unknown>) => {
  try { await f(); console.log("ok  ", name); } catch (e) { console.log("FAIL", name, "\n   ", (e as Error).message); process.exitCode = 1; }
};
const setup = async () => {
  const api = new MemoryDataApi({ today: () => TODAY });
  const s = defaultSetup(); s.hotel.name = "Group Hotel"; s.ownerName = "Owner"; s.prefix = "GR";
  await api.createHotelFromSetup(buildSetupPayload(s) as any);
  const type = (await api.listRoomTypes())[0];
  const rooms = await api.availableRooms(type.id, TODAY, addDays(TODAY, 1));
  const stays: string[] = [];
  for (let i = 0; i < 3; i++) {
    const id = await api.createReservation({ room_type_id: type.id, room_id: rooms[i].room_id, guest: { name: "Guest " + i, phone: "900000000" + i }, check_in: TODAY, check_out: addDays(TODAY, 1), nightly_rate: 3000 });
    stays.push(await api.checkIn({ reservation_id: id }));
  }
  return { api, stays };
};
// Each room: tariff 3000 + 5% = 3150

await t("one charge billed to another room moves the money, not the charge", async () => {
  const { api, stays } = await setup();
  const b = await api.getFolio(stays[1]);
  const c = await api.addCharge({ folio_id: b.folio_id, category: "food", description: "Dinner", amount: 1000 }); // +180
  await api.moveCharge(c, stays[0]);
  const a = await api.getFolio(stays[0]), bb = await api.getFolio(stays[1]);
  assert.equal(a.total, 3150 + 1180); assert.equal(bb.total, 3150);
  assert.equal(a.charges.find((x) => x.id === c)?.from_room, bb.room_number);
  assert.equal(bb.charges.find((x) => x.id === c)?.billed_to_room, a.room_number);
  await api.moveCharge(c, null);
  assert.equal((await api.getFolio(stays[0])).total, 3150);
});

await t("whole bill to a master: later charges follow, invoice has both rooms, empty room closes and checks out", async () => {
  const { api, stays } = await setup();
  await api.setPayTo(stays[1], stays[0]);
  const m0 = await api.getFolio(stays[0]);
  assert.equal(m0.total, 6300);
  const mem = await api.getFolio(stays[1]);
  assert.equal(mem.total, 0); assert.equal(mem.pay_to?.room, m0.room_number);
  await api.addCharge({ folio_id: mem.folio_id, category: "laundry", description: "Shirts", amount: 200 }); // +36
  const m1 = await api.getFolio(stays[0]);
  assert.equal(m1.total, 6300 + 236);
  await assert.rejects(() => api.setPayTo(stays[0], stays[2]), /other rooms send/);
  await assert.rejects(() => api.setPayTo(stays[2], stays[1]), /sends its own bill/);
  await assert.rejects(() => api.closeMovedBill(stays[0]), /charges of its own/);
  await api.recordPayment({ folio_id: m1.folio_id, mode: "cash", amount: m1.total });
  await api.issueInvoice(m1.folio_id, { customerName: "Wedding Party Ltd", customerGstin: "07ABCDE1234F1Z5" });
  const inv = (await api.getFolio(stays[0])).invoice!;
  assert.equal(inv.lines.length, 3); assert.ok(inv.lines.some((l) => l.description.startsWith("Room ")));
  assert.equal(inv.customer_name, "Wedding Party Ltd");
  await api.closeMovedBill(stays[1]);
  await api.checkOut(stays[1]);
  assert.equal((await api.getFolio(stays[2])).total, 3150);
});

await t("taking the bill back returns the charges", async () => {
  const { api, stays } = await setup();
  await api.setPayTo(stays[1], stays[0]);
  await api.setPayTo(stays[1], null);
  assert.equal((await api.getFolio(stays[0])).total, 3150);
  assert.equal((await api.getFolio(stays[1])).total, 3150);
});

await t("an invoiced bill cannot take or lose charges", async () => {
  const { api, stays } = await setup();
  const a = await api.getFolio(stays[0]);
  await api.recordPayment({ folio_id: a.folio_id, mode: "cash", amount: a.total });
  await api.issueInvoice(a.folio_id);
  const b = await api.getFolio(stays[1]);
  const c = await api.addCharge({ folio_id: b.folio_id, category: "food", description: "Tea", amount: 100 });
  await assert.rejects(() => api.moveCharge(c, stays[0]), /already invoiced/);
});
