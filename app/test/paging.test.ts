// Paging: pages put together equal the whole list, with nothing repeated or missing.
import assert from "node:assert/strict";
import { MemoryDataApi } from "../src/data/memory.ts";
import { buildSetupPayload, defaultSetup } from "../src/domain/setup.ts";
import { istDay } from "../src/domain/report.ts";

const TODAY = istDay(new Date().toISOString());
const day = (n: number) => new Date(Date.parse(TODAY) + n * 86400000).toISOString().slice(0, 10);
const api = new MemoryDataApi({ today: () => TODAY });
const s = defaultSetup(); s.hotel.name = "Page Hotel"; s.ownerName = "O";
await api.createHotelFromSetup(buildSetupPayload(s) as any);
const types = await api.listRoomTypes();
for (let i = 0; i < 7; i++) {
  await api.createReservation({ room_type_id: types[0].id, guest: { name: "Guest " + String(i).padStart(2, "0"), phone: "90000000" + String(i).padStart(2, "0") }, check_in: day(i + 1), check_out: day(i + 2), nightly_rate: 3000 } as any);
}
const all = await api.listReservations({});
assert.equal(all.length, 7);
const got: string[] = [];
for (let off = 0; off < 10; off += 3) { const p = await api.listReservations({ limit: 3, offset: off }); assert.ok(p.length <= 3); got.push(...p.map((r) => r.id)); }
assert.deepEqual(got, all.map((r) => r.id), "three pages of 3 give the whole list in order");
assert.equal(new Set(got).size, 7, "no repeats");
assert.equal((await api.listReservations({ limit: 3, offset: 9 })).length, 0, "past the end is empty");
const g = await api.listGuests("");
assert.equal(g.length, 7);
const gp: string[] = [];
for (let off = 0; off < 10; off += 4) gp.push(...(await api.listGuests("", { limit: 4, offset: off })).map((x) => x.id));
assert.deepEqual(gp, g.map((x) => x.id), "guest pages give the whole list in order");
assert.equal((await api.listGuests("Guest 03", { limit: 5 })).length, 1, "search plus page");
console.log("paging: ok");
