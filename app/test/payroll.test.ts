import assert from "node:assert/strict";
import { attendanceSheet, readHr } from "../src/domain/hr.ts";
import { DEFAULT_PAY_SETTINGS, bankCsv, blankProfile, computeRun, computeSlip, readAdvances, readPaySettings, readProfiles, registerCsv, rupeesInWords, statutoryCsv, type PayProfile } from "../src/domain/payroll.ts";

const M = "2026-12-01"; // 31 days
const emp = (id: string, o: any = {}) => ({ id, code: id.toUpperCase(), name: "Emp " + id, department: "housekeeping", employment: "permanent", status: "active", joined_on: "2025-01-01", ...o });
const mk = (employees: any[], attendance: any[] = [], leaves: any[] = [], roster: any[] = []) => readHr({ me: { today: "2027-01-05", manage: true }, employees, attendance, leaves, roster, shifts: [{ id: "s1", name: "M", starts: "07:00", ends: "15:00" }] });
const prof = (o: Partial<PayProfile> = {}): PayProfile => ({ ...blankProfile("a"), basic: 12000, hra: 3000, other: 1000, ...o });
const slip = (data: any, p: PayProfile, adv: any[] = [], adj: any[] = [], s = DEFAULT_PAY_SETTINGS) => { const e = data.employees[0]; return computeSlip(e, p, s, attendanceSheet(data, "2026-12-01", "2026-12-31")[0], M, readAdvances(adv), adj); };
const absent = (day: string) => ({ employee_id: "a", day, status: "absent" });
const present = (day: string) => ({ employee_id: "a", day, status: "present", clock_in: day + "T01:30:00Z", clock_out: day + "T09:30:00Z" });

