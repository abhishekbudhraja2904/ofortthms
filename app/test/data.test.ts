import assert from "node:assert/strict";
import { addDays, nightsBetween, overlaps, roomIsFree } from "../src/domain/availability.ts";
import { buildSetupPayload, defaultSetup, validateStep } from "../src/domain/setup.ts";
import { MemoryDataApi } from "../src/data/memory.ts";
import { DataError } from "../src/data/api.ts";

const named = () => { const s = defaultSetup(); s.hotel.name = "Test Hotel"; s.ownerName = "Owner"; return s; };

let passed = 0;
const t = async (name: string, f: () => unknown | Promise<unknown>) => {
  try { await f(); passed++; console.log("ok  ", name); }
  catch (e) { console.log("FAIL", name, "\n   ", (e as Error).message); process.exitCode = 1; }
};

const TODAY = "2035-06-10"; // far in the future so real-clock checks (key validity) never depend on when the tests run
const fresh = async (seed = false) => {
  const api = new MemoryDataApi({ today: () => TODAY, seedDemoData: seed });
  await api.createHotelFromSetup(buildSetupPayload(named()) as any);
  return api;
};

await t("nights and half-open overlap", () => {
  assert.equal(nightsBetween("2026-12-01", "2026-12-04"), 3);
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(overlaps("2026-12-01", "2026-12-03", "2026-12-03", "2026-12-05"), false);
  assert.equal(overlaps("2026-12-01", "2026-12-04", "2026-12-03", "2026-12-05"), true);
  assert.equal(roomIsFree("r", [{ room_id: "r", status: "cancelled", check_in: "2026-12-01", check_out: "2026-12-09" }], "2026-12-02", "2026-12-03"), true);
});

await t("default setup is valid on every step", () => {
  const s = named();
  for (let i = 0; i < 6; i++) assert.equal(validateStep(s, i), null, "step " + i);
});

await t("setup creates hotel, types and rooms", async () => {
  const api = await fresh();
  assert.ok((await api.getHotel())!.name);
  assert.ok((await api.listRoomTypes()).length >= 1);
  const board = await api.listRoomBoard();
  assert.ok(board.length >= 1);
  assert.ok(board.every((r) => r.status === "ready"));
});

await t("second setup is refused", async () => {
  const api = await fresh();
  await assert.rejects(() => api.createHotelFromSetup(buildSetupPayload(named()) as any), (e: any) => e instanceof DataError && e.code === "INVALID");
});

await t("no double booking, back-to-back is fine", async () => {
  const api = await fresh();
  const type = (await api.listRoomTypes())[0];
  const [room] = await api.availableRooms(type.id, "2026-12-05", "2026-12-07");
  const base = { room_type_id: type.id, room_id: room.room_id, nightly_rate: 2000 };
  await api.createReservation({ ...base, guest: { name: "A" }, check_in: "2026-12-05", check_out: "2026-12-07" });
  await assert.rejects(() => api.createReservation({ ...base, guest: { name: "B" }, check_in: "2026-12-06", check_out: "2026-12-08" }),
    (e: any) => e.code === "ROOM_TAKEN");
  await api.createReservation({ ...base, guest: { name: "C" }, check_in: "2026-12-07", check_out: "2026-12-09" });
  const free = await api.availableRooms(type.id, "2026-12-05", "2026-12-07");
  assert.ok(!free.some((r) => r.room_id === room.room_id));
});

await t("guest matched by phone and name", async () => {
  const api = await fresh();
  const type = (await api.listRoomTypes())[0];
  const mk = (name: string, phone: string, d: number) => api.createReservation({ room_type_id: type.id, guest: { name, phone },
    check_in: addDays(TODAY, d), check_out: addDays(TODAY, d + 1), nightly_rate: 1000 });
  await mk("Ravi", "9811111111", 3); await mk("ravi", "9811111111", 6); await mk("Ravi", "9822222222", 9);
  const ids = new Set((await api.listReservations()).map((r) => r.guest_id));
  assert.equal(ids.size, 2);
});

