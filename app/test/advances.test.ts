// Advances and group billing (demo store). Same rules as supabase/migrations/0030_advances_groups.sql.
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
  const s = defaultSetup(); s.hotel.name = "Adv Hotel"; s.ownerName = "Owner"; s.prefix = "AD";
  await api.createHotelFromSetup(buildSetupPayload(s) as any);
  const type = (await api.listRoomTypes())[0];
  const rooms = await api.availableRooms(type.id, TODAY, addDays(TODAY, 2));
  return { api, type, rooms };
};

await t("an advance gives a receipt number, is held, and the same request twice counts once", async () => {
  const { api, type, rooms } = await setup();
  const id = await api.createReservation({ room_type_id: type.id, room_id: rooms[0].room_id, guest: { name: "A" }, check_in: TODAY, check_out: addDays(TODAY, 2), nightly_rate: 3000 });
  const no = await api.takeAdvance({ reservation_id: id }, { mode: "cash", amount: 1000, client_ref: "x1" });
  assert.match(no, /ADV0001$/);
  assert.equal(await api.takeAdvance({ reservation_id: id }, { mode: "cash", amount: 1000, client_ref: "x1" }), no);
  assert.equal((await api.getAdvances({ reservation_id: id })).held, 1000);
  assert.equal((await api.heldAdvances())["r:" + id], 1000);
});
await t("at check-in the advance moves onto the bill and is not counted twice", async () => {
  const { api, type, rooms } = await setup();
  const id = await api.createReservation({ room_type_id: type.id, room_id: rooms[0].room_id, guest: { name: "A" }, check_in: TODAY, check_out: addDays(TODAY, 1), nightly_rate: 3000 });
  await api.takeAdvance({ reservation_id: id }, { mode: "upi", amount: 1500 });
  const stay = await api.checkIn({ reservation_id: id });
  assert.equal((await api.getAdvances({ reservation_id: id })).held, 0);
  const f = await api.getFolio(stay);
  assert.equal(f.paid, 1500);
});
await t("a group advance goes to the paying room; later rooms follow it", async () => {
  const { api, type, rooms } = await setup();
  const g = await api.createGroupBooking({ name: "G", guest: { name: "Boss" }, check_in: TODAY, check_out: addDays(TODAY, 1), client_ref: "g", billing: "lead",
    rooms: rooms.slice(0, 2).map((r) => ({ room_type_id: type.id, room_id: r.room_id, nightly_rate: 3000 })) });
  await api.takeAdvance({ group_id: g }, { mode: "cash", amount: 2000 });
  const rs = await api.listReservations({ groupId: g });
  const s1 = await api.checkIn({ reservation_id: rs[0].id });
  const s2 = await api.checkIn({ reservation_id: rs[1].id });
  assert.equal((await api.getGroup(g)).lead_reservation_id, rs[0].id);
  assert.equal((await api.getFolio(s1)).paid, 2000);
  assert.ok((await api.getFolio(s2)).pay_to);
});
await t("an advance cannot be given back for more than is held", async () => {
  const { api, type, rooms } = await setup();
  const id = await api.createReservation({ room_type_id: type.id, room_id: rooms[0].room_id, guest: { name: "A" }, check_in: TODAY, check_out: addDays(TODAY, 1), nightly_rate: 3000 });
  await api.takeAdvance({ reservation_id: id }, { mode: "cash", amount: 500 });
  await assert.rejects(api.settleAdvance({ reservation_id: id }, 900, { keep: false, mode: "cash" }));
  await api.settleAdvance({ reservation_id: id }, 500, { keep: false, mode: "cash" });
  assert.equal((await api.getAdvances({ reservation_id: id })).held, 0);
});

await t("a cancelled paid event can give money back or keep some, never more than is held", async () => {
  const { api } = await setup();
  const hall = await api.saveHall({ name: "Crystal", capacity: 200, active: true } as any);
  const id = await api.saveBanquetEvent({ hall_id: hall, event_date: addDays(TODAY, 20), slot: "evening", start_time: "19:00", end_time: "23:00", name: "Party", customer_name: "C" } as any);
  await api.payBanquet(id, { mode: "upi", amount: 30000 });
  await assert.rejects(api.refundBanquet(id, { mode: "upi", amount: 1000 }));            // not cancelled yet
  await api.setBanquetStatus(id, "cancelled");
  await api.keepBanquetMoney(id, 5000, "late cancellation");
  await assert.rejects(api.refundBanquet(id, { mode: "upi", amount: 26000 }));           // only 25000 is held
  await api.refundBanquet(id, { mode: "upi", amount: 25000 });
  const e = await api.getBanquetEvent(id);
  assert.equal(e.paid, 5000);
  assert.equal(e.kept_amount, 5000);
});
await t("an existing group can be linked to an event once", async () => {
  const { api, type, rooms } = await setup();
  const g = await api.createGroupBooking({ name: "Wedding guests", guest: { name: "Boss" }, check_in: TODAY, check_out: addDays(TODAY, 1), client_ref: "gg", billing: "lead",
    rooms: rooms.slice(0, 2).map((r) => ({ room_type_id: type.id, room_id: r.room_id, nightly_rate: 3000 })) });
  const hall = await api.saveHall({ name: "Crystal", capacity: 200, active: true } as any);
  const id = await api.saveBanquetEvent({ hall_id: hall, event_date: addDays(TODAY, 3), slot: "evening", start_time: "19:00", end_time: "23:00", name: "Wedding", customer_name: "C" } as any);
  assert.deepEqual((await api.listGroups()).map((x) => x.id), [g]);
  await api.linkEventGroup(id, g);
  assert.deepEqual(await api.listGroups(), []);
});
