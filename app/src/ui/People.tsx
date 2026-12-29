// People and HR, part 1: employees, roster, attendance, leave, shifts and settings, plus "My work" for any signed-in person.
import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { StaffMember } from "../domain/types.ts";
import { todayIn } from "../domain/availability.ts";
import {
  DEPARTMENTS, DEPT_LABEL, DOC_KINDS, DOC_LABEL, EMPLOYMENTS, EMPLOYMENT_LABEL, LEAVE_KINDS, LEAVE_LABEL, addDays, attendanceCsv, attendanceSheet, blankEmployee, clockLabel, clockState, coverage, dayCell, docAlerts, eachDay,
  leaveBalances, leaveDays, monthRange, peopleSummary, rosterClashes, stateCode, toDocs, weekStart, type Attendance, type AttStatus, type Department, type Employee, type HrData, type Leave, type LeaveKind, type NewEmployee, type Shift,
} from "../domain/hr.ts";
import { Modal, fmtDay, useAction, useIsOffline, useToast } from "./kit.tsx";
import { ActionButton, HoldButton, Loading } from "./fx.tsx";
import { downloadText } from "./download.ts";
import { monthLabel, slipHtml, type MySlip } from "../domain/payroll.ts";

const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const dowOf = (d: string) => DOW[(new Date(d + "T00:00:00Z").getUTCDay() + 6) % 7];

function useHr(api: DataApi, from: string, to: string) {
  const [data, setData] = useState<HrData | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(async () => { try { setData(await api.getHr(from, to)); setErr(""); } catch (e) { setErr((e as Error).message || "Could not load people."); } }, [api, from, to]);
  useEffect(() => { void load(); }, [load]);
  return { data, err, load };
}
const Banner = ({ err, offline }: { err: string; offline: boolean }) => <>{offline && <div className="banner">This page needs the internet.</div>}{err && <div className="banner bad" role="alert">{err}</div>}</>;
const leaveChip = (s: Leave["status"]) => <span className="chip" style={{ background: s === "approved" ? "#DDF3E8" : s === "pending" ? "#FFF1CF" : s === "rejected" ? "#FBE1E0" : "#EEF1F6", color: s === "approved" ? "#0A5C3D" : s === "pending" ? "#7A5200" : s === "rejected" ? "#7A1712" : "#4A5875" }}>{s === "approved" ? "Approved" : s === "pending" ? "Waiting" : s === "rejected" ? "Declined" : "Cancelled"}</span>;
const range = (l: Leave) => (l.from_day === l.to_day ? fmtDay(l.from_day) : `${fmtDay(l.from_day)} to ${fmtDay(l.to_day)}`) + (l.half ? " (half day)" : "");
const nameOf = (d: HrData, id: string) => d.employees.find((e) => e.id === id)?.name ?? "";

// ---------------------------------------------------------------- Employees
export function PeoplePage({ api }: { api: DataApi }) {
  const offline = useIsOffline();
  const today = todayIn();
  const { data, err, load } = useHr(api, today, today);
  const [q, setQ] = useState(""); const [dept, setDept] = useState(""); const [showLeft, setShowLeft] = useState(false);
  const [edit, setEdit] = useState<{ id: string | null; draft: NewEmployee; status: Employee["status"] } | null>(null);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  useEffect(() => { api.listStaff().then(setStaff).catch(() => {}); }, [api]);
  if (!data) return <><Banner err={err} offline={offline} />{!err && <Loading />}</>;
  const sum = peopleSummary(data, today);
  const alerts = docAlerts(data.employees, today);
  const shown = data.employees.filter((e) => (showLeft || e.status !== "left") && (!dept || e.department === dept) && (!q || (e.name + " " + (e.title ?? "") + " " + e.code).toLowerCase().includes(q.toLowerCase())));
  const toDraft = (e: Employee): NewEmployee => ({ id: e.id, name: e.name, phone: e.phone ?? "", email: e.email ?? "", address: e.address ?? "", emergency_name: e.emergency_name ?? "", emergency_phone: e.emergency_phone ?? "", title: e.title ?? "", department: e.department, employment: e.employment, joined_on: e.joined_on ?? "", user_id: e.user_id, docs: toDocs(e.docs), notes: e.notes ?? "" });
  return <>
    <div className="top"><div><h1>People</h1><p className="mute">Everyone who works at the hotel, with their papers, roster, attendance and leave.</p></div>
      <button className="btn" disabled={offline} onClick={() => setEdit({ id: null, draft: { ...blankEmployee(), docs: toDocs([]) }, status: "active" })}>Add an employee</button></div>
    <Banner err={err} offline={offline} />
    <div className="kpis">
      <div><span className="sm mute">On the team</span><b>{sum.headcount}</b></div>
      <div><span className="sm mute">Clocked in now</span><b>{sum.clockedIn}</b></div>
      <div><span className="sm mute">On leave today</span><b>{sum.onLeave}</b></div>
      <div><span className="sm mute">Leave waiting for you</span><b>{sum.pendingLeave}</b></div>
    </div>
    {sum.notYetIn.length > 0 && <div className="banner">Rostered today and not in yet: {sum.notYetIn.map((e) => e.name).join(", ")}.</div>}
    {alerts.length > 0 && <div className="card" style={{ marginBottom: 14 }}>
      <b>Papers to look at</b>
      <ul className="sm" style={{ margin: "6px 0 0", paddingLeft: 18 }}>
        {alerts.slice(0, 8).map((a, i) => <li key={i}><b>{a.employee.name}</b>: {a.kind === "missing" ? `${a.doc} is not on file` : a.kind === "expired" ? `${a.doc} ran out on ${fmtDay(a.on!)}` : `${a.doc} runs out on ${fmtDay(a.on!)}`}</li>)}
        {alerts.length > 8 && <li className="mute">and {alerts.length - 8} more</li>}
      </ul></div>}
    <div className="card">
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
        <input aria-label="Search people" placeholder="Search by name, job or code" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 280 }} />
        <select aria-label="Department" value={dept} onChange={(e) => setDept(e.target.value)} style={{ maxWidth: 200 }}><option value="">All departments</option>{DEPARTMENTS.map((d) => <option key={d} value={d}>{DEPT_LABEL[d]}</option>)}</select>
        <label className="sm" style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" style={{ width: "auto" }} checked={showLeft} onChange={(e) => setShowLeft(e.target.checked)} />Show people who have left</label>
      </div>
      {shown.length === 0 ? <p className="mute">{data.employees.length === 0 ? "No one added yet. Press Add an employee." : "No one matches."}</p> :
        <div className="mx hr-tbl"><table><thead><tr><th>Code</th><th>Name</th><th>Department</th><th>Type</th><th>Joined</th><th>Status</th><th></th></tr></thead><tbody>
          {shown.map((e) => { const n = alerts.filter((a) => a.employee.id === e.id).length; return (
            <tr key={e.id}>
              <td className="mute">{e.code}</td>
              <td><b>{e.name}</b>{e.title && <div className="sm mute">{e.title}</div>}</td>
              <td>{DEPT_LABEL[e.department]}</td><td>{EMPLOYMENT_LABEL[e.employment]}</td><td>{e.joined_on ? fmtDay(e.joined_on) : ""}</td>
              <td><span className="chip" style={{ background: e.status === "active" ? "#DDF3E8" : e.status === "notice" ? "#FFF1CF" : "#EEF1F6", color: e.status === "active" ? "#0A5C3D" : e.status === "notice" ? "#7A5200" : "#4A5875" }}>{e.status === "active" ? "Working" : e.status === "notice" ? "On notice" : "Left"}</span>{n > 0 && e.status !== "left" && <span className="chip" style={{ background: "#FBE1E0", color: "#7A1712", marginLeft: 6 }}>{n} paper{n > 1 ? "s" : ""}</span>}</td>
              <td style={{ textAlign: "right" }}><button className="btn sm sec" onClick={() => setEdit({ id: e.id, draft: toDraft(e), status: e.status })}>Open</button></td>
            </tr>); })}
        </tbody></table></div>}
    </div>
    {edit && <EmployeeModal api={api} staff={staff} all={data.employees} edit={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); void load(); }} />}
  </>;
}

