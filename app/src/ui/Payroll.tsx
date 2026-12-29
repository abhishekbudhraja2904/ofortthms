// People and HR, part 2: payroll (owner only), reviews, hiring and letters.
import React, { useCallback, useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import { todayIn } from "../domain/availability.ts";
import { DEPARTMENTS, DEPT_LABEL, monthRange, type HrData } from "../domain/hr.ts";
import { DEFAULT_PAY_SETTINGS, bankCsv, blankProfile, computeRun, monthLabel, monthlyGross, prevMonth, registerCsv, slipHtml, statutoryCsv, type Adjustment, type PayData, type PayProfile, type PaySettings, type Slip } from "../domain/payroll.ts";
import { CRITERIA, CRITERION_LABEL, STAGES, STAGE_LABEL, funnel, openingFilled, reviewAverage, reviewTrend, unreviewed, type Candidate, type Hiring, type Opening, type Review, type Stage } from "../domain/hiring.ts";
import { LETTER_LABEL, letterAvailable, letterHtml, type LetterKind } from "../domain/letters.ts";
import { Modal, fmtDay, useAction, useIsOffline, useToast } from "./kit.tsx";
import { ActionButton, HoldButton, Loading } from "./fx.tsx";
import { downloadText } from "./download.ts";

const rs = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
const Banner = ({ err, offline }: { err: string; offline: boolean }) => <>{offline && <div className="banner">This page needs the internet.</div>}{err && <div className="banner bad" role="alert">{err}</div>}</>;
const startOfMonth = (d: string) => d.slice(0, 7) + "-01";
const shiftMonth = (m: string, n: number) => { const d = new Date(m + "T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); };
const openWindow = (html: string) => { const w = window.open("", "_blank"); if (w) { w.document.write(html); w.document.close(); } };
const MonthBar = ({ month, setMonth, max }: { month: string; setMonth: (m: string) => void; max?: string }) => <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 12 }}>
  <button className="btn sm sec" aria-label="Earlier month" onClick={() => setMonth(shiftMonth(month, -1))}>‹</button><b style={{ minWidth: 130, textAlign: "center" }}>{monthLabel(month)}</b>
  <button className="btn sm sec" aria-label="Later month" disabled={!!max && shiftMonth(month, 1) > max} onClick={() => setMonth(shiftMonth(month, 1))}>›</button></div>;

function usePay(api: DataApi, month: string) {
  const [pay, setPay] = useState<PayData | null>(null); const [hr, setHr] = useState<HrData | null>(null); const [err, setErr] = useState("");
  const load = useCallback(async () => { try { const r = monthRange(month); const [p, h] = await Promise.all([api.getPayroll(month), api.getHr(r.from, r.to)]); setPay(p); setHr(h); setErr(""); } catch (e) { setErr((e as Error).message || "Could not load payroll."); } }, [api, month]);
  useEffect(() => { void load(); }, [load]);
  return { pay, hr, err, load };
}

// ---------------------------------------------------------------- Payroll run
export function PayrollPage({ api, hotelName }: { api: DataApi; hotelName: string }) {
  const offline = useIsOffline(); const toast = useToast(); const { busy, error, run } = useAction();
  const today = todayIn();
  const [month, setMonth] = useState(prevMonth(startOfMonth(today)) );
  const { pay, hr, err, load } = usePay(api, month);
  const [adj, setAdj] = useState<Record<string, Adjustment[]>>({});
  const [adjFor, setAdjFor] = useState<string | null>(null); const [adjForm, setAdjForm] = useState({ label: "", amount: "", kind: "add" as "add" | "cut" });
  const [advOpen, setAdvOpen] = useState(false); const [advForm, setAdvForm] = useState({ employee: "", amount: "", monthly: "", note: "" });
  const [payDate, setPayDate] = useState(today);
  useEffect(() => { setAdj({}); }, [month]);
  if (!pay || !hr) return <><Banner err={err} offline={offline} />{!err && <Loading />}</>;
  const final = pay.run;
  const preview = computeRun(hr, pay.profiles, pay.settings, month, pay.advances, adj, today);
  const slips: Slip[] = final ? pay.slips : preview.slips;
  const totals = final ? final.totals : { gross: preview.gross, deductions: preview.deductions, net: preview.net, people: preview.slips.length };
  const nameOf = (id: string) => hr.employees.find((e) => e.id === id)?.name ?? "";
  const openAdv = pay.advances.filter((a) => !a.closed);
  const addAdj = () => { const n = +adjForm.amount; if (!adjFor || !(n > 0)) return; setAdj({ ...adj, [adjFor]: [...(adj[adjFor] ?? []), { label: adjForm.label.trim() || (adjForm.kind === "add" ? "Bonus" : "Deduction"), amount: adjForm.kind === "add" ? n : -n }] }); setAdjFor(null); setAdjForm({ label: "", amount: "", kind: "add" }); };
  return <>
    <div className="top"><div><h1>Payroll</h1><p className="mute">Salary for the month, worked out from attendance and leave. Only the owner sees this page.</p></div></div>
    <Banner err={err || error} offline={offline} />
    <MonthBar month={month} setMonth={setMonth} max={startOfMonth(today)} />
    {final && <div className="banner">{final.status === "paid" ? `Finalised and paid on ${fmtDay(final.paid_on!)}.` : "Finalised. Staff can now see their pay slips. Mark it paid once the salaries go out."}</div>}
    {!final && preview.warnings.map((w, i) => <div key={i} className="banner">{w}</div>)}
    {!final && preview.skipped.length > 0 && <div className="banner">No pay set for: {preview.skipped.map((e) => e.name).join(", ")}. Set it under Pay details, or they are left out of this month.</div>}
    <div className="kpis"><div><span className="sm mute">People</span><b>{totals.people}</b></div><div><span className="sm mute">Gross</span><b>{rs(totals.gross)}</b></div><div><span className="sm mute">Deductions</span><b>{rs(totals.deductions)}</b></div><div><span className="sm mute">To pay out</span><b>{rs(totals.net)}</b></div></div>
    <div className="card" style={{ marginBottom: 14 }}>
      {slips.length === 0 ? <p className="mute">Nothing to pay for this month yet. Set each person's pay under Pay details.</p> :
        <div className="mx hr-tbl"><table><thead><tr><th>Name</th><th>Paid days</th><th>Gross</th><th>Deductions</th><th>Net pay</th><th></th></tr></thead><tbody>
          {slips.map((s) => <tr key={s.employee_id}><td><b>{s.name}</b><div className="sm mute">{s.department}{s.warnings.length > 0 && <span title={s.warnings.join(" ")}> · ⚠ see note</span>}</div></td>
            <td>{s.pay_type === "daily" ? `${s.days_present} worked` : `${s.days_payable - s.lop_days} of ${s.days_in_month}`}{s.lop_days > 0 && <div className="sm mute">{s.lop_days} lost-pay</div>}</td>
            <td>{rs(s.gross)}</td><td>{rs(s.deductions)}</td><td><b>{rs(s.net)}</b></td>
            <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>{!final && <button className="btn sm sec" onClick={() => setAdjFor(s.employee_id)}>Add bonus or cut</button>} <button className="btn sm sec" onClick={() => openWindow(slipHtml(s, hotelName))}>Pay slip</button></td></tr>)}
        </tbody></table></div>}
      {slips.filter((x) => x.warnings.length > 0).map((x) => <p key={x.employee_id} className="sm mute" style={{ margin: "8px 0 0" }}>⚠ <b>{x.name}</b>: {x.warnings.join(" ")}</p>)}
      {slips.length > 0 && <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
        <button className="btn sm sec" onClick={() => downloadText(`bank-transfer-${month.slice(0, 7)}.csv`, bankCsv(slips, month))}>Bank transfer file</button>
        <button className="btn sm sec" onClick={() => downloadText(`payroll-register-${month.slice(0, 7)}.csv`, registerCsv(slips, month))}>Payroll register</button>
        <button className="btn sm sec" onClick={() => downloadText(`pf-esi-${month.slice(0, 7)}.csv`, statutoryCsv(slips, month))}>PF and ESI summary</button>
      </div>}
    </div>
    {!final && slips.length > 0 && <div className="card" style={{ marginBottom: 14 }}>
      <b>Finalise {monthLabel(month)}</b><p className="sm mute" style={{ margin: "4px 0 10px" }}>This saves the pay slips, makes them visible to staff and deducts advance recoveries. You can reopen it until it is marked paid.</p>
      <ActionButton busy={busy} disabled={offline} onClick={() => run(async () => { await api.finalizePayrun(month, slips); toast("Payroll finalised"); await load(); })}>Finalise payroll</ActionButton></div>}
    {final?.status === "final" && <div className="card" style={{ marginBottom: 14 }}>
      <div style={{ display: "flex", gap: 10, alignItems: "end", flexWrap: "wrap" }}>
        <div className="field" style={{ margin: 0 }}><label className="f" htmlFor="pd">Paid on</label><input id="pd" type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} /></div>
        <ActionButton busy={busy} disabled={offline || !payDate} onClick={() => run(async () => { await api.markPayrunPaid(month, payDate); toast("Marked as paid"); await load(); })}>Mark as paid</ActionButton>
        <HoldButton className="btn sec" disabled={offline} onConfirm={() => run(async () => { await api.reopenPayrun(month); toast("Reopened"); await load(); })} title="Hold to reopen">Reopen</HoldButton></div></div>}
    <div className="card">
      <div className="hr-row"><b>Advances to staff</b><button className="btn sm" disabled={offline} onClick={() => setAdvOpen(true)}>Give an advance</button></div>
      {openAdv.length === 0 ? <p className="mute" style={{ margin: 0 }}>No advance is being recovered.</p> : openAdv.map((a) => <div key={a.id} className="hr-row bt"><div><b>{nameOf(a.employee_id)}</b> · {rs(a.amount)} given {fmtDay(a.given_on)}{a.note ? ` (${a.note})` : ""}<div className="sm mute">{rs(a.recovered)} recovered, {rs(a.amount - a.recovered)} left, {rs(a.monthly)} a month</div></div>
        <HoldButton className="btn sm red" disabled={offline} onConfirm={() => run(async () => { await api.closeAdvance(a.id); toast("Closed"); await load(); })} title="Hold to write off">Write off</HoldButton></div>)}
    </div>
    {adjFor && <Modal title={`Bonus or deduction for ${nameOf(adjFor)}`} onClose={() => setAdjFor(null)}>
      <div className="field"><label className="f" htmlFor="aj-k">Type</label><select id="aj-k" value={adjForm.kind} onChange={(e) => setAdjForm({ ...adjForm, kind: e.target.value as "add" | "cut" })}><option value="add">Bonus or extra pay</option><option value="cut">Deduction</option></select></div>
      <div className="field"><label className="f" htmlFor="aj-l">What for</label><input id="aj-l" value={adjForm.label} onChange={(e) => setAdjForm({ ...adjForm, label: e.target.value })} placeholder="Festival bonus" /></div>
      <div className="field"><label className="f" htmlFor="aj-a">Amount</label><input id="aj-a" inputMode="numeric" value={adjForm.amount} onChange={(e) => setAdjForm({ ...adjForm, amount: e.target.value })} /></div>
      {(adj[adjFor] ?? []).length > 0 && <p className="sm mute">Already added: {(adj[adjFor] ?? []).map((a) => `${a.label} ${a.amount > 0 ? "+" : "-"}${rs(Math.abs(a.amount))}`).join(", ")} <button className="btn sm sec" onClick={() => setAdj({ ...adj, [adjFor]: [] })}>Clear</button></p>}
      <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}><button className="btn sec" onClick={() => setAdjFor(null)}>Cancel</button><button className="btn" onClick={addAdj}>Add</button></div></Modal>}
    {advOpen && <Modal title="Give an advance" onClose={() => setAdvOpen(false)}>
      <div className="field"><label className="f" htmlFor="ad-e">Employee</label><select id="ad-e" value={advForm.employee} onChange={(e) => setAdvForm({ ...advForm, employee: e.target.value })}><option value="">Choose</option>{hr.employees.filter((e) => e.status !== "left").map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></div>
      <div className="row"><div className="field"><label className="f" htmlFor="ad-a">Amount</label><input id="ad-a" inputMode="numeric" value={advForm.amount} onChange={(e) => setAdvForm({ ...advForm, amount: e.target.value })} /></div>
        <div className="field"><label className="f" htmlFor="ad-m">Recover each month</label><input id="ad-m" inputMode="numeric" value={advForm.monthly} onChange={(e) => setAdvForm({ ...advForm, monthly: e.target.value })} /></div></div>
      <div className="field"><label className="f" htmlFor="ad-n">Note (optional)</label><input id="ad-n" value={advForm.note} onChange={(e) => setAdvForm({ ...advForm, note: e.target.value })} /></div>
      {error && <div className="err" role="alert">{error}</div>}
      <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}><button className="btn sec" onClick={() => setAdvOpen(false)}>Cancel</button>
        <ActionButton busy={busy} disabled={!advForm.employee} onClick={() => run(async () => { await api.addAdvance(advForm.employee, +advForm.amount, +advForm.monthly || +advForm.amount, advForm.note); setAdvOpen(false); setAdvForm({ employee: "", amount: "", monthly: "", note: "" }); toast("Advance recorded"); await load(); })}>Save</ActionButton></div></Modal>}
  </>;
}