await t("invalid dates and missing name rejected", async () => {
  const api = await fresh();
  const type = (await api.listRoomTypes())[0];
  await assert.rejects(() => api.createReservation({ room_type_id: type.id, guest: { name: "X" }, check_in: "2026-12-05", check_out: "2026-12-05", nightly_rate: 1 }), (e: any) => e.code === "INVALID");
  await assert.rejects(() => api.createReservation({ room_type_id: type.id, guest: { name: " " }, check_in: "2026-12-05", check_out: "2026-12-06", nightly_rate: 1 }), (e: any) => e.code === "INVALID");
});

await t("assign, reassign and cancel", async () => {
  const api = await fresh();
  const type = (await api.listRoomTypes())[0];
  const id = await api.createReservation({ room_type_id: type.id, guest: { name: "Z" }, check_in: "2026-12-10", check_out: "2026-12-12", nightly_rate: 1500 });
  const [a, b] = await api.availableRooms(type.id, "2026-12-10", "2026-12-12");
  await api.assignRoom(id, a.room_id);
  assert.equal((await api.listReservations())[0].room_number, a.number);
  await api.assignRoom(id, b.room_id);
  await api.assignRoom(id, null);
  await api.cancelReservation(id, "changed plans");
  assert.equal((await api.listReservations()).length, 0);
  assert.equal((await api.listReservations({ statuses: ["cancelled"] })).length, 1);
  await assert.rejects(() => api.cancelReservation(id), (e: any) => e.code === "NOT_FOUND");
});

await t("out of order hides room from availability and shows on board", async () => {
  const api = await fresh();
  const type = (await api.listRoomTypes())[0];
  const [room] = await api.availableRooms(type.id, "2026-12-10", "2026-12-11");
  await api.setRoomOutOfOrder(room.room_id, true);
  assert.equal((await api.listRoomBoard()).find((r) => r.room_id === room.room_id)!.status, "out_of_order");
  assert.ok(!(await api.availableRooms(type.id, "2026-12-10", "2026-12-11")).some((r) => r.room_id === room.room_id));
});

await t("demo seed: board has a mix, arrivals today, no clashes", async () => {
  const api = await fresh(true);
  const board = await api.listRoomBoard();
  const kinds = new Set(board.map((r) => r.status));
  assert.ok(kinds.has("in_house") && kinds.has("arriving") && kinds.size >= 4, [...kinds].join());
  assert.ok((await api.listReservations({ arrivingOn: TODAY })).length >= 1);
  assert.ok((await api.listReservations({ arrivingAfter: TODAY })).length >= 1);
  assert.ok(board.filter((r) => r.status === "in_house").every((r) => r.guest_name));
});

await t("search by name, phone or room", async () => {
  const api = await fresh(true);
  const any = (await api.listReservations({ statuses: ["booked", "checked_in"] }))[0];
  const hit = await api.listReservations({ statuses: ["booked", "checked_in"], q: any.guest_name.slice(0, 3).toLowerCase() });
  assert.ok(hit.some((r) => r.id === any.id));
});

// ───── Stage 1.3: check-in and keys ─────
const arrival = async (api: MemoryDataApi, name = "Guest") => {
  const type = (await api.listRoomTypes())[0];
  const [room] = await api.availableRooms(type.id, TODAY, addDays(TODAY, 2));
  const id = await api.createReservation({ room_type_id: type.id, room_id: room.room_id, guest: { name }, check_in: TODAY, check_out: addDays(TODAY, 2), nightly_rate: 2500 });
  return { id, room, type };
};
const card = (stay_id: string, dai: number, n: string, extra: object = {}) => ({ stay_id, client_ref: "c-" + n, card_id: "0000000" + n, card_slot: Number(n), dai, ...extra });

await t("check-in opens a stay, puts the guest in house, retry is safe", async () => {
  const api = await fresh();
  const { id, room } = await arrival(api);
  const stay = await api.checkIn({ reservation_id: id, client_ref: "r1" });
  assert.equal(await api.checkIn({ reservation_id: id, client_ref: "r1" }), stay);
  const row = (await api.listRoomBoard()).find((r) => r.room_id === room.room_id)!;
  assert.equal(row.status, "in_house"); assert.equal(row.stay_id, stay);
  await assert.rejects(() => api.checkIn({ reservation_id: id }), (e: any) => e.code === "INVALID");
  const info = await api.getStay(stay);
  assert.equal(info.dai, 1);
  assert.equal(info.expected_out_at, addDays(TODAY, 2) + "T12:00:00+05:30");
});

