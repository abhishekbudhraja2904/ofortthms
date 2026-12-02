// Stage 1.8: day close, freezing, reopening, and the CSV files. Same rules as supabase/migrations/0008_day_close.sql.
import assert from "node:assert/strict";
import { addDays } from "../src/domain/availability.ts";
import { buildSetupPayload, defaultSetup } from "../src/domain/setup.ts";
import { MemoryDataApi } from "../src/data/memory.ts";
import { csvFileName, invoicesCsv, paymentsCsv, salesCsv, toCsv } from "../src/domain/csv.ts";

import { istDay } from "../src/domain/report.ts";
// Payments are stamped with the real clock, so these tests use the real India date (stays last 2 nights, so no clock-of-day trouble).
const TODAY = istDay(new Date().toISOString());
let passed = 0;
const t = async (name: string, f: () => unknown | Promise<unknown>) => {
  try { await f(); passed++; console.log("ok  ", name); }
  catch (e) { console.log("FAIL", name, "\n   ", (e as Error).message); process.exitCode = 1; }
};

const fresh = async () => {
  const api = new MemoryDataApi({ today: () => TODAY });
  const s = defaultSetup(); s.hotel.name = "Close Hotel"; s.ownerName = "Owner";
  await api.createHotelFromSetup(buildSetupPayload(s) as any);
  return api;
};
const stayWithPayments = async (api: MemoryDataApi, guest = "Bill Guest") => {
  const type = (await api.listRoomTypes())[0];
  const [room] = await api.availableRooms(type.id, TODAY, addDays(TODAY, 2));
  const id = await api.createReservation({ room_type_id: type.id, room_id: room.room_id, guest: { name: guest }, check_in: TODAY, check_out: addDays(TODAY, 2), nightly_rate: 3000 });
  const stay = await api.checkIn({ reservation_id: id });
  const f = await api.getFolio(stay);
  return { stay, folio: f.folio_id };
};

await t("closing a day stores the figures and the cash difference", async () => {
  const api = await fresh();
  const { folio } = await stayWithPayments(api);
  await api.recordPayment({ folio_id: folio, mode: "cash", amount: 2000 });
  await api.recordPayment({ folio_id: folio, mode: "upi", amount: 1500 });
  await api.recordPayment({ folio_id: folio, kind: "refund", mode: "cash", amount: 200 });
  const c = await api.closeDay({ business_date: TODAY, counted_cash: 1750, note: "ok" });
  assert.equal(c.summary.expected_cash, 1800);
  assert.equal(c.summary.difference, -50);
  assert.equal(c.summary.net, 3300);
  assert.ok(c.summary.dues_at_close > 0);
  assert.equal((await api.listDayCloses())[0].business_date, TODAY);
});

await t("opening float and petty cash change the cash the system expects", async () => {
  const api = await fresh();
  const { folio } = await stayWithPayments(api);
  await api.recordPayment({ folio_id: folio, mode: "cash", amount: 2000 });
  const c = await api.closeDay({ business_date: TODAY, counted_cash: 6700, opening_float: 5000, petty_cash: 300 });
  assert.equal(c.summary.expected_cash, 6700);
  assert.equal(c.summary.difference, 0);
  assert.equal(c.summary.opening_float, 5000);
  assert.equal(c.summary.petty_cash, 300);
});

await t("float and petty cash cannot be negative", async () => {
  const api = await fresh();
  await assert.rejects(() => api.closeDay({ business_date: TODAY, counted_cash: 0, opening_float: -1 }), /opening_float/);
  await assert.rejects(() => api.closeDay({ business_date: TODAY, counted_cash: 0, petty_cash: -1 }), /petty_cash/);
});

await t("close refusals: twice, future, missing or negative cash", async () => {
  const api = await fresh();
  await assert.rejects(() => api.closeDay({ business_date: addDays(TODAY, 1), counted_cash: 0 }), /not started/);
  await assert.rejects(() => api.closeDay({ business_date: TODAY, counted_cash: undefined as any }), /counted_cash/);
  await assert.rejects(() => api.closeDay({ business_date: TODAY, counted_cash: -1 }), /0 or more/);
  await api.closeDay({ business_date: TODAY, counted_cash: 0 });
  await assert.rejects(() => api.closeDay({ business_date: TODAY, counted_cash: 0 }), /already closed/);
});

