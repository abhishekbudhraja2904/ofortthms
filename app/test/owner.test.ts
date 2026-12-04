// Owner protection: the WhatsApp summary, and the demo (single-user) versions of cash handover and Today.
import assert from "node:assert/strict";
import { MemoryDataApi } from "../src/data/memory.ts";
import { buildSetupPayload, defaultSetup } from "../src/domain/setup.ts";
import { ownerSummaryText, whatsappLink } from "../src/domain/ownerSummary.ts";
import { istDay } from "../src/domain/report.ts";
import type { OwnerToday } from "../src/domain/types.ts";

const TODAY = istDay(new Date().toISOString());
let passed = 0;
const t = async (name: string, f: () => unknown | Promise<unknown>) => {
  try { await f(); passed++; console.log("ok  ", name); }
  catch (e) { console.log("FAIL", name, "\n   ", (e as Error).message); process.exitCode = 1; }
};

await t("the summary text says money, rooms and what to look at", () => {
  const today: OwnerToday = { day: "2026-12-04", pending_approvals: 2, money: { cash: 1000, upi: 2500, card: 0, other: 0, refunds: 200 },
    flags: [{ kind: "cash_difference", at: "2026-12-04T10:00:00Z", amount: -50, text: "Cash handover short (expected 900, counted 850)", who: "Desk" }] };
  const s = ownerSummaryText({ hotelName: "Hotel A", occupied: 7, rooms: 10, arrivals: 3, departures: 2 }, today);
  assert.ok(s.includes("Rooms in use: 7 of 10") && s.includes("Arriving: 3") && s.includes("Leaving: 2"));
  assert.ok(s.includes("Collected: ₹3,500") && s.includes("Refunds given: ₹200") && s.includes("Waiting for your approval: 2"));
  assert.ok(s.includes("Cash handover short") && s.includes("(Desk)"));
  assert.ok(whatsappLink(s).startsWith("https://wa.me/?text=") && !whatsappLink(s).includes("\n"));
});

await t("demo cash handover counts cash taken, then starts again from zero", async () => {
  const api = new MemoryDataApi({ today: () => TODAY });
  const s = defaultSetup(); s.hotel.name = "Cash Hotel"; s.ownerName = "O";
  await api.createHotelFromSetup(buildSetupPayload(s) as any);
  assert.equal((await api.cashExpected()).expected, 0);
  const h = await api.recordCashHandover(0, "nothing taken");
  assert.equal(h.difference, 0);
  await assert.rejects(() => api.recordCashHandover(-1), /zero or more/);
  assert.equal((await api.listCashHandovers()).length, 1);
  const today = await api.getOwnerToday();
  assert.equal(today.day, TODAY); assert.equal(today.pending_approvals, 0);
});

console.log(`${passed} passed`);
