// Stage 1.9: staff card register and guest IDs. Same rules as supabase/migrations/0009_staff_cards_guest_ids.sql.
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
const fresh = async () => {
  const api = new MemoryDataApi({ today: () => TODAY });
  const s = defaultSetup(); s.hotel.name = "Card Hotel"; s.ownerName = "Owner";
  await api.createHotelFromSetup(buildSetupPayload(s) as any);
  return api;
};
const inHouse = async (api: MemoryDataApi, name = "Id Guest") => {
  const type = (await api.listRoomTypes())[0];
  const [room] = await api.availableRooms(type.id, TODAY, addDays(TODAY, 1));
  const id = await api.createReservation({ room_type_id: type.id, room_id: room.room_id, guest: { name, phone: "9000000001" }, check_in: TODAY, check_out: addDays(TODAY, 1), nightly_rate: 3000 });
  const stay = await api.checkIn({ reservation_id: id });
  const guestId = (await api.listGuestIdStatus()).find((g) => g.stay_id === stay)!.guest_id;
  return { stay, guestId };
};
const rejects = async (p: Promise<unknown>, re: RegExp) => assert.rejects(p, (e: any) => { assert.match(String(e.message), re); return true; });

await t("a staff card is recorded and starts active", async () => {
  const api = await fresh();
  const id = await api.addStaffCard({ holder: "Owner (Mr. Rao)", card_type: "master", card_id: "00A1B2C3" });
  const [c] = await api.listStaffCards();
  assert.equal(c.id, id); assert.equal(c.status, "active"); assert.equal(c.card_id, "00A1B2C3"); assert.ok(c.status_changed_at);
});

await t("card rules: floor card needs a floor, hours need both ends, holder not blank, known type", async () => {
  const api = await fresh();
  await rejects(api.addStaffCard({ holder: "X", card_type: "floor" }), /needs a floor/);
  await rejects(api.addStaffCard({ holder: "X", card_type: "housekeeping", hours_from: "08:00" }), /both a start and an end/);
  await rejects(api.addStaffCard({ holder: "  ", card_type: "master" }), /holder/);
  await rejects(api.addStaffCard({ holder: "X", card_type: "banana" as any }), /unknown card type/);
  await rejects(api.addStaffCard({ holder: "X", card_type: "master", card_id: "ab" }), /4 to 16/);
  assert.equal((await api.listStaffCards()).length, 0);
});

await t("a housekeeping card keeps its hours, floor and expiry; it can be edited", async () => {
  const api = await fresh();
  const id = await api.addStaffCard({ holder: "Sunita", card_type: "housekeeping", floor: 1, hours_from: "08:00", hours_to: "17:00", valid_until: addDays(TODAY, 90), label: "Floor 1" });
  await api.updateStaffCard(id, { hours_to: "18:00", memo: "Extended shift" });
  const [c] = await api.listStaffCards();
  assert.equal(c.hours_from, "08:00"); assert.equal(c.hours_to, "18:00"); assert.equal(c.memo, "Extended shift"); assert.equal(c.floor, 1);
  await rejects(api.updateStaffCard(id, { hours_from: null }), /both a start and an end/);
  const [again] = await api.listStaffCards();
  assert.equal(again.hours_from, "08:00", "a refused edit changes nothing");
});

await t("lost, returned and found again: status and note are kept; active cards list first", async () => {
  const api = await fresh();
  const a = await api.addStaffCard({ holder: "Zed", card_type: "master" });
  await api.addStaffCard({ holder: "Amy", card_type: "other", label: "Contractor" });
  await api.setStaffCardStatus(a, "lost", "Dropped in the lift");
  let list = await api.listStaffCards();
  assert.equal(list[0].holder, "Amy");
  assert.equal(list[1].status, "lost"); assert.equal(list[1].status_note, "Dropped in the lift");
  await api.setStaffCardStatus(a, "active");
  list = await api.listStaffCards();
  assert.equal(list.find((c) => c.id === a)!.status, "active"); assert.equal(list.find((c) => c.id === a)!.status_note, null);
  await rejects(api.setStaffCardStatus("nope", "lost"), /not found/);
});

