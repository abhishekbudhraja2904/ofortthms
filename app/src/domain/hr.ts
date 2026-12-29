// People and HR, part 1: employees, shifts and roster, attendance, leave. Pure helpers (no screens, no database) so the rules can be tested.
// Same fields as supabase/migrations/0061_hr_people.sql. Days are "YYYY-MM-DD" in Indian time.

export const DEPARTMENTS = ["front_desk", "housekeeping", "restaurant", "kitchen", "maintenance", "security", "accounts", "management", "other"] as const;
export type Department = (typeof DEPARTMENTS)[number];
export const DEPT_LABEL: Record<Department, string> = { front_desk: "Front desk", housekeeping: "Housekeeping", restaurant: "Restaurant", kitchen: "Kitchen", maintenance: "Maintenance", security: "Security", accounts: "Accounts", management: "Management", other: "Other" };
export const EMPLOYMENTS = ["permanent", "daily_wage", "contract"] as const;
export type Employment = (typeof EMPLOYMENTS)[number];
export const EMPLOYMENT_LABEL: Record<Employment, string> = { permanent: "Permanent", daily_wage: "Daily wage", contract: "Contract" };
export type EmpStatus = "active" | "notice" | "left";
export const LEAVE_KINDS = ["casual", "sick", "earned", "unpaid"] as const;
export type LeaveKind = (typeof LEAVE_KINDS)[number];
export const LEAVE_LABEL: Record<LeaveKind, string> = { casual: "Casual leave", sick: "Sick leave", earned: "Earned leave", unpaid: "Unpaid leave" };
export const DOC_KINDS = ["id_proof", "address_proof", "police_verification", "photo", "contract"] as const;
export type DocKind = (typeof DOC_KINDS)[number];
export const DOC_LABEL: Record<DocKind, string> = { id_proof: "ID proof", address_proof: "Address proof", police_verification: "Police verification", photo: "Photo", contract: "Contract or appointment letter" };

export interface EmpDoc { kind: DocKind; on_file: boolean; expires_on: string | null }
export interface Employee {
  id: string; code: string; name: string; phone: string | null; email: string | null; address: string | null; emergency_name: string | null; emergency_phone: string | null;
  title: string | null; department: Department; employment: Employment; joined_on: string | null; left_on: string | null; status: EmpStatus; user_id: string | null; docs: EmpDoc[]; notes: string | null;
}
export interface NewEmployee { id?: string; name: string; phone?: string; email?: string; address?: string; emergency_name?: string; emergency_phone?: string; title?: string; department: Department; employment: Employment; joined_on?: string; user_id?: string | null; docs?: EmpDoc[]; notes?: string }
export interface Shift { id: string; name: string; starts: string; ends: string; department: Department | null }
export interface RosterDay { employee_id: string; day: string; shift_id: string | null; off: boolean }
export type AttStatus = "present" | "half_day" | "absent";
export interface Attendance { employee_id: string; day: string; status: AttStatus; clock_in: string | null; clock_out: string | null; source: "self" | "manager"; note: string | null }
export type LeaveStatus = "pending" | "approved" | "rejected" | "cancelled";
export interface Leave { id: string; employee_id: string; kind: LeaveKind; from_day: string; to_day: string; half: boolean; days: number; reason: string | null; status: LeaveStatus; decision_note: string | null; created_at: string }
export interface HrSettings { leave_allowance: Record<"casual" | "sick" | "earned", number>; late_grace_min: number }
export interface HrMe { role: string; employee_id: string | null; manage: boolean; today: string }
export interface HrData { me: HrMe; settings: HrSettings; shifts: Shift[]; employees: Employee[]; roster: RosterDay[]; attendance: Attendance[]; leaves: Leave[] }

const num = (v: unknown, d = 0) => (typeof v === "number" && isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && isFinite(Number(v)) ? Number(v) : d);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const oneOf = <T extends string>(v: unknown, list: readonly T[], d: T): T => ((list as readonly string[]).includes(v as string) ? (v as T) : d);

