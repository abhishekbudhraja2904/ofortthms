// Payroll: one pay slip per person per month, worked out from the attendance sheet. Pure helpers, so the rules can be tested.
// Same fields as supabase/migrations/0062_hr_payroll_hiring.sql. The rates are settings, because the law changes (the PF wage limit was in dispute in 2026).
import { DEPT_LABEL, daysBetween, type Employee, type HrData, type SheetRow, attendanceSheet, monthRange, addDays } from "./hr.ts";

export interface PayProfile { employee_id: string; pay_type: "monthly" | "daily"; basic: number; hra: number; other: number; pf: boolean; esi: boolean; pt: boolean; ot_eligible: boolean; bank_holder: string | null; bank_account: string | null; bank_ifsc: string | null }
export interface PaySettings {
  pf_ceiling: number; pf_rate: number; esi_ceiling: number; esi_emp_rate: number; esi_er_rate: number; esi_low_wage_daily: number;
  pt_amount: number; pt_min_gross: number; ot_multiplier: number; day_hours: number; weekoff_paid: boolean;
}
export const DEFAULT_PAY_SETTINGS: PaySettings = { pf_ceiling: 15000, pf_rate: 12, esi_ceiling: 21000, esi_emp_rate: 0.75, esi_er_rate: 3.25, esi_low_wage_daily: 176, pt_amount: 0, pt_min_gross: 0, ot_multiplier: 2, day_hours: 8, weekoff_paid: true };
export interface Advance { id: string; employee_id: string; amount: number; given_on: string; monthly: number; recovered: number; note: string | null; closed: boolean }
export interface Adjustment { label: string; amount: number }
export interface SlipLine { label: string; amount: number }
export interface Slip {
  employee_id: string; code: string; name: string; department: string; title: string | null; month: string; pay_type: "monthly" | "daily";
  days_in_month: number; days_payable: number; days_present: number; days_paid_leave: number; days_off: number; lop_days: number; ot_hours: number;
  earnings: SlipLine[]; deductions_lines: SlipLine[]; gross: number; deductions: number; net: number;
  employer: { pf: number; esi: number }; advance_recoveries: { id: string; amount: number }[]; warnings: string[];
  bank: { holder: string | null; account: string | null; ifsc: string | null };
}

const num = (v: unknown, d = 0) => (typeof v === "number" && isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && isFinite(Number(v)) ? Number(v) : d);
export function readPaySettings(raw: any): PaySettings {
  const d = DEFAULT_PAY_SETTINGS, r = raw && typeof raw === "object" ? raw : {};
  return {
    pf_ceiling: Math.max(0, num(r.pf_ceiling, d.pf_ceiling)), pf_rate: clamp(num(r.pf_rate, d.pf_rate), 0, 30), esi_ceiling: Math.max(0, num(r.esi_ceiling, d.esi_ceiling)),
    esi_emp_rate: clamp(num(r.esi_emp_rate, d.esi_emp_rate), 0, 10), esi_er_rate: clamp(num(r.esi_er_rate, d.esi_er_rate), 0, 10), esi_low_wage_daily: Math.max(0, num(r.esi_low_wage_daily, d.esi_low_wage_daily)),
    pt_amount: Math.max(0, num(r.pt_amount, d.pt_amount)), pt_min_gross: Math.max(0, num(r.pt_min_gross, d.pt_min_gross)), ot_multiplier: clamp(num(r.ot_multiplier, d.ot_multiplier), 1, 4),
    day_hours: clamp(num(r.day_hours, d.day_hours), 1, 24), weekoff_paid: r.weekoff_paid === false ? false : true,
  };
}
const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));
export function readProfiles(raw: any): PayProfile[] {
  return (Array.isArray(raw) ? raw : []).map((p: any): PayProfile => ({ employee_id: p.employee_id, pay_type: p.pay_type === "daily" ? "daily" : "monthly", basic: num(p.basic), hra: num(p.hra), other: num(p.other), pf: !!p.pf, esi: !!p.esi, pt: !!p.pt, ot_eligible: !!p.ot_eligible, bank_holder: p.bank_holder ?? null, bank_account: p.bank_account ?? null, bank_ifsc: p.bank_ifsc ?? null }));
}
export function readAdvances(raw: any): Advance[] {
  return (Array.isArray(raw) ? raw : []).map((a: any): Advance => ({ id: a.id, employee_id: a.employee_id, amount: num(a.amount), given_on: String(a.given_on ?? "").slice(0, 10), monthly: num(a.monthly), recovered: num(a.recovered), note: a.note ?? null, closed: !!a.closed }));
}
export const blankProfile = (employee_id: string): PayProfile => ({ employee_id, pay_type: "monthly", basic: 0, hra: 0, other: 0, pf: false, esi: false, pt: false, ot_eligible: false, bank_holder: null, bank_account: null, bank_ifsc: null });
export const monthlyGross = (p: PayProfile) => p.basic + p.hra + p.other;
const rs0 = (n: number) => Math.round(n);