await t("every guest gets an ID record, Indian or foreign; it is required", async () => {
  const api = await fresh();
  const { guestId } = await inHouse(api);
  let rows = await api.listGuestIdStatus();
  assert.equal(rows[0].has_id, false);
  await rejects(api.saveGuestId(guestId, { id_type: "aadhaar", id_number: "  " }), /id_number is required/);
  await rejects(api.saveGuestId(guestId, { id_type: "lunchbox" as any, id_number: "1" }), /id_type is required/);
  await api.saveGuestId(guestId, { id_type: "aadhaar", id_number: "1234 5678 9012" });
  rows = await api.listGuestIdStatus();
  assert.equal(rows[0].has_id, true); assert.equal(rows[0].id_type, "aadhaar");
  await api.saveGuestId(guestId, { id_type: "passport", id_number: "P1234567", is_foreign: true, nationality: "Nepal" });
  const g = await api.getGuestId(guestId);
  assert.equal(g.id_type, "passport"); assert.equal(g.is_foreign, true); assert.equal(g.nationality, "Nepal"); assert.equal(g.retain_until, null);
});

await t("guests missing an ID are listed first", async () => {
  const api = await fresh();
  const a = await inHouse(api, "Has Id");
  await inHouse(api, "No Id");
  await api.saveGuestId(a.guestId, { id_type: "aadhaar", id_number: "1" });
  const rows = await api.listGuestIdStatus();
  assert.deepEqual(rows.map((r) => r.guest_name), ["No Id", "Has Id"]);
});

await t("after check-out the ID is kept for the retention period, then cleared", async () => {
  let now = TODAY;
  const api = new MemoryDataApi({ today: () => now });
  const s = defaultSetup(); s.hotel.name = "Keep Hotel"; s.ownerName = "O";
  await api.createHotelFromSetup(buildSetupPayload(s) as any);
  const { stay, guestId } = await inHouse(api as any);
  await api.saveGuestId(guestId, { id_type: "aadhaar", id_number: "1234" });
  const f = await api.getFolio(stay);
  await api.recordPayment({ folio_id: f.folio_id, mode: "cash", amount: f.balance });
  await api.issueInvoice(f.folio_id);
  await api.checkOut(stay);
  assert.equal((await api.getGuestId(guestId)).retain_until, addDays(TODAY, 180), "180 days by default");
  assert.deepEqual(await api.getIdSettings(), { retention_days: 180, expired: 0 });
  now = addDays(TODAY, 181);
  assert.equal((await api.getIdSettings()).expired, 1);
  assert.equal(await api.purgeExpiredIds(), 1);
  const g = await api.getGuestId(guestId);
  assert.equal(g.id_number, null); assert.equal(g.id_type, null); assert.equal(g.retain_until, null); assert.equal(g.guest_name, "Id Guest");
  assert.equal(await api.purgeExpiredIds(), 0);
});

await t("the retention period can be changed and must be sensible", async () => {
  const api = await fresh();
  await api.setIdRetentionDays(30);
  assert.equal((await api.getIdSettings()).retention_days, 30);
  await rejects(api.setIdRetentionDays(0), /1 to 3650/);
  await rejects(api.setIdRetentionDays(12.5), /1 to 3650/);
  await rejects(api.setIdRetentionDays(5000), /1 to 3650/);
});

await t("register and ID details survive the offline copy (export and import)", async () => {
  const api = await fresh();
  const { guestId } = await inHouse(api);
  await api.saveGuestId(guestId, { id_type: "voter_id", id_number: "ABC123" });
  await api.addStaffCard({ holder: "Night supervisor", card_type: "group" });
  await api.setIdRetentionDays(90);
  const copy = new MemoryDataApi({ today: () => TODAY }); copy.importState(api.exportState());
  assert.equal((await copy.getGuestId(guestId)).id_number, "ABC123");
  assert.equal((await copy.listStaffCards()).length, 1);
  assert.equal((await copy.getIdSettings()).retention_days, 90);
});

console.log(`\n${passed} passed`);
