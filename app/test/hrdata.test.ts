import assert from "node:assert/strict";
import { buildSetupPayload, defaultSetup } from "../src/domain/setup.ts";
import { MemoryDataApi } from "../src/data/memory.ts";
import { addDays, attendanceSheet, docAlerts, leaveBalances, peopleSummary } from "../src/domain/hr.ts";

const TODAY = new Date().toISOString().slice(0, 10);
const api = new MemoryDataApi({ today: () => TODAY, seedDemoData: true });
const s = defaultSetup(); s.hotel.name = "T"; s.ownerName = "O";
await api.createHotelFromSetup(buildSetupPayload(s) as any);
const range = async () => api.getHr(addDays(TODAY, -14), addDays(TODAY, 7));

// the demo team is there, and the demo user is one of them
let d = await range();
assert.ok(d.employees.length >= 8 && d.shifts.length >= 3 && d.roster.length > 100 && d.attendance.length > 50);
assert.ok(d.me.employee_id && d.employees.find((e) => e.id === d.me.employee_id)?.name === "Meera Kapoor");
assert.equal(d.me.manage, true);
const sum = peopleSummary(d, TODAY); assert.ok(sum.headcount >= 8); assert.ok(sum.pendingLeave >= 2);
assert.ok(docAlerts(d.employees, TODAY).some((a) => a.kind === "expired") && docAlerts(d.employees, TODAY).some((a) => a.kind === "expiring"), "demo has papers to chase");
const sheet = attendanceSheet(d, addDays(TODAY, -14), addDays(TODAY, -1));
assert.ok(sheet.some((r) => r.late > 0) && sheet.some((r) => r.absent > 0) && sheet.some((r) => r.overtime > 0), "demo sheet has late, absent and overtime");

// clock in and out for the signed-in person
await api.hrClock("in");
d = await range(); let mine = d.attendance.find((a) => a.employee_id === d.me.employee_id && a.day === TODAY)!;
assert.ok(mine.clock_in && !mine.clock_out);
await assert.rejects(() => api.hrClock("in"), /already clocked in/);
await api.hrClock("out");
d = await range(); mine = d.attendance.find((a) => a.employee_id === d.me.employee_id && a.day === TODAY)!; assert.ok(mine.clock_out);
await assert.rejects(() => api.hrClock("out"), /not clocked in/);
await assert.rejects(() => api.hrClock("in"), /already clocked out/);

// add, edit, link, leave
const id = await api.saveEmployee({ name: "  New Hand ", department: "kitchen", employment: "daily_wage", joined_on: TODAY });
d = await range(); const e = d.employees.find((x) => x.id === id)!; assert.equal(e.name, "New Hand"); assert.match(e.code, /^E\d{3}$/);
await assert.rejects(() => api.saveEmployee({ name: "", department: "other", employment: "permanent" }), /name is required/);
await assert.rejects(() => api.saveEmployee({ name: "Dup", department: "other", employment: "permanent", user_id: d.employees.find((x) => x.id === d.me.employee_id)!.user_id }), /already linked/);
const sid = d.shifts[0].id;
await api.setRoster([{ employee_id: id, day: addDays(TODAY, 2), shift_id: null, off: true }, { employee_id: id, day: addDays(TODAY, 3), shift_id: sid, off: false }]);
const lid = await api.requestLeave({ employee_id: id, kind: "casual", from: addDays(TODAY, 1), to: addDays(TODAY, 3), half: false, reason: "x" });
d = await range(); const l = d.leaves.find((x) => x.id === lid)!; assert.equal(l.days, 2, "the week-off day is not counted"); assert.equal(l.status, "pending");
await assert.rejects(() => api.requestLeave({ employee_id: id, kind: "sick", from: addDays(TODAY, 2), to: addDays(TODAY, 5), half: false }), /already leave/);
await api.decideLeave(lid, true, "ok"); d = await range(); assert.equal(d.leaves.find((x) => x.id === lid)!.status, "approved");
await assert.rejects(() => api.decideLeave(lid, false), /not waiting/);
const bal = leaveBalances(d.settings, d.leaves, id, +TODAY.slice(0, 4)).find((b) => b.kind === "casual")!; assert.equal(bal.used >= 0, true);
await api.cancelLeave(lid); d = await range(); assert.equal(d.leaves.find((x) => x.id === lid)!.status, "cancelled");

// manager marks and corrects
await api.markAttendance(id, addDays(TODAY, -1), "present", "09:00", "17:30", "ok");
d = await range(); assert.equal(d.attendance.find((a) => a.employee_id === id && a.day === addDays(TODAY, -1))!.source, "manager");
await api.markAttendance(id, addDays(TODAY, -1), "clear"); d = await range(); assert.ok(!d.attendance.some((a) => a.employee_id === id && a.day === addDays(TODAY, -1)));
await assert.rejects(() => api.markAttendance(id, addDays(TODAY, 2), "present"), /future/);

// leaving removes future roster
await api.setEmployeeStatus(id, "left"); d = await range();
assert.ok(!d.roster.some((r) => r.employee_id === id && r.day > TODAY)); assert.equal(d.employees.find((x) => x.id === id)!.status, "left");
await assert.rejects(() => api.setRoster([{ employee_id: id, day: addDays(TODAY, 4), shift_id: sid, off: false }]), /not found/);

// shifts
const s2 = await api.saveShift({ name: "Split", starts: "10:00", ends: "14:00" }); await api.deleteShift(s2); d = await range(); assert.ok(!d.shifts.some((x) => x.id === s2));
await api.saveHrSettings({ leave_allowance: { casual: 10, sick: 5, earned: 12 }, late_grace_min: 10 }); d = await range(); assert.equal(d.settings.leave_allowance.casual, 10); assert.equal(d.settings.late_grace_min, 10);
console.log("ok   people and HR data (demo store)");