/**
 * One person's pay slip for a month.
 * Monthly staff: the full salary, less a share for each lost-pay day (absent, half a day absent, unpaid leave). A day with nothing recorded counts as worked, so a hotel that
 * does not use the attendance sheet is not paid short. Days before joining or after leaving are not paid.
 * Daily-wage staff: the daily rate for each day marked present (a half day is half). Week-offs and leave are not paid unless the settings say so for week-offs.
 */
export function computeSlip(emp: Employee, profile: PayProfile, settings: PaySettings, row: SheetRow | undefined, month: string, advances: Advance[], adjustments: Adjustment[] = []): Slip {
  const { from, to } = monthRange(month); const D = daysBetween(from, to) + 1;
  const winFrom = emp.joined_on && emp.joined_on > from ? emp.joined_on : from, winTo = emp.left_on && emp.left_on < to ? emp.left_on : to;
  const windowDays = winTo < winFrom ? 0 : daysBetween(winFrom, winTo) + 1;
  const cells = (row?.cells ?? []).filter((c) => c.day >= winFrom && c.day <= winTo);
  const present = cells.reduce((n, c) => n + (c.state === "present" ? 1 : c.state === "half" ? 0.5 : 0), 0);
  const absent = cells.filter((c) => c.state === "absent").length + cells.filter((c) => c.state === "half").length * 0.5;
  const paidLeave = cells.filter((c) => c.state === "leave" && c.leave && c.leave.kind !== "unpaid").length;
  const unpaidLeave = cells.filter((c) => c.state === "leave" && c.leave?.kind === "unpaid").length;
  const off = cells.filter((c) => c.state === "off").length;
  const warnings: string[] = [];
  const earnings: SlipLine[] = [];
  let lop = 0, factor = 0, dailyPaid = 0;
  if (profile.pay_type === "monthly") {
    lop = Math.min(windowDays, absent + unpaidLeave);
    factor = windowDays === 0 ? 0 : (windowDays - lop) / D;
    if (profile.basic) earnings.push({ label: "Basic", amount: rs0(profile.basic * factor) });
    if (profile.hra) earnings.push({ label: "HRA", amount: rs0(profile.hra * factor) });
    if (profile.other) earnings.push({ label: "Other allowances", amount: rs0(profile.other * factor) });
  } else {
    dailyPaid = present + (settings.weekoff_paid ? off : 0);
    earnings.push({ label: `Daily wage (${dailyPaid} day${dailyPaid === 1 ? "" : "s"} at ${profile.basic})`, amount: rs0(profile.basic * dailyPaid) });
    if (!row || cells.every((c) => c.state === "none")) warnings.push("No attendance is recorded for this month. A daily-wage worker is paid only for days marked present.");
  }
  const basicEarned = profile.pay_type === "monthly" ? rs0(profile.basic * factor) : rs0(profile.basic * dailyPaid);
  // overtime: from the hours worked beyond the shift
  const otHours = profile.ot_eligible ? Math.round(((row?.overtime ?? 0) / 60) * 10) / 10 : 0;
  if (otHours > 0) {
    const hourly = profile.pay_type === "monthly" ? monthlyGross(profile) / (D * settings.day_hours) : profile.basic / settings.day_hours;
    earnings.push({ label: `Overtime (${otHours} h)`, amount: rs0(otHours * hourly * settings.ot_multiplier) });
  }
  for (const a of adjustments) if (a.amount > 0) earnings.push({ label: a.label || "Other earning", amount: rs0(a.amount) });
  const gross = earnings.reduce((n, e) => n + e.amount, 0);

  const ded: SlipLine[] = [];
  let erPf = 0, erEsi = 0;
  if (profile.pf) { const w = Math.min(basicEarned, settings.pf_ceiling); const emp12 = rs0((w * settings.pf_rate) / 100); if (emp12 > 0) { ded.push({ label: `Provident fund (${settings.pf_rate}%)`, amount: emp12 }); erPf = emp12; } }
  if (profile.esi && gross > 0 && (profile.pay_type === "monthly" ? monthlyGross(profile) : gross) <= settings.esi_ceiling) {
    const paidDays = profile.pay_type === "monthly" ? Math.max(1, windowDays - lop) : Math.max(1, dailyPaid);
    erEsi = Math.ceil((gross * settings.esi_er_rate) / 100);
    if (gross / paidDays > settings.esi_low_wage_daily) { const e = Math.ceil((gross * settings.esi_emp_rate) / 100); ded.push({ label: `ESI (${settings.esi_emp_rate}%)`, amount: e }); }
    else warnings.push("Daily wage is low enough that the worker's ESI share is not deducted. The hotel still pays its share.");
  } else if (profile.esi && profile.pay_type === "monthly" && monthlyGross(profile) > settings.esi_ceiling) warnings.push(`Pay is above the ESI limit of ₹${settings.esi_ceiling.toLocaleString("en-IN")}, so no ESI is taken.`);
  if (profile.pt && gross >= settings.pt_min_gross && settings.pt_amount > 0) ded.push({ label: "Professional tax", amount: rs0(settings.pt_amount) });
  for (const a of adjustments) if (a.amount < 0) ded.push({ label: a.label || "Other deduction", amount: rs0(-a.amount) });
  // advances: recover the agreed instalment, never more than is left, and never so much that the net goes below zero
  const recov: { id: string; amount: number }[] = [];
  let room = Math.max(0, gross - ded.reduce((n, d) => n + d.amount, 0));
  for (const a of advances.filter((x) => x.employee_id === emp.id && !x.closed)) {
    const left = Math.max(0, a.amount - a.recovered); const r = Math.min(a.monthly, left, room); if (r <= 0) continue;
    recov.push({ id: a.id, amount: rs0(r) }); ded.push({ label: `Advance recovery${a.note ? ` (${a.note})` : ""}`, amount: rs0(r) }); room -= r;
  }
  const deductions = ded.reduce((n, d) => n + d.amount, 0);
  if (!monthlyGross(profile) && profile.pay_type === "monthly") warnings.push("No salary is set for this person.");
  return {
    employee_id: emp.id, code: emp.code, name: emp.name, department: DEPT_LABEL[emp.department], title: emp.title, month: from, pay_type: profile.pay_type,
    days_in_month: D, days_payable: windowDays, days_present: present, days_paid_leave: paidLeave, days_off: off, lop_days: lop, ot_hours: otHours,
    earnings, deductions_lines: ded, gross, deductions, net: gross - deductions, employer: { pf: erPf, esi: erEsi }, advance_recoveries: recov, warnings,
    bank: { holder: profile.bank_holder, account: profile.bank_account, ifsc: profile.bank_ifsc },
  };
}

