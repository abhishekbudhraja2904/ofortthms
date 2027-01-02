// Download all my data: every set is read to the end, in pages, and lands in one workbook; the weekly reminder is due after 7 days.
import assert from "node:assert/strict";
import { MemoryDataApi } from "../src/data/memory.ts";
import { buildSetupPayload, defaultSetup } from "../src/domain/setup.ts";
import { istDay } from "../src/domain/report.ts";
import { buildHotelWorkbook, exportDue, exportFileName, EXPORT_SETS } from "../src/domain/hotelExport.ts";

assert.equal(exportDue(null), true, "never downloaded: due");
const now = Date.parse("2027-01-10T12:00:00Z");
assert.equal(exportDue("2027-01-04T12:00:00Z", now), false, "6 days ago: not due");
assert.equal(exportDue("2027-01-03T12:00:00Z", now), true, "7 days ago: due");
assert.equal(exportDue("garbage", now), true, "an unreadable date counts as due");
assert.equal(exportFileName("Hotel: Sunrise / Delhi", "2027-01-02"), "Hotel Sunrise Delhi data 2027-01-02.xlsx", "file name has no odd characters");

const TODAY = istDay(new Date().toISOString());
const api = new MemoryDataApi({ today: () => TODAY, seedDemoData: true });
const s = defaultSetup(); s.hotel.name = "Export Hotel"; s.ownerName = "O"; s.floors = 5; s.perFloor = 14;
await api.createHotelFromSetup(buildSetupPayload(s) as any);
(api as any).seedBusy(800);
assert.equal(await api.exportStatus(), null, "no download yet");

// pages of 2000 hold the whole set; a page of 7 rows gives the same rows in pieces
const whole = await api.exportRows("bookings", 0, 5000);
const pieces: unknown[] = []; for (let o = 0; ; o += 7) { const p = await api.exportRows("bookings", o, 7); pieces.push(...p.rows); if (p.done) break; }
assert.equal(pieces.length, whole.rows.length, "pages put together are the whole list");
assert.deepEqual(pieces, whole.rows, "nothing repeated or missing");
assert.ok(whole.rows.length >= 800, "all bookings");

const progress: string[] = [];
const { bytes, counts } = await buildHotelWorkbook(api, (l) => { if (!progress.includes(l)) progress.push(l); });
assert.deepEqual(progress, EXPORT_SETS.map((x) => x.label), "every set was read");
assert.equal(counts.rooms, 70); assert.ok(counts.invoices >= 500 && counts.payments >= 500 && counts.charges >= 590 && counts.guests >= 400);
assert.ok(bytes.length > 20000 && bytes[0] === 0x50 && bytes[1] === 0x4b, "an Excel file came out");
const inv = await api.exportRows("invoices", 0, 5000);
const pay = await api.exportRows("payments", 0, 5000);
const sum = (rows: Array<Array<unknown>>, i: number) => Math.round(rows.reduce((a, r) => a + Number(r[i]), 0) * 100) / 100;
assert.equal(sum(inv.rows as any, 8), sum(pay.rows as any, 6), "everything invoiced was paid: invoice totals equal payments");
await api.noteExport(); assert.ok(exportDue(await api.exportStatus()) === false, "after a download the reminder is quiet");
await assert.rejects(() => api.exportRows("secrets" as any, 0, 10), /unknown data set/);
console.log("hotel export: ok");
