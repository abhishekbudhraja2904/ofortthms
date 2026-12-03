// Level 1: hotel details, staff accounts and the guest list (memory stand-in; the database rules are in stage1_13.sql).
import assert from "node:assert/strict";
import { addDays } from "../src/domain/availability.ts";
import { buildSetupPayload, defaultSetup } from "../src/domain/setup.ts";
import { MemoryDataApi } from "../src/data/memory.ts";
import { DataError } from "../src/data/api.ts";
import { istDay } from "../src/domain/report.ts";

const TODAY = istDay(new Date().toISOString());
let passed = 0;
const t = async (name: string, f: () => unknown | Promise<unknown>) => {
  try { await f(); passed++; console.log("ok  ", name); }
  catch (e) { console.log("FAIL", name, "\n   ", (e as Error).message); process.exitCode = 1; }
};
const make = async () => {
  const api = new MemoryDataApi({ today: () => TODAY });
  const s = defaultSetup(); s.hotel.name = "L1 Hotel"; s.ownerName = "Owner";
  await api.createHotelFromSetup(buildSetupPayload(s) as any);
  return api;
};
const base = { name: "L1 Hotel", city: "Delhi", address: "12 Main Road", phone: "011 5555", gstin: "07abcde1234f1z5", checkin_time: "14:00", checkout_time: "11:00" };

await t("hotel details save, with the GSTIN in capitals", async () => {
  const api = await make();
  await api.updateHotel(base);
  const h = (await api.getHotel())!;
  assert.equal(h.gstin, "07ABCDE1234F1Z5"); assert.equal(h.address, "12 Main Road"); assert.equal(h.checkout_time, "11:00");
});

await t("refused: a short GSTIN, an empty name, a bad time", async () => {
  const api = await make();
  for (const bad of [{ ...base, gstin: "123" }, { ...base, name: "  " }, { ...base, checkin_time: "2pm" }])
    await assert.rejects(() => api.updateHotel(bad), (e: any) => e instanceof DataError && e.code === "INVALID");
});

await t("staff: add, change the job, switch off; one owner always stays", async () => {
  const api = await make();
  await api.addStaff({ name: "Ravi", email: "Ravi@x.in", password: "longenough", role: "front_desk" });
  let list = await api.listStaff();
  assert.equal(list.length, 2);
  const ravi = list.find((m) => m.name === "Ravi")!;
  assert.equal(ravi.email, "ravi@x.in");
  await api.updateStaff(ravi.user_id, { name: "Ravi K", role: "accountant", active: true });
  assert.equal((await api.listStaff()).find((m) => m.user_id === ravi.user_id)!.role, "accountant");
  await api.updateStaff(ravi.user_id, { name: "Ravi K", role: "accountant", active: false });
  assert.equal((await api.listStaff()).at(-1)!.active, false);
  const owner = list.find((m) => m.role === "owner")!;
  await assert.rejects(() => api.updateStaff(owner.user_id, { name: "Owner", role: "owner", active: false }), /at least one active owner/);
  await assert.rejects(() => api.addStaff({ name: "X", email: "bad", password: "longenough", role: "manager" }), (e: any) => e.code === "INVALID");
  await assert.rejects(() => api.addStaff({ name: "X", email: "x@y.in", password: "short", role: "manager" }), (e: any) => e.code === "INVALID");
});

await t("switched-off staff no longer appear on the housekeeping list", async () => {
  const api = await make();
  await api.addStaff({ name: "Sita", email: "sita@x.in", password: "longenough", role: "housekeeping" });
  assert.ok((await api.listHousekeepers()).some((s) => s.name === "Sita"));
  const sita = (await api.listStaff()).find((m) => m.name === "Sita")!;
  await api.updateStaff(sita.user_id, { name: "Sita", role: "housekeeping", active: false });
  assert.ok(!(await api.listHousekeepers()).some((s) => s.name === "Sita"));
});

await t("guest list: search by name or phone, and the stay history with its invoice", async () => {
  const api = await make();
  const type = (await api.listRoomTypes())[0];
  const [room] = await api.availableRooms(type.id, TODAY, addDays(TODAY, 1));
  const rid = await api.createReservation({ room_type_id: type.id, room_id: room.room_id, guest: { name: "Meera Shah", phone: "9811122233" }, check_in: TODAY, check_out: addDays(TODAY, 1), nightly_rate: 3000 });
  const stay = await api.checkIn({ reservation_id: rid });
  const f = await api.getFolio(stay);
  await api.recordPayment({ folio_id: f.folio_id, mode: "cash", amount: f.total });
  await api.issueInvoice(f.folio_id);
  await api.checkOut(stay);
  assert.equal((await api.listGuests("meera")).length, 1);
  assert.equal((await api.listGuests("98111")).length, 1);
  assert.equal((await api.listGuests("nobody")).length, 0);
  const g = (await api.listGuests())[0];
  assert.equal(g.stays, 1);
  const v = (await api.getGuestHistory(g.id));
  assert.equal(v.length, 1); assert.equal(v[0].status, "checked_out"); assert.ok(v[0].invoice_no); assert.equal(v[0].total, f.total);
});

console.log(`${passed} passed`);