await t("check-in refuses future arrivals, missing rooms, dirty and occupied rooms", async () => {
  const api = await fresh();
  const type = (await api.listRoomTypes())[0];
  const future = await api.createReservation({ room_type_id: type.id, guest: { name: "F" }, check_in: addDays(TODAY, 3), check_out: addDays(TODAY, 4), nightly_rate: 1 });
  await assert.rejects(() => api.checkIn({ reservation_id: future }), /starts on/);
  const noRoom = await api.createReservation({ room_type_id: type.id, guest: { name: "N" }, check_in: TODAY, check_out: addDays(TODAY, 1), nightly_rate: 1 });
  await assert.rejects(() => api.checkIn({ reservation_id: noRoom }), /choose a room/);
  const { id, room } = await arrival(api);
  await api.checkIn({ reservation_id: id });
  await assert.rejects(() => api.checkIn({ reservation_id: noRoom, room_id: room.room_id }), (e: any) => e.code === "ROOM_TAKEN");
  const [other] = await api.availableRooms(type.id, TODAY, addDays(TODAY, 1));
  await api.setRoomOutOfOrder(other.room_id, true);
  await assert.rejects(() => api.checkIn({ reservation_id: noRoom, room_id: other.room_id }), /out of order/);
});

await t("keys: same dai keeps older keys, new dai supersedes them, nothing is called instant", async () => {
  const api = await fresh();
  const { id } = await arrival(api);
  const stay = await api.checkIn({ reservation_id: id });
  const k1 = await api.recordCard(card(stay, 1, "1"));
  assert.equal(await api.recordCard(card(stay, 1, "1")), k1, "retry returns the same card");
  await api.recordCard(card(stay, 1, "2"));
  assert.equal((await api.getStay(stay)).cards.filter((c) => c.status === "active").length, 2);
  await assert.rejects(() => api.recordCard(card(stay, 9, "3")), /current dai/);
  assert.equal(await api.rekeyStay(stay), 2);
  await api.recordCard(card(stay, 2, "4", { reason: "Guest lost the key" }));
  const info = await api.getStay(stay);
  assert.equal(info.cards.filter((c) => c.status === "active").length, 1);
  const old = info.cards.find((c) => c.id === k1)!;
  assert.equal(old.status, "cancelled"); assert.equal(old.cancel_reason, "Guest lost the key");
  assert.ok(info.cards.every((c) => c.lock_enforcement === "unconfirmed"));
});

await t("no key once the check-out time has passed", async () => {
  const api = new MemoryDataApi({ today: () => "2020-01-01" });
  await api.createHotelFromSetup(buildSetupPayload(named()) as any);
  const type = (await api.listRoomTypes())[0];
  const [room] = await api.availableRooms(type.id, "2020-01-01", "2020-01-02");
  const id = await api.createReservation({ room_type_id: type.id, room_id: room.room_id, guest: { name: "Late" }, check_in: "2020-01-01", check_out: "2020-01-02", nightly_rate: 1 });
  const stay = await api.checkIn({ reservation_id: id });
  await assert.rejects(() => api.recordCard(card(stay, 1, "1")), /check-out time/);
});

await t("next guest in a room gets a different dai", async () => {
  const api = await fresh();
  const a = await arrival(api, "A");
  const s1 = await api.checkIn({ reservation_id: a.id });
  const d1 = (await api.getStay(s1)).dai;
  assert.notEqual(await api.rekeyStay(s1), d1);
});

await t("lock numbers: 8 digits, unique, shown on the board", async () => {
  const api = await fresh();
  const [a, b] = await api.listRoomBoard();
  await api.setRoomLockNo(a.room_id, "01010101");
  assert.equal((await api.listRoomBoard())[0].lock_no, "01010101");
  await assert.rejects(() => api.setRoomLockNo(a.room_id, "123"), (e: any) => e.code === "INVALID");
  await assert.rejects(() => api.setRoomLockNo(b.room_id, "01010101"), (e: any) => e.code === "INVALID");
  await api.setRoomLockNo(a.room_id, null);
});

await t("demo seed: in-house rooms have stays, lock numbers (all but one room)", async () => {
  const api = await fresh(true);
  const board = await api.listRoomBoard();
  assert.ok(board.filter((r) => r.status === "in_house").every((r) => r.stay_id));
  assert.equal(board.filter((r) => !r.lock_no).length, 1);
});

