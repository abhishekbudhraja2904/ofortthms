// Stage 1.7 tests: the offline copy, the queue, sending it later, and what goes on the "needs attention" list.
// The "server" here is a second MemoryDataApi that can be cut off, so the real rules (no double booking,
// bill must be paid before an invoice, gapless invoice numbers) decide what is accepted when the PC reconnects.
import assert from "node:assert/strict";
import { buildSetupPayload, defaultSetup } from "../src/domain/setup.ts";
import { MemoryDataApi } from "../src/data/memory.ts";
import { DataError, isNetworkError } from "../src/data/api.ts";
import type { DataApi } from "../src/data/api.ts";
import { MemoryKV, OfflineApi } from "../src/data/offline.ts";
import { fetchSnapshot } from "../src/data/snapshot.ts";
import { rememberedEmail } from "../src/data/supabase.ts";

const TODAY = "2035-06-10"; // far in the future so real-clock checks (key validity) never depend on when the tests run
let passed = 0;
const t = async (name: string, f: () => unknown | Promise<unknown>) => {
  try { await f(); passed++; console.log("ok  ", name); }
  catch (e) { console.log("FAIL", name, "\n   ", (e as Error).stack?.split("\n").slice(0, 4).join("\n    ")); process.exitCode = 1; }
};

async function rig() {
  const server = new MemoryDataApi({ today: () => TODAY, seedDemoData: true });
  const s = defaultSetup(); s.hotel.name = "Offline Test Hotel"; s.ownerName = "Owner";
  await server.createHotelFromSetup(buildSetupPayload(s) as any);
  const net = { down: false, hang: false };
  const flaky = new Proxy(server, {
    get(target, key) {
      const v = (target as any)[key];
      if (typeof v !== "function") return v;
      return (...a: any[]) => {
        if (net.hang) return new Promise(() => {});
        if (net.down) return Promise.reject(new DataError("OFFLINE", "down"));
        return v.apply(target, a);
      };
    },
  }) as unknown as DataApi;
  const store = new MemoryKV();
  const make = () => new OfflineApi({
    server: flaky,
    fetchSnapshot: async () => { if (net.hang) await new Promise(() => {}); if (net.down) throw new DataError("OFFLINE", "down"); return server.exportState(); },
    ping: async () => !net.down && !net.hang, store, today: () => TODAY, timers: false, timeoutMs: 300,
  });
  return { server, net, store, make, api: make() };
}

await t("a network failure is told apart from a refusal", () => {
  assert.equal(isNetworkError(new TypeError("Failed to fetch")), true);
  assert.equal(isNetworkError({ message: "TypeError: Load failed" }), true);
  assert.equal(isNetworkError(new DataError("OFFLINE", "x")), true);
  assert.equal(isNetworkError(new DataError("ROOM_TAKEN", "x")), false);
  assert.equal(isNetworkError({ message: "duplicate key" }), false);
});

await t("online: calls go straight to the server and the PC copies the hotel", async () => {
  const { api, server } = await rig();
  await api.start();
  assert.equal(api.status().hasCopy, true);
  assert.equal(api.status().state, "online");
  assert.deepEqual(await api.listRoomBoard(), await server.listRoomBoard());
});

