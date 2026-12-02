// Stage 1.11: giving cleaning tasks to staff. Same rules as supabase/migrations/0011_housekeeping_assignment.sql.
import assert from "node:assert/strict";
import { addDays } from "../src/domain/availability.ts";
import { buildSetupPayload, defaultSetup } from "../src/domain/setup.ts";
import { MemoryDataApi } from "../src/data/memory.ts";
import { istDay } from "../src/domain/report.ts";

const TODAY = istDay(new Date().toISOString());
let passed = 0;
const t = async (name: string, f: () => unknown | Promise<unknown>) => {
  try { await f(); passed++; console.log("ok  ", name); }
  catch (e) { console.log("FAIL", name, "\n   ", (e as Error).message); process.exitCode = 1; }
};
const withTask = async () => {
  const api = new MemoryDataApi({ today: () => TODAY });
  const s = defaultSetup(); s.hotel.name = "Hk Hotel"; s.ownerName = "Owner";
  await api.createHotelFromSetup(buildSetupPayload(s) as any);
  const type = (await api.listRoomTypes())[0];
  const [room] = await api.availableRooms(type.id, TODAY, addDays(TODAY, 1));
  const id = await api.createReservation({ room_type_id: type.id, room_id: room.room_id, guest: { name: "G" , phone: "9000000001" }, check_in: TODAY, check_out: addDays(TODAY, 1), nightly_rate: 3000 });
  const stay = await api.checkIn({ reservation_id: id });
  const f = await api.getFolio(stay);
  await api.recordPayment({ folio_id: f.folio_id, mode: "cash", amount: f.total });
  await api.issueInvoice(f.folio_id);
  await api.checkOut(stay);
  const task = (await api.listHousekeeping()).find((x) => x.status === "todo")!;
  return { api, task };
};

await t("a task can be given to a staff member and taken back", async () => {
  const { api, task } = await withTask();
  const sunita = api.addStaffMember("Sunita");
  await api.hkAssign(task.id, sunita);
  let row = (await api.listHousekeeping()).find((x) => x.id === task.id)!;
  assert.equal(row.assigned_name, "Sunita");
  await api.hkAssign(task.id, null);
  row = (await api.listHousekeeping()).find((x) => x.id === task.id)!;
  assert.equal(row.assigned_to, null);
});

await t("the staff list has the owner and added people, no accountants", async () => {
  const { api } = await withTask();
  api.addStaffMember("Asha", "accountant"); api.addStaffMember("Ravi");
  const names = (await api.listHousekeepers()).map((p) => p.name).sort();
  assert.deepEqual(names, ["Owner", "Ravi"]);
});

await t("refused: unknown person, accountant, finished task", async () => {
  const { api, task } = await withTask();
  const acct = api.addStaffMember("Asha", "accountant");
  await assert.rejects(() => api.hkAssign(task.id, "nobody"), /cannot be given/);
  await assert.rejects(() => api.hkAssign(task.id, acct), /cannot be given/);
  await api.hkFinish(task.id);
  await assert.rejects(() => api.hkAssign(task.id, null), /already cleaned/);
});

await t("a finished task shows who did it", async () => {
  const { api, task } = await withTask();
  await api.hkFinish(task.id);
  const row = (await api.listHousekeeping()).find((x) => x.id === task.id)!;
  assert.equal(row.done_by_name, "Owner");
});

console.log(`${passed} passed`);