export function readHr(raw: any): HrData {
  const a = raw?.settings?.leave_allowance ?? {};
  return {
    me: { role: String(raw?.me?.role ?? ""), employee_id: raw?.me?.employee_id ?? null, manage: !!raw?.me?.manage, today: String(raw?.me?.today ?? "") },
    settings: { leave_allowance: { casual: num(a.casual, 12), sick: num(a.sick, 6), earned: num(a.earned, 15) }, late_grace_min: num(raw?.settings?.late_grace_min, 15) },
    shifts: (raw?.shifts ?? []).map((s: any): Shift => ({ id: s.id, name: String(s.name ?? ""), starts: String(s.starts ?? "").slice(0, 5), ends: String(s.ends ?? "").slice(0, 5), department: s.department ? oneOf(s.department, DEPARTMENTS, "other") : null })),
    employees: (raw?.employees ?? []).map((e: any): Employee => ({
      id: e.id, code: String(e.code ?? ""), name: String(e.name ?? ""), phone: str(e.phone), email: str(e.email), address: str(e.address), emergency_name: str(e.emergency_name), emergency_phone: str(e.emergency_phone),
      title: str(e.title), department: oneOf(e.department, DEPARTMENTS, "other"), employment: oneOf(e.employment, EMPLOYMENTS, "permanent"), joined_on: str(e.joined_on), left_on: str(e.left_on),
      status: oneOf(e.status, ["active", "notice", "left"] as const, "active"), user_id: e.user_id ?? null,
      docs: (Array.isArray(e.docs) ? e.docs : []).filter((d: any) => (DOC_KINDS as readonly string[]).includes(d?.kind)).map((d: any): EmpDoc => ({ kind: d.kind, on_file: !!d.on_file, expires_on: str(d.expires_on) })), notes: str(e.notes),
    })),
    roster: (raw?.roster ?? []).map((r: any): RosterDay => ({ employee_id: r.employee_id, day: String(r.day).slice(0, 10), shift_id: r.shift_id ?? null, off: !!r.off })),
    attendance: (raw?.attendance ?? []).map((a: any): Attendance => ({ employee_id: a.employee_id, day: String(a.day).slice(0, 10), status: oneOf(a.status, ["present", "half_day", "absent"] as const, "present"), clock_in: a.clock_in ?? null, clock_out: a.clock_out ?? null, source: a.source === "manager" ? "manager" : "self", note: str(a.note) })),
    leaves: (raw?.leaves ?? []).map((l: any): Leave => ({ id: l.id, employee_id: l.employee_id, kind: oneOf(l.kind, LEAVE_KINDS, "casual"), from_day: String(l.from_day).slice(0, 10), to_day: String(l.to_day).slice(0, 10), half: !!l.half, days: num(l.days), reason: str(l.reason), status: oneOf(l.status, ["pending", "approved", "rejected", "cancelled"] as const, "pending"), decision_note: str(l.decision_note), created_at: String(l.created_at ?? "") })),
  };
}

// ---- days ----
const ms = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
export const addDays = (d: string, n: number): string => new Date(ms(d) + n * 86400000).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string): number => Math.round((ms(b) - ms(a)) / 86400000);
export const eachDay = (from: string, to: string): string[] => { const out: string[] = []; for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) out.push(d); return out; };
/** The Monday of the week that holds this day. */
export const weekStart = (d: string): string => { const dow = new Date(ms(d)).getUTCDay(); return addDays(d, -((dow + 6) % 7)); };
export const monthRange = (d: string): { from: string; to: string } => { const y = +d.slice(0, 4), m = +d.slice(5, 7); const last = new Date(Date.UTC(y, m, 0)).getUTCDate(); return { from: `${d.slice(0, 7)}-01`, to: `${d.slice(0, 7)}-${String(last).padStart(2, "0")}` }; };
export const hm = (t: string): number => { const [h, m] = t.split(":"); return (+h) * 60 + (+m || 0); };

/** Length of a shift in minutes. A shift that ends before it starts runs through midnight. */
export const shiftMinutes = (s: { starts: string; ends: string }): number => { const a = hm(s.starts), b = hm(s.ends); return b > a ? b - a : b + 1440 - a; };

/** Leave days: every calendar day in the range except the person's rostered week-offs. A half day is 0.5. Matches the database. */
export function leaveDays(from: string, to: string, half: boolean, offDays: Set<string> = new Set()): number {
  if (to < from) return 0;
  if (half) return from === to ? 0.5 : 0;
  return eachDay(from, to).filter((d) => !offDays.has(d)).length;
}

export interface LeaveBalance { kind: LeaveKind; allowed: number | null; used: number; pending: number; left: number | null }
/** What a person has used this year, by type. Unpaid leave has no allowance. Leave that spans New Year counts in the year of each day. */
export function leaveBalances(settings: HrSettings, leaves: Leave[], employeeId: string, year: number): LeaveBalance[] {
  const y0 = `${year}-01-01`, y1 = `${year}-12-31`;
  return LEAVE_KINDS.map((kind) => {
    let used = 0, pending = 0;
    for (const l of leaves) {
      if (l.employee_id !== employeeId || l.kind !== kind || (l.status !== "approved" && l.status !== "pending")) continue;
      if (l.to_day < y0 || l.from_day > y1) continue;
      const total = l.half ? 1 : daysBetween(l.from_day, l.to_day) + 1;
      const inYear = l.half ? 1 : daysBetween(l.from_day < y0 ? y0 : l.from_day, l.to_day > y1 ? y1 : l.to_day) + 1;
      const d = l.days * (inYear / total);
      if (l.status === "approved") used += d; else pending += d;
    }
    const allowed = kind === "unpaid" ? null : settings.leave_allowance[kind];
    return { kind, allowed, used: round1(used), pending: round1(pending), left: allowed === null ? null : round1(allowed - used - pending) };
  });
}
const round1 = (n: number) => Math.round(n * 10) / 10;