await t("offline: check-in, key, charge, payment, provisional bill, check-out, cleaning, then sync", async () => {
  const { api, server, net, store, make } = await rig();
  await api.start();
  net.down = true;

  const board0 = await api.listRoomBoard();               // answered from this PC
  assert.equal(api.status().state, "offline");
  const arrival = (await api.listReservations({ arrivingOn: TODAY }))[0];
  assert.ok(arrival?.room_id, "the demo has an arrival with a room");
  const roomId = arrival.room_id!;

  const stayId = await api.checkIn({ reservation_id: arrival.id, client_ref: "ci-x" });
  assert.match(stayId, /^local:/);
  const stay = await api.getStay(stayId);
  assert.ok(stay.dai >= 0);
  await api.recordCard({ stay_id: stayId, client_ref: "key-1", card_id: "0000AAAA", dai: stay.dai });
  let f = await api.getFolio(stayId);
  await api.addCharge({ folio_id: f.folio_id, category: "food", description: "Dinner", amount: 1000, client_ref: "ch-1" });
  f = await api.getFolio(stayId);
  await api.recordPayment({ folio_id: f.folio_id, mode: "upi", amount: f.balance, client_ref: "pay-1" });
  const no = await api.issueInvoice(f.folio_id, { series: "A" });
  assert.match(no, /^PROV-\d{4}$/);
  f = await api.getFolio(stayId);
  assert.equal(f.invoice?.provisional, true, "the bill given to the guest is marked provisional");
  await api.checkOut(stayId);
  const board1 = await api.listRoomBoard();
  assert.equal(board1.find((r) => r.room_id === roomId)!.status, "cleaning");
  const task = (await api.listHousekeeping()).find((x) => x.room_id === roomId)!;
  await api.hkStart(task.id);
  await api.hkFinish(task.id);
  assert.equal((await api.listRoomBoard()).find((r) => r.room_id === roomId)!.status, "ready");
  assert.ok(board0.length === board1.length);

  // nothing reached the server yet
  assert.equal((await server.listReservations({ arrivingOn: TODAY })).some((r) => r.id === arrival.id), true);
  assert.equal(api.status().pending, 8);

  // the PC is restarted offline: the waiting work is still there
  const again = make();
  assert.equal(again.status().pending, 8);
  assert.equal(again.status().state, "offline");
  assert.ok(again.status().hasCopy);
  assert.equal((await again.listRoomBoard()).find((r) => r.room_id === roomId)!.status, "ready");

  net.down = false;
  await again.syncNow();
  const st = again.status();
  assert.equal(st.state, "online");
  assert.equal(st.pending, 0);
  assert.deepEqual(st.problems, []);
  assert.equal(st.invoices.length, 1);
  assert.equal(st.invoices[0].provisional, no);
  assert.match(st.invoices[0].official, /^INV\/2035-36\/A0001$/);

  const sv = server.exportState();
  const real = sv.stays.find((x) => x.clientRef === "ci-x")!;
  assert.equal(real.open, false);
  assert.equal(real.dai, stay.dai, "the stay keeps the dai the key was written with");
  const folio = sv.folios.find((x) => x.stayId === real.id)!;
  assert.equal(folio.status, "closed");
  assert.equal(folio.invoice!.provisional, undefined, "the server's invoice is the real one");
  assert.equal(folio.invoice!.invoice_no, st.invoices[0].official);
  assert.equal(folio.payments.length, 1);
  assert.equal(folio.charges.filter((c) => c.category === "food").length, 1);
  assert.equal(sv.cards.filter((c) => c.stayId === real.id && c.dai === stay.dai).length, 1, "the key card is on record");
  assert.equal((await server.listRoomBoard()).find((r) => r.room_id === roomId)!.status, "ready", "cleaning was finished on the server too");
  assert.equal(again.status().lastSyncAt !== null, true);
  // reads come from the server again
  assert.deepEqual(await again.listRoomBoard(), await server.listRoomBoard());
});

await t("a booking another PC took meanwhile goes on the needs-attention list, and what depends on it is held back", async () => {
  const { api, server, net } = await rig();
  await api.start();
  const types = await api.listRoomTypes();
  const ci = "2026-12-10", co = "2026-12-12";
  const free = await api.availableRooms(types[0].id, ci, co);
  const [a, b] = free;
  net.down = true;
  const res = await api.createReservation({ room_type_id: types[0].id, room_id: a.room_id, check_in: ci, check_out: co, nightly_rate: 3000, guest: { name: "Offline Guest", phone: "9000000001" } });
  assert.match(res, /^local:/);
  await api.assignRoom(res, b.room_id);          // depends on the booking above
  const okRes = await api.createReservation({ room_type_id: types[0].id, room_id: b.room_id, check_in: "2026-12-20", check_out: "2026-12-21", nightly_rate: 3000, guest: { name: "Fine Guest" } });
  assert.match(okRes, /^local:/);
  assert.equal(api.status().pending, 3);
  // meanwhile, another PC books room a for the same nights
  await server.createReservation({ room_type_id: types[0].id, room_id: a.room_id, check_in: ci, check_out: co, nightly_rate: 3000, guest: { name: "Other PC Guest" } });
  net.down = false;
  await api.syncNow();
  const st = api.status();
  assert.equal(st.pending, 0);
  assert.equal(st.state, "online");
  assert.equal(st.problems.length, 2);
  assert.equal(st.problems[0].kind, "refused");
  assert.match(st.problems[0].title, /Offline Guest/);
  assert.match(st.problems[0].why, /already booked/i);
  assert.match(st.problems[0].advice, /free/i);
  assert.equal(st.problems[1].kind, "not_sent");
  const all = await server.listReservations({ statuses: ["booked"] });
  assert.equal(all.some((r) => r.guest_name === "Offline Guest"), false);
  assert.equal(all.some((r) => r.guest_name === "Fine Guest"), true, "an unrelated booking still went through");
  api.dismissProblem(st.problems[0].id);
  assert.equal(api.status().problems.length, 1);
});