// ---------------------------------------------------------------- Pay details and rates
export function PayDetailsPage({ api }: { api: DataApi }) {
  const offline = useIsOffline(); const toast = useToast(); const { busy, error, run } = useAction();
  const { pay, hr, err, load } = usePay(api, startOfMonth(todayIn()));
  const [edit, setEdit] = useState<{ emp: string; p: Record<string, string>; flags: Pick<PayProfile, "pf" | "esi" | "pt" | "ot_eligible" | "pay_type"> } | null>(null);
  const [set, setSet] = useState<Record<string, string> | null>(null);
  useEffect(() => { if (pay && !set) setSet(Object.fromEntries(Object.entries(pay.settings).map(([k, v]) => [k, String(v)]))); }, [pay, set]);
  if (!pay || !hr || !set) return <><Banner err={err} offline={offline} />{!err && <Loading />}</>;
  const open = (id: string) => { const p = pay.profiles.find((x) => x.employee_id === id) ?? blankProfile(id); setEdit({ emp: id, p: { basic: String(p.basic || ""), hra: String(p.hra || ""), other: String(p.other || ""), holder: p.bank_holder ?? "", account: p.bank_account ?? "", ifsc: p.bank_ifsc ?? "" }, flags: { pf: p.pf, esi: p.esi, pt: p.pt, ot_eligible: p.ot_eligible, pay_type: p.pay_type } }); };
  const saveProfile = () => run(async () => { const e = edit!; await api.savePayProfile(e.emp, { employee_id: e.emp, ...e.flags, basic: +e.p.basic || 0, hra: +e.p.hra || 0, other: +e.p.other || 0, bank_holder: e.p.holder || null, bank_account: e.p.account || null, bank_ifsc: e.p.ifsc || null }); setEdit(null); toast("Saved"); await load(); });
  const saveSettings = () => run(async () => { const s = { ...DEFAULT_PAY_SETTINGS } as Record<string, unknown>; for (const k of Object.keys(DEFAULT_PAY_SETTINGS)) s[k] = k === "weekoff_paid" ? set[k] === "true" : +set[k] || 0; await api.savePaySettings(s as unknown as PaySettings); toast("Saved"); await load(); });
  const F = (k: string, label: string, hint?: string) => <div className="field" key={k}><label className="f" htmlFor={"ps-" + k}>{label}</label><input id={"ps-" + k} inputMode="decimal" value={set[k]} onChange={(e) => setSet({ ...set, [k]: e.target.value })} />{hint && <span className="sm mute">{hint}</span>}</div>;
  return <>
    <div className="top"><div><h1>Pay details</h1><p className="mute">Each person's salary, bank account and which deductions apply, and the payroll rates.</p></div></div>
    <Banner err={err || error} offline={offline} />
    <div className="card" style={{ marginBottom: 14 }}>
      <div className="mx hr-tbl"><table><thead><tr><th>Name</th><th>Type</th><th>Pay</th><th>Deductions</th><th>Bank</th><th></th></tr></thead><tbody>
        {hr.employees.filter((e) => e.status !== "left").map((e) => { const p = pay.profiles.find((x) => x.employee_id === e.id); return <tr key={e.id}><td><b>{e.name}</b><div className="sm mute">{e.title ?? DEPT_LABEL[e.department]}</div></td>
          <td>{p ? (p.pay_type === "daily" ? "Daily wage" : "Monthly") : <span className="mute">Not set</span>}</td><td>{p ? (p.pay_type === "daily" ? `${rs(p.basic)} a day` : rs(monthlyGross(p)) + " a month") : ""}</td>
          <td className="sm">{p ? [p.pf && "PF", p.esi && "ESI", p.pt && "Prof. tax", p.ot_eligible && "Overtime"].filter(Boolean).join(", ") || "None" : ""}</td><td className="sm">{p?.bank_account ? "On file" : "Missing"}</td>
          <td style={{ textAlign: "right" }}><button className="btn sm sec" onClick={() => open(e.id)}>{p ? "Edit" : "Set pay"}</button></td></tr>; })}
      </tbody></table></div></div>
    <div className="card">
      <b>Payroll rates</b><p className="sm mute" style={{ margin: "4px 0 8px" }}>Rates change with the law. The provident fund wage limit was reported as ₹15,000 by some sources and ₹25,000 by others in 2026, so check this with your accountant before the first run.</p>
      <div className="row">{F("pf_ceiling", "PF wage limit (₹ a month)")}{F("pf_rate", "PF rate, employee (%)")}{F("esi_ceiling", "ESI pay limit (₹ a month)")}{F("esi_emp_rate", "ESI, employee (%)")}{F("esi_er_rate", "ESI, hotel (%)")}</div>
      <div className="row">{F("esi_low_wage_daily", "No employee ESI at or below (₹ a day)")}{F("pt_amount", "Professional tax (₹ a month)", "0 if your state has none")}{F("pt_min_gross", "Professional tax starts at gross (₹)")}{F("ot_multiplier", "Overtime pay (times normal rate)")}{F("day_hours", "Hours in a working day")}</div>
      <div className="field"><label className="f" htmlFor="ps-wo">Daily-wage staff are paid for week-offs</label><select id="ps-wo" value={set.weekoff_paid} onChange={(e) => setSet({ ...set, weekoff_paid: e.target.value })}><option value="true">Yes</option><option value="false">No</option></select></div>
      <ActionButton busy={busy} disabled={offline} onClick={saveSettings}>Save rates</ActionButton></div>
    {edit && <Modal title={`Pay for ${hr.employees.find((e) => e.id === edit.emp)?.name}`} onClose={() => setEdit(null)}>
      <div className="field"><label className="f" htmlFor="pp-t">Paid</label><select id="pp-t" value={edit.flags.pay_type} onChange={(e) => setEdit({ ...edit, flags: { ...edit.flags, pay_type: e.target.value as "monthly" | "daily" } })}><option value="monthly">Monthly salary</option><option value="daily">Daily wage</option></select></div>
      <div className="row"><div className="field"><label className="f" htmlFor="pp-b">{edit.flags.pay_type === "daily" ? "Daily rate" : "Basic"}</label><input id="pp-b" inputMode="numeric" value={edit.p.basic} onChange={(e) => setEdit({ ...edit, p: { ...edit.p, basic: e.target.value } })} /></div>
        {edit.flags.pay_type === "monthly" && <><div className="field"><label className="f" htmlFor="pp-h">HRA</label><input id="pp-h" inputMode="numeric" value={edit.p.hra} onChange={(e) => setEdit({ ...edit, p: { ...edit.p, hra: e.target.value } })} /></div>
          <div className="field"><label className="f" htmlFor="pp-o">Other allowances</label><input id="pp-o" inputMode="numeric" value={edit.p.other} onChange={(e) => setEdit({ ...edit, p: { ...edit.p, other: e.target.value } })} /></div></>}</div>
      <div style={{ display: "flex", gap: 14, flexWrap: "wrap", margin: "4px 0 10px" }}>{([["pf", "Provident fund"], ["esi", "ESI"], ["pt", "Professional tax"], ["ot_eligible", "Paid overtime"]] as const).map(([k, l]) => <label key={k} className="sm" style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" style={{ width: "auto" }} checked={edit.flags[k]} onChange={(e) => setEdit({ ...edit, flags: { ...edit.flags, [k]: e.target.checked } })} />{l}</label>)}</div>
      <div className="field"><label className="f" htmlFor="pp-bh">Account holder</label><input id="pp-bh" value={edit.p.holder} onChange={(e) => setEdit({ ...edit, p: { ...edit.p, holder: e.target.value } })} /></div>
      <div className="row"><div className="field"><label className="f" htmlFor="pp-ba">Account number</label><input id="pp-ba" inputMode="numeric" value={edit.p.account} onChange={(e) => setEdit({ ...edit, p: { ...edit.p, account: e.target.value } })} /></div>
        <div className="field"><label className="f" htmlFor="pp-bi">IFSC</label><input id="pp-bi" value={edit.p.ifsc} onChange={(e) => setEdit({ ...edit, p: { ...edit.p, ifsc: e.target.value } })} /></div></div>
      {error && <div className="err" role="alert">{error}</div>}
      <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}><button className="btn sec" onClick={() => setEdit(null)}>Cancel</button><ActionButton busy={busy} onClick={saveProfile}>Save</ActionButton></div></Modal>}
  </>;
}

// ---------------------------------------------------------------- Performance
export function ReviewsPage({ api }: { api: DataApi }) {
  const offline = useIsOffline(); const toast = useToast(); const { busy, error, run } = useAction();
  const today = todayIn(); const [month, setMonth] = useState(startOfMonth(today));
  const [hr, setHr] = useState<HrData | null>(null); const [revs, setRevs] = useState<Review[]>([]); const [err, setErr] = useState("");
  const [edit, setEdit] = useState<{ emp: string; ratings: Record<string, number>; note: string } | null>(null);
  const load = useCallback(async () => { try { const [h, r] = await Promise.all([api.getHr(today, today), api.getReviews(month)]); setHr(h); setRevs(r); setErr(""); } catch (e) { setErr((e as Error).message || "Could not load reviews."); } }, [api, month, today]);
  useEffect(() => { void load(); }, [load]);
  if (!hr) return <><Banner err={err} offline={offline} />{!err && <Loading />}</>;
  const people = hr.employees.filter((e) => e.status !== "left");
  const left = unreviewed(hr.employees, revs, month).length;
  const open = (id: string) => { const r = revs.find((x) => x.employee_id === id && x.month === month); setEdit({ emp: id, ratings: Object.fromEntries(CRITERIA.map((c) => [c, r?.ratings[c] ?? 0])), note: r?.note ?? "" }); };
  return <>
    <div className="top"><div><h1>Performance</h1><p className="mute">A short monthly rating for each person, one to five on four things.</p></div></div>
    <Banner err={err || error} offline={offline} />
    <MonthBar month={month} setMonth={setMonth} max={startOfMonth(today)} />
    {left > 0 && <div className="banner">{left} {left === 1 ? "person has" : "people have"} no review for {monthLabel(month)} yet.</div>}
    <div className="card"><div className="mx hr-tbl"><table><thead><tr><th>Name</th>{CRITERIA.map((c) => <th key={c}>{CRITERION_LABEL[c]}</th>)}<th>Average</th><th>Last 6 months</th><th></th></tr></thead><tbody>
      {people.map((e) => { const r = revs.find((x) => x.employee_id === e.id && x.month === month); const tr = reviewTrend(revs, e.id); return <tr key={e.id}><td><b>{e.name}</b><div className="sm mute">{e.title ?? DEPT_LABEL[e.department]}</div></td>
        {CRITERIA.map((c) => <td key={c}>{r?.ratings[c] ?? ""}</td>)}<td><b>{r ? reviewAverage(r) ?? "" : ""}</b></td><td className="sm">{tr.length > 1 ? tr.map((t) => t.avg).join(" → ") : ""}</td>
        <td style={{ textAlign: "right" }}><button className="btn sm sec" disabled={offline} onClick={() => open(e.id)}>{r ? "Edit" : "Review"}</button></td></tr>; })}
    </tbody></table></div></div>
    {edit && <Modal title={`${hr.employees.find((e) => e.id === edit.emp)?.name}, ${monthLabel(month)}`} onClose={() => setEdit(null)}>
      {CRITERIA.map((c) => <div key={c} className="hr-row"><span>{CRITERION_LABEL[c]}</span><span style={{ display: "flex", gap: 4 }}>{[1, 2, 3, 4, 5].map((n) => <button key={n} aria-label={`${CRITERION_LABEL[c]} ${n}`} aria-pressed={edit.ratings[c] === n} className={"btn sm " + (edit.ratings[c] === n ? "" : "sec")} onClick={() => setEdit({ ...edit, ratings: { ...edit.ratings, [c]: n } })}>{n}</button>)}</span></div>)}
      <div className="field"><label className="f" htmlFor="rv-n">Note (optional)</label><textarea id="rv-n" rows={3} value={edit.note} onChange={(e) => setEdit({ ...edit, note: e.target.value })} /></div>
      {error && <div className="err" role="alert">{error}</div>}
      <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}><button className="btn sec" onClick={() => setEdit(null)}>Cancel</button>
        <ActionButton busy={busy} disabled={CRITERIA.some((c) => !edit.ratings[c])} onClick={() => run(async () => { await api.saveReview(edit.emp, month, edit.ratings, edit.note); setEdit(null); toast("Review saved"); await load(); })}>Save</ActionButton></div></Modal>}
  </>;
}

