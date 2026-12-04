// Tape chart layout.
import assert from "node:assert/strict";
import { buildTape, dayList } from "../src/domain/tape.ts";
import type { BoardRoom, ReservationRow } from "../src/domain/types.ts";

let passed = 0;
const t = (name: string, f: () => void) => { try { f(); passed++; console.log("ok  ", name); } catch (e) { console.log("FAIL", name, "\n   ", (e as Error).message); process.exitCode = 1; } };
const room = (id: string, number: string, typeId = "t1", typeName = "Deluxe", status: any = "ready"): BoardRoom =>
  ({ room_id: id, number, floor: 1, room_type_id: typeId, type_name: typeName, base_rate: 3000, status, guest_name: null, stay_id: null, expected_out_at: null, lock_no: null } as any);
const res = (id: string, inn: string, out: string, roomId: string | null, status: any = "booked", typeId = "t1"): ReservationRow =>
  ({ id, status, source: "phone", check_in: inn, check_out: out, nights: 1, adults: 1, nightly_rate: 3000, advance_expected: 0, notes: null, guest_id: "g", guest_name: id, guest_phone: null, room_type_id: typeId, type_name: "Deluxe", room_id: roomId, room_number: null });

const days = dayList("2030-01-10", 7);   // 10 Jan .. 16 Jan

t("a booking runs from the middle of check-in day to the middle of check-out day", () => {
  const tape = buildTape(days, [room("r1", "101")], [res("A", "2030-01-11", "2030-01-13", "r1")]);
  const b = tape.rows[0].lanes[0][0];
  assert.equal(b.start, 1.5); assert.equal(b.end, 3.5); assert.ok(!b.cutLeft && !b.cutRight);
});
t("back-to-back bookings share a lane; overlapping ones stack", () => {
  const rooms = [room("r1", "101")];
  const one = buildTape(days, rooms, [res("A", "2030-01-11", "2030-01-13", "r1"), res("B", "2030-01-13", "2030-01-15", "r1")]);
  assert.equal(one.rows[0].lanes.length, 1);
  const two = buildTape(days, rooms, [res("A", "2030-01-11", "2030-01-14", "r1"), res("B", "2030-01-13", "2030-01-15", "r1")]);
  assert.equal(two.rows[0].lanes.length, 2);
});
t("stays that begin before or end after the window are cut, not dropped", () => {
  const tape = buildTape(days, [room("r1", "101")], [res("A", "2030-01-08", "2030-01-11", "r1"), res("B", "2030-01-15", "2030-01-20", "r1")]);
  const [a, b] = tape.rows[0].lanes.flat();
  assert.deepEqual([a.start, a.end, a.cutLeft, a.cutRight], [0, 1.5, true, false]);
  assert.deepEqual([b.start, b.end, b.cutLeft, b.cutRight], [5.5, 7, false, true]);
});
t("bookings outside the window, cancelled and checked-out ones are not shown", () => {
  const tape = buildTape(days, [room("r1", "101")], [res("A", "2030-01-01", "2030-01-10", "r1"), res("B", "2030-01-17", "2030-01-19", "r1"),
    res("C", "2030-01-12", "2030-01-13", "r1", "cancelled"), res("D", "2030-01-12", "2030-01-13", "r1", "checked_out")]);
  assert.equal(tape.rows[0].lanes.flat().length, 0);
});
t("a booking with no room yet gets its own row under its type", () => {
  const tape = buildTape(days, [room("r1", "101"), room("r2", "201", "t2", "Suite")], [res("A", "2030-01-11", "2030-01-12", null, "booked", "t2")]);
  assert.deepEqual(tape.rows.map((r) => [r.room?.number ?? "not assigned", r.typeName]), [["101", "Deluxe"], ["201", "Suite"], ["not assigned", "Suite"]]);
});
t("rooms free each night leave out out-of-order rooms", () => {
  const rooms = [room("r1", "101"), room("r2", "102"), room("r3", "103", "t1", "Deluxe", "out_of_order")];
  const tape = buildTape(days, rooms, [res("A", "2030-01-11", "2030-01-13", "r1"), res("B", "2030-01-12", "2030-01-13", null)]);
  assert.deepEqual(tape.freePerDay.slice(0, 4), [2, 1, 0, 2]);
});
console.log(`${passed} passed`);
