// Revenue report: channels, performance against the period before, and suggestions. Owner only.
import React, { useContext, useEffect, useMemo, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { BoardRoom, Day, ReservationRow, RoomType } from "../domain/types.ts";
import { readPricing } from "../domain/pricing.ts";
import { addDays, todayIn } from "../domain/availability.ts";
import { buildCrsReport, crsCsv, type Perf } from "../domain/crsReport.ts";
import { HotelCtx, fmtDay, useIsOffline } from "./kit.tsx";
import { downloadText } from "./download.ts";
import { Loading } from "./fx.tsx";

const rs = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
const pc = (n: number) => Math.round(n * 100) + "%";
const PERIODS = [{ days: 7, label: "Last 7 days" }, { days: 30, label: "Last 30 days" }, { days: 90, label: "Last 90 days" }];
const td: React.CSSProperties = { padding: "7px 8px", textAlign: "right" };
const tdl: React.CSSProperties = { ...td, textAlign: "left" };
const line: React.CSSProperties = { borderTop: "1px solid var(--line, #B0C1DD)" };

function Delta({ now, before, money, points }: { now: number; before: number; money?: boolean; points?: boolean }) {
  if (!before) return <span className="sm mute">no earlier data</span>;
  const d = points ? Math.round((now - before) * 100) : Math.round(((now - before) / before) * 100);
  if (d === 0) return <span className="sm mute">same as before</span>;
  return <span className="sm" style={{ color: d > 0 ? "#1E8E4E" : "#C23B3B" }}>{d > 0 ? "▲" : "▼"} {Math.abs(d)}{points ? " points" : "%"} vs before</span>;
}

export function RevenueReportPage({ api }: { api: DataApi }) {
  const hotel = useContext(HotelCtx);
  const offline = useIsOffline();
  const today = todayIn();
  const [to, setTo] = useState<Day>(addDays(today, -1));
  const [days, setDays] = useState(30);
  const [types, setTypes] = useState<RoomType[] | null>(null);
  const [rooms, setRooms] = useState<BoardRoom[]>([]);
  const [res, setRes] = useState<ReservationRow[] | null>(null);
  const [error, setError] = useState("");
  const from = addDays(to, -(days - 1));
  const prevFrom = addDays(from, -days);

  useEffect(() => {
    let dead = false;
    setRes(null); setError("");
    Promise.all([api.listRoomTypes(), api.listRoomBoard(), api.listReservations({ statuses: ["booked", "checked_in", "checked_out", "cancelled", "no_show"], arrivingFrom: addDays(prevFrom, -60), arrivingTo: to })])
      .then(([t, b, r]) => { if (!dead) { setTypes(t); setRooms(b); setRes(r); } })
      .catch((e) => { if (!dead) setError((e as Error).message || "Could not load the report."); });
    return () => { dead = true; };
  }, [api, prevFrom, to]);

  const report = useMemo(() => {
    if (!res || !types) return null;
    const by = new Map<string, { name: string; rooms: number }>();
    for (const t of types) by.set(t.id, { name: t.name, rooms: 0 });
    let total = 0;
    for (const r of rooms) if (r.status !== "out_of_order") { const e = by.get(r.room_type_id); if (e) e.rooms++; total++; }
    return buildCrsReport(res, from, to, total, by, readPricing(hotel?.pricing).commission ?? {});
  }, [res, types, rooms, from, to, hotel?.pricing]);

  const tile = (label: string, value: string, now?: number, before?: number, points?: boolean) => <div className="card" style={{ padding: 14 }}><div style={{ fontSize: 24, fontWeight: 700 }}>{value}</div><div className="sm mute">{label}</div>{now !== undefined && before !== undefined && <Delta now={now} before={before} points={points} />}</div>;
  const perfTiles = (n: Perf, b: Perf) => <>
    {tile("Occupancy", pc(n.occupancy), n.occupancy, b.occupancy, true)}
    {tile("Average rate sold", n.nights ? rs(n.adr) : "-", n.adr, b.adr)}
    {tile("Revenue per available room", rs(n.revpar), n.revpar, b.revpar)}
    {tile("Room revenue", rs(n.revenue), n.revenue, b.revenue)}
  </>;
  const toneColor = { good: "#1E8E4E", watch: "#B26A00", act: "#C23B3B" } as const;
  const toneWord = { good: "Going well", watch: "Keep an eye on", act: "Worth acting on" } as const;

  return <>
    <div className="top"><div><h1>Revenue report</h1><p className="mute">Where your revenue came from, how you did against the period before, and what to do about it. Revenue is nights times rate, before tax.</p></div></div>
    {offline && <div className="banner">This page needs the internet.</div>}
    {error && <div className="banner bad" role="alert">{error}</div>}
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
      {PERIODS.map((p) => <button key={p.days} className={"btn sm" + (days === p.days ? "" : " sec")} onClick={() => setDays(p.days)}>{p.label}</button>)}
      <span className="sm mute">{fmtDay(from)} to {fmtDay(to)}</span>
      {report && <button className="btn sm sec" style={{ marginLeft: "auto" }} onClick={() => downloadText(`revenue-report-${from}-to-${to}.csv`, crsCsv(report))}>Download CSV</button>}
    </div>
    {!report && !error && <Loading />}
    {report && <>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(170px,1fr))", gap: 12 }}>{perfTiles(report.now, report.before)}</div>

      <div className="card" style={{ marginTop: 14 }}>
        <h3 style={{ marginTop: 0 }}>Suggestions</h3>
        {report.tips.map((t, i) => <div key={i} style={{ padding: "10px 0", ...(i ? line : {}) }}>
          <div className="sm" style={{ fontWeight: 700, color: toneColor[t.tone] }}>{toneWord[t.tone]}</div>
          <div style={{ fontWeight: 600 }}>{t.title}</div>
          <div className="sm mute">{t.detail}</div>
        </div>)}
      </div>

      <div className="card" style={{ marginTop: 14, overflowX: "auto" }}>
        <h3 style={{ marginTop: 0 }}>Revenue by booking channel</h3>
        {report.channels.length === 0 ? <p className="mute">No bookings in this period.</p> : <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
          <thead><tr className="sm mute"><th style={tdl}>Channel</th><th style={td}>Bookings</th><th style={td}>Nights</th><th style={td}>Revenue</th><th style={td}>Share</th><th style={td}>Avg rate</th><th style={td}>Commission</th><th style={td}>You keep</th><th style={td}>Lost</th></tr></thead>
          <tbody>
            {report.channels.map((c) => <tr key={c.source} style={line}>
              <td style={tdl}><b>{c.label}</b></td><td style={td}>{c.bookings}</td><td style={td}>{c.nights}</td><td style={td}>{rs(c.revenue)}</td><td style={td}>{pc(c.share)}</td><td style={td}>{c.nights ? rs(c.adr) : "-"}</td>
              <td style={td}>{c.commissionPct ? `${rs(c.commission)} (${c.commissionPct}%)` : "-"}</td><td style={td}>{rs(c.net)}</td><td style={td}>{c.arrivals ? `${c.lost} of ${c.arrivals}` : "-"}</td>
            </tr>)}
            <tr style={{ borderTop: "2px solid var(--line, #B0C1DD)" }}><td style={tdl}><b>Total</b></td><td style={td}>{report.channels.reduce((a, c) => a + c.bookings, 0)}</td><td style={td}>{report.now.nights}</td><td style={td}><b>{rs(report.now.revenue)}</b></td><td style={td}></td><td style={td}>{report.now.nights ? rs(report.now.adr) : "-"}</td><td style={td}>{rs(report.commissionTotal)}</td><td style={td}><b>{rs(report.netRevenue)}</b></td><td style={td}></td></tr>
          </tbody>
        </table>}
        <p className="sm mute" style={{ marginBottom: 0 }}>Commission uses the percentages under Rates and items. Lost means cancelled or no-show out of the guests due to arrive in this period.</p>
      </div>

      <div className="card" style={{ marginTop: 14, overflowX: "auto" }}>
        <h3 style={{ marginTop: 0 }}>By room type</h3>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
          <thead><tr className="sm mute"><th style={tdl}>Room type</th><th style={td}>Rooms</th><th style={td}>Nights sold</th><th style={td}>Occupancy</th><th style={td}>Avg rate</th><th style={td}>Revenue</th></tr></thead>
          <tbody>{report.types.map((t) => <tr key={t.typeId} style={line}><td style={tdl}><b>{t.name}</b></td><td style={td}>{t.rooms}</td><td style={td}>{t.nights}</td><td style={td}>{pc(t.occupancy)}</td><td style={td}>{t.nights ? rs(t.adr) : "-"}</td><td style={td}>{rs(t.revenue)}</td></tr>)}</tbody>
        </table>
      </div>
    </>}
  </>;
}
