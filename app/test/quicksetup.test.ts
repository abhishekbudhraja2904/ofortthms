import assert from "node:assert/strict";
import { buildQuickPayload, checkQuickRooms, quickKey, quickRooms } from "../src/domain/setup.ts";

const a = { hotelName: "Sunrise", ownerName: "", counts: [3, 3], groundCount: 0, digits: 2 as const, names: {}, rate: 2800 };
const p = buildQuickPayload(a) as any;
assert.equal(p.rooms.length, 6);
assert.deepEqual(p.rooms.map((r: any) => r.number), ["101", "102", "103", "201", "202", "203"]);
assert.equal(p.types.length, 1); assert.equal(p.types[0].name, "Standard"); assert.equal(p.types[0].rate, 2800);
assert.ok(p.rooms.every((r: any) => r.type === "Standard"), "every room has the one type");
assert.equal(p.owner_name, "", "an empty owner name keeps the one the platform owner typed");
assert.equal((buildQuickPayload({ ...a, ownerName: "Asha" }) as any).owner_name, "Asha");
assert.ok(p.groups.length > 0 && p.areas.length > 0, "the usual card groups and lock areas are made");
assert.equal((buildQuickPayload({ ...a, rate: 0 }) as any).types[0].rate, 2500, "a missing price falls back to the placeholder");

// Floors with different numbers of rooms.
const u = buildQuickPayload({ ...a, counts: [5, 2, 4] }) as any;
assert.equal(u.rooms.length, 11);
assert.deepEqual(u.rooms.filter((r: any) => r.floor === 2).map((r: any) => r.number), ["201", "202"]);
assert.deepEqual(u.groups[0].floors, [1, 2, 3], "card groups open the floors that exist");

// Ground floor: its own count, and the floors above are unchanged.
const g = buildQuickPayload({ ...a, groundCount: 4 }) as any;
assert.equal(g.rooms.length, 10);
assert.deepEqual(g.rooms.slice(0, 4).map((r: any) => r.number), ["001", "002", "003", "004"]);
assert.deepEqual(g.rooms.slice(0, 4).map((r: any) => r.floor), [0, 0, 0, 0]);
assert.ok(g.groups[0].floors.includes(0), "the ground floor is a floor the groups can open");

// Four-digit numbers: 1001 instead of 101.
const d = buildQuickPayload({ ...a, digits: 3 }) as any;
assert.deepEqual(d.rooms.map((r: any) => r.number), ["1001", "1002", "1003", "2001", "2002", "2003"]);

// Typed-over names win, are trimmed, and keep their floor.
const n = buildQuickPayload({ ...a, names: { [quickKey(1, 2)]: " 1A ", [quickKey(2, 1)]: "Suite 1" } }) as any;
assert.deepEqual(n.rooms.map((r: any) => r.number), ["101", "1A", "103", "Suite 1", "202", "203"]);
assert.equal(n.rooms[3].floor, 2);
assert.equal(n.rooms.length, 6);

// Checks.
assert.equal(checkQuickRooms(quickRooms(a)), null);
assert.match(checkQuickRooms(quickRooms({ ...a, names: { [quickKey(1, 1)]: "102" } }))!, /Two rooms are both called/);
assert.match(checkQuickRooms(quickRooms({ ...a, names: { [quickKey(1, 1)]: "ab" , [quickKey(1, 2)]: "AB" } }))!, /Two rooms/, "same name in other case is the same");
assert.match(checkQuickRooms(quickRooms({ ...a, names: { [quickKey(1, 1)]: "  " } }))!, /has no number/);
assert.match(checkQuickRooms(quickRooms({ ...a, names: { [quickKey(1, 1)]: "x".repeat(13) } }))!, /too long/);
assert.match(checkQuickRooms(quickRooms({ ...a, counts: [] }))!, /at least one room/);
console.log("quicksetup: ok");