await t("sending a step twice never makes it twice (the first send landed but the answer was lost)", async () => {
  const { api, server, net } = await rig();
  await api.start();
  const inHouse = (await api.listRoomBoard()).find((r) => r.status === "in_house")!;
  const folio = await api.getFolio(inHouse.stay_id!);
  net.down = true;
  await api.recordPayment({ folio_id: folio.folio_id, mode: "cash", amount: 100, client_ref: "pay-dup" });
  net.down = false;
  await server.recordPayment({ folio_id: folio.folio_id, mode: "cash", amount: 100, client_ref: "pay-dup" });   // it did arrive
  await api.syncNow();
  const f = await server.getFolio(inHouse.stay_id!);
  assert.equal(f.payments.filter((p) => p.amount === 100 && p.mode === "cash").length, 1);
  assert.deepEqual(api.status().problems, []);
});

await t("a lost key written offline: the new dai is the one the server records", async () => {
  const { api, server, net } = await rig();
  await api.start();
  const inHouse = (await api.listRoomBoard()).find((r) => r.status === "in_house")!;
  net.down = true;
  const dai = await api.rekeyStay(inHouse.stay_id!);
  await api.recordCard({ stay_id: inHouse.stay_id!, client_ref: "key-new", card_id: "0000BEEF", dai });
  net.down = false;
  await api.syncNow();
  assert.deepEqual(api.status().problems, []);
  assert.equal((await server.getStay(inHouse.stay_id!)).dai, dai);
  assert.ok((await server.getStay(inHouse.stay_id!)).cards.some((c) => c.card_id === "0000BEEF" && c.dai === dai));
});

await t("while changes are waiting, new changes join the queue even if the internet is back, so the order is kept", async () => {
  const { api, server, net } = await rig();
  await api.start();
  const inHouse = (await api.listRoomBoard()).find((r) => r.status === "in_house")!;
  const folio = await api.getFolio(inHouse.stay_id!);
  net.down = true;
  await api.addCharge({ folio_id: folio.folio_id, category: "laundry", description: "Shirts", amount: 300, client_ref: "ch-a" });
  net.down = false;
  await api.addCharge({ folio_id: folio.folio_id, category: "laundry", description: "Trousers", amount: 200, client_ref: "ch-b" });
  assert.equal(api.status().pending, 2);
  assert.equal((await server.getFolio(inHouse.stay_id!)).charges.some((c) => c.description === "Shirts"), false);
  await api.syncNow();
  const charges = (await server.getFolio(inHouse.stay_id!)).charges.filter((c) => c.category === "laundry").map((c) => c.description);
  assert.deepEqual(charges, ["Shirts", "Trousers"]);
});

await t("a server that never answers counts as no internet", async () => {
  const { api, net } = await rig();
  await api.start();
  net.hang = true;
  const board = await api.listRoomBoard();
  assert.ok(board.length > 0);
  assert.equal(api.status().state, "offline");
});

await t("offline with nothing saved yet says so, and does not offer the setup wizard", async () => {
  const { api, net } = await rig();
  net.down = true;
  await assert.rejects(() => api.getHotel(), (e: any) => e.code === "OFFLINE" && /has not saved/.test(e.message));
});

