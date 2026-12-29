import assert from "node:assert/strict";
import { addDays, attendanceSheet, clockLabel, clockState, coverage, dayCell, docAlerts, eachDay, leaveBalances, leaveDays, monthRange, peopleSummary, readHr, rosterClashes, shiftMinutes, weekStart, type Attendance, type HrData, type Leave } from "../src/domain/hr.ts";

const E = (id: string, o: any = {}) => ({ id, code: id, name: "Emp " + id, phone: null, email: null, address: null, emergency_name: null, emergency_phone: null, title: null, department: "housekeeping", employment: "permanent", joined_on: null, left_on: null, status: "active", user_id: null, docs: [], notes: null, ...o });
const S1 = { id: "s1", name: "Morning", starts: "07:00", ends: "15:00", department: null };
const S2 = { id: "s2", name: "Night", starts: "22:00", ends: "06:00", department: null };
const L = (o: Partial<Leave>): Leave => ({ id: Math.random().toString(), employee_id: "a", kind: "casual", from_day: "2026-12-10", to_day: "2026-12-12", half: false, days: 3, reason: null, status: "approved", decision_note: null, created_at: "", ...o });
const base = (o: any = {}): HrData => readHr({ me: { role: "owner", employee_id: null, manage: true, today: "2026-12-29" }, settings: { leave_allowance: { casual: 12, sick: 6, earned: 15 }, late_grace_min: 15 }, shifts: [S1, S2], employees: [E("a"), E("b")], roster: [], attendance: [], leaves: [], ...o });
const at = (iso: string) => new Date(iso).toISOString();
// IST 07:00 = 01:30Z

// days and shifts
assert.equal(addDays("2026-12-31", 1), "2027-01-01");
assert.equal(weekStart("2026-12-29"), "2026-12-28"); assert.equal(weekStart("2026-12-27"), "2026-12-21"); assert.equal(weekStart("2026-12-28"), "2026-12-28");
assert.deepEqual(monthRange("2026-02-10"), { from: "2026-02-01", to: "2026-02-28" });
assert.equal(eachDay("2026-12-30", "2027-01-02").length, 4);
assert.equal(shiftMinutes(S1), 480); assert.equal(shiftMinutes(S2), 480); // night shift runs through midnight

// leave days
assert.equal(leaveDays("2026-12-10", "2026-12-12", false), 3);
assert.equal(leaveDays("2026-12-10", "2026-12-12", false, new Set(["2026-12-11"])), 2);
assert.equal(leaveDays("2026-12-10", "2026-12-10", true), 0.5);
assert.equal(leaveDays("2026-12-10", "2026-12-11", true), 0, "a half day is one day");
assert.equal(leaveDays("2026-12-12", "2026-12-10", false), 0);

// balances: used, pending, left; unpaid has no allowance; leave across New Year is split by year
{
  const d = base();
  const b = leaveBalances(d.settings, [L({}), L({ kind: "casual", from_day: "2026-12-20", to_day: "2026-12-20", days: 1, status: "pending" }), L({ status: "rejected", kind: "sick" }), L({ kind: "unpaid", from_day: "2026-11-01", to_day: "2026-11-02", days: 2 }), L({ employee_id: "b" })], "a", 2026);
  const casual = b.find((x) => x.kind === "casual")!; assert.equal(casual.used, 3); assert.equal(casual.pending, 1); assert.equal(casual.left, 8);
  assert.equal(b.find((x) => x.kind === "sick")!.used, 0, "rejected leave does not count");
  const unpaid = b.find((x) => x.kind === "unpaid")!; assert.equal(unpaid.allowed, null); assert.equal(unpaid.left, null); assert.equal(unpaid.used, 2);
  const split = leaveBalances(d.settings, [L({ kind: "earned", from_day: "2026-12-30", to_day: "2027-01-02", days: 4 })], "a", 2026).find((x) => x.kind === "earned")!;
  assert.equal(split.used, 2, "only the 2026 days count in 2026");
  assert.equal(leaveBalances(d.settings, [L({ kind: "earned", from_day: "2026-12-30", to_day: "2027-01-02", days: 4 })], "a", 2027).find((x) => x.kind === "earned")!.used, 2);
}

