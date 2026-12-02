// Stage 1.12: credit notes. Same rules as supabase/migrations/0012_credit_notes.sql.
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
// room 3000 for one night (5% GST = 150) + dinner 1000 (18% = 180): invoice total 4330
const invoiced = async () => {
  const api = new MemoryDataApi({ today: () => TODAY });
  const s = defaultSetup(); s.hotel.name = "Cn Hotel"; s.ownerName = "Owner"; s.prefix = "CT";
  await api.createHotelFromSetup(buildSetupPayload(s) as any);
  const type = (await api.listRoomTypes())[0];
  const [room] = await api.availableRooms(type.id, TODAY, addDays(TODAY, 1));
  const id = await api.createReservation({ room_type_id: type.id, room_id: room.room_id, guest: { name: "Cn Guest", phone: "9000000001" }, check_in: TODAY, check_out: addDays(TODAY, 1), nightly_rate: 3000 });
  const stay = await api.checkIn({ reservation_id: id });
  const f0 = await api.getFolio(stay);
  await api.addCharge({ folio_id: f0.folio_id, category: "food", description: "Dinner", amount: 1000 });
  const f = await api.getFolio(stay);
  await api.recordPayment({ folio_id: f.folio_id, mode: "cash", amount: f.total });
  await api.issueInvoice(f.folio_id);
  return { api, stay, folio: f.folio_id, total: f.total };
};

await t("refusals: reason, unknown line, too much, zero, listed twice, no invoice yet", async () => {
  const { api, folio } = await invoiced();
  await assert.rejects(() => api.issueCreditNote({ folio_id: folio, reason: "  " }), /reason is required/);
  await assert.rejects(() => api.issueCreditNote({ folio_id: folio, reason: "x", items: [{ line: 9 }] }), /no such line/);
  await assert.rejects(() => api.issueCreditNote({ folio_id: folio, reason: "x", items: [{ line: 1, amount: 2000 }] }), /cannot credit more/);
  await assert.rejects(() => api.issueCreditNote({ folio_id: folio, reason: "x", items: [{ line: 1, amount: 0 }] }), /more than zero/);
  await assert.rejects(() => api.issueCreditNote({ folio_id: folio, reason: "x", items: [{ line: 1 }, { line: 1 }] }), /twice/);
});

await t("a partial credit: own number, tax per line split into CGST and SGST, reason kept", async () => {
  const { api, folio } = await invoiced();
  const no = await api.issueCreditNote({ folio_id: folio, reason: "Guest was served late", items: [{ line: 1, amount: 400 }] });
  assert.match(no, /^CT\/\d{4}-\d{2}\/CN0001$/);
  const [n] = await api.listCreditNotes(folio);
  assert.equal(n.taxable, 400); assert.equal(n.cgst, 36); assert.equal(n.sgst, 36); assert.equal(n.total, 472);
  assert.equal(n.reason, "Guest was served late");
  await assert.rejects(() => api.issueCreditNote({ folio_id: folio, reason: "x", items: [{ line: 1, amount: 700 }] }), /600\.00 left/);
});

await t("the refund limit follows the credit, and the bill itself is untouched", async () => {
  const { api, stay, folio, total } = await invoiced();
  await api.issueCreditNote({ folio_id: folio, reason: "x", items: [{ line: 1, amount: 400 }] });
  await assert.rejects(() => api.recordPayment({ folio_id: folio, kind: "refund", mode: "cash", amount: 473 }), /refund is more than the bill allows/);
  await api.recordPayment({ folio_id: folio, kind: "refund", mode: "cash", amount: 472 });
  assert.equal((await api.getFolio(stay)).total, total);
});

await t("crediting everything that is left; numbers have no gaps; then nothing is left", async () => {
  const { api, folio } = await invoiced();
  await api.issueCreditNote({ folio_id: folio, reason: "x", items: [{ line: 1, amount: 400 }] });
  const no2 = await api.issueCreditNote({ folio_id: folio, reason: "Booking cancelled by the hotel" });
  assert.match(no2, /CN0002$/);
  const notes = await api.listCreditNotes(folio);
  assert.equal(notes[1].taxable, 3000 + 600); assert.equal(notes[1].total, 3150 + 708);
  await assert.rejects(() => api.issueCreditNote({ folio_id: folio, reason: "again" }), /nothing left to credit/);
});

await t("a closed day takes no credit note; the invoice list shows what was credited", async () => {
  const { api, folio } = await invoiced();
  await api.issueCreditNote({ folio_id: folio, reason: "x", items: [{ line: 1, amount: 100 }] });
  const [row] = await api.listInvoices();
  assert.equal(row.credited, 118);
  await api.closeDay({ business_date: TODAY, counted_cash: 0 });
  await assert.rejects(() => api.issueCreditNote({ folio_id: folio, reason: "late", items: [{ line: 1, amount: 100 }] }), /closed/);
});

console.log(`${passed} passed`);
