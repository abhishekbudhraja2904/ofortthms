// Restaurant plus in the demo. Same rules as supabase/migrations/0039_restaurant_plus.sql.
import assert from "node:assert/strict";
import { buildSetupPayload, defaultSetup } from "../src/domain/setup.ts";
import { MemoryDataApi } from "../src/data/memory.ts";
import { istDay } from "../src/domain/report.ts";

const TODAY = istDay(new Date().toISOString());
const t = async (name: string, f: () => unknown | Promise<unknown>) => {
  try { await f(); console.log("ok  ", name); } catch (e) { console.log("FAIL", name, "\n   ", (e as Error).message); process.exitCode = 1; }
};
const fresh = async () => {
  const api = new MemoryDataApi({ today: () => TODAY });
  const s = defaultSetup(); s.hotel.name = "Food Hotel"; s.ownerName = "Owner"; s.prefix = "FH";
  await api.createHotelFromSetup(buildSetupPayload(s) as any);
  return api;
};
const two = [{ menu_item_id: "mi2", name: "Dal makhani", qty: 2, amount: 560, gst_rate: 5 }, { name: "Juice", qty: 1, amount: 100, gst_rate: 18 }];

await t("a table has one open bill, and the bill takes the table's name", async () => {
  const api = await fresh();
  const tables = await api.listRestaurantTables();
  const b = await api.openRestaurantBill({ order_type: "dine_in", table_id: tables[0].id });
  assert.equal((await api.getRestaurantBill(b)).label, "T1");
  await assert.rejects(api.openRestaurantBill({ order_type: "dine_in", table_id: tables[0].id }), /already has an open bill/);
  await assert.rejects(api.openRestaurantBill({ order_type: "parcel", table_id: tables[1].id }), /only dine-in/);
  await api.sendToKitchen(b, two);
  await api.removeRestaurantItem((await api.getRestaurantBill(b)).charges[0].id, "x");
  await api.removeRestaurantItem((await api.getRestaurantBill(b)).charges[1].id, "x");
  await api.closeEmptyRestaurantBill(b);
  assert.ok(await api.openRestaurantBill({ order_type: "dine_in", table_id: tables[0].id }), "a table is free again once its bill is closed");
});

await t("sending to the kitchen saves the dishes, numbers the ticket, uses up stock and is safe to repeat", async () => {
  const api = await fresh();
  const b = await api.openRestaurantBill({ order_type: "dine_in" });
  const before = (await api.listStock()).find((s) => s.name === "Dal")!.on_hand;
  const k1 = await api.sendToKitchen(b, two, undefined, "k1");
  assert.equal(k1.kot_no, 1);
  assert.equal((await api.sendToKitchen(b, [{ name: "Tea", qty: 1, amount: 40, gst_rate: 5 }], undefined, "k1")).kot_no, 1, "a retry gives the same ticket");
  assert.equal((await api.sendToKitchen(b, [{ name: "Tea", qty: 1, amount: 40, gst_rate: 5 }])).kot_no, 2);
  const bill = await api.getRestaurantBill(b);
  assert.equal(bill.charges.length, 3);
  assert.equal(bill.charges[0].description, "Dal makhani × 2");
  const after = (await api.listStock()).find((s) => s.name === "Dal")!.on_hand;
  assert.ok(Math.abs(before - after - 0.24) < 1e-9, "two servings use 0.24 kg");
  await assert.rejects(api.sendToKitchen(b, []), /at least one dish/);
  await assert.rejects(api.sendToKitchen(b, [{ name: "Tea", qty: 1.5, amount: 40, gst_rate: 5 }]), /whole number/);
});