// ---------------------------------------------------------------- Hiring
export function HiringPage({ api }: { api: DataApi }) {
  const offline = useIsOffline(); const toast = useToast(); const { busy, error, run } = useAction();
  const [h, setH] = useState<Hiring | null>(null); const [err, setErr] = useState("");
  const [op, setOp] = useState<{ id?: string; title: string; department: string; positions: string; status: "open" | "closed"; notes: string } | null>(null);
  const [cd, setCd] = useState<{ id?: string; opening_id: string; name: string; phone: string; source: string; interview_on: string; expected_pay: string; notes: string; stage: Stage } | null>(null);
  const load = useCallback(async () => { try { setH(await api.getHiring()); setErr(""); } catch (e) { setErr((e as Error).message || "Could not load hiring."); } }, [api]);
  useEffect(() => { void load(); }, [load]);
  if (!h) return <><Banner err={err} offline={offline} />{!err && <Loading />}</>;
  return <>
    <div className="top"><div><h1>Hiring</h1><p className="mute">Open jobs and the people who applied, from first call to joining.</p></div>
      <button className="btn" disabled={offline} onClick={() => setOp({ title: "", department: "housekeeping", positions: "1", status: "open", notes: "" })}>Add a job opening</button></div>
    <Banner err={err || error} offline={offline} />
    {h.openings.length === 0 && <div className="card"><p className="mute" style={{ margin: 0 }}>No openings yet.</p></div>}
    {h.openings.map((o: Opening) => { const f = funnel(h, o.id); const cs = h.candidates.filter((c) => c.opening_id === o.id); return <div key={o.id} className="card" style={{ marginBottom: 14 }}>
      <div className="hr-row"><div><b>{o.title}</b> <span className="sm mute">· {DEPT_LABEL[o.department as keyof typeof DEPT_LABEL] ?? o.department} · {o.positions} position{o.positions === 1 ? "" : "s"}</span> {o.status === "closed" ? <span className="chip">Closed</span> : openingFilled(h, o) ? <span className="chip" style={{ background: "#DDF3E8", color: "#0A5C3D" }}>Filled</span> : null}</div>
        <div style={{ display: "flex", gap: 8 }}><button className="btn sm" disabled={offline} onClick={() => setCd({ opening_id: o.id, name: "", phone: "", source: "", interview_on: "", expected_pay: "", notes: "", stage: "applied" })}>Add a candidate</button>
          <button className="btn sm sec" onClick={() => setOp({ id: o.id, title: o.title, department: o.department, positions: String(o.positions), status: o.status, notes: o.notes ?? "" })}>Edit</button></div></div>
      <div className="sm mute" style={{ margin: "4px 0 8px" }}>{STAGES.map((s) => `${STAGE_LABEL[s]} ${f[s]}`).join(" · ")}</div>
      {cs.map((c: Candidate) => <div key={c.id} className="hr-row bt"><div><b>{c.name}</b> {c.phone && <span className="sm mute">{c.phone}</span>}<div className="sm mute">{[c.source, c.interview_on && `Interview ${fmtDay(c.interview_on)}`, c.expected_pay && `Expects ${c.expected_pay}`].filter(Boolean).join(" · ")}</div></div>
        <div style={{ display: "flex", gap: 8 }}><select aria-label={`Stage for ${c.name}`} value={c.stage} disabled={offline} onChange={(e) => run(async () => { await api.setCandidateStage(c.id, e.target.value as Stage); await load(); })} style={{ width: "auto" }}>{STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}</select>
          <button className="btn sm sec" onClick={() => setCd({ id: c.id, opening_id: c.opening_id, name: c.name, phone: c.phone ?? "", source: c.source ?? "", interview_on: c.interview_on ?? "", expected_pay: c.expected_pay ?? "", notes: c.notes ?? "", stage: c.stage })}>Edit</button></div></div>)}
    </div>; })}
    {op && <Modal title={op.id ? "Edit job opening" : "Add a job opening"} onClose={() => setOp(null)}>
      <div className="field"><label className="f" htmlFor="op-t">Job title</label><input id="op-t" value={op.title} onChange={(e) => setOp({ ...op, title: e.target.value })} /></div>
      <div className="row"><div className="field"><label className="f" htmlFor="op-d">Department</label><select id="op-d" value={op.department} onChange={(e) => setOp({ ...op, department: e.target.value })}>{DEPARTMENTS.map((d) => <option key={d} value={d}>{DEPT_LABEL[d]}</option>)}</select></div>
        <div className="field"><label className="f" htmlFor="op-p">Positions</label><input id="op-p" inputMode="numeric" value={op.positions} onChange={(e) => setOp({ ...op, positions: e.target.value })} /></div>
        <div className="field"><label className="f" htmlFor="op-s">Status</label><select id="op-s" value={op.status} onChange={(e) => setOp({ ...op, status: e.target.value as "open" | "closed" })}><option value="open">Open</option><option value="closed">Closed</option></select></div></div>
      {error && <div className="err" role="alert">{error}</div>}
      <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>{op.id && <HoldButton className="btn red" onConfirm={() => run(async () => { await api.deleteOpening(op.id!); setOp(null); toast("Deleted with its candidates"); await load(); })} title="Hold to delete">Delete</HoldButton>}<button className="btn sec" onClick={() => setOp(null)}>Cancel</button>
        <ActionButton busy={busy} onClick={() => run(async () => { await api.saveOpening({ id: op.id, title: op.title, department: op.department, positions: +op.positions || 1, status: op.status, notes: op.notes }); setOp(null); toast("Saved"); await load(); })}>Save</ActionButton></div></Modal>}
    {cd && <Modal title={cd.id ? "Edit candidate" : "Add a candidate"} onClose={() => setCd(null)}>
      <div className="field"><label className="f" htmlFor="cd-n">Name</label><input id="cd-n" value={cd.name} onChange={(e) => setCd({ ...cd, name: e.target.value })} /></div>
      <div className="row"><div className="field"><label className="f" htmlFor="cd-p">Phone</label><input id="cd-p" inputMode="tel" value={cd.phone} onChange={(e) => setCd({ ...cd, phone: e.target.value })} /></div>
        <div className="field"><label className="f" htmlFor="cd-s">Heard of us from</label><input id="cd-s" value={cd.source} onChange={(e) => setCd({ ...cd, source: e.target.value })} placeholder="Walk-in, referral" /></div></div>
      <div className="row"><div className="field"><label className="f" htmlFor="cd-i">Interview on</label><input id="cd-i" type="date" value={cd.interview_on} onChange={(e) => setCd({ ...cd, interview_on: e.target.value })} /></div>
        <div className="field"><label className="f" htmlFor="cd-e">Expects (pay)</label><input id="cd-e" value={cd.expected_pay} onChange={(e) => setCd({ ...cd, expected_pay: e.target.value })} /></div></div>
      {error && <div className="err" role="alert">{error}</div>}
      <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>{cd.id && <HoldButton className="btn red" onConfirm={() => run(async () => { await api.deleteCandidate(cd.id!); setCd(null); await load(); })} title="Hold to delete">Delete</HoldButton>}<button className="btn sec" onClick={() => setCd(null)}>Cancel</button>
        <ActionButton busy={busy} onClick={() => run(async () => { await api.saveCandidate({ ...cd, interview_on: cd.interview_on || null }); setCd(null); toast("Saved"); await load(); })}>Save</ActionButton></div></Modal>}
  </>;
}