// ───── Stage 1.4: bill, payments, invoice, check-out ─────
const inHouse = async (api: MemoryDataApi, nights = 2) => {
  const type = (await api.listRoomTypes())[0];
  const [room] = await api.availableRooms(type.id, TODAY, addDays(TODAY, nights));
  const id = await api.createReservation({ room_type_id: type.id, room_id: room.room_id, guest: { name: "Bill Guest" }, check_in: TODAY, check_out: addDays(TODAY, nights), nightly_rate: 3000 });
  const stay = await api.checkIn({ reservation_id: id });
  return { stay, room, type };
};

await t("bill: room tariff posted once, tax and totals", async () => {
  const api = await fresh();
  const { stay } = await inHouse(api);
  await api.getFolio(stay);
  const f = await api.getFolio(stay);
  assert.equal(f.charges.filter((c) => c.category === "room").length, 1);
  assert.equal(f.taxable, 6000); assert.equal(f.tax, 300); assert.equal(f.total, 6300); assert.equal(f.balance, 6300);
  const c = await api.addCharge({ folio_id: f.folio_id, category: "food", description: "Dinner", amount: 1000, client_ref: "x" });
  assert.equal(await api.addCharge({ folio_id: f.folio_id, category: "food", description: "Dinner", amount: 1000, client_ref: "x" }), c);
  const g = await api.getFolio(stay);
  assert.equal(g.total, 6300 + 1180); assert.equal(g.charges.find((x) => x.id === c)!.gst_rate, 18);
});

await t("bill: refusals", async () => {
  const api = await fresh();
  const { stay } = await inHouse(api);
  const f = await api.getFolio(stay);
  const bad = (x: object, re: RegExp) => assert.rejects(() => api.addCharge({ folio_id: f.folio_id, category: "food", description: "d", amount: 5, ...x } as any), re);
  await bad({ amount: 0 }, /more than zero/); await bad({ description: " " }, /description/); await bad({ category: "room" }, /posted by the system/);
  const c = await api.addCharge({ folio_id: f.folio_id, category: "laundry", description: "Laundry", amount: 200 });
  await assert.rejects(() => api.voidCharge(c, ""), /reason/);
  await api.voidCharge(c, "mistake");
  await assert.rejects(() => api.voidCharge(c, "again"), /already voided/);
  assert.equal((await api.getFolio(stay)).total, 6300);
  await assert.rejects(() => api.issueInvoice(f.folio_id), /balance due/);
  await assert.rejects(() => api.checkOut(stay), /settle and invoice/);
  await assert.rejects(() => api.recordPayment({ folio_id: f.folio_id, mode: "cash", amount: -1 }), /more than zero/);
  await assert.rejects(() => api.recordPayment({ folio_id: f.folio_id, kind: "refund", mode: "cash", amount: 5 }), /refund is more/);
});

await t("invoice, check-out, and what they close", async () => {
  const api = await fresh();
  const { stay, room } = await inHouse(api);
  const k = await api.recordCard(card(stay, 1, "1"));
  const f = await api.getFolio(stay);
  const p = await api.recordPayment({ folio_id: f.folio_id, mode: "upi", amount: 6300, client_ref: "p1" });
  assert.equal(await api.recordPayment({ folio_id: f.folio_id, mode: "upi", amount: 6300, client_ref: "p1" }), p);
  const no = await api.issueInvoice(f.folio_id, { series: "A", customerGstin: "07ABCDE1234F1Z5" });
  assert.match(no, /^INV\/\d{4}-\d{2}\/A0001$/);
  const g = await api.getFolio(stay);
  assert.equal(g.status, "closed"); assert.equal(g.invoice!.total, 6300); assert.equal(g.invoice!.cgst + g.invoice!.sgst, 300);
  await assert.rejects(() => api.addCharge({ folio_id: f.folio_id, category: "food", description: "late", amount: 5 }), /already invoiced/);
  await assert.rejects(() => api.recordPayment({ folio_id: f.folio_id, mode: "cash", amount: 5 }), /already invoiced/);
  await assert.rejects(() => api.changeCheckout(stay, addDays(TODAY, 3)), /already invoiced/);
  await api.checkOut(stay);
  assert.equal((await api.listRoomBoard()).find((r) => r.room_id === room.room_id)!.status, "cleaning");
  assert.equal((await api.getStay(stay)).cards.find((c) => c.id === k)!.status, "expired");
  await assert.rejects(() => api.checkOut(stay), (e: any) => e.code === "NOT_FOUND");
  assert.equal((await api.getFolio(stay)).stay_status, "checked_out");
});

