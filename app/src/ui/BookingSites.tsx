// Booking sites: is the hotel connected to Booking.com and the others (through Channex), what did they bring, and what do they still owe.
import React, { useCallback, useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { SiteMoneyRow, SitePayout, SitesOverview } from "../domain/types.ts";
import { addDays, todayIn } from "../domain/availability.ts";
import { fmtDay, useAction, useIsOffline, useToast } from "./kit.tsx";
import { HoldButton, Loading } from "./fx.tsx";
import { money } from "./Billing.tsx";

const ago = (iso: string | null) => {
  if (!iso) return "never";
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 60 * 24) return `${Math.round(m / 60)} hours ago`;
  return `${Math.round(m / 1440)} days ago`;
};

export function BookingSitesPage({ api }: { api: DataApi }) {
  const offline = useIsOffline();
  const toast = useToast();
  const { busy, error, setError, run } = useAction();
  const [ov, setOv] = useState<SitesOverview | null>(null);
  const [rows, setRows] = useState<SiteMoneyRow[]>([]);
  const [pays, setPays] = useState<SitePayout[]>([]);
  const [from, setFrom] = useState(addDays(todayIn(), -30));
  const [to, setTo] = useState(addDays(todayIn(), 90));
  const [pay, setPay] = useState({ source: "", amount: "", paid_on: todayIn(), note: "" });
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    try {
      const [o, m, p] = await Promise.all([api.getSitesOverview(), api.getSiteMoney(from, to), api.listSitePayouts()]);
      setOv(o); setRows(m); setPays(p); setError("");
    } catch (e) { setError((e as Error).message); }
    setLoaded(true);
  }, [api, from, to, setError]);
  useEffect(() => { load(); }, [load]);

  const addPay = async () => {
    const amount = Number(pay.amount);
    const ok = await run(async () => { await api.addSitePayout(pay.source, amount, pay.paid_on, pay.note); return true; });
    if (ok) { toast("Payment saved"); setPay({ ...pay, amount: "", note: "" }); await load(); }
  };
  const del = async (p: SitePayout) => { const ok = await run(async () => { await api.deleteSitePayout(p.id); return true; }); if (ok) { toast("Payment deleted"); await load(); } };
  const setAdults = async (id: string, n: number) => { const ok = await run(async () => { await api.setRoomTypeAdults(id, n); return true; }); if (ok) { toast("Saved. Booking sites will be told."); await load(); } };

  if (!loaded) return <Loading />;
  const totalOut = rows.reduce((s, r) => s + r.outstanding, 0);
  return (
    <>
      <div className="top"><div><h1>Booking sites</h1><p className="mute">Whether your hotel is connected to Booking.com, MakeMyTrip and the others, what they have brought in, and what they still owe you.</p></div></div>
      {offline && <div className="banner">This page needs the internet.</div>}
      {error && <div className="banner bad" role="alert">{error}</div>}

      {ov && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h3 style={{ marginTop: 0 }}>Connection</h3>
          {!ov.linked ? (
            <p style={{ margin: 0 }}>Your hotel is not connected to the booking sites yet. Ask OFORT to connect it. Until then, bookings from the sites are entered by hand.</p>
          ) : (
            <>
              <p style={{ margin: "0 0 6px" }}><span className="chip st-ready">Connected</span> Rooms and prices last sent {ago(ov.last_ok_at)}{ov.pending ? ". A change is waiting to be sent." : "."}</p>
              {ov.last_error && <p className="sm" style={{ color: "var(--red, #e57373)", margin: "0 0 6px" }}>The last send had a problem: {ov.last_error}. It will try again by itself.</p>}
            </>
          )}
          {ov.sites.length > 0 ? (
            <p className="sm mute" style={{ marginBottom: 0 }}>Bookings have come from: {ov.sites.map((s) => `${s.label} (${s.bookings}, latest ${ago(s.last_at)})`).join(", ")}.</p>
          ) : ov.linked && <p className="sm mute" style={{ marginBottom: 0 }}>No booking has come from a site yet.</p>}
        </div>
      )}

      {ov && ov.room_types.length > 0 && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h3 style={{ marginTop: 0 }}>Room types as the sites see them</h3>
          <p className="sm mute">The sites are told how many rooms you have of each type and how many adults one room holds. Change the adults here and the sites are updated.</p>
          {ov.room_types.map((t) => (
            <div key={t.id} className="arr">
              <div><b>{t.name}</b> <span className="sm mute">· {t.rooms} room{t.rooms === 1 ? "" : "s"} · {t.linked ? "connected" : ov.linked ? "not connected yet" : "not connected"}</span></div>
              <label className="sm" style={{ display: "flex", gap: 8, alignItems: "center" }}>Adults per room
                <select aria-label={`Adults per room, ${t.name}`} disabled={busy || offline} value={t.max_adults} onChange={(e) => setAdults(t.id, Number(e.target.value))} style={{ width: 70 }}>
                  {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
            </div>
          ))}
        </div>
      )}

      <div className="card" style={{ marginBottom: 16 }}>
        <h3 style={{ marginTop: 0 }}>What the sites owe you {totalOut > 0 && <span className="chip st-ready">{money(totalOut)} waiting</span>}</h3>
        <p className="sm mute">Some bookings are paid to the site by the guest (the site then pays you later). Others are paid by the guest at your hotel. "Owes you" counts guests who have checked out: what the site collected, less its commission, less what it has already paid you. Set each site's commission under Rates and items.</p>
        <div className="row">
          <div className="field"><label className="f" htmlFor="sm-from">Check-ins from</label><input id="sm-from" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></div>
          <div className="field"><label className="f" htmlFor="sm-to">to</label><input id="sm-to" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></div>
        </div>
        {rows.length === 0 ? <p className="mute">No booking from a site yet.</p> : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr style={{ textAlign: "left" }}><th>Site</th><th>Bookings</th><th>Site collected</th><th>You collect</th><th>Commission</th><th>Paid to you</th><th>Owes you</th></tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.source} style={{ borderTop: "1px solid var(--line, #B0C1DD)" }}>
                  <td style={{ padding: "8px 8px 8px 0" }}><b>{r.label}</b>{r.cancelled > 0 && <div className="sm mute">{r.cancelled} cancelled</div>}</td>
                  <td>{r.bookings}</td><td>{money(r.site_collects)}</td><td>{money(r.hotel_collects)}</td>
                  <td>{r.commission_pct > 0 ? `${money(r.commission)} (${r.commission_pct}%)` : <span className="mute">not set</span>}</td>
                  <td>{money(r.paid_ever)}</td><td><b>{money(r.outstanding)}</b></td>
                </tr>))}</tbody>
            </table>
          </div>
        )}
      </div>

      {rows.length > 0 && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Payments from the sites</h3>
          <p className="sm mute">When a site sends you money, write it down here so "Owes you" goes down.</p>
          <div className="row">
            <div className="field"><label className="f" htmlFor="sp-src">Site</label>
              <select id="sp-src" value={pay.source} onChange={(e) => setPay({ ...pay, source: e.target.value })}><option value="">Choose…</option>{rows.map((r) => <option key={r.source} value={r.source}>{r.label}</option>)}</select></div>
            <div className="field"><label className="f" htmlFor="sp-amt">Amount received (₹)</label><input id="sp-amt" type="number" min={0} inputMode="decimal" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} /></div>
            <div className="field"><label className="f" htmlFor="sp-on">Date it arrived</label><input id="sp-on" type="date" max={todayIn()} value={pay.paid_on} onChange={(e) => setPay({ ...pay, paid_on: e.target.value })} /></div>
          </div>
          <div className="field"><label className="f" htmlFor="sp-note">Note (optional)</label><input id="sp-note" value={pay.note} maxLength={200} placeholder="Bank reference, month paid for…" onChange={(e) => setPay({ ...pay, note: e.target.value })} /></div>
          <button className="btn" disabled={busy || offline || !pay.source || !(Number(pay.amount) > 0)} onClick={addPay}>Save payment</button>
          {pays.length > 0 && <div style={{ marginTop: 14 }}>{pays.map((p) => (
            <div key={p.id} className="arr">
              <div><b>{p.label}</b> · {money(p.amount)} <span className="sm mute">· {fmtDay(p.paid_on)}{p.note ? ` · ${p.note}` : ""}</span></div>
              <HoldButton className="btn sm sec" disabled={busy || offline} onConfirm={() => del(p)}>Delete</HoldButton>
            </div>))}</div>}
        </div>
      )}
    </>
  );
}