// ---------------------------------------------------------------- Letters
export function LettersPage({ api, hotelName }: { api: DataApi; hotelName: string }) {
  const offline = useIsOffline(); const today = todayIn();
  const [hr, setHr] = useState<HrData | null>(null); const [err, setErr] = useState("");
  const [emp, setEmp] = useState(""); const [kind, setKind] = useState<LetterKind>("appointment"); const [salary, setSalary] = useState(""); const [rep, setRep] = useState("");
  useEffect(() => { api.getHr(today, today).then(setHr).catch((e) => setErr((e as Error).message)); }, [api, today]);
  if (!hr) return <><Banner err={err} offline={offline} />{!err && <Loading />}</>;
  const e = hr.employees.find((x) => x.id === emp); const blocked = e ? letterAvailable(kind, e) : "Choose a person.";
  return <>
    <div className="top"><div><h1>Letters</h1><p className="mute">Offer, appointment, experience and relieving letters. They open ready to print or save as PDF.</p></div></div>
    <Banner err={err} offline={offline} />
    <div className="card" style={{ maxWidth: 560 }}>
      <div className="field"><label className="f" htmlFor="lt-e">Person</label><select id="lt-e" value={emp} onChange={(x) => setEmp(x.target.value)}><option value="">Choose</option>{hr.employees.map((x) => <option key={x.id} value={x.id}>{x.name}{x.status === "left" ? " (left)" : ""}</option>)}</select></div>
      <div className="field"><label className="f" htmlFor="lt-k">Letter</label><select id="lt-k" value={kind} onChange={(x) => setKind(x.target.value as LetterKind)}>{(Object.keys(LETTER_LABEL) as LetterKind[]).map((k) => <option key={k} value={k}>{LETTER_LABEL[k]}</option>)}</select></div>
      {(kind === "offer" || kind === "appointment") && <div className="row"><div className="field"><label className="f" htmlFor="lt-s">Gross monthly salary (optional)</label><input id="lt-s" inputMode="numeric" value={salary} onChange={(x) => setSalary(x.target.value)} /></div>
        <div className="field"><label className="f" htmlFor="lt-r">Reports to (optional)</label><input id="lt-r" value={rep} onChange={(x) => setRep(x.target.value)} /></div></div>}
      {blocked && emp && <div className="banner">{blocked}</div>}
      <button className="btn" disabled={!!blocked} onClick={() => openWindow(letterHtml({ kind, hotel: hotelName, emp: e!, today, salaryMonthly: +salary || null, reportingTo: rep || null }))}>Open letter</button>
    </div></>;
}