function EmployeeModal({ api, staff, all, edit, onClose, onSaved }: { api: DataApi; staff: StaffMember[]; all: Employee[]; edit: { id: string | null; draft: NewEmployee; status: Employee["status"] }; onClose: () => void; onSaved: () => void }) {
  const [d, setD] = useState<NewEmployee>(edit.draft);
  const { busy, error, run } = useAction(); const toast = useToast();
  const up = (p: Partial<NewEmployee>) => setD({ ...d, ...p });
  const docs = toDocs(d.docs ?? []);
  const setDoc = (k: (typeof DOC_KINDS)[number], p: Partial<{ on_file: boolean; expires_on: string | null }>) => up({ docs: docs.map((x) => (x.kind === k ? { ...x, ...p } : x)) });
  const taken = new Set(all.filter((e) => e.id !== edit.id && e.user_id).map((e) => e.user_id));
  const save = () => run(async () => { await api.saveEmployee(d); toast(edit.id ? "Saved" : "Added"); onSaved(); });
  const status = (s: Employee["status"]) => run(async () => { await api.setEmployeeStatus(edit.id!, s); toast("Updated"); onSaved(); });
  return (
    <Modal title={edit.id ? d.name || "Employee" : "Add an employee"} onClose={onClose}>
      <div className="field"><label className="f" htmlFor="em-name">Name</label><input id="em-name" value={d.name} onChange={(e) => up({ name: e.target.value })} /></div>
      <div className="row">
        <div className="field"><label className="f" htmlFor="em-title">Job title</label><input id="em-title" value={d.title ?? ""} onChange={(e) => up({ title: e.target.value })} placeholder="Receptionist" /></div>
        <div className="field"><label className="f" htmlFor="em-dept">Department</label><select id="em-dept" value={d.department} onChange={(e) => up({ department: e.target.value as Department })}>{DEPARTMENTS.map((x) => <option key={x} value={x}>{DEPT_LABEL[x]}</option>)}</select></div>
      </div>
      <div className="row">
        <div className="field"><label className="f" htmlFor="em-type">Kind of job</label><select id="em-type" value={d.employment} onChange={(e) => up({ employment: e.target.value as NewEmployee["employment"] })}>{EMPLOYMENTS.map((x) => <option key={x} value={x}>{EMPLOYMENT_LABEL[x]}</option>)}</select></div>
        <div className="field"><label className="f" htmlFor="em-join">Joined on</label><input id="em-join" type="date" value={d.joined_on ?? ""} onChange={(e) => up({ joined_on: e.target.value })} /></div>
      </div>
      <div className="row">
        <div className="field"><label className="f" htmlFor="em-phone">Phone</label><input id="em-phone" inputMode="tel" value={d.phone ?? ""} onChange={(e) => up({ phone: e.target.value })} /></div>
        <div className="field"><label className="f" htmlFor="em-email">Email (optional)</label><input id="em-email" type="email" value={d.email ?? ""} onChange={(e) => up({ email: e.target.value })} /></div>
      </div>
      <div className="field"><label className="f" htmlFor="em-addr">Address (optional)</label><input id="em-addr" value={d.address ?? ""} onChange={(e) => up({ address: e.target.value })} /></div>
      <div className="row">
        <div className="field"><label className="f" htmlFor="em-en">Emergency contact</label><input id="em-en" value={d.emergency_name ?? ""} onChange={(e) => up({ emergency_name: e.target.value })} placeholder="Name" /></div>
        <div className="field"><label className="f" htmlFor="em-ep">Their phone</label><input id="em-ep" inputMode="tel" value={d.emergency_phone ?? ""} onChange={(e) => up({ emergency_phone: e.target.value })} /></div>
      </div>
      <div className="field"><label className="f" htmlFor="em-login">Their HMS login (so they can clock in and ask for leave)</label>
        <select id="em-login" value={d.user_id ?? ""} onChange={(e) => up({ user_id: e.target.value || null })}><option value="">Not linked</option>{staff.filter((s) => s.active).map((s) => <option key={s.user_id} value={s.user_id} disabled={taken.has(s.user_id)}>{s.name}{s.email ? ` (${s.email})` : ""}{taken.has(s.user_id) ? " (already linked)" : ""}</option>)}</select></div>
      <b className="sm">Papers on file</b>
      <p className="sm mute" style={{ margin: "2px 0 6px" }}>Tick what you hold. Add a date where it runs out, and you will be told before it does. Keep the papers themselves safe, they are not stored here.</p>
      {docs.map((x) => <div key={x.kind} style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 6, flexWrap: "wrap" }}>
        <label style={{ display: "flex", gap: 8, alignItems: "center", minWidth: 250 }}><input type="checkbox" style={{ width: "auto" }} checked={x.on_file} onChange={(e) => setDoc(x.kind, { on_file: e.target.checked })} />{DOC_LABEL[x.kind]}</label>
        {x.on_file && <><span className="sm mute">runs out</span><input aria-label={DOC_LABEL[x.kind] + " runs out on"} type="date" style={{ maxWidth: 170 }} value={x.expires_on ?? ""} onChange={(e) => setDoc(x.kind, { expires_on: e.target.value || null })} /></>}
      </div>)}
      <div className="field" style={{ marginTop: 8 }}><label className="f" htmlFor="em-notes">Notes (only managers see these)</label><input id="em-notes" value={d.notes ?? ""} onChange={(e) => up({ notes: e.target.value })} /></div>
      {error && <div className="err" role="alert">{error}</div>}
      <div style={{ display: "flex", gap: 10, justifyContent: "space-between", flexWrap: "wrap", marginTop: 8 }}>
        <div style={{ display: "flex", gap: 8 }}>
          {edit.id && edit.status === "active" && <button className="btn sm sec" disabled={busy} onClick={() => status("notice")}>Put on notice</button>}
          {edit.id && edit.status !== "left" && <HoldButton className="btn sm red" onConfirm={() => status("left")} title="Hold to confirm">Mark as left</HoldButton>}
          {edit.id && edit.status !== "active" && <button className="btn sm sec" disabled={busy} onClick={() => status("active")}>Back to working</button>}
        </div>
        <div style={{ display: "flex", gap: 10 }}><button className="btn sec" onClick={onClose}>Cancel</button><ActionButton busy={busy} onClick={save}>Save</ActionButton></div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- Roster