await t("a discount is split per GST rate, GST follows the discounted value, and the invoice carries it", async () => {
  const api = await fresh();
  const b = await api.openRestaurantBill({ order_type: "dine_in" });
  await api.sendToKitchen(b, two);
  assert.equal((await api.getRestaurantBill(b)).total, 706);
  const off = (await api.listRestaurantOffers()).find((o) => o.code === "WELCOME10")!;
  await api.applyRestaurantDiscount(b, { offer_id: off.id });
  let bill = await api.getRestaurantBill(b);
  const d = bill.charges.filter((c) => c.category === "discount" && !c.voided);
  assert.deepEqual(d.map((c) => [c.gst_rate, c.amount]), [[5, -56], [18, -10]]);
  assert.equal(bill.taxable, 594); assert.equal(bill.tax, 41.4); assert.equal(bill.total, 635.4);
  await assert.rejects(api.applyRestaurantDiscount(b, { offer_id: off.id }), /remove the discount first/);
  await api.removeRestaurantDiscount(b);
  assert.equal((await api.getRestaurantBill(b)).total, 706);
  await assert.rejects(api.applyRestaurantDiscount(b, { kind: "flat", value: 700, reason: "all" }), /less than the bill/);
  await assert.rejects(api.applyRestaurantDiscount(b, { kind: "flat", value: 50, reason: "" }), /reason/);
  await api.applyRestaurantDiscount(b, { kind: "flat", value: 100, reason: "Owner friend" });
  bill = await api.getRestaurantBill(b);
  assert.equal(Math.round(bill.charges.filter((c) => c.category === "discount" && !c.voided).reduce((a, c) => a + c.amount, 0) * 100) / 100, -100);
  await api.removeRestaurantDiscount(b);
  await api.applyRestaurantDiscount(b, { offer_id: off.id });
  assert.equal(await api.payRestaurantBill(b, { mode: "cash", amount: 635.4 }) !== null, true);
  const done = await api.getRestaurantBill(b);
  assert.equal(done.invoice!.total, 635.4);
  assert.equal(done.invoice!.lines.length, 4);
  await assert.rejects(api.applyRestaurantDiscount(b, { offer_id: off.id }), /already settled/);
});

await t("split moves picked items to a new bill, merge brings them back, neither works with money or a discount on the bill", async () => {
  const api = await fresh();
  const b = await api.openRestaurantBill({ order_type: "dine_in", label: "T9" });
  await api.sendToKitchen(b, two);
  const [dal, juice] = (await api.getRestaurantBill(b)).charges;
  await assert.rejects(api.splitRestaurantBill(b, [dal.id, juice.id]), /leave at least one/);
  await assert.rejects(api.splitRestaurantBill(b, []), /pick items/);
  const b2 = await api.splitRestaurantBill(b, [juice.id], "T9 guest 2");
  assert.equal((await api.getRestaurantBill(b2)).charges.length, 1);
  assert.equal((await api.getRestaurantBill(b2)).label, "T9 guest 2");
  assert.equal((await api.getRestaurantBill(b)).charges.length, 1);
  await api.mergeRestaurantBills(b2, b);
  assert.equal((await api.getRestaurantBill(b)).charges.length, 2);
  assert.equal((await api.getRestaurantBill(b2)).status, "closed");
  await assert.rejects(api.mergeRestaurantBills(b, b), /two different/);
  await api.applyRestaurantDiscount(b, { kind: "percent", value: 10, reason: "regular" });
  await assert.rejects(api.splitRestaurantBill(b, [(await api.getRestaurantBill(b)).charges[0].id]), /remove the discount first/);
  await api.removeRestaurantDiscount(b);
  await api.payRestaurantBill(b, { mode: "cash", amount: 100 });
  await assert.rejects(api.mergeRestaurantBills(b, await api.openRestaurantBill({ order_type: "parcel" })), /money was already/);
});

await t("stock: receive, waste and count change the amount; a dish can be linked to what it uses", async () => {
  const api = await fresh();
  const id = await api.saveStockItem({ name: "Rice", unit: "kg", low_at: 5, active: true });
  assert.equal(await api.changeStock(id, 20, "received"), 20);
  assert.equal(await api.changeStock(id, 3, "wasted"), 17);
  assert.equal(await api.changeStock(id, 15, "count"), 15);
  await assert.rejects(api.changeStock(id, 0, "received"), /enter the amount/);
  await assert.rejects(api.saveStockItem({ name: "rice", unit: "kg", low_at: 0, active: true }), /already a stock item/);
  await api.setDishStock("mi3", [{ stock_item_id: id, qty: 0.2 }]);
  assert.deepEqual((await api.listDishStock()).filter((d) => d.menu_item_id === "mi3"), [{ menu_item_id: "mi3", stock_item_id: id, qty: 0.2 }]);
  const b = await api.openRestaurantBill({ order_type: "parcel" });
  await api.sendToKitchen(b, [{ menu_item_id: "mi3", name: "Chicken curry", qty: 3, amount: 1140, gst_rate: 5 }]);
  assert.ok(Math.abs((await api.listStock()).find((s) => s.id === id)!.on_hand - 14.4) < 1e-9);
});