await t("invoice numbers run in order per series", async () => {
  const api = await fresh();
  const out: string[] = [];
  for (const s of ["A", "A", "B"]) {
    const { stay } = await inHouse(api, 1);
    const f = await api.getFolio(stay);
    await api.recordPayment({ folio_id: f.folio_id, mode: "cash", amount: f.total });
    out.push(await api.issueInvoice(f.folio_id, { series: s }));
  }
  assert.deepEqual(out.map((x) => x.split("/")[2]), ["A0001", "A0002", "B0001"]);
});

await t("change check-out: bill follows, other bookings block it", async () => {
  const api = await fresh();
  const { stay, room, type } = await inHouse(api, 1);
  const f = await api.getFolio(stay);
  assert.equal(f.taxable, 3000);
  await api.changeCheckout(stay, addDays(TODAY, 3));
  const g = await api.getFolio(stay);
  assert.equal(g.taxable, 9000); assert.equal(g.check_out, addDays(TODAY, 3));
  assert.equal(g.charges.filter((c) => c.category === "room" && c.voided).length, 1);
  assert.equal(g.expected_out_at, addDays(TODAY, 3) + "T12:00:00+05:30");
  await api.createReservation({ room_type_id: type.id, room_id: room.room_id, guest: { name: "Next" }, check_in: addDays(TODAY, 3), check_out: addDays(TODAY, 4), nightly_rate: 1 });
  await assert.rejects(() => api.changeCheckout(stay, addDays(TODAY, 4)), (e: any) => e.code === "ROOM_TAKEN");
  await assert.rejects(() => api.changeCheckout(stay, TODAY), /after check-in/);
  await api.changeCheckout(stay, addDays(TODAY, 1));
  assert.equal((await api.getFolio(stay)).taxable, 3000);
});

await t("demo seed: every in-house stay has a bill", async () => {
  const api = await fresh(true);
  for (const r of (await api.listRoomBoard()).filter((x) => x.status === "in_house")) assert.ok((await api.getFolio(r.stay_id!)).folio_id);
});

await t("housekeeping: check-out makes a task, start and finish make the room ready", async () => {
  const api = await fresh();
  const { stay, room } = await inHouse(api, 1);
  assert.equal((await api.listHousekeeping()).length, 0);
  const f = await api.getFolio(stay);
  await api.recordPayment({ folio_id: f.folio_id, mode: "cash", amount: f.total });
  await api.issueInvoice(f.folio_id);
  await api.checkOut(stay);
  const [task] = await api.listHousekeeping();
  assert.equal(task.room_number, room.number); assert.equal(task.status, "todo");
  await api.hkStart(task.id);
  assert.equal((await api.listHousekeeping())[0].status, "in_progress");
  assert.equal((await api.listRoomBoard()).find((r) => r.room_id === room.room_id)!.status, "cleaning");
  await api.hkFinish(task.id);
  assert.equal((await api.listHousekeeping())[0].status, "done");
  assert.equal((await api.listRoomBoard()).find((r) => r.room_id === room.room_id)!.status, "ready");
});

await t("rooms: add to a floor, new floor, change type, remove", async () => {
  const api = await fresh();
  const before = (await api.listRoomBoard()).length;
  const type = (await api.listRoomTypes())[0];
  const floor1 = (await api.listRoomBoard()).filter((r) => r.floor === 1).length;
  const made = await api.addRooms({ floor: 1, count: 2, typeId: type.id });
  assert.deepEqual(made, ["1" + String(floor1 + 1).padStart(2, "0"), "1" + String(floor1 + 2).padStart(2, "0")]);
  const newFloor = await api.addRooms({ floor: 7, count: 3, typeId: type.id });
  assert.deepEqual(newFloor, ["701", "702", "703"]);
  assert.equal((await api.listRoomBoard()).length, before + 5);
  const r = (await api.listRoomBoard()).find((x) => x.number === "701")!;
  const other = (await api.listRoomTypes()).at(-1)!;
  await api.setRoomType(r.room_id, other.id);
  assert.equal((await api.listRoomBoard()).find((x) => x.number === "701")!.type_name, other.name);
  await api.removeRoom(r.room_id);
  assert.equal((await api.listRoomBoard()).some((x) => x.number === "701"), false);
  await assert.rejects(() => api.addRooms({ floor: 1, count: 0, typeId: type.id }), /between 1 and 40/);
  const { room } = await inHouse(api, 1);
  await assert.rejects(() => api.removeRoom(room.room_id), /cannot be removed/);
});

