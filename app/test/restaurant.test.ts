// Restaurant bills in the demo. Same rules as supabase/migrations/0028_restaurant.sql.
import assert from "node:assert/strict";
import { addDays } from "../src/domain/availability.ts";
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

await t("a table bill: same request opens once, payment in full makes an RS invoice", async () => {
  const api = await fresh();
  const id = await api.openRestaurantBill({ order_type: "dine_in", label: "Table 4", client_ref: "x1" });
  assert.equal(await api.openRestaurantBill({ order_type: "dine_in", label: "Table 4", client_ref: "x1" }), id);
  await api.addRestaurantItems(id, [{ description: "Dal makhani", amount: 280, gst_rate: 5, client_ref: "l1" }, { description: "Butter naan × 2", amount: 120, gst_rate: 5, client_ref: "l2" }]);
  await api.addRestaurantItems(id, [{ description: "Dal makhani", amount: 280, gst_rate: 5, client_ref: "l1" }]);
  const b = await api.getRestaurantBill(id);
  assert.equal(b.taxable, 400); assert.equal(b.tax, 20); assert.equal(b.total, 420);
  assert.equal(await api.payRestaurantBill(id, { mode: "cash", amount: 200 }), null);
  const no = await api.payRestaurantBill(id, { mode: "upi", amount: 220 });
  assert.match(no!, /^FH\/\d{4}-\d{2}\/RS0001$/);
  const done = await api.getRestaurantBill(id);
  assert.equal(done.status, "closed"); assert.equal(done.invoice!.customer_name, "Cash customer");
  assert.equal((await api.listRestaurantBills({ open: true })).length, 0);
});

await t("a room guest's order moves onto the room bill; a paid bill can't move", async () => {
  const api = await fresh();
  const type = (await api.listRoomTypes())[0];
  const [room] = await api.availableRooms(type.id, TODAY, addDays(TODAY, 1));
  const res = await api.createReservation({ room_type_id: type.id, room_id: room.room_id, guest: { name: "Food Guest", phone: "9000000001" }, check_in: TODAY, check_out: addDays(TODAY, 1), nightly_rate: 3000 });
  const stay = await api.checkIn({ reservation_id: res });
  const id = await api.openRestaurantBill({ order_type: "room", for_stay: stay });
  assert.match((await api.getRestaurantBill(id)).label, /^Room /);
  await api.addRestaurantItems(id, [{ description: "Masala tea", amount: 40, gst_rate: 5 }]);
  await api.restaurantToRoom(id, stay);
  const f = await api.getFolio(stay);
  assert.ok(f.charges.some((c) => c.description === "Restaurant: Masala tea" && c.amount === 40));
  const p = await api.openRestaurantBill({ order_type: "parcel" });
  await api.addRestaurantItems(p, [{ description: "Veg pakora", amount: 180, gst_rate: 5 }]);
  await api.payRestaurantBill(p, { mode: "cash", amount: 50 });
  await assert.rejects(api.restaurantToRoom(p, stay), /already taken/);
});

await t("menu: duplicate names refused, GST can stay blank", async () => {
  const api = await fresh();
  const id = await api.saveMenuItem({ section: "Sweets", name: "Gulab jamun", price: 90, gst_rate: null, available: true, sort: 99 });
  assert.equal((await api.listMenu()).find((m) => m.id === id)!.gst_rate, null);
  await assert.rejects(api.saveMenuItem({ section: "Sweets", name: "gulab jamun", price: 80, gst_rate: 5, available: true, sort: 100 }), /already on the menu/);
});