export interface RunPreview { slips: Slip[]; skipped: Employee[]; gross: number; deductions: number; net: number; employerPf: number; employerEsi: number; warnings: string[] }
/** All slips for a month. People without a salary set are listed separately so they are not forgotten. */
export function computeRun(data: HrData, profiles: PayProfile[], settings: PaySettings, month: string, advances: Advance[], adjustments: Record<string, Adjustment[]> = {}, today = ""): RunPreview {
  const { from, to } = monthRange(month);
  const sheet = attendanceSheet(data, from, to);
  const slips: Slip[] = [], skipped: Employee[] = [];
  for (const e of data.employees) {
    if (e.status === "left" && (!e.left_on || e.left_on < from)) continue;
    if (e.joined_on && e.joined_on > to) continue;
    const p = profiles.find((x) => x.employee_id === e.id);
    if (!p || (p.basic <= 0 && p.hra <= 0 && p.other <= 0)) { skipped.push(e); continue; }
    slips.push(computeSlip(e, p, settings, sheet.find((r) => r.employee.id === e.id), month, advances, adjustments[e.id] ?? []));
  }
  const warnings: string[] = [];
  if (today && today <= to) warnings.push("This month is not over yet. Days still to come count as worked. Finalise after the last day.");
  return { slips, skipped, gross: sum(slips, "gross"), deductions: sum(slips, "deductions"), net: sum(slips, "net"), employerPf: slips.reduce((n, s) => n + s.employer.pf, 0), employerEsi: slips.reduce((n, s) => n + s.employer.esi, 0), warnings };
}
const sum = (s: Slip[], k: "gross" | "deductions" | "net") => s.reduce((n, x) => n + x[k], 0);

