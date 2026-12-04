// Batch D: guest notes and do-not-book, maintenance tickets, lost and found. Same rules as supabase/migrations/0024_batch_d.sql.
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
  const s = defaultSetup(); s.hotel.name = "D Hotel"; s.ownerName = "Owner"; s.prefix = "DH";
  await api.createHotelFromSetup(buildSetupPayload(s) as any);
  return { api, type: (await api.listRoomTypes())[0] };
};
const book = (api: MemoryDataApi, typeId: string, name: string, phone: string) =>
  api.createReservation({ room_type_id: typeId, guest: { name, phone }, check_in: addDays(TODAY, 30), check_out: addDays(TODAY, 31), nightly_rate: 3000 });

await t("a guest on the do-not-book list cannot be booked, even under another name with the same phone", async () => {
  const { api, type } = await setup();
  await book(api, type.id, "Trouble Maker", "9811111111");
  const g = (await api.listGuests("9811111111"))[0];
  await assert.rejects(() => api.setGuestFlags(g.id, { notes: "x", blocked: true, reason: " " }), /reason is required/);
  await api.setGuestFlags(g.id, { notes: "Argued", blocked: true, reason: "Damaged the room" });
  await assert.rejects(() => book(api, type.id, "Trouble Maker", "9811111111"), /do-not-book list: Damaged the room/);
  await assert.rejects(() => book(api, type.id, "Somebody Else", "9811111111"), /do-not-book/);
  assert.equal((await api.listGuests("9811111111"))[0].blocked, true);
  await api.setGuestFlags(g.id, { notes: "Argued", blocked: false, reason: "" });
  await book(api, type.id, "Trouble Maker", "9811111111");
});

await t("maintenance tickets: report, start, fix", async () => {
  const { api } = await setup();
  const room = (await api.listRoomBoard())[0];
  const id = await api.createTicket({ room_id: room.room_id, title: "AC leaking", priority: "urgent" });
  await api.createTicket({ place: "Lobby lift", title: "Stuck door", priority: "low" });
  await assert.rejects(() => api.createTicket({ title: " ", priority: "low" }), /what the problem is/);
  await api.updateTicket(id, { status: "in_progress" });
  assert.equal((await api.listTickets()).find((x) => x.id === id)?.status, "in_progress");
  await api.updateTicket(id, { status: "done", done_note: "Replaced the pipe" });
  const list = await api.listTickets();
  assert.equal(list[list.length - 1].id, id);
  assert.equal(list[list.length - 1].done_note, "Replaced the pipe");
  assert.equal(list.find((x) => x.id === id)?.room_number, room.number);
});

await t("lost and found: log and give back", async () => {
  const { api } = await setup();
  const id = await api.addLostItem({ item: "Black umbrella", found_where: "Room 101" });
  await assert.rejects(() => api.closeLostItem(id, "returned", " "), /who it was given to/);
  await api.closeLostItem(id, "returned", "Mr Rao");
  const [x] = await api.listLostFound();
  assert.equal(x.status, "returned"); assert.equal(x.returned_to, "Mr Rao");
});