await t("a closed day takes no payments, invoices or extra charges; room tariff still posts", async () => {
  const api = await fresh();
  const { stay, folio } = await stayWithPayments(api);
  await api.closeDay({ business_date: TODAY, counted_cash: 0 });
  await assert.rejects(() => api.recordPayment({ folio_id: folio, mode: "cash", amount: 10 }), /closed/);
  await assert.rejects(() => api.addCharge({ folio_id: folio, category: "food", description: "Tea", amount: 50 }), /closed/);
  assert.ok((await api.getFolio(stay)).total > 0);
});

await t("a payment dated on a closed day is refused even if sent later", async () => {
  const api = await fresh();
  const { folio } = await stayWithPayments(api);
  await api.closeDay({ business_date: TODAY, counted_cash: 0 });
  await assert.rejects(() => api.recordPayment({ folio_id: folio, mode: "cash", amount: 10, at: new Date().toISOString() } as any), /closed/);
});

await t("reopen needs a reason and a closed day, then payments work again", async () => {
  const api = await fresh();
  const { folio } = await stayWithPayments(api);
  await api.closeDay({ business_date: TODAY, counted_cash: 0 });
  await assert.rejects(() => api.reopenDay(TODAY, " "), /reason/);
  await assert.rejects(() => api.reopenDay(addDays(TODAY, -1), "x"), /not closed/);
  await api.reopenDay(TODAY, "counted wrong");
  assert.equal((await api.listDayCloses()).length, 0);
  await api.recordPayment({ folio_id: folio, mode: "cash", amount: 10 });
});

await t("closes survive export and import of the state", async () => {
  const api = await fresh();
  await api.closeDay({ business_date: TODAY, counted_cash: 5 });
  const copy = new MemoryDataApi({ today: () => TODAY });
  copy.importState(api.exportState());
  assert.equal((await copy.listDayCloses()).length, 1);
});

await t("export rows: payments, sales, invoices for a date range", async () => {
  const api = await fresh();
  const { stay, folio } = await stayWithPayments(api, "Rita, \"RK\" Shah");
  await api.addCharge({ folio_id: folio, category: "food", description: "=Dinner", amount: 1000 });
  const f = await api.getFolio(stay);
  await api.recordPayment({ folio_id: folio, mode: "cash", amount: f.balance, reference: "r1" });
  await api.issueInvoice(folio, { series: "A", customerGstin: "07ABCDE1234F1Z5" });
  const x = await api.getExport(TODAY, TODAY);
  assert.equal(x.payments.length, 1); assert.equal(x.invoices.length, 1);
  assert.ok(x.charges.some((c) => c.category === "food" && c.tax === 180));
  assert.equal((await api.getExport(addDays(TODAY, 1), addDays(TODAY, 2))).payments.length, 0);
  await assert.rejects(() => api.getExport(addDays(TODAY, 1), TODAY), /after the end/);
});

await t("csv: quoting, formula guard, BOM, Windows line ends", () => {
  const s = toCsv(["a", "b"], [["x,y", 'say "hi"'], ["=1+1", 5], [null, "line\nbreak"]]);
  assert.ok(s.startsWith("﻿"));
  assert.ok(s.includes('"x,y","say ""hi"""\r\n'));
  assert.ok(s.includes("'=1+1,5\r\n"));
  assert.ok(s.includes(',"line\nbreak"\r\n'));
  assert.equal(csvFileName("sales", "2035-06-10", "2035-06-10"), "sales_2035-06-10.csv");
  assert.equal(csvFileName("payments", "2035-06-01", "2035-06-10"), "payments_2035-06-01_to_2035-06-10.csv");
});

await t("csv files: refunds negative, headers present", async () => {
  const api = await fresh();
  const { folio } = await stayWithPayments(api);
  await api.recordPayment({ folio_id: folio, mode: "cash", amount: 500 });
  await api.recordPayment({ folio_id: folio, kind: "refund", mode: "cash", amount: 100 });
  const x = await api.getExport(TODAY, TODAY);
  const p = paymentsCsv(x).split("\r\n");
  assert.match(p[0], /Amount \(refunds negative\)/);
  assert.ok(p.some((l) => l.includes(",Refund,cash,-100,")));
  assert.match(invoicesCsv(x).split("\r\n")[0], /^﻿Invoice no,Date/);
  assert.match(salesCsv(x).split("\r\n")[0], /GST amount,Total$/);
});

console.log(`\n${passed} passed`);