await t("room and floor setup needs the internet", async () => {
  const { api, net } = await rig();
  await api.start();
  const types = await api.listRoomTypes();
  net.down = true;
  await assert.rejects(() => api.addRooms({ floor: 1, count: 1, typeId: types[0].id }), (e: any) => e.code === "OFFLINE" && /needs the internet/.test(e.message));
  await assert.rejects(() => api.setRoomLockNo((api as any).replica.exportState().rooms[0].id, "01010101"), (e: any) => e.code === "OFFLINE");
});

await t("the offline copy follows the same rules as the database", async () => {
  const { api, net } = await rig();
  await api.start();
  const board = await api.listRoomBoard();
  const occupied = board.find((r) => r.status === "in_house")!;
  const arrival = (await api.listReservations({ arrivingOn: TODAY }))[0];
  net.down = true;
  await assert.rejects(() => api.checkIn({ reservation_id: arrival.id, room_id: occupied.room_id }), (e: any) => e.code === "ROOM_TAKEN" || /not clean|already/.test(e.message));
  await assert.rejects(() => api.checkOut(occupied.stay_id!), (e: any) => /settle and invoice/.test(e.message));
  assert.equal(api.status().pending, 0, "a refused step is not queued");
});

await t("the copy from Supabase is mapped into the offline copy", async () => {
  const data: Record<string, any[]> = {
    hotel_members: [{ hotel_id: "H" }],
    hotels: [{ id: "H", name: "Live Hotel", city: "Delhi", checkin_time: "14:00:00", checkout_time: "12:00:00", invoice_prefix: "LH",
      tax_rules: { room_slab: { threshold_per_night: 7500, rate_up_to: 5, rate_above: 18 }, other_services: 18 } }],
    room_types: [{ id: "T1", name: "Standard", base_rate: "3000.00" }],
    rooms: [
      { id: "R1", number: "101", floor: 1, room_type_id: "T1", out_of_order: false, hk_status: "ready", lock_no: "01010100", last_dai: 5 },
      { id: "R2", number: "102", floor: 1, room_type_id: "T1", out_of_order: false, hk_status: "dirty", lock_no: null, last_dai: null },
    ],
    reservation_list: [
      { id: "RS1", status: "checked_in", source: "phone", check_in: "2026-11-30", check_out: "2026-12-02", adults: 2, nightly_rate: "3000.00", advance_expected: "0", notes: null,
        created_at: "2026-11-29T05:00:00Z", guest_id: "G1", guest_name: "Ms Live", guest_phone: "9811111111", room_type_id: "T1", room_id: "R1" },
    ],
    stays: [{ id: "S1", reservation_id: "RS1", room_id: "R1", dai: 5, checked_in_at: "2026-11-30T09:00:00Z", expected_out_at: "2026-12-02T06:30:00Z", client_ref: null }],
    folios: [{ id: "F1", stay_id: "S1", status: "open" }],
    folio_charges: [{ id: "C1", folio_id: "F1", category: "room", description: "Room 101 tariff × 2 nights", amount: "6000.00", gst_rate: "5.00", charge_date: "2026-11-30", voided_at: null, void_reason: null, client_ref: null }],
    payments: [{ id: "P1", folio_id: "F1", kind: "payment", mode: "cash", amount: "2000.00", reference: null, received_at: "2026-11-30T10:00:00Z", client_ref: null }],
    invoices: [],
    key_cards: [{ id: "K1", stay_id: "S1", client_ref: "k", card_id: "0000AAAA", card_slot: 1, dai: 5, holder: "Ms Live", valid_from: "2026-11-30T09:00:00Z", valid_until: "2026-12-02T06:30:00Z", status: "active", lock_enforcement: "unconfirmed", cancel_reason: null, issued_at: "2026-11-30T09:05:00Z" }],
    housekeeping_tasks: [{ id: "HK1", room_id: "R2", status: "todo", note: "Guest checked out", created_at: "2026-12-01T03:00:00Z", done_at: null }],
  };
  const chain = (rows: any[]) => { const c: any = { then: (ok: any, bad: any) => Promise.resolve({ data: rows, error: null }).then(ok, bad) };
    for (const m of ["select", "eq", "in", "or", "order", "limit", "gte", "lte", "is"]) c[m] = () => c; return c; };
  const sb = { from: (table: string) => { if (!(table in data)) throw new Error("unexpected table " + table); return chain(data[table]); } };
  const copy = new MemoryDataApi({ today: () => TODAY });
  copy.importState(await fetchSnapshot(sb));
  const board = await copy.listRoomBoard();
  const r1 = board.find((r) => r.number === "101")!;
  assert.equal(r1.status, "in_house"); assert.equal(r1.guest_name, "Ms Live"); assert.equal(r1.lock_no, "01010100");
  assert.equal(board.find((r) => r.number === "102")!.status, "cleaning");
  const f = await copy.getFolio("S1");
  assert.equal(f.total, 6300); assert.equal(f.paid, 2000); assert.equal(f.balance, 4300);
  assert.equal(f.charges.filter((c) => c.category === "room").length, 1, "the room tariff is not posted twice");
  assert.equal((await copy.getStay("S1")).dai, 5);
  assert.equal((await copy.listHousekeeping()).length, 1);
  // a key written offline after this copy gets the next dai
  const dai = await copy.rekeyStay("S1");
  assert.equal(dai, 6);
});