export function RosterPage({ api }: { api: DataApi }) {
  const offline = useIsOffline(); const toast = useToast(); const { busy, error, run } = useAction();
  const today = todayIn();
  const [ws, setWs] = useState(weekStart(today));
  const { data, err, load } = useHr(api, addDays(ws, -7), addDays(ws, 6));
  if (!data) return <><Banner err={err} offline={offline} />{!err && <Loading />}</>;
  const days = eachDay(ws, addDays(ws, 6));
  const people = data.employees.filter((e) => e.status !== "left");
  const cell = (e: Employee, d: string) => data.roster.find((r) => r.employee_id === e.id && r.day === d);
  const val = (e: Employee, d: string) => { const r = cell(e, d); return r ? (r.off ? "off" : r.shift_id ?? "") : ""; };
  const set = (e: Employee, d: string, v: string) => run(async () => { await api.setRoster([{ employee_id: e.id, day: d, shift_id: v === "off" || !v ? null : v, off: v === "off" }]); await load(); });
  const copyLast = () => run(async () => {
    const cells = people.flatMap((e) => days.map((d) => ({ e, d, prev: data.roster.find((r) => r.employee_id === e.id && r.day === addDays(d, -7)) }))).filter((x) => x.prev && !cell(x.e, x.d)).map((x) => ({ employee_id: x.e.id, day: x.d, shift_id: x.prev!.shift_id, off: x.prev!.off }));
    if (!cells.length) { toast("Nothing to copy: last week is empty, or this week is already filled"); return; }
    await api.setRoster(cells); toast(`Copied ${cells.length} days`); await load();
  });
  const clashes = rosterClashes(data, ws, addDays(ws, 6));
  const cov = coverage(data, days);
  const byDept = DEPARTMENTS.map((dp) => ({ dp, list: people.filter((e) => e.department === dp) })).filter((g) => g.list.length);
  const onLeave = (e: Employee, d: string) => data.leaves.some((l) => l.employee_id === e.id && l.status === "approved" && l.from_day <= d && d <= l.to_day);
  return <>
    <div className="top"><div><h1>Roster</h1><p className="mute">Who works which shift, and who has the day off. Pick from the list in each box and it saves straight away.</p></div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button className="btn sm sec" aria-label="Previous week" onClick={() => setWs(addDays(ws, -7))}>‹</button>
        <button className="btn sm sec" onClick={() => setWs(weekStart(today))}>This week</button>
        <button className="btn sm sec" aria-label="Next week" onClick={() => setWs(addDays(ws, 7))}>›</button>
        <button className="btn sm" disabled={busy || offline} onClick={copyLast}>Copy last week into empty days</button>
      </div></div>
    <Banner err={err || error} offline={offline} />
    {data.shifts.length === 0 && <div className="banner">No shifts yet. Add them under Shifts and settings, then plan the week here.</div>}
    {clashes.length > 0 && <div className="banner bad">{clashes.slice(0, 5).map((c) => `${c.employee.name} is rostered on ${fmtDay(c.day)} but has approved leave`).join(". ")}.{clashes.length > 5 ? ` And ${clashes.length - 5} more.` : ""}</div>}
    <div className="mx hrgrid"><table><thead><tr><th>{fmtDay(ws)} to {fmtDay(addDays(ws, 6))}</th>{days.map((d) => <th key={d} className={d === today ? "hr-today" : ""}>{dowOf(d)}<div className="sm mute">{fmtDay(d)}</div></th>)}</tr></thead><tbody>
      {byDept.map((g) => <React.Fragment key={g.dp}>
        <tr className="hr-dept"><td colSpan={8}>{DEPT_LABEL[g.dp]}</td></tr>
        {g.list.map((e) => <tr key={e.id}><td><b>{e.name}</b><div className="sm mute">{e.title}</div></td>
          {days.map((d) => { const v = val(e, d); const lv = onLeave(e, d); return <td key={d} className={"hr-c " + (v === "off" ? "off" : v ? "on" : "") + (lv ? " lv" : "")}>
            <select aria-label={`${e.name}, ${dowOf(d)} ${fmtDay(d)}`} value={v} disabled={busy || offline} onChange={(ev) => set(e, d, ev.target.value)}>
              <option value="">–</option>{data.shifts.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}<option value="off">Week-off</option>
            </select>{lv && <div className="sm hr-lv">On leave</div>}</td>; })}</tr>)}
      </React.Fragment>)}
      {people.length > 0 && <tr className="hr-foot"><td>Working that day</td>{cov.map((c) => <td key={c.day}><b>{c.working}</b>{c.onLeave > 0 && <div className="sm mute">{c.onLeave} on leave</div>}</td>)}</tr>}
    </tbody></table></div>
    {people.length === 0 && <p className="mute">Add employees first (People).</p>}
  </>;
}

