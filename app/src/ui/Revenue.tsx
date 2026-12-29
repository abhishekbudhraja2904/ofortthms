// Revenue: suggests a rate for each room type and night, and says why. The owner accepts with one tap; nothing changes by itself.
import React, { useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { BoardRoom, Day, ReservationRow, RoomType } from "../domain/types.ts";
import { readPricing, type Pricing } from "../domain/pricing.ts";
import { addDays, todayIn } from "../domain/availability.ts";
import { acceptSuggestion, acceptedRate, dayStats, dowProfile, DOW_NAMES, isRmsRule, kpis, pruneRms, readRms, revertSuggestion, suggestRate, sumDays, type CompRate, type RmsData, type RmsEvent, type Suggestion } from "../domain/rms.ts";
import { HotelCtx, fmtDay, useAction, useIsOffline, useToast } from "./kit.tsx";
import { Columns, HBars } from "./charts.tsx";
import { Loading } from "./fx.tsx";

export type RevenueView = "dashboard" | "suggest" | "calendar" | "rules";
const PAST = 90, AHEAD = 60, SHOW = 30;
const uid = () => Math.random().toString(36).slice(2, 9);
const rs = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
const pct = (n: number) => Math.round(n * 100) + "%";

export function RevenuePage({ api, view, canEdit, onChanged }: { api: DataApi; view: RevenueView; canEdit: boolean; onChanged: () => void }) {
  const hotel = useContext(HotelCtx);
  const offline = useIsOffline();
  const toast = useToast();
  const { busy, error, setError, run } = useAction();
  const [types, setTypes] = useState<RoomType[] | null>(null);
  const [rooms, setRooms] = useState<BoardRoom[]>([]);
  const [res, setRes] = useState<ReservationRow[]>([]);
  const [p, setP] = useState<Pricing>(readPricing(hotel?.pricing));
  const [typeSel, setTypeSel] = useState("");
  const [all, setAll] = useState(false);
  const today = todayIn();

  useEffect(() => { setP(readPricing(hotel?.pricing)); }, [hotel?.pricing]);
  const load = useCallback(async () => {
    const [t, b, r] = await Promise.all([api.listRoomTypes(), api.listRoomBoard(), api.listReservations({ statuses: ["booked", "checked_in", "checked_out"], arrivingFrom: addDays(today, -PAST - 30), arrivingTo: addDays(today, AHEAD) })]);
    setTypes(t); setRooms(b); setRes(r);
  }, [api, today]);
  useEffect(() => { load().catch((e) => setError((e as Error).message)); }, [load, setError]);

  const rms = useMemo(() => readRms(p.rms), [p.rms]);
  const days = useMemo(() => Array.from({ length: PAST + AHEAD }, (_, i) => addDays(today, i - PAST)), [today]);
  const t0 = PAST; // index of today
  const roomsByType = useMemo(() => { const m = new Map<string, number>(); for (const r of rooms) if (r.status !== "out_of_order") m.set(r.room_type_id, (m.get(r.room_type_id) ?? 0) + 1); return m; }, [rooms]);
  const stats = useMemo(() => dayStats(res, roomsByType, days), [res, roomsByType, days]);
  const prof = useMemo(() => dowProfile(days.slice(0, t0), new Map([...stats].map(([k, v]) => [k, v.slice(0, t0)]))), [days, stats, t0]);

  const suggestions = useMemo(() => {
    const out: Suggestion[] = [];
    for (let i = t0; i < t0 + SHOW; i++) for (const t of types ?? []) {
      const st = stats.get(t.id)?.[i]; if (!st || st.total === 0) continue;
      out.push(suggestRate({ day: days[i], today, typeId: t.id, typeName: t.name, baseRate: t.base_rate, sold: st.sold, total: st.total, pricing: p, rms, dow: prof }));
    }
    return out;
  }, [types, stats, days, today, p, rms, prof, t0]);

  const save = (next: Pricing, msg: string) => run(async () => { const n = pruneRms(next, today); await api.setPricing(n); setP(n); toast(msg); onChanged(); });
  const setRms = (next: RmsData, msg: string) => save({ ...p, rms: next }, msg);
  const dis = busy || offline || !canEdit;

  if (!types) return <>{error ? <div className="banner bad" role="alert">{error}</div> : <Loading />}</>;
  if (types.length === 0 || roomsByType.size === 0) return <><div className="top"><div><h1>Revenue</h1></div></div><div className="banner">Add your rooms first (Hotel setup, then Rooms and floors). Suggestions need rooms to count.</div></>;

  const head = (title: string, sub: string) => <div className="top"><div><h1>{title}</h1><p className="mute">{sub}</p></div></div>;
  const notices = <>
    {!canEdit && <div className="banner">Only the owner can accept suggestions or change these settings.</div>}
    {offline && <div className="banner">This page needs the internet to save changes.</div>}
    {error && <div className="banner bad" role="alert">{error}</div>}
  </>;

  /* ---------- Dashboard ---------- */
  if (view === "dashboard") {
    const last = kpis(stats, t0 - 30, t0 - 1), next = kpis(stats, t0, t0 + 29);
    const open = suggestions.filter((s) => s.direction !== "hold" && acceptedRate(p, s.typeId, s.day) === null);
    const raise = open.filter((s) => s.direction === "raise").length, lower = open.length - raise;
    const tile = (label: string, value: string, sub?: string) => <div className="card" style={{ padding: 14 }}><div style={{ fontSize: 24, fontWeight: 700 }}>{value}</div><div className="sm mute">{label}</div>{sub && <div className="sm mute">{sub}</div>}</div>;
    const wk = Array.from({ length: 14 }, (_, i) => { const t = sumDays(stats, t0 + i); return { label: fmtDay(days[t0 + i]).replace(/ \d{4}$/, ""), value: t.total ? Math.round((t.sold / t.total) * 100) : 0 }; });
    return <>
      {head("Revenue", "How full you are, what each room earns, and where a different rate could earn more.")}
      {notices}
      <div className="card" style={{ marginBottom: 14 }}>
        <h3 style={{ marginTop: 0 }}>{open.length ? `${open.length} rate ${open.length === 1 ? "suggestion" : "suggestions"} waiting` : "No rate changes suggested right now"}</h3>
        <p className="sm mute">{open.length ? `${raise} to raise, ${lower} to lower, for the next ${SHOW} nights. Nothing changes until you accept it.` : `For the next ${SHOW} nights your current rates look right for how full you are.`}</p>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 12 }}>
        {tile("Occupancy, last 30 nights", pct(last.occupancy))}
        {tile("Average rate sold, last 30 nights", last.sold ? rs(last.adr) : "-")}
        {tile("Revenue per available room", last.available ? rs(last.revpar) : "-", "last 30 nights")}
        {tile("Already booked, next 30 nights", pct(next.occupancy), next.sold ? `${rs(next.revenue)} on the books` : undefined)}
      </div>
      <div className="card" style={{ marginTop: 14 }}>
        <h3 style={{ marginTop: 0 }}>Rooms booked, next 14 nights (%)</h3>
        <Columns items={wk} format={(n) => n + "%"} />
      </div>
      <div className="card" style={{ marginTop: 14 }}>
        <h3 style={{ marginTop: 0 }}>Busiest days of the week</h3>
        <p className="sm mute">From the last {PAST} nights. Used to nudge rates on days that are usually busy or quiet.</p>
        {prof.overall === null ? <p className="mute">Not enough history yet.</p> : <HBars rows={[1, 2, 3, 4, 5, 6, 0].map((d) => ({ label: DOW_NAMES[d], value: Math.round((prof.avg[d] ?? 0) * 100), shown: prof.avg[d] === null ? "-" : pct(prof.avg[d]!) }))} />}
      </div>
    </>;
  }

  /* ---------- Suggestions ---------- */
  if (view === "suggest") {
    const list = suggestions.filter((s) => (!typeSel || s.typeId === typeSel) && (s.direction !== "hold" || acceptedRate(p, s.typeId, s.day) !== null));
    const open = list.filter((s) => acceptedRate(p, s.typeId, s.day) === null);
    const acceptAll = () => save(open.reduce((acc, s) => acceptSuggestion(acc, s), p), `${open.length} rates accepted`);
    return <>
      {head("Rate suggestions", `For the next ${SHOW} nights. Each one says why. Accepting sets that night's rate for that room type; the booking form, your booking page and the booking sites use it.`)}
      {notices}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12, alignItems: "center" }}>
        <select aria-label="Room type" value={typeSel} onChange={(e) => setTypeSel(e.target.value)}><option value="">All room types</option>{types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
        {open.length > 1 && <button className="btn sm" disabled={dis} onClick={acceptAll}>Accept all {open.length}</button>}
      </div>
      {list.length === 0 && <div className="card"><p className="mute" style={{ margin: 0 }}>No changes suggested. Your rates look right for how full you are.</p></div>}
      {(all ? list : list.slice(0, 15)).map((s) => {
        const acc = acceptedRate(p, s.typeId, s.day);
        return <div key={s.typeId + s.day} className="card" style={{ marginBottom: 10 }}>
          <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
            <div style={{ flex: 1, minWidth: 180 }}>
              <strong>{fmtDay(s.day)}</strong> <span className="mute">· {s.typeName}</span>
              <div className="sm mute">{s.sold} of {s.total} rooms booked{s.daysOut === 0 ? ", tonight" : `, ${s.daysOut} ${s.daysOut === 1 ? "day" : "days"} away`}</div>
            </div>
            <div style={{ textAlign: "right" }}>
              <div><span className="mute" style={{ textDecoration: acc === null ? "none" : "line-through" }}>{rs(s.current)}</span> → <strong style={{ fontSize: 18 }}>{rs(acc ?? s.suggested)}</strong></div>
              <div className="sm" style={{ color: s.direction === "raise" ? "#1E8E4E" : "#B26A00" }}>{acc !== null ? "Accepted" : `${s.changePct > 0 ? "+" : ""}${Math.round(s.changePct)}%`}</div>
            </div>
            {acc === null ? <button className="btn sm" disabled={dis} onClick={() => save(acceptSuggestion(p, s), "Rate accepted")}>Accept</button>
              : <button className="btn sm sec" disabled={dis} onClick={() => save(revertSuggestion(p, s.typeId, s.day), "Back to the normal rate")}>Undo</button>}
          </div>
          <ul className="sm mute" style={{ margin: "8px 0 0", paddingLeft: 18 }}>{s.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
        </div>;
      })}
      {list.length > 15 && <button className="btn sm sec" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${list.length}`}</button>}
    </>;
  }

  /* ---------- Demand calendar ---------- */
  if (view === "calendar") {
    const sel = typeSel || "";
    const cell = (i: number) => {
      const day = days[i];
      let sold = 0, total = 0;
      for (const [id, rows] of stats) if (!sel || sel === id) { sold += rows[i].sold; total += rows[i].total; }
      const occ = total ? sold / total : 0;
      const ev = rms.events.find((e) => day >= e.from && day <= e.to);
      const comps = rms.comps.filter((c) => c.day === day);
      const sug = suggestions.filter((s) => s.day === day && s.direction !== "hold" && (!sel || s.typeId === sel));
      return { day, occ, sold, total, ev, comps, sug };
    };
    const items = Array.from({ length: AHEAD }, (_, k) => cell(t0 + k));
    const shade = (o: number) => `rgba(46,120,238,${(0.08 + o * 0.5).toFixed(2)})`;
    return <>
      {head("Demand calendar", "How full each night is, with events and nearby hotel rates. Darker means fuller.")}
      {notices}
      <div style={{ marginBottom: 12 }}><select aria-label="Room type" value={typeSel} onChange={(e) => setTypeSel(e.target.value)}><option value="">All room types</option>{types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(112px,1fr))", gap: 8 }}>
        {items.map((c) => <div key={c.day} className="card" style={{ padding: 10, background: shade(c.occ) }} title={`${c.sold} of ${c.total} rooms`}>
          <div style={{ fontWeight: 700 }}>{fmtDay(c.day).replace(/ \d{4}$/, "")}</div>
          <div className="sm">{DOW_NAMES[new Date(c.day + "T00:00:00Z").getUTCDay()].slice(0, 3)} · {pct(c.occ)}</div>
          {c.ev && <div className="sm" style={{ fontWeight: 600 }}>{c.ev.name}</div>}
          {c.comps.length > 0 && <div className="sm mute">Nearby {rs(c.comps.reduce((a, b) => a + b.rate, 0) / c.comps.length)}</div>}
          {c.sug.length > 0 && <div className="sm" style={{ fontWeight: 600 }}>{c.sug.length} {c.sug.length === 1 ? "suggestion" : "suggestions"}</div>}
        </div>)}
      </div>
    </>;
  }

  /* ---------- Rules ---------- */
  return <RulesView types={types} rms={rms} p={p} dis={dis} notices={notices} head={head} setRms={setRms} save={save} today={today} setError={setError} />;
}

function RulesView({ types, rms, p, dis, notices, head, setRms, save, today, setError }: { types: RoomType[]; rms: RmsData; p: Pricing; dis: boolean; notices: React.ReactNode; head: (t: string, s: string) => React.ReactNode; setRms: (r: RmsData, m: string) => unknown; save: (p: Pricing, m: string) => unknown; today: Day; setError: (s: string) => void }) {
  const [ev, setEv] = useState<RmsEvent>({ id: uid(), name: "", from: today, to: today, liftPct: 10 });
  const [cr, setCr] = useState<{ day: Day; name: string; rate: string }>({ day: today, name: "", rate: "" });
  const [cap, setCap] = useState(String(rms.maxChangePct));
  useEffect(() => { setCap(String(rms.maxChangePct)); }, [rms.maxChangePct]);
  const numOrUndef = (v: string) => (v.trim() === "" ? undefined : Number(v));
  const setLimit = (typeId: string, key: "min" | "max", v: string) => {
    const n = numOrUndef(v);
    if (n !== undefined && !(n > 0)) return setError("Enter a rate in rupees.");
    const cur = { ...(rms.limits[typeId] ?? {}) }; if (n === undefined) delete cur[key]; else cur[key] = n;
    if (cur.min && cur.max && cur.min > cur.max) return setError("The lowest rate cannot be higher than the highest rate.");
    setRms({ ...rms, limits: { ...rms.limits, [typeId]: cur } }, "Limit saved");
  };
  const addEvent = () => {
    if (!ev.name.trim()) return setError("Give the event a name, for example Diwali or a wedding at the hall next door.");
    if (ev.to < ev.from) return setError("The last date must not be before the first date.");
    if (!Number.isFinite(ev.liftPct) || ev.liftPct < -50 || ev.liftPct > 100 || ev.liftPct === 0) return setError("Enter how much busier you expect it to be, as a percentage such as 10.");
    setRms({ ...rms, events: [...rms.events, { ...ev, name: ev.name.trim() }] }, "Event saved");
    setEv({ id: uid(), name: "", from: today, to: today, liftPct: 10 });
  };
  const addComp = () => {
    const rate = Number(cr.rate);
    if (!cr.name.trim()) return setError("Enter the name of the other hotel.");
    if (!(rate > 0)) return setError("Enter the rate they charge per night.");
    const c: CompRate = { id: uid(), day: cr.day, name: cr.name.trim(), rate };
    setRms({ ...rms, comps: [...rms.comps.filter((x) => !(x.day === c.day && x.name === c.name)), c].sort((a, b) => a.day.localeCompare(b.day)) }, "Rate saved");
    setCr({ ...cr, rate: "" });
  };
  const upcoming = rms.comps.filter((c) => c.day >= today);
  const accepted = p.rules.filter(isRmsRule);
  return <>
    {head("Revenue rules", "Set the limits suggestions must stay inside, and tell the system about events and nearby hotels.")}
    {notices}
    <div className="card" style={{ marginBottom: 14 }}>
      <h3 style={{ marginTop: 0 }}>Lowest and highest rate</h3>
      <p className="sm mute">A suggestion never goes outside these. Leave empty for no limit.</p>
      {types.map((t) => <div key={t.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "8px 0", borderTop: "1px solid var(--line, #B0C1DD)", flexWrap: "wrap" }}>
        <div style={{ flex: 1, minWidth: 120 }}><strong>{t.name}</strong><div className="sm mute">Normal rate {rs(t.base_rate)}</div></div>
        <label className="sm">Lowest <input type="number" min={0} style={{ width: 100 }} disabled={dis} defaultValue={rms.limits[t.id]?.min ?? ""} key={"min" + (rms.limits[t.id]?.min ?? "")} onBlur={(e) => { if ((e.target.value || "") !== String(rms.limits[t.id]?.min ?? "")) setLimit(t.id, "min", e.target.value); }} /></label>
        <label className="sm">Highest <input type="number" min={0} style={{ width: 100 }} disabled={dis} defaultValue={rms.limits[t.id]?.max ?? ""} key={"max" + (rms.limits[t.id]?.max ?? "")} onBlur={(e) => { if ((e.target.value || "") !== String(rms.limits[t.id]?.max ?? "")) setLimit(t.id, "max", e.target.value); }} /></label>
      </div>)}
      <div style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 10, flexWrap: "wrap" }}>
        <label className="sm">Most a night's rate may change from the normal rate (%) <input type="number" min={5} max={60} style={{ width: 80 }} disabled={dis} value={cap} onChange={(e) => setCap(e.target.value)} /></label>
        <button className="btn sm sec" disabled={dis || Number(cap) === rms.maxChangePct} onClick={() => { const n = Number(cap); if (!(n >= 5 && n <= 60)) return setError("Enter a number from 5 to 60."); setRms({ ...rms, maxChangePct: n }, "Saved"); }}>Save</button>
      </div>
    </div>

    <div className="card" style={{ marginBottom: 14 }}>
      <h3 style={{ marginTop: 0 }}>Events and holidays</h3>
      <p className="sm mute">Tell the system when you expect a rush, such as a festival, a wedding season or a match in town. Rates for those nights are nudged up by the percentage you enter.</p>
      {rms.events.length === 0 && <p className="mute">None yet.</p>}
      {rms.events.map((e) => <div key={e.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "8px 0", borderTop: "1px solid var(--line, #B0C1DD)" }}>
        <div style={{ flex: 1 }}><strong>{e.name}</strong><div className="sm mute">{fmtDay(e.from)} to {fmtDay(e.to)} · {e.liftPct > 0 ? "+" : ""}{e.liftPct}%</div></div>
        <button className="btn sm sec" disabled={dis} onClick={() => setRms({ ...rms, events: rms.events.filter((x) => x.id !== e.id) }, "Event removed")}>Remove</button>
      </div>)}
      <div className="row" style={{ marginTop: 10 }}>
        <div className="field"><label className="f" htmlFor="rv-en">Name</label><input id="rv-en" value={ev.name} disabled={dis} onChange={(e) => setEv({ ...ev, name: e.target.value })} /></div>
        <div className="field"><label className="f" htmlFor="rv-ef">From</label><input id="rv-ef" type="date" value={ev.from} disabled={dis} onChange={(e) => setEv({ ...ev, from: e.target.value, to: ev.to < e.target.value ? e.target.value : ev.to })} /></div>
        <div className="field"><label className="f" htmlFor="rv-et">To</label><input id="rv-et" type="date" value={ev.to} min={ev.from} disabled={dis} onChange={(e) => setEv({ ...ev, to: e.target.value })} /></div>
        <div className="field"><label className="f" htmlFor="rv-el">Busier by (%)</label><input id="rv-el" type="number" value={ev.liftPct} disabled={dis} onChange={(e) => setEv({ ...ev, liftPct: Number(e.target.value) })} /></div>
      </div>
      <button className="btn sm" disabled={dis} onClick={addEvent}>Add event</button>
    </div>

    <div className="card" style={{ marginBottom: 14 }}>
      <h3 style={{ marginTop: 0 }}>Nearby hotels' rates</h3>
      <p className="sm mute">Type in what hotels near you charge for a night (look them up on a booking site). Suggestions use it to avoid pricing far above, or well below, the neighbourhood.</p>
      {upcoming.length === 0 && <p className="mute">None yet.</p>}
      {upcoming.map((c) => <div key={c.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "8px 0", borderTop: "1px solid var(--line, #B0C1DD)" }}>
        <div style={{ flex: 1 }}><strong>{c.name}</strong><div className="sm mute">{fmtDay(c.day)} · {rs(c.rate)}</div></div>
        <button className="btn sm sec" disabled={dis} onClick={() => setRms({ ...rms, comps: rms.comps.filter((x) => x.id !== c.id) }, "Removed")}>Remove</button>
      </div>)}
      <div className="row" style={{ marginTop: 10 }}>
        <div className="field"><label className="f" htmlFor="rv-cn">Hotel</label><input id="rv-cn" value={cr.name} disabled={dis} onChange={(e) => setCr({ ...cr, name: e.target.value })} /></div>
        <div className="field"><label className="f" htmlFor="rv-cd">Night</label><input id="rv-cd" type="date" value={cr.day} disabled={dis} onChange={(e) => setCr({ ...cr, day: e.target.value })} /></div>
        <div className="field"><label className="f" htmlFor="rv-cr">Their rate (₹)</label><input id="rv-cr" type="number" min={0} value={cr.rate} disabled={dis} onChange={(e) => setCr({ ...cr, rate: e.target.value })} /></div>
      </div>
      <button className="btn sm" disabled={dis} onClick={addComp}>Add rate</button>
    </div>

    <div className="card">
      <h3 style={{ marginTop: 0 }}>Accepted suggestions</h3>
      {accepted.length === 0 ? <p className="mute" style={{ margin: 0 }}>None right now.</p> : <>
        <p className="sm mute">{accepted.length} nights are at a suggested rate. Remove them all to go back to your normal rates.</p>
        <button className="btn sm sec" disabled={dis} onClick={() => save({ ...p, rules: p.rules.filter((r) => !isRmsRule(r)) }, "Back to normal rates")}>Remove all accepted suggestions</button>
      </>}
    </div>
  </>;
}