await t("Supabase copy: no internet becomes OFFLINE, other errors stay errors", async () => {
  const bad = (message: string) => ({ from: () => { const c: any = { then: (ok: any) => Promise.resolve({ data: null, error: { message } }).then(ok) }; for (const m of ["select", "eq", "in", "or", "order", "limit"]) c[m] = () => c; return c; } });
  await assert.rejects(() => fetchSnapshot(bad("TypeError: Failed to fetch")), (e: any) => e.code === "OFFLINE");
  await assert.rejects(() => fetchSnapshot(bad("permission denied for table x")), (e: any) => e.code === "UNKNOWN");
});

await t("forgetting this PC is refused while changes are waiting, and clears the copy otherwise", async () => {
  const { api, net, store } = await rig();
  await api.start();
  const inHouse = (await api.listRoomBoard()).find((r) => r.status === "in_house")!;
  const folio = await api.getFolio(inHouse.stay_id!);
  net.down = true;
  await api.addCharge({ folio_id: folio.folio_id, category: "food", description: "Tea", amount: 50, client_ref: "ch-t" });
  assert.equal(api.forgetThisPc(), false);
  net.down = false;
  await api.syncNow();
  assert.equal(api.forgetThisPc(), true);
  assert.equal(store.get("ofortt.offline.replica"), null);
  assert.equal(api.status().hasCopy, false);
});

await t("the remembered sign-in is read from Supabase's own storage entry", () => {
  const mk = (entries: Record<string, string>) => ({ length: Object.keys(entries).length, key: (i: number) => Object.keys(entries)[i] ?? null, getItem: (k: string) => entries[k] ?? null });
  assert.equal(rememberedEmail(mk({ "sb-abc-auth-token": JSON.stringify({ access_token: "x", user: { email: "desk@hotel.in" } }) })), "desk@hotel.in");
  assert.equal(rememberedEmail(mk({ other: "{}" })), null);
  assert.equal(rememberedEmail(mk({ "sb-abc-auth-token": "not json" })), null);
});

await t("a slow Channex button waits longer and does not switch the app to offline mode", async () => {
  const { api, server } = await rig();
  await api.start();
  (server as any).channexRunNow = () => new Promise((r) => setTimeout(() => r({ ok: true, message: "done", hotels: 0, failed: 0 }), 700));   // slower than the normal 300 ms limit here
  const r = await api.channexRunNow();
  assert.equal(r.ok, true);
  assert.equal(api.status().state, "online");
});

await t("a Channex button that never answers says it is slow, and the app stays online", async () => {
  const { api, server } = await rig();
  await api.start();
  (server as any).channexRunNow = () => new Promise(() => {});
  await assert.rejects(() => api.channexRunNow(), (e: any) => e instanceof DataError && /taking longer than expected/.test(e.message));
  assert.equal(api.status().state, "online");
});

console.log(`\n${passed} passed`);
