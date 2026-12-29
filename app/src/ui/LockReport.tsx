// Lock report: door history, battery levels, cards and phone keys given, and anything unusual, for the smart locks.
// The lock system keeps the door history; we only read it. Times are the lock's own clock, shown in India time.
import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { DataApi } from "../data/api.ts";
import { buildReport, reportCsv, type DoorRow, type LockReportRaw, type Report } from "../domain/lockReport.ts";
import { useIsOffline } from "./kit.tsx";
import { downloadText } from "./download.ts";
import { Loading } from "./fx.tsx";

type Section = "door" | "battery" | "issued" | "alerts";
const PERIODS = [{ days: 1, label: "Today" }, { days: 7, label: "7 days" }, { days: 30, label: "30 days" }];

const fmtTime = (ms: number) => new Date(ms).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const fmtIso = (iso: string) => fmtTime(new Date(iso).getTime());

function Stat({ label, value, tone }: { label: string; value: number; tone?: "bad" | "warn" }) {
  return (
    <div className="card" style={{ padding: 14, borderColor: tone === "bad" && value > 0 ? "#E24B4A" : tone === "warn" && value > 0 ? "#E0A030" : undefined }}>
      <div style={{ fontSize: 26, fontWeight: 700 }}>{value}</div>
      <div className="sm mute">{label}</div>
    </div>
  );
}

function doorWho(d: DoorRow): string {
  if (d.guest) return d.guest + (d.cardEnding ? ` (card ending ${d.cardEnding})` : "");
  if (d.cardEnding) return `Card ending ${d.cardEnding}`;
  return d.who;
}