// ---------------------------------------------------------------- Attendance
export function AttendancePage({ api }: { api: DataApi }) {
  const offline = useIsOffline(); const toast = useToast();
  const today = todayIn();
  const [month, setMonth] = useState(today.slice(0, 7) + "-01");
  const { from, to } = monthRange(month);
  const { data, err, load } = useHr(api, from, to);
  const [mark, setMark] = useState<{ e: Employee; day: string } | null>(null);
  const sheet = useMemo(() => (data ? attendanceSheet(data, from, to) : []), [data, from, to]);
  const gridRef = React.useRef<HTMLDivElement>(null);
  useEffect(() => { const g = gridRef.current, t = g?.querySelector<HTMLElement>("th.hr-today"); if (g && t) g.scrollLeft = Math.max(0, t.offsetLeft - g.clientWidth + 260); }, [data, month]);
  if (!data) return <><Banner err={err} offline={offline} />{!err && <Loading />}</>;
  const days = eachDay(from, to);
  const shiftMonth = (n: number) => { const d = new Date(month + "T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + n); setMonth(d.toISOString().slice(0, 7) + "-01"); };
  const label = new Date(month + "T00:00:00Z").toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
  return <>
    <div className="top"><div><h1>Attendance</h1><p className="mute">Who came, when, and for how long. Staff clock in from My work. Press a day to fix or add it yourself.</p></div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <button className="btn sm sec" aria-label="Previous month" onClick={() => shiftMonth(-1)}>‹</button><b style={{ minWidth: 130, textAlign: "center" }}>{label}</b><button className="btn sm sec" aria-label="Next month" onClick={() => shiftMonth(1)}>›</button>
        <button className="btn sm sec" disabled={sheet.length === 0} onClick={() => downloadText(`attendance-${month.slice(0, 7)}.csv`, attendanceCsv(sheet, from, to))}>Download CSV</button>
      </div></div>
    <Banner err={err} offline={offline} />
    <p className="sm mute">P present, H half day, A absent, L on leave, O week-off. A star means late. A rostered day with nothing recorded shows as A once the day is over.</p>
    <div className="mx hrgrid" ref={gridRef}><table><thead><tr><th>Name</th>{days.map((d) => <th key={d} className={"hr-d" + (d === today ? " hr-today" : "")}>{d.slice(8)}<div className="sm mute">{dowOf(d).slice(0, 1)}</div></th>)}<th>Pres.</th><th>Abs.</th><th>Leave</th><th>Late</th><th>OT h</th></tr></thead><tbody>
      {sheet.map((r) => <tr key={r.employee.id}><td><b>{r.employee.name}</b><div className="sm mute">{DEPT_LABEL[r.employee.department]}</div></td>
        {r.cells.map((c) => <td key={c.day} className={"hr-d hr-s-" + c.state + (c.day === today ? " hr-today" : "")}>
          {c.day <= today ? <button className="hr-cellbtn" aria-label={`${r.employee.name}, ${fmtDay(c.day)}: ${c.state === "none" ? "nothing recorded" : c.state}`} title={c.clockIn ? `${clockLabel(c.clockIn)}${c.clockOut ? " to " + clockLabel(c.clockOut) : ""}` : ""} onClick={() => setMark({ e: r.employee, day: c.day })}>{stateCode(c.state)}{c.late ? "*" : ""}</button> : <span className="hr-cellbtn" style={{ cursor: "default" }}>{stateCode(c.state)}</span>}
        </td>)}
        <td><b>{r.present}</b></td><td>{r.absent || ""}</td><td>{r.leave || ""}</td><td>{r.late || ""}</td><td>{r.overtime ? Math.round((r.overtime / 60) * 10) / 10 : ""}</td></tr>)}
    </tbody></table></div>
    {sheet.length === 0 && <p className="mute">No one to show yet.</p>}
    {mark && <MarkModal api={api} data={data} e={mark.e} day={mark.day} onClose={() => setMark(null)} onSaved={() => { setMark(null); toast("Saved"); void load(); }} />}
  </>;
}

function MarkModal({ api, data, e, day, onClose, onSaved }: { api: DataApi; data: HrData; e: Employee; day: string; onClose: () => void; onSaved: () => void }) {
  const att = data.attendance.find((a) => a.employee_id === e.id && a.day === day);
  const [status, setStatus] = useState<AttStatus | "clear">(att?.status ?? "present");
  const [tin, setTin] = useState(clockLabel(att?.clock_in ?? null)); const [tout, setTout] = useState(clockLabel(att?.clock_out ?? null)); const [note, setNote] = useState(att?.note ?? "");
  const { busy, error, run } = useAction();
  const cell = dayCell(day, data.me.today, data.shifts, data.roster.find((r) => r.employee_id === e.id && r.day === day), att, data.leaves.filter((l) => l.employee_id === e.id), data.settings.late_grace_min);
  return (
    <Modal title={`${e.name}, ${fmtDay(day)}`} onClose={onClose}>
      {cell.shift && <p className="sm mute">Rostered: {cell.shift.name}, {cell.shift.starts} to {cell.shift.ends}.</p>}
      {cell.leave && <p className="sm">Approved {LEAVE_LABEL[cell.leave.kind].toLowerCase()} on this day.</p>}
      <div className="field"><label className="f" htmlFor="mk-s">What happened</label><select id="mk-s" value={status} onChange={(ev) => setStatus(ev.target.value as AttStatus | "clear")}>
        <option value="present">Present</option><option value="half_day">Half day</option><option value="absent">Absent</option><option value="clear">Nothing recorded (remove)</option></select></div>
      {(status === "present" || status === "half_day") && <div className="row">
        <div className="field"><label className="f" htmlFor="mk-in">In (time)</label><input id="mk-in" type="time" value={tin} onChange={(ev) => setTin(ev.target.value)} /></div>
        <div className="field"><label className="f" htmlFor="mk-out">Out (time)</label><input id="mk-out" type="time" value={tout} onChange={(ev) => setTout(ev.target.value)} /></div>
      </div>}
      {status !== "clear" && <div className="field"><label className="f" htmlFor="mk-n">Note (optional)</label><input id="mk-n" value={note} onChange={(ev) => setNote(ev.target.value)} /></div>}
      {error && <div className="err" role="alert">{error}</div>}
      <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}><button className="btn sec" onClick={onClose}>Cancel</button>
        <ActionButton busy={busy} onClick={() => run(async () => { await api.markAttendance(e.id, day, status, tin || undefined, tout || undefined, note || undefined); onSaved(); })}>Save</ActionButton></div>
    </Modal>
  );
}

// ---------------------------------------------------------------- Leave
export function LeavePage({ api }: { api: DataApi }) {
  const offline = useIsOffline(); const toast = useToast(); const { busy, error, run } = useAction();
  const today = todayIn(); const year = +today.slice(0, 4);
  const { data, err, load } = useHr(api, `${year}-01-01`, `${year}-12-31`);
  const [add, setAdd] = useState(false); const [note, setNote] = useState("");
  if (!data) return <><Banner err={err} offline={offline} />{!err && <Loading />}</>;
  const pending = data.leaves.filter((l) => l.status === "pending");
  const rest = data.leaves.filter((l) => l.status !== "pending").slice(0, 40);
  const decide = (l: Leave, ok: boolean) => run(async () => { await api.decideLeave(l.id, ok, note); setNote(""); toast(ok ? "Approved" : "Declined"); await load(); });
  const cancel = (l: Leave) => run(async () => { await api.cancelLeave(l.id); toast("Cancelled"); await load(); });
  const people = data.employees.filter((e) => e.status !== "left");
  const clash = (l: Leave) => { const c = coverage({ ...data, leaves: [...data.leaves.filter((x) => x.status === "approved"), l] }, eachDay(l.from_day, l.to_day).slice(0, 14)); return c.some((x) => x.onLeave >= 3); };
  return <>
    <div className="top"><div><h1>Leave</h1><p className="mute">Requests, balances and who is away. Week-offs are not counted as leave days.</p></div><button className="btn" disabled={offline} onClick={() => setAdd(true)}>Enter leave for someone</button></div>
    <Banner err={err || error} offline={offline} />
    <div className="card" style={{ marginBottom: 14 }}>
      <b>Waiting for a decision{pending.length ? ` (${pending.length})` : ""}</b>
      {pending.length === 0 ? <p className="mute" style={{ margin: "6px 0 0" }}>No requests waiting.</p> : <>
        <div className="field" style={{ margin: "8px 0" }}><label className="f" htmlFor="lv-note">Note to the person (optional, sent with your decision)</label><input id="lv-note" value={note} onChange={(e) => setNote(e.target.value)} /></div>
        {pending.map((l) => <div key={l.id} className="hr-row bt">
          <div><b>{nameOf(data, l.employee_id)}</b> · {LEAVE_LABEL[l.kind]} · {range(l)} · {l.days} day{l.days === 1 ? "" : "s"}{l.reason && <div className="sm mute">{l.reason}</div>}{clash(l) && <div className="sm" style={{ color: "#7A5200" }}>Three or more people are already away on some of these days.</div>}</div>
          <div style={{ display: "flex", gap: 8 }}><button className="btn sm" disabled={busy || offline} onClick={() => decide(l, true)}>Approve</button><button className="btn sm sec" disabled={busy || offline} onClick={() => decide(l, false)}>Decline</button></div>
        </div>)}</>}
    </div>
    <div className="card" style={{ marginBottom: 14 }}>
      <b>Balances for {year}</b><p className="sm mute" style={{ margin: "2px 0 8px" }}>Days left out of the yearly allowance, counting leave that is approved or still waiting. You can change the allowance under Shifts and settings.</p>
      <div className="mx hr-tbl"><table><thead><tr><th>Name</th>{LEAVE_KINDS.map((k) => <th key={k}>{LEAVE_LABEL[k]}</th>)}</tr></thead><tbody>
        {people.map((e) => <tr key={e.id}><td><b>{e.name}</b></td>{leaveBalances(data.settings, data.leaves, e.id, year).map((b) => <td key={b.kind}>{b.allowed === null ? (b.used ? `${b.used} taken` : "") : <span style={{ color: b.left! < 0 ? "#B3261E" : undefined }}>{b.left} left <span className="sm mute">of {b.allowed}</span></span>}</td>)}</tr>)}
      </tbody></table></div>
    </div>
    <div className="card"><b>Recent and upcoming</b>
      {rest.length === 0 ? <p className="mute" style={{ margin: "6px 0 0" }}>Nothing yet.</p> : rest.map((l) => <div key={l.id} className="hr-row bt">
        <div><b>{nameOf(data, l.employee_id)}</b> · {LEAVE_LABEL[l.kind]} · {range(l)} · {l.days} day{l.days === 1 ? "" : "s"} {leaveChip(l.status)}{l.decision_note && <div className="sm mute">{l.decision_note}</div>}</div>
        {l.status === "approved" && l.from_day > today && <button className="btn sm sec" disabled={busy || offline} onClick={() => cancel(l)}>Cancel</button>}
      </div>)}
    </div>
    {add && <LeaveForm api={api} people={people} onClose={() => setAdd(false)} onSaved={() => { setAdd(false); toast("Added. It is waiting for approval."); void load(); }} />}
  </>;
}

function LeaveForm({ api, people, selfId, rosterOff, onClose, onSaved }: { api: DataApi; people?: Employee[]; selfId?: string; rosterOff?: Set<string>; onClose: () => void; onSaved: () => void }) {
  const today = todayIn();
  const [emp, setEmp] = useState(selfId ?? people?.[0]?.id ?? ""); const [kind, setKind] = useState<LeaveKind>("casual"); const [from, setFrom] = useState(today); const [to, setTo] = useState(today); const [half, setHalf] = useState(false); const [reason, setReason] = useState("");
  const { busy, error, run } = useAction();
  const days = leaveDays(from, half ? from : to, half, rosterOff ?? new Set());
  return (
    <Modal title={selfId ? "Ask for leave" : "Enter leave for someone"} onClose={onClose}>
      {!selfId && <div className="field"><label className="f" htmlFor="lf-e">Who</label><select id="lf-e" value={emp} onChange={(e) => setEmp(e.target.value)}>{people!.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>}
      <div className="field"><label className="f" htmlFor="lf-k">Kind of leave</label><select id="lf-k" value={kind} onChange={(e) => setKind(e.target.value as LeaveKind)}>{LEAVE_KINDS.map((k) => <option key={k} value={k}>{LEAVE_LABEL[k]}</option>)}</select></div>
      <div className="row">
        <div className="field"><label className="f" htmlFor="lf-f">From</label><input id="lf-f" type="date" value={from} onChange={(e) => { setFrom(e.target.value); if (to < e.target.value) setTo(e.target.value); }} /></div>
        <div className="field"><label className="f" htmlFor="lf-t">To</label><input id="lf-t" type="date" value={half ? from : to} min={from} disabled={half} onChange={(e) => setTo(e.target.value)} /></div>
      </div>
      <label style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8 }}><input type="checkbox" style={{ width: "auto" }} checked={half} onChange={(e) => setHalf(e.target.checked)} />Half day</label>
      <div className="field"><label className="f" htmlFor="lf-r">Reason (optional)</label><input id="lf-r" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      <p className="sm mute">{days > 0 ? `${days} day${days === 1 ? "" : "s"} of leave.` : "Pick the dates."}</p>
      {error && <div className="err" role="alert">{error}</div>}
      <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}><button className="btn sec" onClick={onClose}>Cancel</button>
        <ActionButton busy={busy} onClick={() => run(async () => { await api.requestLeave({ employee_id: selfId ? null : emp, kind, from, to: half ? from : to, half, reason }); onSaved(); })}>{selfId ? "Send request" : "Add"}</ActionButton></div>
    </Modal>
  );
}