// ---- one person, one day ----
export type DayState = "present" | "half" | "absent" | "leave" | "off" | "none";
export interface DayCell { day: string; state: DayState; shift: Shift | null; clockIn: string | null; clockOut: string | null; late: boolean; minutes: number; overtime: number; leave: Leave | null }

const istMinutes = (iso: string): number => { const d = new Date(new Date(iso).getTime() + 330 * 60000); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
export const clockLabel = (iso: string | null): string => { if (!iso) return ""; const m = istMinutes(iso); return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };

export function dayCell(day: string, today: string, shifts: Shift[], roster: RosterDay | undefined, att: Attendance | undefined, leaves: Leave[], graceMin: number): DayCell {
  const shift = roster?.shift_id ? shifts.find((s) => s.id === roster.shift_id) ?? null : null;
  const leave = leaves.find((l) => l.status === "approved" && l.from_day <= day && day <= l.to_day) ?? null;
  let state: DayState = "none"; let late = false, minutes = 0, overtime = 0;
  if (att) {
    state = att.status === "absent" ? "absent" : att.status === "half_day" ? "half" : "present";
    if (att.clock_in && att.clock_out) minutes = Math.max(0, Math.round((new Date(att.clock_out).getTime() - new Date(att.clock_in).getTime()) / 60000));
    if (shift && att.clock_in && state !== "absent") late = istMinutes(att.clock_in) > hm(shift.starts) + graceMin && istMinutes(att.clock_in) < hm(shift.starts) + 720;
    if (shift && minutes > 0) overtime = Math.max(0, minutes - shiftMinutes(shift));
  } else if (leave) state = "leave";
  else if (roster?.off) state = "off";
  else if (shift && day < today) state = "absent"; // rostered, nothing recorded, day is over
  return { day, state, shift, clockIn: att?.clock_in ?? null, clockOut: att?.clock_out ?? null, late, minutes, overtime, leave };
}

export interface SheetRow { employee: Employee; cells: DayCell[]; present: number; absent: number; leave: number; off: number; late: number; overtime: number; worked: number }
/** Attendance sheet for a date range. "present" counts a half day as 0.5. A rostered day with nothing recorded, once it is over, shows as absent. */
export function attendanceSheet(data: HrData, from: string, to: string): SheetRow[] {
  const days = eachDay(from, to);
  const rosterBy = new Map(data.roster.map((r) => [r.employee_id + "|" + r.day, r]));
  const attBy = new Map(data.attendance.map((a) => [a.employee_id + "|" + a.day, a]));
  return data.employees.filter((e) => e.status !== "left" || (e.left_on !== null && e.left_on >= from)).map((employee) => {
    const mine = data.leaves.filter((l) => l.employee_id === employee.id);
    const cells = days.map((d) => dayCell(d, data.me.today, data.shifts, rosterBy.get(employee.id + "|" + d), attBy.get(employee.id + "|" + d), mine, data.settings.late_grace_min));
    return {
      employee, cells,
      present: cells.reduce((n, c) => n + (c.state === "present" ? 1 : c.state === "half" ? 0.5 : 0), 0),
      absent: cells.filter((c) => c.state === "absent").length + cells.filter((c) => c.state === "half").length * 0.5,
      leave: cells.filter((c) => c.state === "leave").length, off: cells.filter((c) => c.state === "off").length,
      late: cells.filter((c) => c.late).length, overtime: cells.reduce((n, c) => n + c.overtime, 0), worked: cells.reduce((n, c) => n + c.minutes, 0),
    };
  });
}

export type ClockState = "not_in" | "in" | "done";
/** What the clock button should do for this person right now. */
export function clockState(att: Attendance | undefined, openFromYesterday?: Attendance): ClockState {
  if (openFromYesterday && openFromYesterday.clock_in && !openFromYesterday.clock_out) return "in";
  if (!att || !att.clock_in) return "not_in";
  return att.clock_out ? "done" : "in";
}

/** Rostered on a day they have approved leave: the manager should fix one of the two. */
export function rosterClashes(data: HrData, from: string, to: string): { employee: Employee; day: string }[] {
  const out: { employee: Employee; day: string }[] = [];
  for (const r of data.roster) {
    if (r.off || r.day < from || r.day > to) continue;
    const l = data.leaves.find((x) => x.employee_id === r.employee_id && x.status === "approved" && x.from_day <= r.day && r.day <= x.to_day);
    const employee = data.employees.find((e) => e.id === r.employee_id);
    if (l && employee) out.push({ employee, day: r.day });
  }
  return out;
}

/** How many people are rostered on each shift, per day, and who is on leave. For the roster footer. */
export function coverage(data: HrData, days: string[]): { day: string; working: number; off: number; onLeave: number }[] {
  return days.map((day) => {
    const rows = data.roster.filter((r) => r.day === day);
    const onLeave = data.employees.filter((e) => e.status !== "left" && data.leaves.some((l) => l.employee_id === e.id && l.status === "approved" && l.from_day <= day && day <= l.to_day)).length;
    return { day, working: rows.filter((r) => !r.off && !data.leaves.some((l) => l.employee_id === r.employee_id && l.status === "approved" && l.from_day <= day && day <= l.to_day)).length, off: rows.filter((r) => r.off).length, onLeave };
  });
}

export interface DocAlert { employee: Employee; doc: string; kind: "missing" | "expired" | "expiring"; on: string | null }
/** Papers that are missing, expired or about to expire. Documents that were never recorded as needed are not flagged beyond ID proof. */
export function docAlerts(employees: Employee[], today: string, withinDays = 30): DocAlert[] {
  const out: DocAlert[] = [];
  for (const e of employees) {
    if (e.status === "left") continue;
    const have = new Map(e.docs.map((d) => [d.kind, d]));
    if (!have.get("id_proof")?.on_file) out.push({ employee: e, doc: DOC_LABEL.id_proof, kind: "missing", on: null });
    for (const d of e.docs) {
      if (!d.on_file || !d.expires_on) continue;
      if (d.expires_on < today) out.push({ employee: e, doc: DOC_LABEL[d.kind], kind: "expired", on: d.expires_on });
      else if (daysBetween(today, d.expires_on) <= withinDays) out.push({ employee: e, doc: DOC_LABEL[d.kind], kind: "expiring", on: d.expires_on });
    }
  }
  return out.sort((a, b) => (a.kind === b.kind ? a.employee.name.localeCompare(b.employee.name) : a.kind === "expired" ? -1 : b.kind === "expired" ? 1 : a.kind === "expiring" ? -1 : 1));
}

/** Plain facts for the top of the People page. */
export function peopleSummary(data: HrData, day: string) {
  const active = data.employees.filter((e) => e.status !== "left");
  const att = new Map(data.attendance.filter((a) => a.day === day).map((a) => [a.employee_id, a]));
  const onLeave = active.filter((e) => data.leaves.some((l) => l.employee_id === e.id && l.status === "approved" && l.from_day <= day && day <= l.to_day));
  return {
    headcount: active.length,
    clockedIn: active.filter((e) => { const a = att.get(e.id); return !!a && a.status !== "absent" && !!a.clock_in && !a.clock_out; }).length,
    onLeave: onLeave.length,
    pendingLeave: data.leaves.filter((l) => l.status === "pending").length,
    notYetIn: active.filter((e) => { const r = data.roster.find((x) => x.employee_id === e.id && x.day === day); return !!r && !r.off && !att.get(e.id) && !onLeave.includes(e); }),
  };
}

export const blankEmployee = (): NewEmployee => ({ name: "", department: "front_desk", employment: "permanent", docs: [] });
export const toDocs = (docs: EmpDoc[]): EmpDoc[] => DOC_KINDS.map((k) => docs.find((d) => d.kind === k) ?? { kind: k, on_file: false, expires_on: null });

const STATE_CODE: Record<DayState, string> = { present: "P", half: "H", absent: "A", leave: "L", off: "O", none: "" };
/** The attendance sheet as a CSV: one row per person, a letter per day (P present, H half day, A absent, L leave, O week-off), then totals. */
export function attendanceCsv(rows: SheetRow[], from: string, to: string): string {
  const days = eachDay(from, to);
  const head = ["Code", "Name", "Department", ...days.map((d) => d.slice(8)), "Present", "Absent", "Leave", "Week-offs", "Late", "Overtime hours"];
  const lines = rows.map((r) => [r.employee.code, r.employee.name, DEPT_LABEL[r.employee.department], ...r.cells.map((c) => STATE_CODE[c.state] + (c.late ? "*" : "")), r.present, r.absent, r.leave, r.off, r.late, Math.round((r.overtime / 60) * 10) / 10]);
  const esc = (v: string | number) => { const t = String(v); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  return "\uFEFF" + [head, ...lines].map((l) => l.map(esc).join(",")).join("\r\n") + "\r\n";
}
export const stateCode = (s: DayState) => STATE_CODE[s];
