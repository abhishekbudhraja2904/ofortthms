import assert from "node:assert/strict";
import { parseBulkLockNumbers } from "../src/domain/lockbulk.ts";
let passed = 0;
const t = (name: string, f: () => void) => { try { f(); passed++; console.log("ok  ", name); } catch (e) { console.log("FAIL", name, "\n   ", (e as Error).message); process.exitCode = 1; } };
const rooms = [
  { room_id: "a", number: "101", lock_no: null }, { room_id: "b", number: "102", lock_no: "01010102" },
  { room_id: "c", number: "103", lock_no: null }, { room_id: "d", number: "201", lock_no: "02010101" },
];
t("good lines of mixed separators", () => {
  const r = parseBulkLockNumbers("101 01010101\n103,01010103\n\n 102\t01010102", rooms);
  assert.equal(r.problems.length, 0); assert.equal(r.ok.length, 2); assert.equal(r.unchanged, 1);
});
t("wrong length, letters, unknown room, bad shape", () => {
  const r = parseBulkLockNumbers("101 0101\n103 0101010x\n999 01010199\n101", rooms);
  assert.equal(r.problems.length, 4);
});
t("duplicate lock number and duplicate room in the paste", () => {
  const r = parseBulkLockNumbers("101 01010101\n103 01010101\n101 01010105", rooms);
  assert.equal(r.problems.length, 2); assert.equal(r.ok.length, 1);
});
t("clash with a room outside the paste", () => {
  const r = parseBulkLockNumbers("101 02010101", rooms);
  assert.match(r.problems[0].problem!, /already belongs to room 201/);
});
t("swap between two pasted rooms is allowed", () => {
  const r = parseBulkLockNumbers("102 02010101\n201 01010102", rooms);
  assert.equal(r.problems.length, 0); assert.equal(r.ok.length, 2);
});
console.log(`${passed} passed`);