// full month, nothing recorded: the full salary, with PF and ESI
{
  const s = slip(mk([emp("a")]), prof({ pf: true, esi: true }));
  assert.equal(s.gross, 16000); assert.equal(s.lop_days, 0);
  assert.deepEqual(s.deductions_lines.map((d) => d.amount), [1440, 120]);
  assert.equal(s.net, 16000 - 1440 - 120); assert.equal(s.employer.pf, 1440); assert.equal(s.employer.esi, 520);
}
// lost pay: absent days, half-day absent and unpaid leave reduce pay in proportion
{
  const s = slip(mk([emp("a")], [absent("2026-12-03"), absent("2026-12-04")]), prof());
  assert.equal(s.lop_days, 2); assert.deepEqual(s.earnings.map((e) => e.amount), [11226, 2806, 935]); assert.equal(s.gross, 14967);
  const h = slip(mk([emp("a")], [{ employee_id: "a", day: "2026-12-05", status: "half_day" }]), prof()); assert.equal(h.lop_days, 0.5);
  const u = slip(mk([emp("a")], [], [{ id: "l", employee_id: "a", kind: "unpaid", from_day: "2026-12-10", to_day: "2026-12-11", days: 2, status: "approved" }]), prof()); assert.equal(u.lop_days, 2);
  const c = slip(mk([emp("a")], [], [{ id: "l", employee_id: "a", kind: "casual", from_day: "2026-12-10", to_day: "2026-12-11", days: 2, status: "approved" }]), prof()); assert.equal(c.lop_days, 0); assert.equal(c.days_paid_leave, 2);
  const p = slip(mk([emp("a")], [], [{ id: "l", employee_id: "a", kind: "casual", from_day: "2026-12-10", to_day: "2026-12-11", days: 2, status: "pending" }]), prof()); assert.equal(p.lop_days, 0, "pending leave is not a lost day");
}
// joined mid-month, left mid-month
{
  const s = slip(mk([emp("a", { joined_on: "2026-12-16" })]), prof()); assert.equal(s.days_payable, 16); assert.equal(s.earnings[0].amount, Math.round((12000 * 16) / 31));
  const l = slip(mk([emp("a", { status: "left", left_on: "2026-12-10" })]), prof()); assert.equal(l.days_payable, 10);
}
// ESI: not above the limit, daily-wage exemption; PF ceiling is a setting
{
  assert.ok(slip(mk([emp("a")]), prof({ basic: 20000, hra: 5000, other: 0, esi: true })).warnings.some((w) => /above the ESI limit/.test(w)));
  assert.equal(slip(mk([emp("a")]), prof({ basic: 30000, hra: 0, other: 0, pf: true })).deductions_lines[0].amount, 1800, "PF stops at the ceiling");
  assert.equal(slip(mk([emp("a")]), prof({ basic: 30000, hra: 0, other: 0, pf: true }), [], [], { ...DEFAULT_PAY_SETTINGS, pf_ceiling: 25000 }).deductions_lines[0].amount, 3000, "a changed ceiling is used");
  const low = slip(mk([emp("a")], Array.from({ length: 26 }, (_, i) => present(`2026-12-${String(i + 1).padStart(2, "0")}`))), prof({ pay_type: "daily", basic: 170, hra: 0, other: 0, esi: true }));
  assert.equal(low.deductions_lines.length, 0); assert.ok(low.employer.esi > 0); assert.ok(low.warnings.some((w) => /not deducted/.test(w)));
}
// daily wage: only days present (and week-offs, if paid)
{
  const d = mk([emp("a")], Array.from({ length: 20 }, (_, i) => present(`2026-12-${String(i + 1).padStart(2, "0")}`)), [], [{ employee_id: "a", day: "2026-12-21", off: true }, { employee_id: "a", day: "2026-12-22", off: true }]);
  assert.equal(slip(d, prof({ pay_type: "daily", basic: 600, hra: 0, other: 0 })).gross, 600 * 22);
  assert.equal(slip(d, prof({ pay_type: "daily", basic: 600, hra: 0, other: 0 }), [], [], { ...DEFAULT_PAY_SETTINGS, weekoff_paid: false }).gross, 600 * 20);
  assert.ok(slip(mk([emp("a")]), prof({ pay_type: "daily", basic: 600, hra: 0, other: 0 })).warnings.some((w) => /No attendance/.test(w)));
}
// overtime and adjustments
{
  const att = [{ employee_id: "a", day: "2026-12-02", status: "present", clock_in: "2026-12-02T01:30:00Z", clock_out: "2026-12-02T11:30:00Z" }]; // 10 h, shift 8 h => 2 h OT
  const roster = [{ employee_id: "a", day: "2026-12-02", shift_id: "s1", off: false }];
  const s = slip(mk([emp("a")], att, [], roster), prof({ ot_eligible: true })); assert.equal(s.ot_hours, 2); assert.equal(s.earnings.find((e) => e.label.startsWith("Overtime"))!.amount, Math.round(2 * (16000 / (31 * 8)) * 2));
  assert.equal(slip(mk([emp("a")], att, [], roster), prof()).ot_hours, 0, "not eligible: no overtime pay");
  const a = slip(mk([emp("a")]), prof(), [], [{ label: "Bonus", amount: 1000 }, { label: "Fine", amount: -300 }]); assert.equal(a.gross, 17000); assert.equal(a.net, 16700);
}
// advances: the agreed instalment, never more than is left, never below zero net
{
  const adv = [{ id: "x", employee_id: "a", amount: 5000, given_on: "2026-11-01", monthly: 2000, recovered: 4000, closed: false }, { id: "y", employee_id: "a", amount: 3000, given_on: "2026-11-02", monthly: 1000, recovered: 0, closed: true }, { id: "z", employee_id: "b", amount: 3000, monthly: 1000, recovered: 0, closed: false }];
  const s = slip(mk([emp("a")]), prof(), adv); assert.deepEqual(s.advance_recoveries, [{ id: "x", amount: 1000 }]); assert.equal(s.net, 15000);
  const big = slip(mk([emp("a")]), prof({ basic: 1000, hra: 0, other: 0 }), [{ id: "q", employee_id: "a", amount: 9000, given_on: "2026-11-01", monthly: 5000, recovered: 0, closed: false }]); assert.equal(big.net, 0); assert.equal(big.advance_recoveries[0].amount, 1000);
}
// a whole run
{
  const d = mk([emp("a"), emp("b"), emp("c", { status: "left", left_on: "2026-11-30" }), emp("d", { joined_on: "2027-01-02" })]);
  const run = computeRun(d, [prof(), { ...prof(), employee_id: "b", basic: 0, hra: 0, other: 0 }], DEFAULT_PAY_SETTINGS, M, [], {}, "2026-12-20");
  assert.equal(run.slips.length, 1); assert.deepEqual(run.skipped.map((e) => e.id), ["b"], "no salary set: listed, not paid");
  assert.ok(run.warnings.some((w) => /not over yet/.test(w))); assert.equal(run.net, run.slips[0].net);
  const two = computeRun(mk([emp("a"), emp("b")]), [prof(), { ...prof(), employee_id: "b", pf: true, bank_account: "123", bank_ifsc: "HDFC0001" }], DEFAULT_PAY_SETTINGS, M, [], {}, "");
  assert.equal(two.slips.length, 2); assert.equal(two.gross, 32000); assert.equal(two.employerPf, 1440);
  const bank = bankCsv(two.slips, M); assert.match(bank, /HDFC0001/); assert.match(bank, /no bank account on file/); assert.match(bank, /Salary December 2026/);
  assert.match(registerCsv(two.slips, M), /Total/); assert.match(statutoryCsv(two.slips, M), /Provident fund/);
}
// words and reading
assert.equal(rupeesInWords(12345), "Twelve thousand three hundred forty-five"); assert.equal(rupeesInWords(100000), "One lakh"); assert.equal(rupeesInWords(0), "Zero"); assert.equal(rupeesInWords(2512000), "Twenty-five lakh twelve thousand");
assert.equal(readPaySettings(null).pf_ceiling, 15000); assert.equal(readPaySettings({ pf_ceiling: "25000", ot_multiplier: 9 }).pf_ceiling, 25000); assert.equal(readPaySettings({ ot_multiplier: 9 }).ot_multiplier, 4);
assert.equal(readProfiles([{ employee_id: "a", basic: "100", pay_type: "weird" }])[0].pay_type, "monthly");
console.log("ok   payroll rules");
