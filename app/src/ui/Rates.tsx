import React, { useContext, useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { RoomType } from "../domain/types.ts";
import type { Meal, Pricing, Rule } from "../domain/pricing.ts";
import { readPricing } from "../domain/pricing.ts";
import { todayIn } from "../domain/availability.ts";
import { HotelCtx, fmtDay, useAction, useIsOffline, useToast } from "./kit.tsx";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const uid = () => Math.random().toString(36).slice(2, 9);
const describe = (r: Rule, types: RoomType[]) => {
  const when = r.kind === "season" ? `${fmtDay(r.from!)} to ${fmtDay(r.to!)}${r.yearly ? ", every year" : ""}` : (r.days ?? []).map((d) => DAYS[d]).join(", ");
  const what = r.mode === "fixed" ? `₹${r.value.toLocaleString("en-IN")} a night` : r.mode === "percent" ? `${r.value >= 0 ? "+" : ""}${r.value}%` : `${r.value >= 0 ? "+" : "-"}₹${Math.abs(r.value).toLocaleString("en-IN")}`;
  const who = r.typeId ? types.find((t) => t.id === r.typeId)?.name ?? "one room type" : "all room types";
  return `${when} · ${what} · ${who}`;
};

/** Owner only: seasons, weekend rates and meal plans. The booking form uses these to fill in the rate. */
export function RatesPage({ api, canEdit, onChanged }: { api: DataApi; canEdit: boolean; onChanged: () => void }) {
  const hotel = useContext(HotelCtx);
  const offline = useIsOffline();
  const toast = useToast();
  const { busy, error, setError, run } = useAction();
  const [types, setTypes] = useState<RoomType[]>([]);
  const [p, setP] = useState<Pricing>(readPricing(hotel?.pricing));
  const [draft, setDraft] = useState<Rule | null>(null);
  const [meal, setMeal] = useState<{ name: string; perNight: number }>({ name: "", perNight: 0 });
  useEffect(() => { api.listRoomTypes().then(setTypes); }, [api]);
  useEffect(() => { setP(readPricing(hotel?.pricing)); }, [hotel?.pricing]);

  const save = (next: Pricing, msg: string) => run(async () => { await api.setPricing(next); setP(next); toast(msg); onChanged(); });

  const startRule = (kind: Rule["kind"]) => { const t = todayIn(); setDraft({ id: uid(), name: "", kind, from: t, to: t, yearly: false, days: kind === "weekend" ? [5, 6] : undefined, typeId: null, mode: kind === "weekend" ? "percent" : "fixed", value: 0 }); setError(""); };
  const commit = async () => {
    if (!draft) return;
    if (!draft.name.trim()) return setError("Give this rate a name, for example Diwali or Weekend.");
    if (draft.kind === "season" && (!draft.from || !draft.to || draft.to < draft.from)) return setError("The last date must not be before the first date.");
    if (draft.kind === "weekend" && !(draft.days ?? []).length) return setError("Pick at least one day of the week.");
    if (draft.mode === "fixed" && !(draft.value > 0)) return setError("Enter the rate per night.");
    const rules = p.rules.some((r) => r.id === draft.id) ? p.rules.map((r) => (r.id === draft.id ? draft : r)) : [...p.rules, draft];
    await save({ ...p, rules }, "Rate saved");
    setDraft(null);
  };
  const del = (r: Rule) => { if (window.confirm(`Delete "${r.name}"? Bookings already made keep their rate.`)) save({ ...p, rules: p.rules.filter((x) => x.id !== r.id) }, "Rate deleted"); };
  const addMeal = async () => {
    if (!meal.name.trim() || !(meal.perNight > 0)) return setError("Enter the meal plan name and its price per night.");
    await save({ ...p, meals: [...p.meals, { id: uid(), name: meal.name.trim(), perNight: meal.perNight } as Meal] }, "Meal plan saved");
    setMeal({ name: "", perNight: 0 });
  };

  const dis = busy || offline || !canEdit;
  return (
    <>
      <div className="top"><div><h1>Rates</h1><p className="mute">Set seasons, weekend rates and meal plans once. A new booking then fills in the right rate by itself. Staff can still change it for one booking.</p></div></div>
      {!canEdit && <div className="banner">Only the owner can change rates.</div>}
      {offline && <div className="banner">This page needs the internet.</div>}
      {error && <div className="banner bad" role="alert">{error}</div>}

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Seasons and weekends</h3>
        <p className="sm mute">Each room type has its normal rate under Rooms and floors. A season (a date range) wins over a weekend rate. A rate for one room type wins over a rate for all room types.</p>
        {p.rules.length === 0 && <p className="mute">No special rates yet. Every night is charged at the normal rate.</p>}
        {p.rules.map((r) => (
          <div key={r.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "8px 0", borderTop: "1px solid var(--line, #e3e6ec)" }}>
            <div style={{ flex: 1 }}><strong>{r.name}</strong> <span className="chip st-ready">{r.kind === "season" ? "Season" : "Weekend"}</span><div className="sm mute">{describe(r, types)}</div></div>
            <button className="btn sm sec" disabled={dis} onClick={() => { setDraft(r); setError(""); }}>Edit</button>
            <button className="btn sm sec" disabled={dis} onClick={() => del(r)}>Delete</button>
          </div>
        ))}
        {!draft && <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
          <button className="btn sm" disabled={dis} onClick={() => startRule("season")}>Add a season</button>
          <button className="btn sm sec" disabled={dis} onClick={() => startRule("weekend")}>Add a weekend rate</button>
        </div>}
        {draft && (
          <div className="card" style={{ marginTop: 12 }}>
            <div className="row">
              <div className="field"><label className="f" htmlFor="rt-name">Name</label><input id="rt-name" value={draft.name} placeholder={draft.kind === "season" ? "Diwali, Peak season..." : "Weekend"} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></div>
              <div className="field"><label className="f" htmlFor="rt-type">Applies to</label>
                <select id="rt-type" value={draft.typeId ?? ""} onChange={(e) => setDraft({ ...draft, typeId: e.target.value || null })}>
                  <option value="">All room types</option>{types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select></div>
            </div>
            {draft.kind === "season" ? (
              <div className="row">
                <div className="field"><label className="f" htmlFor="rt-from">First night</label><input id="rt-from" type="date" value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value, to: draft.to! < e.target.value ? e.target.value : draft.to })} /></div>
                <div className="field"><label className="f" htmlFor="rt-to">Last night</label><input id="rt-to" type="date" value={draft.to} min={draft.from} onChange={(e) => setDraft({ ...draft, to: e.target.value })} /></div>
              </div>
            ) : (
              <div className="field"><span className="f">Which nights</span>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {DAYS.map((n, i) => { const on = (draft.days ?? []).includes(i); return <button key={n} type="button" aria-pressed={on} className={"btn sm " + (on ? "" : "sec")} onClick={() => setDraft({ ...draft, days: on ? draft.days!.filter((d) => d !== i) : [...(draft.days ?? []), i] })}>{n}</button>; })}
                </div>
                <p className="sm mute" style={{ marginTop: 4 }}>The night counts from the evening of that day. Friday and Saturday are the usual weekend nights.</p>
              </div>
            )}
            {draft.kind === "season" && <label style={{ display: "flex", gap: 8, alignItems: "center", margin: "6px 0" }}><input type="checkbox" style={{ width: "auto" }} checked={!!draft.yearly} onChange={(e) => setDraft({ ...draft, yearly: e.target.checked })} /> Repeat every year on these dates</label>}
            <div className="row">
              <div className="field"><label className="f" htmlFor="rt-mode">Rate</label>
                <select id="rt-mode" value={draft.mode} onChange={(e) => setDraft({ ...draft, mode: e.target.value as Rule["mode"] })}>
                  <option value="fixed">Fixed rate per night (₹)</option><option value="percent">Percent more or less than normal</option><option value="add">Rupees more or less than normal</option>
                </select></div>
              <div className="field"><label className="f" htmlFor="rt-val">{draft.mode === "fixed" ? "Rate per night (₹)" : draft.mode === "percent" ? "Percent (use minus for less)" : "Rupees (use minus for less)"}</label><input id="rt-val" type="number" value={draft.value} onChange={(e) => setDraft({ ...draft, value: Number(e.target.value) })} /></div>
            </div>
            <div style={{ display: "flex", gap: 8 }}><button className="btn" disabled={busy} onClick={commit}>Save rate</button><button className="btn sec" onClick={() => { setDraft(null); setError(""); }}>Cancel</button></div>
          </div>
        )}
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h3 style={{ marginTop: 0 }}>Meal plans</h3>
        <p className="sm mute">Optional extras added to each night, for example breakfast. Staff pick one on the booking form.</p>
        {p.meals.length === 0 && <p className="mute">No meal plans yet.</p>}
        {p.meals.map((m) => (
          <div key={m.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "8px 0", borderTop: "1px solid var(--line, #e3e6ec)" }}>
            <div style={{ flex: 1 }}><strong>{m.name}</strong> <span className="mute">· ₹{m.perNight.toLocaleString("en-IN")} per night</span></div>
            <button className="btn sm sec" disabled={dis} onClick={() => save({ ...p, meals: p.meals.filter((x) => x.id !== m.id) }, "Meal plan deleted")}>Delete</button>
          </div>
        ))}
        <div className="row" style={{ marginTop: 10, alignItems: "flex-end" }}>
          <div className="field"><label className="f" htmlFor="ml-name">Name</label><input id="ml-name" value={meal.name} placeholder="Breakfast" onChange={(e) => setMeal({ ...meal, name: e.target.value })} /></div>
          <div className="field"><label className="f" htmlFor="ml-amt">Price per night (₹)</label><input id="ml-amt" type="number" value={meal.perNight || ""} onChange={(e) => setMeal({ ...meal, perNight: Number(e.target.value) })} /></div>
          <div className="field"><button className="btn" disabled={dis} onClick={addMeal}>Add</button></div>
        </div>
      </div>
    </>
  );
}
