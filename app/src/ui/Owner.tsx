// Owner protection screens: the owner's Today page, approval requests, and cash handover.
import React, { useCallback, useContext, useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { ApprovalRow, CashExpected, CashHandover, OwnerToday, StaffRole } from "../domain/types.ts";
import { inr } from "../domain/availability.ts";
import { ownerSummaryText, whatsappLink } from "../domain/ownerSummary.ts";
import { HotelCtx, useAction, useToast } from "./kit.tsx";
import { ownerAlerts, type Alert, type AlertGo } from "../domain/ownerAlerts.ts";

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

function ApprovalCard({ a, owner, onDecide, busy }: { a: ApprovalRow; owner: boolean; onDecide?: (id: string, ok: boolean) => void; busy?: boolean }) {
  const tone = a.status === "approved" ? "st-ready" : a.status === "pending" ? "st-cleaning" : "st-ooo";
  return (
    <div className="card" style={{ marginBottom: 10, padding: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div>
          <div><b>{a.summary}</b></div>
          <div className="sm mute">{a.requested_by_name ?? "Someone"} asked on {when(a.requested_at)}</div>
          {a.status === "failed" && <div className="sm err">Could not be done: {a.result}</div>}
          {a.decision_note && <div className="sm mute">Note: {a.decision_note}</div>}
        </div>
        {a.status === "pending" && owner && onDecide
          ? <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
              <button className="btn sm" disabled={busy} onClick={() => onDecide(a.id, true)}>Approve</button>
              <button className="btn sec sm" disabled={busy} onClick={() => onDecide(a.id, false)}>Reject</button>
            </div>
          : <span className={"chip " + tone}>{a.status === "pending" ? "Waiting for the owner" : a.status === "approved" ? "Approved and done" : a.status === "rejected" ? "Rejected" : "Not done"}</span>}
      </div>
    </div>
  );
}

export function ApprovalsPage({ api, role, onChanged }: { api: DataApi; role: StaffRole | null; onChanged: () => void }) {
  const owner = role === null || role === "owner";
  const toast = useToast();
  const [rows, setRows] = useState<ApprovalRow[] | null>(null);
  const { busy, error, run } = useAction();
  const load = useCallback(async () => { try { setRows(await api.listApprovals()); } catch (e) { setRows(null); } }, [api]);
  useEffect(() => { void load(); }, [load]);
  const decide = (id: string, ok: boolean) => run(async () => {
    const r = await api.decideApproval(id, ok);
    toast(r === "approved" ? "Approved and done" : r === "rejected" ? "Rejected" : "Approved, but it could not be done");
    await load(); onChanged();
  });
  const pending = (rows ?? []).filter((r) => r.status === "pending");
  const past = (rows ?? []).filter((r) => r.status !== "pending");
  return (
    <>
      <div className="top"><div><h1>Approvals</h1><p className="mute">{owner ? "Voids, refunds and credit notes that staff asked you to approve." : "Things you asked the owner to approve."}</p></div></div>
      <div className="err" role="alert">{error}</div>
      {rows === null ? <p className="mute">Could not load. Check your internet and try again.</p> : <>
        <h3>Waiting {pending.length > 0 && <span className="chip st-cleaning">{pending.length}</span>}</h3>
        {pending.length === 0 && <p className="mute">Nothing is waiting.</p>}
        {pending.map((a) => <ApprovalCard key={a.id} a={a} owner={owner} onDecide={decide} busy={busy} />)}
        {past.length > 0 && <><h3 style={{ marginTop: 24 }}>Last 30 days</h3>{past.map((a) => <ApprovalCard key={a.id} a={a} owner={owner} />)}</>}
      </>}
    </>
  );
}

export function CashHandoverPage({ api, role }: { api: DataApi; role: StaffRole | null }) {
  const toast = useToast();
  const [exp, setExp] = useState<CashExpected | null>(null);
  const [rows, setRows] = useState<CashHandover[]>([]);
  const [counted, setCounted] = useState("");
  const [note, setNote] = useState("");
  const [last, setLast] = useState<CashHandover | null>(null);
  const { busy, error, run } = useAction();
  const load = useCallback(async () => {
    try { setExp(await api.cashExpected()); setRows(await api.listCashHandovers(14)); } catch { setExp(null); }
  }, [api]);
  useEffect(() => { void load(); }, [load]);
  const n = counted.trim() === "" ? NaN : Number(counted);
  const submit = () => run(async () => {
    if (!(n >= 0)) throw new Error("Type the amount of cash you counted.");
    if (exp && n !== exp.expected && !note.trim() && !window.confirm("The count does not match. Hand over without a note?")) return;
    const h = await api.recordCashHandover(n, note.trim() || undefined);
    setLast(h); setCounted(""); setNote(""); toast("Cash handover recorded"); await load();
  });
  return (
    <>
      <div className="top"><div><h1>Cash handover</h1><p className="mute">Count the cash in your drawer at the end of your shift.</p></div></div>
      <div className="card" style={{ maxWidth: 520 }}>
        {exp === null ? <p className="mute">Could not load. Check your internet and try again.</p> : <>
          <p style={{ marginTop: 0 }}>Cash you have taken {exp.since ? <>since your last handover ({when(exp.since)})</> : <>today</>}: <b>{inr(exp.expected)}</b></p>
          <div className="field"><label className="f" htmlFor="ch-n">Cash you counted (₹)</label><input id="ch-n" inputMode="decimal" value={counted} onChange={(e) => setCounted(e.target.value.replace(/[^\d.]/g, ""))} /></div>
          <div className="field"><label className="f" htmlFor="ch-note">Note <span className="mute" style={{ fontWeight: 400 }}>(optional, say why if it does not match)</span></label><input id="ch-note" value={note} onChange={(e) => setNote(e.target.value)} /></div>
          <div className="err" role="alert">{error}</div>
          <button className="btn" disabled={busy || !(n >= 0)} onClick={submit}>{busy ? "Saving…" : "Hand over"}</button>
          {last && <p className="sm" style={{ marginBottom: 0 }}>{last.difference === 0 ? "Matches exactly." : last.difference < 0 ? `You are short by ${inr(-last.difference)}.` : `You have ${inr(last.difference)} extra.`} The owner can see this.</p>}
        </>}
      </div>
      <h3 style={{ marginTop: 24 }}>{role === "owner" || role === null ? "Recent handovers" : "Your recent handovers"}</h3>
      {rows.length === 0 ? <p className="mute">None yet.</p> : (
        <div className="card" style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr>{["When", "Who", "Expected", "Counted", "Difference", "Note"].map((h) => <th key={h} style={{ textAlign: "left", padding: 8 }}>{h}</th>)}</tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id} style={{ borderTop: "1px solid var(--line, #B0C1DD)" }}>
                <td style={{ padding: 8 }}>{when(r.at)}</td><td style={{ padding: 8 }}>{r.name ?? "You"}</td>
                <td style={{ padding: 8 }}>{inr(r.expected)}</td><td style={{ padding: 8 }}>{inr(r.counted)}</td>
                <td style={{ padding: 8, color: r.difference < 0 ? "#B3261E" : undefined }}><b>{r.difference === 0 ? "OK" : (r.difference > 0 ? "+" : "-") + inr(Math.abs(r.difference))}</b></td>
                <td style={{ padding: 8 }}>{r.note ?? ""}</td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
    </>
  );
}

export function TodayPage({ api, hotelName, go }: { api: DataApi; hotelName: string; go: (p: AlertGo) => void }) {
  const hotel = useContext(HotelCtx);
  const grace = hotel?.overdue_grace_min ?? 30;
  const [t, setT] = useState<OwnerToday | null>(null);
  const [facts, setFacts] = useState<{ occupied: number; rooms: number; arrivals: number; departures: number } | null>(null);
  const [alerts, setAlerts] = useState<{ needs: Alert[]; watch: Alert[] } | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [withAlerts, setWithAlerts] = useState(true);
  const [err, setErr] = useState("");
  const load = useCallback(async () => {
    try {
      setErr("");
      const [today, board] = await Promise.all([api.getOwnerToday(), api.listRoomBoard()]);
      const arrivals = (await api.listReservations({ arrivingOn: today.day })).length;
      const rooms = board.filter((r) => r.status !== "out_of_order");
      const departures = board.filter((r) => r.status === "in_house" && r.expected_out_at && r.expected_out_at.slice(0, 10) <= today.day).length;
      setT(today); setFacts({ occupied: rooms.filter((r) => r.status === "in_house").length, rooms: rooms.length, arrivals, departures });
      // The rest is extra: a part that cannot load is left out, the page still shows.
      const inHouse = board.filter((r) => r.status === "in_house" && r.stay_id);
      const [bills, approvals, dayCloses, tickets, ids, hk] = await Promise.all([
        Promise.all(inHouse.map((r) => api.getFolio(r.stay_id!).then((f) => [r.stay_id!, f.balance] as const).catch(() => null))),
        api.listApprovals().catch(() => null),
        api.listDayCloses(10).catch(() => null),
        api.listTickets().catch(() => []),
        api.listGuestIdStatus().catch(() => []),
        api.listHousekeeping().catch(() => []),
      ]);
      setAlerts(ownerAlerts({
        today: today.day, now: Date.now(), graceMin: grace, flags: today.flags, approvals, dayCloses, board,
        balances: Object.fromEntries(bills.filter((x): x is readonly [string, number] => !!x)), tickets, ids, hk,
      }));
    } catch (e) { setErr((e as Error).message || "Could not load."); }
  }, [api, grace]);
  useEffect(() => { void load(); const i = setInterval(load, 120_000); return () => clearInterval(i); }, [load]);
  if (err) return <><div className="top"><div><h1>Today</h1></div></div><p className="err">{err}</p></>;
  if (!t || !facts) return <div className="main"><div className="spin" /></div>;
  const total = t.money.cash + t.money.upi + t.money.card + t.money.other;
  const extra = alerts ? [...alerts.needs, ...alerts.watch] : [];
  const text = ownerSummaryText({ hotelName, ...facts }, t, withAlerts ? extra : undefined);
  const tile = (label: string, value: string, sub?: string) => (
    <div className="otile"><div className="sm mute">{label}</div><div className="otv">{value}</div>{sub && <div className="sm mute">{sub}</div>}</div>
  );
  const needs = alerts?.needs ?? [];
  const watch = alerts?.watch ?? [];
  const row = (a: Alert) => (
    <button key={a.key} className="orow" onClick={() => go(a.go)}>
      <div style={{ minWidth: 0 }}><div>{a.title}</div>{a.detail && <div className="sm mute">{a.detail}</div>}</div>
      <span className={"orv" + (a.value?.startsWith("-") ? " neg" : "")}>{a.value ?? "Open"} <span aria-hidden="true">›</span></span>
    </button>
  );
  return (
    <div className="owner">
      <div className="top"><div><h1>Today</h1><p className="mute">{hotelName}, {new Date(t.day + "T12:00:00").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })}</p></div>
        <button className="btn sec" aria-expanded={sharing} onClick={() => setSharing(!sharing)}>Share on WhatsApp</button></div>
      {sharing && (
        <div className="oshare">
          <div className="sm mute" style={{ marginBottom: 6 }}>This message opens in WhatsApp. You choose who to send it to.</div>
          <pre className="oshtext">{text}</pre>
          <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", marginTop: 10 }}>
            <label style={{ display: "flex", gap: 8, alignItems: "center", marginRight: "auto" }}>
              <input type="checkbox" checked={withAlerts} disabled={!extra.length} onChange={(e) => setWithAlerts(e.target.checked)} />
              {extra.length ? `Add things to look at (${extra.length})` : "Nothing to look at today"}
            </label>
            <button className="btn sec sm" onClick={() => setSharing(false)}>Not now</button>
            <a className="btn sm" href={whatsappLink(text)} target="_blank" rel="noreferrer" onClick={() => setSharing(false)}>Open WhatsApp</a>
          </div>
        </div>
      )}
      <div className="ogrid"><div className="ocol">
      {!alerts ? <p className="mute">Checking for problems…</p> : needs.length + watch.length === 0 ? (
        <div className="oclear" role="status">All clear. Nothing needs you right now.</div>
      ) : <>
        {needs.length > 0 && <><h3 className="oh">Needs you ({needs.length})</h3><div className="obox red">{needs.map(row)}</div></>}
        {watch.length > 0 && <><h3 className="oh">Keep an eye on</h3><div className="obox">{watch.map(row)}</div></>}
      </>}
      </div><div className="ocol">
      <h3 className="oh">Today's numbers</h3>
      <div className="otiles">
        {tile("Collected today", inr(total), `cash ${inr(t.money.cash)} · UPI ${inr(t.money.upi)} · card ${inr(t.money.card)}`)}
        {tile("Rooms in use", `${facts.occupied} of ${facts.rooms}`)}
        {tile("Arriving", String(facts.arrivals))}
        {tile("Leaving", String(facts.departures))}
        {t.money.refunds > 0 && tile("Refunds given", inr(t.money.refunds))}
      </div>
      <button className="btn sec" style={{ marginTop: 16, width: "100%", whiteSpace: "normal" }} aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
        {showAll ? "Hide" : "Show"} all voids, refunds, credit notes and cash differences this week ({t.flags.length})</button>
      {showAll && (t.flags.length === 0 ? <p className="mute">Nothing this week.</p> : (
        <div className="card" style={{ padding: 0, marginTop: 8 }}>
          {t.flags.map((f, i) => (
            <div key={i} style={{ padding: "10px 14px", borderTop: i ? "1px solid var(--line)" : undefined, display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
              <div><div>{f.text}</div><div className="sm mute">{f.who ?? "Someone"} · {when(f.at)}</div></div>
              <b>{f.kind === "cash_difference" ? (f.amount < 0 ? "-" : "+") + inr(Math.abs(f.amount)) : inr(f.amount)}</b>
            </div>))}
        </div>))}
      </div></div>
    </div>
  );
}
