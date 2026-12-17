import assert from "node:assert/strict";
import { buildQuickPayload } from "../src/domain/setup.ts";

const a = { hotelName: "Sunrise", ownerName: "", floors: 2, perFloor: 3, ground: false, rate: 2800 };
const p = buildQuickPayload(a) as any;
assert.equal(p.rooms.length, 6);
assert.deepEqual(p.rooms.map((r: any) => r.number), ["101", "102", "103", "201", "202", "203"]);
assert.equal(p.types.length, 1); assert.equal(p.types[0].name, "Standard"); assert.equal(p.types[0].rate, 2800);
assert.ok(p.rooms.every((r: any) => r.type === "Standard"), "every room has the one type");
assert.equal(p.owner_name, "", "an empty owner name keeps the one the platform owner typed");
assert.equal((buildQuickPayload({ ...a, ownerName: "Asha" }) as any).owner_name, "Asha");
const g = buildQuickPayload({ ...a, ground: true }) as any;
assert.equal(g.rooms.length, 9, "a ground floor with rooms is one more floor");
assert.deepEqual(g.rooms.slice(0, 3).map((r: any) => r.number), ["001", "002", "003"]);
assert.equal((buildQuickPayload({ ...a, rate: 0 }) as any).types[0].rate, 2500, "a missing price falls back to the placeholder");
assert.ok(p.groups.length > 0 && p.areas.length > 0, "the usual card groups and lock areas are made");
console.log("quicksetup: ok");
