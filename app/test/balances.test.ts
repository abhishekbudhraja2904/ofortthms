// stayBalances: the same numbers as opening each bill, in one call.
import assert from "node:assert/strict";
import { MemoryDataApi } from "../src/data/memory.ts";
import { buildSetupPayload, defaultSetup } from "../src/domain/setup.ts";
import { istDay } from "../src/domain/report.ts";

const TODAY = istDay(new Date().toISOString());
const api = new MemoryDataApi({ today: () => TODAY });
const s = defaultSetup(); s.hotel.name = "Bal Hotel"; s.ownerName = "O";
await api.createHotelFromSetup(buildSetupPayload(s) as any);
const board = await api.listRoomBoard();
const types = await api.listRoomTypes();
const ids: string[] = [];
for (const r of board.slice(0, 2)) {
  const rv = await api.createReservation({ room_type_id: types[0].id, room_id: r.room_id, guest: { name: "G " + r.number, phone: "9000000000" }, check_in: TODAY, check_out: new Date(Date.parse(TODAY) + 86400000).toISOString().slice(0, 10), nightly_rate: 3000 } as any);
  ids.push(await api.checkIn({ reservation_id: rv } as any) as any);
}
const many = await api.stayBalances(ids);
assert.equal(many.length, 2);
for (const [id, bal] of many) assert.equal(bal, (await api.getFolio(id)).balance, "same as the bill screen");
assert.ok(many.every(([, b]) => b > 0), "room tariff is counted");
assert.deepEqual(await api.stayBalances([]), []);
assert.deepEqual(await api.stayBalances(["no-such-stay"]), []);
console.log("balances: ok");