// ---------------------------------------------------------------- Shifts and settings
export function HrSettingsPage({ api }: { api: DataApi }) {
  const offline = useIsOffline(); const toast = useToast(); const { busy, error, run } = useAction();
  const today = todayIn();
  const { data, err, load } = useHr(api, today, today);
  const [edit, setEdit] = useState<{ id?: string; name: string; starts: string; ends: string; department: string } | null>(null);
  const [allow, setAllow] = useState<{ casual: string; sick: string; earned: string; grace: string } | null>(null);
  useEffect(() => { if (data && !allow) setAllow({ casual: String(data.settings.leave_allowance.casual), sick: String(data.settings.leave_allowance.sick), earned: String(data.settings.leave_allowance.earned), grace: String(data.settings.late_grace_min) }); }, [data, allow]);
  if (!data || !allow) return <><Banner err={err} offline={offline} />{!err && <Loading />}</>;
  const saveShift = () => run(async () => { await api.saveShift({ id: edit!.id, name: edit!.name, starts: edit!.starts, ends: edit!.ends, department: edit!.department || null }); setEdit(null); toast("Shift saved"); await load(); });
  const saveSet = () => run(async () => { await api.saveHrSettings({ leave_allowance: { casual: +allow.casual || 0, sick: +allow.sick || 0, earned: +allow.earned || 0 }, late_grace_min: +allow.grace || 0 }); toast("Saved"); await load(); });
  return <>
    <div className="top"><div><h1>Shifts and settings</h1><p className="mute">Your shift timings, yearly leave and the grace time before someone counts as late.</p></div></div>
    <Banner err={err || error} offline={offline} />
    <div className="card" style={{ marginBottom: 14 }}>
      <div className="hr-row"><b>Shifts</b><button className="btn sm" disabled={offline} onClick={() => setEdit({ name: "", starts: "09:00", ends: "17:00", department: "" })}>Add a shift</button></div>
      {data.shifts.length === 0 && <p className="mute">No shifts yet. Add the ones your hotel runs, like Morning, Evening and Night.</p>}
      {data.shifts.map((s: Shift) => <div key={s.id} className="hr-row bt">
        <div><b>{s.name}</b> · {s.starts} to {s.ends}{s.ends <= s.starts ? " (next morning)" : ""}{s.department && <span className="sm mute"> · {DEPT_LABEL[s.department]}</span>}</div>
        <div style={{ display: "flex", gap: 8 }}><button className="btn sm sec" onClick={() => setEdit({ id: s.id, name: s.name, starts: s.starts, ends: s.ends, department: s.department ?? "" })}>Edit</button>
          <HoldButton className="btn sm red" disabled={offline} onConfirm={() => run(async () => { await api.deleteShift(s.id); toast("Deleted, and removed from the roster"); await load(); })} title="Hold to delete">Delete</HoldButton></div>
      </div>)}
    </div>
    <div className="card">
      <b>Leave and lateness</b>
      <div className="row" style={{ marginTop: 8 }}>
        {(["casual", "sick", "earned"] as const).map((k) => <div className="field" key={k}><label className="f" htmlFor={"hs-" + k}>{LEAVE_LABEL[k]} days a year</label><input id={"hs-" + k} inputMode="numeric" value={allow[k]} onChange={(e) => setAllow({ ...allow, [k]: e.target.value })} /></div>)}
        <div className="field"><label className="f" htmlFor="hs-g">Late after (minutes past shift start)</label><input id="hs-g" inputMode="numeric" value={allow.grace} onChange={(e) => setAllow({ ...allow, grace: e.target.value })} /></div>
      </div>
      <ActionButton busy={busy} disabled={offline} onClick={saveSet}>Save</ActionButton>
    </div>
    {edit && <Modal title={edit.id ? "Edit shift" : "Add a shift"} onClose={() => setEdit(null)}>
      <div className="field"><label className="f" htmlFor="sh-n">Name</label><input id="sh-n" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="Morning" /></div>
      <div className="row"><div className="field"><label className="f" htmlFor="sh-s">Starts</label><input id="sh-s" type="time" value={edit.starts} onChange={(e) => setEdit({ ...edit, starts: e.target.value })} /></div>
        <div className="field"><label className="f" htmlFor="sh-e">Ends</label><input id="sh-e" type="time" value={edit.ends} onChange={(e) => setEdit({ ...edit, ends: e.target.value })} /></div></div>
      <div className="field"><label className="f" htmlFor="sh-d">Only for a department (optional)</label><select id="sh-d" value={edit.department} onChange={(e) => setEdit({ ...edit, department: e.target.value })}><option value="">Anyone</option>{DEPARTMENTS.map((d) => <option key={d} value={d}>{DEPT_LABEL[d]}</option>)}</select></div>
      {error && <div className="err" role="alert">{error}</div>}
      <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}><button className="btn sec" onClick={() => setEdit(null)}>Cancel</button><ActionButton busy={busy} onClick={saveShift}>Save</ActionButton></div>
    </Modal>}
  </>;
}