// a day, one person
{
  const grace = 15;
  const on = (r: any, a?: Partial<Attendance>, leaves: Leave[] = [], day = "2026-12-28") => dayCell(day, "2026-12-29", [S1, S2], r, a ? { employee_id: "a", day, status: "present", clock_in: null, clock_out: null, source: "self", note: null, ...a } : undefined, leaves, grace);
  const roster = { employee_id: "a", day: "2026-12-28", shift_id: "s1", off: false };
  let c = on(roster, { clock_in: "2026-12-28T01:30:00Z", clock_out: "2026-12-28T09:30:00Z" }); // 07:00 to 15:00 IST
  assert.equal(c.state, "present"); assert.equal(c.late, false); assert.equal(c.minutes, 480); assert.equal(c.overtime, 0); assert.equal(clockLabel(c.clockIn), "07:00");
  c = on(roster, { clock_in: "2026-12-28T01:50:00Z", clock_out: "2026-12-28T10:50:00Z" }); // 07:20 in: late; 9h
  assert.equal(c.late, true); assert.equal(c.minutes, 540); assert.equal(c.overtime, 60);
  c = on(roster, { clock_in: "2026-12-28T01:40:00Z" }); assert.equal(c.late, false, "within the grace time"); assert.equal(c.minutes, 0, "still clocked in: no total yet");
  assert.equal(on(roster, { status: "half_day" }).state, "half");
  assert.equal(on(roster, { status: "absent" }).state, "absent");
  assert.equal(on(roster).state, "absent", "rostered, over, nothing recorded");
  assert.equal(dayCell("2026-12-29", "2026-12-29", [S1], { employee_id: "a", day: "2026-12-29", shift_id: "s1", off: false }, undefined, [], 15).state, "none", "today is not over yet");
  assert.equal(on({ ...roster, shift_id: null, off: true }).state, "off");
  assert.equal(on(roster, undefined, [L({ from_day: "2026-12-27", to_day: "2026-12-30" })]).state, "leave");
  assert.equal(on(roster, undefined, [L({ from_day: "2026-12-27", to_day: "2026-12-30", status: "pending" })]).state, "absent", "pending leave does not excuse a day");
  assert.equal(on(undefined).state, "none", "nothing rostered, nothing recorded");
  // a night shift started at 22:00 is not late at 22:05
  const n = dayCell("2026-12-28", "2026-12-29", [S2], { employee_id: "a", day: "2026-12-28", shift_id: "s2", off: false }, { employee_id: "a", day: "2026-12-28", status: "present", clock_in: "2026-12-28T16:35:00Z", clock_out: "2026-12-29T00:40:00Z", source: "self", note: null }, [], 15);
  assert.equal(n.late, false); assert.equal(n.minutes, 485);
}

// the sheet: counts per person
{
  const d = base({
    roster: [{ employee_id: "a", day: "2026-12-26", shift_id: "s1", off: false }, { employee_id: "a", day: "2026-12-27", shift_id: "s1", off: false }, { employee_id: "a", day: "2026-12-28", shift_id: null, off: true }],
    attendance: [{ employee_id: "a", day: "2026-12-26", status: "present", clock_in: "2026-12-26T01:30:00Z", clock_out: "2026-12-26T09:30:00Z", source: "self" }, { employee_id: "a", day: "2026-12-27", status: "half_day", clock_in: null, clock_out: null, source: "manager" }],
  });
  const rows = attendanceSheet(d, "2026-12-26", "2026-12-28");
  const a = rows.find((r) => r.employee.id === "a")!;
  assert.equal(a.present, 1.5); assert.equal(a.absent, 0.5); assert.equal(a.off, 1); assert.equal(a.worked, 480);
  assert.equal(rows.length, 2);
  const left = base({ employees: [E("a"), E("c", { status: "left", left_on: "2026-12-01" })] });
  assert.equal(attendanceSheet(left, "2026-12-26", "2026-12-28").length, 1, "someone who left earlier is not in this sheet");
  assert.equal(attendanceSheet(base({ employees: [E("c", { status: "left", left_on: "2026-12-27" })] }), "2026-12-26", "2026-12-28").length, 1, "but is in the sheet for the month they left");
}