export function readSlip(raw: any): Slip { return raw as Slip; }

// ---- files ----
const esc = (v: string | number | null) => { const t = v === null ? "" : String(v); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
const csv = (rows: (string | number | null)[][]) => "\uFEFF" + rows.map((r) => r.map(esc).join(",")).join("\r\n") + "\r\n";
export const monthLabel = (month: string) => new Date(month + "T00:00:00Z").toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
/** Bank transfer sheet: one row per person with a bank account. People without account details are listed after, so they can be paid another way. */
export function bankCsv(slips: Slip[], month: string): string {
  const ok = slips.filter((s) => s.bank.account && s.net > 0), no = slips.filter((s) => !s.bank.account && s.net > 0);
  return csv([["Name", "Account holder", "Account number", "IFSC", "Amount", "Narration"], ...ok.map((s) => [s.name, s.bank.holder || s.name, s.bank.account, s.bank.ifsc, s.net, `Salary ${monthLabel(month)}`]), ...(no.length ? [[], ["Pay these another way (no bank account on file)"], ...no.map((s) => [s.name, "", "", "", s.net, "Cash or other"])] : [])]);
}
export function registerCsv(slips: Slip[], month: string): string {
  return csv([["Month", monthLabel(month)], [], ["Code", "Name", "Department", "Paid days", "Lost-pay days", "Overtime hours", "Gross", "Deductions", "Net pay"], ...slips.map((s) => [s.code, s.name, s.department, s.days_payable - s.lop_days, s.lop_days, s.ot_hours, s.gross, s.deductions, s.net]), [], ["Total", "", "", "", "", "", sum(slips, "gross"), sum(slips, "deductions"), sum(slips, "net")]]);
}
export function statutoryCsv(slips: Slip[], month: string): string {
  const pf = slips.filter((s) => s.employer.pf > 0), esi = slips.filter((s) => s.employer.esi > 0);
  const get = (s: Slip, k: string) => s.deductions_lines.find((d) => d.label.startsWith(k))?.amount ?? 0;
  return csv([["Month", monthLabel(month)], [], ["Provident fund"], ["Name", "Employee share", "Employer share"], ...pf.map((s) => [s.name, get(s, "Provident"), s.employer.pf]), ["Total", pf.reduce((n, s) => n + get(s, "Provident"), 0), pf.reduce((n, s) => n + s.employer.pf, 0)],
    [], ["ESI"], ["Name", "Gross wages", "Employee share", "Employer share"], ...esi.map((s) => [s.name, s.gross, get(s, "ESI"), s.employer.esi]), ["Total", esi.reduce((n, s) => n + s.gross, 0), esi.reduce((n, s) => n + get(s, "ESI"), 0), esi.reduce((n, s) => n + s.employer.esi, 0)]]);
}
/** Whole rupees in words, for the pay slip: 12,345 is "Twelve thousand three hundred forty-five". Indian grouping (lakh, crore). */
export function rupeesInWords(n: number): string {
  n = Math.round(n); if (n === 0) return "Zero";
  const ones = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"], tens = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
  const two = (x: number) => (x < 20 ? ones[x] : tens[Math.floor(x / 10)] + (x % 10 ? "-" + ones[x % 10] : ""));
  const three = (x: number) => (x >= 100 ? ones[Math.floor(x / 100)] + " hundred" + (x % 100 ? " " + two(x % 100) : "") : two(x));
  const parts: string[] = []; const cr = Math.floor(n / 1e7), lk = Math.floor((n % 1e7) / 1e5), th = Math.floor((n % 1e5) / 1e3), rest = n % 1e3;
  if (cr) parts.push(three(cr) + " crore"); if (lk) parts.push(two(lk) + " lakh"); if (th) parts.push(two(th) + " thousand"); if (rest) parts.push(three(rest));
  const s = parts.join(" "); return s.charAt(0).toUpperCase() + s.slice(1);
}
export const prevMonth = (month: string) => addDays(month, -1).slice(0, 7) + "-01";

// ---- what the server returns ----
export interface PayRun { id: string; month: string; status: "final" | "paid"; paid_on: string | null; totals: { gross: number; deductions: number; net: number; people: number } }
export interface PayData { settings: PaySettings; profiles: PayProfile[]; advances: Advance[]; run: PayRun | null; slips: Slip[] }
export interface MySlip { month: string; status: "final" | "paid"; paid_on: string | null; data: Slip; net: number }
export function readPay(raw: any): PayData {
  const r = raw ?? {};
  return { settings: readPaySettings(r.settings), profiles: readProfiles(r.profiles), advances: readAdvances(r.advances), run: r.run ?? null, slips: (Array.isArray(r.slips) ? r.slips : []).map((s: any) => s.data as Slip) };
}
export const readMySlips = (raw: any): MySlip[] => (Array.isArray(raw) ? raw : []).map((s: any) => ({ month: String(s.month).slice(0, 10), status: s.status, paid_on: s.paid_on ?? null, data: s.data as Slip, net: num(s.net) }));

/** A printable pay slip (opens in a new window, print or save as PDF). */
export function slipHtml(s: Slip, hotel: string): string {
  const e = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  const money = (n: number) => "₹" + n.toLocaleString("en-IN");
  const rows = (l: SlipLine[]) => l.map((x) => `<tr><td>${e(x.label)}</td><td class=r>${money(x.amount)}</td></tr>`).join("");
  return `<!doctype html><meta charset=utf-8><title>Pay slip ${e(s.name)} ${e(monthLabel(s.month))}</title><style>body{font:14px system-ui,sans-serif;max-width:720px;margin:24px auto;color:#111}h1{font-size:20px;margin:0}table{width:100%;border-collapse:collapse;margin:12px 0}td,th{padding:6px 8px;border-bottom:1px solid #ddd;text-align:left}.r{text-align:right}.two{display:grid;grid-template-columns:1fr 1fr;gap:16px}.tot td{font-weight:700;border-top:2px solid #111}.net{font-size:18px;font-weight:700;margin:8px 0}.muted{color:#666;font-size:12px}</style>
<h1>${e(hotel)}</h1><div class=muted>Pay slip for ${e(monthLabel(s.month))}</div><hr>
<table><tr><td><b>${e(s.name)}</b> (${e(s.code)})<br>${e(s.department)}${s.title ? " · " + e(s.title) : ""}</td><td class=r>Paid days: ${s.days_payable - s.lop_days} of ${s.days_in_month}<br>Lost-pay days: ${s.lop_days}${s.ot_hours ? "<br>Overtime: " + s.ot_hours + " h" : ""}</td></tr></table>
<div class=two><div><table><tr><th>Earnings</th><th class=r></th></tr>${rows(s.earnings)}<tr class=tot><td>Gross</td><td class=r>${money(s.gross)}</td></tr></table></div>
<div><table><tr><th>Deductions</th><th class=r></th></tr>${rows(s.deductions_lines) || "<tr><td>None</td><td></td></tr>"}<tr class=tot><td>Total</td><td class=r>${money(s.deductions)}</td></tr></table></div></div>
<div class=net>Net pay: ${money(s.net)}</div><div class=muted>${e(rupeesInWords(s.net))} rupees only</div>
<p class=muted>This is a computer-generated slip and needs no signature.</p><script>onload=()=>setTimeout(()=>print(),300)</script>`;
}