// ---------------------------------------------------------------- My work
export function MyWorkPage({ api, hotelName = "" }: { api: DataApi; hotelName?: string }) {
  const offline = useIsOffline(); const toast = useToast(); const { busy, error, run } = useAction();
  const today = todayIn(); const ws = weekStart(today);
  const { data, err, load } = useHr(api, addDays(today, -7) < ws ? addDays(today, -7) : ws, addDays(ws, 6));
  const [ask, setAsk] = useState(false);
  const [slips, setSlips] = useState<MySlip[]>([]);
  useEffect(() => { api.getMyPayslips().then(setSlips).catch(() => {}); }, [api]);
  if (!data) return <><Banner err={err} offline={offline} />{!err && <Loading />}</>;
  const me = data.employees.find((e) => e.id === data.me.employee_id);
  if (!me) return <><div className="top"><div><h1>My work</h1></div></div><div className="banner">Your login is not linked to an employee record yet. Ask the owner or a manager to link it under People.</div></>;
  const mine = <T extends { employee_id: string }>(x: T[]) => x.filter((r) => r.employee_id === me.id);
  const att = mine(data.attendance), ros = mine(data.roster), lv = data.leaves.filter((l) => l.employee_id === me.id);
  const todayAtt = att.find((a) => a.day === today), open = att.find((a) => a.day < today && a.clock_in && !a.clock_out && Date.now() - Date.parse(a.clock_in) < 20 * 3600000);
  const cs = clockState(todayAtt, open);
  const clockIn = open?.clock_in ?? todayAtt?.clock_in ?? null;
  const todayShift = data.shifts.find((s) => s.id === ros.find((r) => r.day === today)?.shift_id);
  const week = eachDay(ws, addDays(ws, 6));
  const off = new Set(ros.filter((r) => r.off).map((r) => r.day));
  const bal = leaveBalances(data.settings, data.leaves, me.id, +today.slice(0, 4));
  const clock = (a: "in" | "out") => run(async () => { await api.hrClock(a); toast(a === "in" ? "Clocked in" : "Clocked out"); await load(); });
  return <>
    <div className="top"><div><h1>My work</h1><p className="mute">{me.name}{me.title ? `, ${me.title}` : ""}</p></div></div>
    <Banner err={err || error} offline={offline} />
    <div className="card" style={{ marginBottom: 14, textAlign: "center", padding: 24 }}>
      <div className="sm mute">Today, {fmtDay(today)}</div>
      <div style={{ fontSize: 18, margin: "6px 0 14px" }}>{todayShift ? <>You are on <b>{todayShift.name}</b>, {todayShift.starts} to {todayShift.ends}</> : off.has(today) ? "Your week-off" : "No shift on the roster for you today"}</div>
      {cs === "not_in" && <ActionButton className="btn" busy={busy} disabled={offline} onClick={() => clock("in")}>Clock in</ActionButton>}
      {cs === "in" && <><p style={{ margin: "0 0 10px" }}>You clocked in at <b>{clockLabel(clockIn)}</b>.</p><ActionButton className="btn red" busy={busy} disabled={offline} onClick={() => clock("out")}>Clock out</ActionButton></>}
      {cs === "done" && <p style={{ margin: 0 }}>Done for today: {clockLabel(todayAtt!.clock_in)} to {clockLabel(todayAtt!.clock_out)}.</p>}
    </div>
    <div className="card" style={{ marginBottom: 14 }}><b>This week</b>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(110px,1fr))", gap: 8, marginTop: 8 }}>
        {week.map((d) => { const r = ros.find((x) => x.day === d); const s = data.shifts.find((x) => x.id === r?.shift_id); const l = lv.find((x) => x.status === "approved" && x.from_day <= d && d <= x.to_day);
          return <div key={d} style={{ border: "1.5px solid var(--line)", borderRadius: 10, padding: "8px 10px", background: d === today ? "rgba(29,95,209,.10)" : undefined }}><div className="sm mute">{dowOf(d)} {fmtDay(d)}</div><b>{l ? "Leave" : r?.off ? "Week-off" : s ? s.name : "–"}</b>{s && !l && <div className="sm">{s.starts} to {s.ends}</div>}</div>; })}
      </div></div>
    <div className="card" style={{ marginBottom: 14 }}>
      <div className="hr-row"><b>My leave</b><button className="btn sm" disabled={offline} onClick={() => setAsk(true)}>Ask for leave</button></div>
      <div style={{ display: "flex", gap: 18, flexWrap: "wrap", margin: "4px 0 8px" }}>{bal.filter((b) => b.allowed !== null).map((b) => <div key={b.kind}><div className="sm mute">{LEAVE_LABEL[b.kind]}</div><b>{b.left}</b> <span className="sm mute">left of {b.allowed}</span></div>)}</div>
      {lv.length === 0 ? <p className="mute" style={{ margin: 0 }}>No leave asked for this year.</p> : lv.map((l) => <div key={l.id} className="hr-row bt">
        <div>{LEAVE_LABEL[l.kind]} · {range(l)} · {l.days} day{l.days === 1 ? "" : "s"} {leaveChip(l.status)}{l.decision_note && <div className="sm mute">{l.decision_note}</div>}</div>
        {l.status === "pending" && <button className="btn sm sec" disabled={busy || offline} onClick={() => run(async () => { await api.cancelLeave(l.id); toast("Cancelled"); await load(); })}>Cancel</button>}
      </div>)}
    </div>
    {slips.length > 0 && <div className="card" style={{ marginBottom: 14 }}><b>My pay slips</b>
      {slips.map((m) => <div key={m.month} className="hr-row bt"><span>{monthLabel(m.month)} · <b>₹{Math.round(m.net).toLocaleString("en-IN")}</b>{m.status === "paid" && <span className="sm mute"> · paid</span>}</span>
        <button className="btn sm sec" onClick={() => { const w = window.open("", "_blank"); if (w) { w.document.write(slipHtml(m.data, hotelName)); w.document.close(); } }}>Open</button></div>)}</div>}
    <div className="card"><b>My last days</b>
      {eachDay(addDays(today, -6), today).reverse().map((d) => { const c = dayCell(d, today, data.shifts, ros.find((r) => r.day === d), att.find((a) => a.day === d), lv, data.settings.late_grace_min); return <div key={d} className="hr-row bt"><span>{dowOf(d)} {fmtDay(d)}</span>
        <span>{c.state === "present" || c.state === "half" ? `${c.state === "half" ? "Half day · " : ""}${clockLabel(c.clockIn)}${c.clockOut ? " to " + clockLabel(c.clockOut) : " (in)"}${c.late ? " · late" : ""}` : c.state === "absent" ? "Absent" : c.state === "leave" ? "On leave" : c.state === "off" ? "Week-off" : ""}</span></div>; })}
    </div>
    {ask && <LeaveForm api={api} selfId={me.id} rosterOff={off} onClose={() => setAsk(false)} onSaved={() => { setAsk(false); toast("Sent to your manager"); void load(); }} />}
  </>;
}