// clock button
{
  const A = (o: Partial<Attendance>): Attendance => ({ employee_id: "a", day: "2026-12-29", status: "present", clock_in: null, clock_out: null, source: "self", note: null, ...o });
  assert.equal(clockState(undefined), "not_in"); assert.equal(clockState(A({ clock_in: "2026-12-29T01:30:00Z" })), "in"); assert.equal(clockState(A({ clock_in: "x", clock_out: "y" })), "done");
  assert.equal(clockState(undefined, A({ day: "2026-12-28", clock_in: "2026-12-28T16:35:00Z" })), "in", "night shift still open from yesterday");
  assert.equal(clockState(A({ status: "absent" })), "not_in");
}

// clashes, coverage, summary
{
  const d = base({ roster: [{ employee_id: "a", day: "2026-12-30", shift_id: "s1", off: false }, { employee_id: "b", day: "2026-12-30", shift_id: "s1", off: false }, { employee_id: "b", day: "2026-12-31", shift_id: null, off: true }], leaves: [L({ from_day: "2026-12-30", to_day: "2026-12-30", days: 1 })] });
  const cl = rosterClashes(d, "2026-12-28", "2027-01-03"); assert.equal(cl.length, 1); assert.equal(cl[0].employee.id, "a");
  const cv = coverage(d, ["2026-12-30", "2026-12-31"]); assert.deepEqual(cv[0], { day: "2026-12-30", working: 1, off: 0, onLeave: 1 }); assert.equal(cv[1].off, 1);
  const s = peopleSummary(base({ roster: [{ employee_id: "a", day: "2026-12-29", shift_id: "s1", off: false }, { employee_id: "b", day: "2026-12-29", shift_id: "s1", off: false }], attendance: [{ employee_id: "a", day: "2026-12-29", status: "present", clock_in: "2026-12-29T01:30:00Z", clock_out: null, source: "self" }], leaves: [L({ status: "pending" })] }), "2026-12-29");
  assert.equal(s.headcount, 2); assert.equal(s.clockedIn, 1); assert.equal(s.pendingLeave, 1); assert.deepEqual(s.notYetIn.map((e) => e.id), ["b"]);
}

// documents
{
  const emps = [E("a", { docs: [{ kind: "id_proof", on_file: true, expires_on: null }, { kind: "police_verification", on_file: true, expires_on: "2026-12-01" }] }), E("b", { docs: [{ kind: "id_proof", on_file: true, expires_on: null }, { kind: "contract", on_file: true, expires_on: "2027-01-10" }, { kind: "photo", on_file: true, expires_on: "2028-01-01" }] }), E("c"), E("d", { status: "left" })].map((e) => readHr({ employees: [e] }).employees[0]);
  const al = docAlerts(emps, "2026-12-29");
  assert.deepEqual(al.map((x) => x.kind + ":" + x.employee.id), ["expired:a", "expiring:b", "missing:c"]);
  assert.equal(docAlerts(emps, "2026-12-29", 5).some((x) => x.kind === "expiring"), false);
}

// reading is forgiving
{
  const d = readHr({ employees: [{ id: "x", name: "N", department: "bogus", employment: "bogus", status: "bogus", docs: [{ kind: "bogus" }, { kind: "photo", on_file: 1 }] }], settings: {}, shifts: [{ id: "s", name: "M", starts: "07:00:00", ends: "15:00:00" }], leaves: [{ id: "l", employee_id: "x", kind: "bogus", from_day: "2026-12-01T00:00:00Z", to_day: "2026-12-02", days: "1.5" }] });
  assert.equal(d.employees[0].department, "other"); assert.equal(d.employees[0].status, "active"); assert.equal(d.employees[0].docs.length, 1);
  assert.equal(d.shifts[0].starts, "07:00"); assert.equal(d.leaves[0].kind, "casual"); assert.equal(d.leaves[0].days, 1.5); assert.equal(d.leaves[0].from_day, "2026-12-01");
  assert.equal(d.settings.leave_allowance.casual, 12);
  assert.equal(readHr(null).employees.length, 0);
}
console.log("ok   people and HR rules");
