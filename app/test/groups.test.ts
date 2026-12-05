// Group bookings. Same rules as supabase/migrations/0026_group_bookings.sql.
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
  const s = defaultSetup(); s.hotel.name = "Group Hotel"; s.ownerName = "Owner"; s.prefix = "GB";
  await api.createHotelFromSetup(buildSetupPayload(s) as any);
  const type = (await api.listRoomTypes())[0];
  const rooms = await api.availableRooms(type.id, TODAY, addDays(TODAY, 2));
  return { api, type, rooms };
};
const book = (type: string, rooms: { room_id: string }[], ref = "g1") => ({
  name: "Sharma wedding", guest: { name: "Ravi Sharma", phone: "9811111111" }, check_in: TODAY, check_out: addDays(TODAY, 2),
  advance_expected: 5000, client_ref: ref,
  rooms: rooms.map((r, i) => ({ room_type_id: type, room_id: r.room_id, nightly_rate: 3000 + i * 500 })),
});

await t("a group books every room with its own rate, and the same request twice books once", async () => {
  const { api, type, rooms } = await setup();
  const id = await api.createGroupBooking(book(type.id, rooms.slice(0, 3)));
  assert.equal(await api.createGroupBooking(book(type.id, rooms.slice(0, 3))), id);
  const rows = await api.listReservations({ groupId: id });
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => r.nightly_rate).sort(), [3000, 3500, 4000]);
  assert.ok(rows.every((r) => r.group_name === "Sharma wedding"));
  assert.equal(rows.filter((r) => r.advance_expected > 0).length, 1);
});
await t("a clash books nothing and names the room", async () => {
  const { api, type, rooms } = await setup();
  await api.createReservation({ room_type_id: type.id, room_id: rooms[1].room_id, guest: { name: "Other" }, check_in: TODAY, check_out: addDays(TODAY, 1), nightly_rate: 3000 });
  await assert.rejects(api.createGroupBooking(book(type.id, rooms.slice(0, 3))), /already booked/);
  assert.equal((await api.listReservations({})).length, 1);
});
await t("change dates for some rooms; a clash changes none", async () => {
  const { api, type, rooms } = await setup();
  const id = await api.createGroupBooking(book(type.id, rooms.slice(0, 2)));
  const rows = await api.listReservations({ groupId: id });
  assert.equal(await api.changeGroupDates(id, rows.map((r) => r.id), addDays(TODAY, 1), addDays(TODAY, 3)), 2);
  assert.ok((await api.listReservations({ groupId: id })).every((r) => r.check_in === addDays(TODAY, 1)));
  await api.createReservation({ room_type_id: type.id, room_id: rows[0].room_id!, guest: { name: "Later" }, check_in: addDays(TODAY, 5), check_out: addDays(TODAY, 6), nightly_rate: 3000 });
  await assert.rejects(api.changeGroupDates(id, rows.map((r) => r.id), addDays(TODAY, 4), addDays(TODAY, 6)), /already booked/);
  assert.ok((await api.listReservations({ groupId: id })).every((r) => r.check_in === addDays(TODAY, 1)));
});
await t("add a room, cancel ticked rooms, change one booking's dates", async () => {
  const { api, type, rooms } = await setup();
  const id = await api.createGroupBooking(book(type.id, rooms.slice(0, 2)));
  await api.addGroupRoom(id, { room_type_id: type.id, room_id: rooms[2].room_id, nightly_rate: 2800 });
  let rows = await api.listReservations({ groupId: id });
  assert.equal(rows.length, 3);
  assert.equal(await api.cancelGroupRooms(id, [rows[0].id], "fewer guests"), 1);
  rows = await api.listReservations({ groupId: id });
  assert.equal(rows.length, 2);
  await api.changeBookingDates(rows[0].id, TODAY, addDays(TODAY, 4));
  assert.equal((await api.listReservations({ groupId: id })).find((r) => r.id === rows[0].id)!.check_out, addDays(TODAY, 4));
});