export function LockReportPage({ api }: { api: DataApi }) {
  const offline = useIsOffline();
  const [days, setDays] = useState(7);
  const [raw, setRaw] = useState<LockReportRaw | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [section, setSection] = useState<Section>("door");
  const [room, setRoom] = useState("");
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const load = useCallback(async () => {
    setBusy(true); setError("");
    try { const r = await api.lockReport(days, undefined); setRaw(r); if (!r.ok) setError(r.message || "The report could not be made."); }
    catch (e) { setError((e as Error).message || "The report could not be made."); }
    finally { setBusy(false); }
  }, [api, days]);
  useEffect(() => { void load(); }, [load]);

  const rep: Report | null = useMemo(() => (raw && raw.ok ? buildReport(raw) : null), [raw]);
  const rooms = useMemo(() => (rep ? [...new Set(rep.batteries.map((b) => b.room))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })) : []), [rep]);
  const inRoom = (r: string) => !room || r === room;

  const door = useMemo(() => (rep?.door ?? []).filter((d) => inRoom(d.room) && (showAll || d.kind === "open" || d.flag !== "") && (!onlyProblems || d.flag !== "")), [rep, room, showAll, onlyProblems]);
  const alerts = useMemo(() => (rep?.alerts ?? []).filter((d) => inRoom(d.room)), [rep, room]);
  const batteries = useMemo(() => (rep?.batteries ?? []).filter((b) => inRoom(b.room)), [rep, room]);
  const issued = useMemo(() => (rep?.issued ?? []).filter((i) => inRoom(i.room)), [rep, room]);

  const csv = () => {
    if (!rep) return;
    let rows: (string | number)[][] = [];
    const stamp = new Date().toISOString().slice(0, 10);
    if (section === "door" || section === "alerts") {
      rows = [["Time", "Room", "What happened", "How", "Who", "Result"], ...(section === "door" ? door : alerts).map((d) => [fmtTime(d.at), d.room, d.label, d.method, doorWho(d), d.flag === "failed" ? "Failed" : d.flag === "alert" ? "Alert" : "OK"])];
    } else if (section === "battery") {
      rows = [["Room", "Battery %", "State"], ...batteries.map((b) => [b.room, b.pct ?? "", b.state === "low" ? "Low" : b.state === "watch" ? "Getting low" : b.state === "ok" ? "OK" : "Unknown"])];
    } else {
      rows = [["Given", "Room", "Guest", "What", "Details", "Works until", "Status"], ...issued.map((i) => [fmtIso(i.created_at), i.room, i.guest, i.kind, i.detail, fmtIso(i.ends_at), i.status === "active" ? "Active" : "Removed"])];
    }
    downloadText(`lock-report-${section}-${stamp}.csv`, reportCsv(rows));
  };

  const tabs: { key: Section; label: string; n?: number }[] = [
    { key: "door", label: "Door history" }, { key: "alerts", label: "Alerts", n: rep ? rep.totals.alerts + rep.totals.failed : undefined },
    { key: "battery", label: "Batteries", n: rep ? rep.totals.low : undefined }, { key: "issued", label: "Keys and cards" },
  ];

  return (
    <>
      <div className="top"><div><h1>Lock report</h1><p className="mute">Who opened which door, battery levels, and the cards and phone keys you have given. Times are India time from each lock's own clock.</p></div>
        <button className="btn sec" disabled={busy || offline} onClick={load}>{busy ? "Refreshing…" : "Refresh"}</button></div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 16 }}>
        {PERIODS.map((p) => <button key={p.days} className={"btn sm " + (p.days === days ? "" : "sec")} onClick={() => setDays(p.days)}>{p.label}</button>)}
        <select aria-label="Room" style={{ width: 150 }} value={room} onChange={(e) => setRoom(e.target.value)}>
          <option value="">All rooms</option>
          {rooms.map((r) => <option key={r} value={r}>Room {r}</option>)}
        </select>
        <button className="btn sm sec" disabled={!rep} onClick={csv}>Download this list (CSV)</button>
        {offline && <span className="sm mute">Needs the internet.</span>}
      </div>

      {error && <div className="banner" role="alert">{error} <button className="btn sm sec" onClick={load}>Try again</button></div>}
      {!raw && !error && <Loading label="Reading the door history…" />}

      {rep && raw && (
        <>
          {raw.message && raw.ok && <div className="banner" role="status">{raw.message}</div>}
          {rep.unreachable > 0 && <div className="banner" role="status">The door history could not be read for {rep.unreachable} {rep.unreachable === 1 ? "lock" : "locks"}. Those doors are missing below. Try Refresh in a minute.</div>}
          {rep.incomplete && <div className="banner" role="status">Some locks have more events than fit on this page, so the oldest may be missing. Choose a shorter period.</div>}
          {raw.base.locks.length === 0 && <div className="banner" role="status">No room has a lock linked yet. Link them in Rooms and floors, then come back.</div>}

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(150px,1fr))", gap: 12, marginBottom: 16 }}>
            <Stat label="Doors opened" value={rep.totals.opens} />
            <Stat label="Failed tries" value={rep.totals.failed} tone="warn" />
            <Stat label="Alerts" value={rep.totals.alerts} tone="bad" />
            <Stat label="Low batteries" value={rep.totals.low} tone="bad" />
            <Stat label="Keys and cards active" value={rep.totals.activeKeys} />
          </div>

          <div className="pagetabs" role="tablist" style={{ marginBottom: 12 }}>
            {tabs.map((t) => (
              <button key={t.key} role="tab" aria-selected={section === t.key} className={section === t.key ? "on" : ""} onClick={() => setSection(t.key)}>
                {t.label}{t.n ? <span className="navbadge">{t.n}</span> : null}
              </button>
            ))}
          </div>

          {section === "door" && (
            <div className="card">
              <div style={{ display: "flex", gap: 16, flexWrap: "wrap", marginBottom: 8 }}>
                <label className="sm"><input type="checkbox" checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} /> Failed tries and alerts only</label>
                <label className="sm"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Also show locking and door sensor events</label>
              </div>
              {door.length === 0 ? <p className="mute">Nothing in this period.</p> : (
                <div style={{ overflowX: "auto" }}>
                  <table className="mx tl"><thead><tr><th>Time</th><th>Room</th><th>What happened</th><th>Who</th><th>Result</th></tr></thead>
                    <tbody>{door.map((d, i) => (
                      <tr key={i}><td>{fmtTime(d.at)}</td><td><b>{d.room}</b></td><td>{d.label}</td><td>{doorWho(d) || <span className="mute">-</span>}</td>
                        <td>{d.flag === "alert" ? <span className="chip" style={{ background: "#FDE8E7", color: "#B3261E" }}>Alert</span> : d.flag === "failed" ? <span className="chip" style={{ background: "#FFF2D6", color: "#8A5A00" }}>Failed</span> : <span className="mute">OK</span>}</td></tr>
                    ))}</tbody></table>
                </div>
              )}
            </div>
          )}

          {section === "alerts" && (
            <div className="card">
              <p className="sm mute" style={{ marginTop: 0 }}>Unexpected unlocks, tamper alerts, repeated wrong keypad codes, and any try that the lock refused.</p>
              {alerts.length === 0 ? <p>All quiet. Nothing unusual in this period.</p> : (
                <div style={{ overflowX: "auto" }}>
                  <table className="mx tl"><thead><tr><th>Time</th><th>Room</th><th>What happened</th><th>Who</th><th>Kind</th></tr></thead>
                    <tbody>{alerts.map((d, i) => (
                      <tr key={i}><td>{fmtTime(d.at)}</td><td><b>{d.room}</b></td><td>{d.label}</td><td>{doorWho(d) || <span className="mute">-</span>}</td>
                        <td>{d.flag === "alert" ? <span className="chip" style={{ background: "#FDE8E7", color: "#B3261E" }}>Alert</span> : <span className="chip" style={{ background: "#FFF2D6", color: "#8A5A00" }}>Failed try</span>}</td></tr>
                    ))}</tbody></table>
                </div>
              )}
            </div>
          )}

          {section === "battery" && (
            <div className="card">
              <p className="sm mute" style={{ marginTop: 0 }}>Lowest first. Change the batteries when a lock shows Low. "Getting low" is 40% or less.</p>
              {batteries.length === 0 ? <p className="mute">No locks to show.</p> : (
                <div style={{ overflowX: "auto" }}>
                  <table className="mx tl"><thead><tr><th>Room</th><th>Battery</th><th>State</th></tr></thead>
                    <tbody>{batteries.map((b) => (
                      <tr key={b.lockId}><td><b>{b.room}</b></td>
                        <td style={{ minWidth: 160 }}>{b.pct === null ? <span className="mute">Not reported</span> : (
                          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            <div style={{ flex: 1, height: 8, borderRadius: 99, background: "#E4EAF4", overflow: "hidden" }}><div style={{ width: Math.max(2, Math.min(100, b.pct)) + "%", height: "100%", background: b.state === "low" ? "#E24B4A" : b.state === "watch" ? "#E0A030" : "#3A8420" }} /></div>
                            <span>{b.pct}%</span></div>)}</td>
                        <td>{b.state === "low" ? <span className="chip" style={{ background: "#FDE8E7", color: "#B3261E" }}>Low</span> : b.state === "watch" ? <span className="chip" style={{ background: "#FFF2D6", color: "#8A5A00" }}>Getting low</span> : b.state === "ok" ? <span className="mute">OK</span> : <span className="mute">Unknown</span>}</td></tr>
                    ))}</tbody></table>
                </div>
              )}
            </div>
          )}

          {section === "issued" && (
            <div className="card">
              <p className="sm mute" style={{ marginTop: 0 }}>Every card and phone key given in this period, plus any still active. Newest first.</p>
              {issued.length === 0 ? <p className="mute">None in this period.</p> : (
                <div style={{ overflowX: "auto" }}>
                  <table className="mx tl"><thead><tr><th>Given</th><th>Room</th><th>Guest</th><th>What</th><th>Works until</th><th>Status</th></tr></thead>
                    <tbody>{issued.map((i) => (
                      <tr key={i.kind + i.id}><td>{fmtIso(i.created_at)}</td><td><b>{i.room}</b></td><td>{i.guest}</td><td>{i.kind}<div className="sm mute">{i.detail}</div></td><td>{fmtIso(i.ends_at)}</td>
                        <td>{i.status === "active" ? <span className="chip" style={{ background: "#E3F4E8", color: "#0A7D52" }}>Active</span> : <span className="mute">Removed{i.removed_at ? " " + fmtIso(i.removed_at) : ""}</span>}</td></tr>
                    ))}</tbody></table>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </>
  );
}