await t("the report shows paid bills, the payment split, dishes sent to the kitchen and discounts given", async () => {
  const api = await fresh();
  const b = await api.openRestaurantBill({ order_type: "dine_in" });
  await api.sendToKitchen(b, two);
  await api.applyRestaurantDiscount(b, { kind: "percent", value: 10, reason: "regular" });
  await api.payRestaurantBill(b, { mode: "upi", amount: 635.4 });
  const r = await api.restaurantReport(TODAY, TODAY);
  assert.equal(r.days.length, 1); assert.equal(r.days[0].bills, 1); assert.equal(r.days[0].total, 635.4); assert.equal(r.days[0].taxable, 594);
  assert.deepEqual(r.modes, [{ mode: "upi", amount: 635.4 }]);
  assert.deepEqual(r.top.map((x) => [x.name, x.qty]), [["Dal makhani", 2], ["Juice", 1]]);
  assert.equal(r.discounts.length, 2); assert.equal(Math.round(r.discounts.reduce((a, x) => a + x.amount, 0) * 100) / 100, 66);
  await assert.rejects(api.restaurantReport("2026-12-10", "2026-12-01"), /shorter/);
});

await t("tables and offers: add, rename, refuse duplicates, and a table with bills cannot be deleted", async () => {
  const api = await fresh();
  const id = await api.saveRestaurantTable({ name: "Lawn 1", seats: 6, active: true, sort: 20 });
  await assert.rejects(api.saveRestaurantTable({ name: "lawn 1", seats: 2, active: true, sort: 21 }), /already a table/);
  const b = await api.openRestaurantBill({ order_type: "dine_in", table_id: id });
  await assert.rejects(api.deleteRestaurantTable(id), /has bills/);
  assert.ok(b);
  await assert.rejects(api.saveRestaurantOffer({ code: "X", kind: "percent", value: 100, active: true }), /less than 100/);
  const o = await api.saveRestaurantOffer({ code: "Festive 15", kind: "percent", value: 15, active: true });
  assert.ok((await api.listRestaurantOffers()).some((x) => x.id === o));
  await api.deleteRestaurantOffer(o);
  assert.ok(!(await api.listRestaurantOffers()).some((x) => x.id === o));
});

const { agoText, tableTiles, otherBills, stockState, kotText, periodDates, fmtQty } = await import("../src/domain/restaurantplus.ts");
await t("helpers: time open, table tiles, stock state, kitchen ticket text, report periods", () => {
  assert.equal(agoText(0), "just now"); assert.equal(agoText(25), "25 min"); assert.equal(agoText(60), "1 h"); assert.equal(agoText(75), "1 h 15 min");
  const tables: any[] = [{ id: "a", name: "T10", seats: 4, active: true, sort: 1 }, { id: "b", name: "T2", seats: 2, active: true, sort: 1 }, { id: "c", name: "Old", seats: null, active: false, sort: 0 }];
  const open: any[] = [{ id: "x", table_id: "b", label: "T2" }, { id: "y", table_id: null, label: "Parcel" }];
  const tiles = tableTiles(tables, open);
  assert.deepEqual(tiles.map((x) => [x.name, x.bill?.id ?? null]), [["T2", "x"], ["T10", null]], "numbers sort naturally; unused tables are hidden");
  assert.deepEqual(otherBills(open).map((b) => b.id), ["y"]);
  assert.equal(stockState({ on_hand: 0, low_at: 2 }), "out"); assert.equal(stockState({ on_hand: -1, low_at: 0 }), "out");
  assert.equal(stockState({ on_hand: 2, low_at: 2 }), "low"); assert.equal(stockState({ on_hand: 3, low_at: 2 }), "ok"); assert.equal(stockState({ on_hand: 1, low_at: 0 }), "ok");
  assert.equal(fmtQty(0.1 + 0.2), "0.3");
  const txt = kotText("Sunrise", "T4", 7, [{ name: "Dal", qty: 2 }], "less spicy", new Date("2026-12-12T12:00:00Z"));
  assert.ok(txt.startsWith("Sunrise · KITCHEN ORDER #7\nT4 · ") && txt.includes("2 x Dal") && txt.endsWith("Note: less spicy"));
  assert.deepEqual(periodDates("week", "2026-12-12"), { from: "2026-12-06", to: "2026-12-12" });
  assert.deepEqual(periodDates("month", "2026-12-12"), { from: "2026-12-01", to: "2026-12-12" });
  assert.deepEqual(periodDates("yesterday", "2026-12-01"), { from: "2026-11-30", to: "2026-11-30" });
});
