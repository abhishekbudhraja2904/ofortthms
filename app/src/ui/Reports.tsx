// Stage 1.6: reports. Rooms now, money collected, sales, GST invoices and unpaid bills for a date range.
import React, { useCallback, useContext, useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { ReportData } from "../domain/report.ts";
import type { Day } from "../domain/types.ts";
import { addDays, todayIn } from "../domain/availability.ts";
import { money } from "./Billing.tsx";
import { HotelCtx, fmtDay, useIsOffline } from "./kit.tsx";
import { buildInsights, collectionsByStaff, type Insights, type StaffTotal } from "../domain/insights.ts";
import { readPricing } from "../domain/pricing.ts";
import { csvFileName, invoicesCsv, paymentsCsv, salesCsv } from "../domain/csv.ts";
import { downloadText } from "./download.ts";
import { CountUp, Columns, Donut, HBars, Ring } from "./charts.tsx";
import { totalsBySource, type SourceTotal } from "../domain/sources.ts";

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

function presets(today: Day): Array<{ label: string; from: Day; to: Day }> {
  return [
    { label: "Today", from: today, to: today },
    { label: "Yesterday", from: addDays(today, -1), to: addDays(today, -1) },
    { label: "Last 7 days", from: addDays(today, -6), to: today },
    { label: "This month", from: today.slice(0, 8) + "01", to: today },
  ];
}

function Stat({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  const num = typeof value === "number" ? value : null;
  return (
    <div className="card" style={{ padding: 16 }}>
      <div style={{ fontSize: 26, fontWeight: 700 }}>{num === null ? value : <CountUp value={num} />}</div>
      <div className="sm mute">{label}</div>
      {sub && <div className="sm mute">{sub}</div>}
    </div>
  );
}

export function ReportsPage({ api }: { api: DataApi }) {
  const today = todayIn();
  const [from, setFrom] = useState<Day>(today);
  const [to, setTo] = useState<Day>(today);
  const [data, setData] = useState<ReportData | null>(null);
  const [error, setError] = useState("");
  const offline = useIsOffline();
  const [dlError, setDlError] = useState("");

  const download = async (kind: "payments" | "gst-invoices" | "sales") => {
    try {
      const x = await api.getExport(from, to);
      const text = kind === "payments" ? paymentsCsv(x) : kind === "sales" ? salesCsv(x) : invoicesCsv(x);
      downloadText(csvFileName(kind, from, to), text); setDlError("");
    } catch (e) { setDlError((e as Error).message); }
  };

  const [trend, setTrend] = useState<{ label: string; value: number }[] | null>(null);
  useEffect(() => {
    let dead = false;
    let start = from;
    if (from === to) start = addDays(to, -6);
    if (start < addDays(to, -30)) start = addDays(to, -30);
    // One request for the whole run of days, not one per day.
    api.getReport(start, to)
      .then((r) => { if (!dead) setTrend(r.daily.map((x) => ({ label: x.day.slice(8) + "/" + x.day.slice(5, 7), value: Math.max(0, x.net) }))); })
      .catch(() => { if (!dead) setTrend(null); });
    return () => { dead = true; };
  }, [api, from, to]);

  const hotelInfo = useContext(HotelCtx);
  const commissionPct = readPricing(hotelInfo?.pricing).commission ?? {};
  const [stays, setStays] = useState<import("../domain/types.ts").ReservationRow[] | null>(null);
  const [staff, setStaff] = useState<StaffTotal[] | null>(null);
  useEffect(() => {
    let dead = false;
    api.listReservations({ statuses: ["checked_in", "checked_out"], arrivingFrom: addDays(from, -60), arrivingTo: to })
      .then((rows) => { if (!dead) setStays(rows); }).catch(() => { if (!dead) setStays(null); });
    api.getExport(from, to).then((x) => { if (!dead) setStaff(collectionsByStaff(x.payments)); }).catch(() => { if (!dead) setStaff(null); });
    return () => { dead = true; };
  }, [api, from, to]);
  const [sources, setSources] = useState<SourceTotal[] | null>(null);
  useEffect(() => {
    let dead = false;
    api.listReservations({ statuses: ["booked", "checked_in", "checked_out", "cancelled", "no_show"], arrivingFrom: from, arrivingTo: to })
      .then((rows) => { if (!dead) setSources(totalsBySource(rows)); })
      .catch(() => { if (!dead) setSources(null); });
    return () => { dead = true; };
  }, [api, from, to]);

  const load = useCallback(async () => {
    try { setData(await api.getReport(from, to)); setError(""); } catch (e) { setError((e as Error).message); }
  }, [api, from, to]);
  useEffect(() => { load(); }, [load]);

  const period = from === to ? fmtDay(from) : `${fmtDay(from)} to ${fmtDay(to)}`;

  return (
    <>
      <div className="top"><div><h1>Reports</h1><p className="mute">Figures for {period}. Dates are India time.</p></div>
        <button className="btn sec" onClick={() => window.print()}>Print</button></div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 16 }}>
        {presets(today).map((p) => (
          <button key={p.label} className={"btn sm " + (p.from === from && p.to === to ? "" : "sec")} onClick={() => { setFrom(p.from); setTo(p.to); }}>{p.label}</button>
        ))}
        <input aria-label="From date" type="date" style={{ width: 160 }} value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} />
        <span className="mute">to</span>
        <input aria-label="To date" type="date" style={{ width: 160 }} value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} />
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 16 }}>
        <span className="sm mute">For your accountant (opens in Excel):</span>
        <button className="btn sm sec" disabled={offline} onClick={() => download("payments")}>Payments CSV</button>
        <button className="btn sm sec" disabled={offline} onClick={() => download("gst-invoices")}>GST invoices CSV</button>
        <button className="btn sm sec" disabled={offline} onClick={() => download("sales")}>Sales CSV</button>
        {offline && <span className="sm mute">Needs the internet.</span>}
      </div>
      {dlError && <div className="banner" role="alert">{dlError}</div>}

      {error && <div className="banner" role="alert">{error} <button className="btn sm sec" onClick={load}>Try again</button></div>}
      {!data && !error && <p className="mute">Loading…</p>}
      {data && (
        <div className="print-area rpt" style={{ display: "grid", gap: 16 }}>
          <div>
            <h3 style={{ margin: "0 0 8px" }}>Rooms right now</h3>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(150px,1fr))", gap: 12 }}>
              <Stat label="Occupancy" value={data.now.occupancy_pct + "%"} sub={`${data.now.in_house} of ${data.now.total_rooms - data.now.out_of_order} rooms`} />
              <Stat label="Arriving today" value={data.now.arrivals_today} />
              <Stat label="Leaving today" value={data.now.leaving_today} />
              <Stat label="Ready" value={data.now.ready} />
              <Stat label="Being cleaned" value={data.now.cleaning} />
              <Stat label="Out of order" value={data.now.out_of_order} />
            </div>
          </div>

          {sources && sources.length > 0 && (
            <div className="card">
              <h3 style={{ marginTop: 0 }}>Where bookings come from</h3>
              <p className="sm mute" style={{ marginTop: 0 }}>Bookings with arrival dates in this period. Cancelled bookings are left out. Value is nights x rate before tax.</p>
              <div style={{ overflowX: "auto" }}>
                <table className="mx tl" style={{ width: "100%", borderCollapse: "collapse" }}>
                  <thead><tr>{["Booked through", "Bookings", "Nights", "Value", "Share"].map((h) => <th key={h} style={{ textAlign: "left", padding: 8 }}>{h}</th>)}</tr></thead>
                  <tbody>{sources.map((s) => (
                    <tr key={s.source} style={{ borderTop: "1px solid var(--line, #B0C1DD)" }}>
                      <td style={{ padding: 8 }}><b>{s.label}</b></td><td style={{ padding: 8 }}>{s.bookings}</td><td style={{ padding: 8 }}>{s.nights}</td>
                      <td style={{ padding: 8 }}>{money(s.value)}</td><td style={{ padding: 8 }}>{s.share}%</td>
                    </tr>))}</tbody>
                </table>
              </div>
            </div>
          )}

          {stays && (() => {
            const ins: Insights = buildInsights(stays, from, to, data.now.total_rooms - data.now.out_of_order, commissionPct);
            const th = (h: string) => <th key={h} style={{ textAlign: "left", padding: 8 }}>{h}</th>;
            const td = { padding: 8 } as const;
            return (
              <div className="card">
                <h3 style={{ marginTop: 0 }}>Room performance</h3>
                <p className="sm mute" style={{ marginTop: 0 }}>Stays that happened in this period, before tax. Average rate is room revenue for each room-night sold. Revenue per room counts every room you could have sold.</p>
                <div style={{ display: "flex", gap: 24, flexWrap: "wrap", marginBottom: 12 }}>
                  <div><div className="sm mute">Rooms sold (nights)</div><b style={{ fontSize: 22 }}>{ins.roomNights}</b></div>
                  <div><div className="sm mute">Room revenue</div><b style={{ fontSize: 22 }}>{money(ins.roomRevenue)}</b></div>
                  <div><div className="sm mute">Average room rate</div><b style={{ fontSize: 22 }}>{money(ins.adr)}</b></div>
                  <div><div className="sm mute">Revenue per room</div><b style={{ fontSize: 22 }}>{money(ins.revpar)}</b></div>
                  <div><div className="sm mute">Occupancy</div><b style={{ fontSize: 22 }}>{ins.occupancyPct}%</b></div>
                </div>
                {ins.byType.length > 0 && (
                  <div style={{ overflowX: "auto" }}>
                    <table className="mx tl" style={{ width: "100%", borderCollapse: "collapse" }}>
                      <thead><tr>{["Room type", "Nights", "Revenue", "Average rate"].map(th)}</tr></thead>
                      <tbody>{ins.byType.map((t) => <tr key={t.type} style={{ borderTop: "1px solid var(--line, #B0C1DD)" }}><td style={td}><b>{t.type}</b></td><td style={td}>{t.nights}</td><td style={td}>{money(t.revenue)}</td><td style={td}>{money(t.adr)}</td></tr>)}</tbody>
                    </table>
                  </div>)}
                {ins.byRoom.length > 0 && <p className="sm" style={{ marginBottom: 0 }}><b>Best earning rooms:</b> {ins.byRoom.slice(0, 5).map((r) => `${r.room} (${money(r.revenue)})`).join(", ")}</p>}
                {ins.commission.length > 0 && (
                  <>
                    <h4 style={{ margin: "16px 0 4px" }}>Commission to pay</h4>
                    <div style={{ overflowX: "auto" }}>
                      <table className="mx tl" style={{ width: "100%", borderCollapse: "collapse" }}>
                        <thead><tr>{["Booked through", "Bookings", "Room revenue", "Commission %", "Commission"].map(th)}</tr></thead>
                        <tbody>{ins.commission.map((c) => <tr key={c.source} style={{ borderTop: "1px solid var(--line, #B0C1DD)" }}><td style={td}><b>{c.label}</b></td><td style={td}>{c.bookings}</td><td style={td}>{money(c.value)}</td><td style={td}>{c.pct}%</td><td style={td}>{money(c.amount)}</td></tr>)}
                          <tr style={{ borderTop: "2px solid var(--line, #B0C1DD)" }}><td style={td} colSpan={4}><b>Total</b></td><td style={td}><b>{money(ins.commissionTotal)}</b></td></tr></tbody>
                      </table>
                    </div>
                  </>)}
                {ins.commission.length === 0 && <p className="sm mute" style={{ marginBottom: 0 }}>To see how much commission you owe Booking.com, MakeMyTrip or an agent, set their percentage under Hotel setup, Rates and items.</p>}
              </div>);
          })()}

          {staff && staff.length > 0 && (
            <div className="card">
              <h3 style={{ marginTop: 0 }}>Collected by each person</h3>
              <p className="sm mute" style={{ marginTop: 0 }}>Payments recorded in this period, with refunds taken off. Use it to check each shift's cash.</p>
              <div style={{ overflowX: "auto" }}>
                <table className="mx tl" style={{ width: "100%", borderCollapse: "collapse" }}>
                  <thead><tr>{["Staff", "Payments", "Received", "Refunded", "Net"].map((h) => <th key={h} style={{ textAlign: "left", padding: 8 }}>{h}</th>)}</tr></thead>
                  <tbody>{staff.map((s) => <tr key={s.staff} style={{ borderTop: "1px solid var(--line, #B0C1DD)" }}><td style={{ padding: 8 }}><b>{s.staff}</b></td><td style={{ padding: 8 }}>{s.payments}</td><td style={{ padding: 8 }}>{money(s.received)}</td><td style={{ padding: 8 }}>{money(s.refunded)}</td><td style={{ padding: 8 }}>{money(s.net)}</td></tr>)}</tbody>
                </table>
              </div>
            </div>
          )}

          <div className="pics">
            <div className="card">
              <h3 style={{ marginTop: 0 }}>Occupancy now</h3>
              <div className="donut"><Ring pct={data.now.occupancy_pct} label="occupied" sub={`${data.now.in_house} of ${data.now.total_rooms - data.now.out_of_order} rooms`} />
                <ul className="legend"><li><i style={{ background: "var(--c1)" }} />In house<b>{data.now.in_house}</b></li><li><i style={{ background: "var(--line)" }} />Empty, can be sold<b>{Math.max(0, data.now.total_rooms - data.now.out_of_order - data.now.in_house)}</b></li><li><i style={{ background: "var(--c5)" }} />Out of order<b>{data.now.out_of_order}</b></li></ul></div>
            </div>
            <div className="card">
              <h3 style={{ marginTop: 0 }}>Where the rooms are</h3>
              <Donut centre={String(data.now.total_rooms)} parts={[
                { label: "In house", value: data.now.in_house, color: "var(--c1)" },
                { label: "Ready", value: data.now.ready, color: "var(--c2)" },
                { label: "Being cleaned", value: data.now.cleaning, color: "var(--c4)" },
                { label: "Out of order", value: data.now.out_of_order, color: "var(--c5)" },
              ]} />
            </div>
            {data.collected.by_mode.length > 0 && <div className="card">
              <h3 style={{ marginTop: 0 }}>How guests paid</h3>
              <Donut centre={money(data.collected.net)} parts={data.collected.by_mode.map((m, i) => ({ label: cap(m.mode), value: Math.max(0, m.amount), shown: money(m.amount), color: `var(--c${(i % 5) + 1})` }))} />
            </div>}
            {data.sales.by_category.length > 0 && <div className="card">
              <h3 style={{ marginTop: 0 }}>What sold (before tax)</h3>
              <HBars rows={data.sales.by_category.map((c, i) => ({ label: c.category === "room" ? "Room tariff" : cap(c.category), value: Math.max(0, c.taxable), shown: money(c.taxable), color: `var(--c${(i % 5) + 1})` }))} />
            </div>}
          </div>
          {trend && trend.length > 1 && <div className="card">
            <h3 style={{ marginTop: 0 }}>Money collected per day</h3>
            <p className="sm mute" style={{ margin: "0 0 6px" }}>{from === to ? "The last 7 days up to the date you picked." : "Each day in the dates you picked."}</p>
            {trend.some((x) => x.value > 0) ? <Columns items={trend} format={(n) => money(n)} /> : <p className="mute" style={{ margin: "10px 0 4px" }}>No payments in these days.</p>}
          </div>}

          <div className="card">
            <h3 style={{ marginTop: 0 }}>Money collected</h3>
            {data.collected.by_mode.length === 0 && <p className="mute">No payments in this period.</p>}
            {data.collected.by_mode.map((m) => <div className="sumrow" key={m.mode}><span>{cap(m.mode)}</span><span>{money(m.amount)}</span></div>)}
            {data.collected.refunded > 0 && <div className="sumrow"><span>Refunds included above</span><span>{money(data.collected.refunded)}</span></div>}
            <div className="sumrow t"><span>Total collected</span><span>{money(data.collected.net)}</span></div>
          </div>

          <div className="card">
            <h3 style={{ marginTop: 0 }}>Sales (before tax)</h3>
            {data.sales.by_category.length === 0 && <p className="mute">Nothing was posted to bills in this period.</p>}
            {data.sales.by_category.map((c) => <div className="sumrow" key={c.category}><span>{c.category === "room" ? "Room tariff" : cap(c.category)}</span><span>{money(c.taxable)}</span></div>)}
            <div className="sumrow t"><span>Total</span><span>{money(data.sales.taxable)}</span></div>
          </div>

          <div className="card">
            <h3 style={{ marginTop: 0 }}>GST invoices</h3>
            {data.invoices.count === 0 ? <p className="mute">No invoices issued in this period.</p> : (
              <>
                <div className="sumrow"><span>Invoices issued</span><span>{data.invoices.count}</span></div>
                <div className="sumrow"><span>Taxable value</span><span>{money(data.invoices.taxable)}</span></div>
                <div className="sumrow"><span>CGST</span><span>{money(data.invoices.cgst)}</span></div>
                <div className="sumrow"><span>SGST</span><span>{money(data.invoices.sgst)}</span></div>
                {data.invoices.igst > 0 && <div className="sumrow"><span>IGST</span><span>{money(data.invoices.igst)}</span></div>}
                <div className="sumrow t"><span>Invoice total</span><span>{money(data.invoices.total)}</span></div>
                <div style={{ marginTop: 12 }}>
                  {data.invoices.rows.map((i) => <div className="arr" key={i.invoice_no}><div><b>{i.invoice_no}</b> <span className="sm mute">· {i.customer_name}</span></div><span>{money(i.total)}</span></div>)}
                </div>
              </>
            )}
          </div>

          <div className="card">
            <h3 style={{ marginTop: 0 }}>Unpaid bills of guests in house</h3>
            {data.dues.rows.length === 0 ? <p className="mute">Every guest in house is fully paid up.</p> : (
              <>
                {data.dues.rows.map((d) => <div className="arr" key={d.room_number}><div><b>Room {d.room_number}</b> <span className="sm mute">· {d.guest_name}</span></div><span>{money(d.balance)}</span></div>)}
                <div className="sumrow t"><span>Total due</span><span>{money(data.dues.total)}</span></div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