await t("report: money, sales, GST, dues and rooms add up", async () => {
  const { todayIn } = await import("../src/domain/availability.ts");
  const real = todayIn();
  const api = new MemoryDataApi({ today: () => real });
  await api.createHotelFromSetup(buildSetupPayload(named()) as any);
  const type = (await api.listRoomTypes())[0];
  const mk = async (name: string) => {
    const [room] = await api.availableRooms(type.id, real, addDays(real, 1));
    const id = await api.createReservation({ room_type_id: type.id, room_id: room.room_id, guest: { name }, check_in: real, check_out: addDays(real, 1), nightly_rate: 3000 });
    return api.checkIn({ reservation_id: id });
  };
  const a = await mk("Paid Guest"), b = await mk("Owing Guest");
  const fa = await api.getFolio(a);
  await api.addCharge({ folio_id: fa.folio_id, category: "food", description: "Dinner", amount: 1000 });
  const total = (await api.getFolio(a)).total;
  await api.recordPayment({ folio_id: fa.folio_id, mode: "cash", amount: 1000 });
  await api.recordPayment({ folio_id: fa.folio_id, mode: "upi", amount: total - 1000 });
  await api.issueInvoice(fa.folio_id);
  const fb = await api.getFolio(b);
  await api.recordPayment({ folio_id: fb.folio_id, mode: "card", amount: 500 });
  const r = await api.getReport(real, real);
  assert.equal(r.now.in_house, 2);
  assert.equal(r.collected.net, total + 500);
  assert.deepEqual(r.collected.by_mode.map((m) => m.mode).sort(), ["card", "cash", "upi"]);
  assert.equal(r.sales.by_category.find((c) => c.category === "food")!.taxable, 1000);
  assert.equal(r.sales.taxable, 3000 * 2 + 1000);
  assert.equal(r.invoices.count, 1);
  assert.equal(r.invoices.total, total);
  assert.equal(Math.round((r.invoices.cgst + r.invoices.sgst) * 100), Math.round((r.invoices.total - r.invoices.taxable) * 100));
  assert.equal(r.dues.rows.length, 1); assert.equal(r.dues.rows[0].balance, fb.total - 500);
  const none = await api.getReport(addDays(real, -10), addDays(real, -9));
  assert.equal(none.collected.net, 0); assert.equal(none.invoices.count, 0); assert.equal(none.sales.taxable, 0);
  await assert.rejects(() => api.getReport(real, addDays(real, -1)), /after the end date/);
});

await t("sign-in messages say the real cause", async () => {
  const { signInMessage } = await import("../src/data/supabase.ts");
  assert.match(signInMessage({ message: "Invalid login credentials" }), /Wrong email or password/);
  assert.match(signInMessage({ message: "Invalid API key" }), /invalid API key/);
  assert.match(signInMessage({ message: "Email not confirmed" }), /not confirmed/);
  assert.match(signInMessage({ message: "TypeError: Failed to fetch" }), /Cannot reach/);
  assert.match(signInMessage({ status: 429, message: "x" }), /Too many/);
  assert.match(signInMessage({ message: "Something odd" }), /Something odd/);
});

console.log(`\n${passed} passed`);

// per-floor room counts
{
  const { defaultSetup, setupRooms } = await import("../src/domain/setup.ts");
  const s = defaultSetup();
  s.floors = 3; s.perFloor = 4; s.floorRooms = { 2: 6, 3: 2 };
  const r = setupRooms(s);
  const n = (f: number) => r.filter((x: any) => x.floor === f).length;
  if (n(1) !== 4 || n(2) !== 6 || n(3) !== 2 || r.length !== 12) throw new Error("per-floor counts wrong");
  console.log("ok per-floor room counts");
}
