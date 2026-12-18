import React, { useContext, useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { RoomType } from "../domain/types.ts";
import type { Company, Item, Meal, Pricing, Rule, StayRule } from "../domain/pricing.ts";
import { readPricing } from "../domain/pricing.ts";
import { todayIn } from "../domain/availability.ts";
import { SOURCES } from "../domain/sources.ts";
import { HotelCtx, fmtDay, useAction, useIsOffline, useToast } from "./kit.tsx";
import { HoldButton } from "./fx.tsx";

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

  const [item, setItem] = useState<{ name: string; category: Item["category"]; price: number; gst: string }>({ name: "", category: "minibar", price: 0, gst: "" });
  const [co, setCo] = useState<{ name: string; gstin: string }>({ name: "", gstin: "" });
  const addItem = async () => {
    if (!item.name.trim() || !(item.price > 0)) return setError("Enter the item name and its price.");
    await save({ ...p, items: [...(p.items ?? []), { id: uid(), name: item.name.trim(), category: item.category, price: item.price, gst: item.gst === "" ? undefined : Number(item.gst) } as Item] }, "Item saved");
    setItem({ ...item, name: "", price: 0, gst: "" });
  };
  const addCompany = async () => {
    if (!co.name.trim()) return setError("Enter the company name.");
    if (!/^[0-9A-Z]{15}$/.test(co.gstin)) return setError("A GSTIN has 15 letters and digits.");
    await save({ ...p, companies: [...(p.companies ?? []), { id: uid(), name: co.name.trim(), gstin: co.gstin } as Company] }, "Company saved");
    setCo({ name: "", gstin: "" });
  };
  const [stay, setStay] = useState<StayRule | null>(null);
  const startStay = () => { const t = todayIn(); setStay({ id: uid(), name: "", typeId: null, from: t, to: t }); setError(""); };
  const describeStay = (r: StayRule) => {
    const bits = [r.stopSell ? "Stop selling" : "", r.minStay && r.minStay > 1 ? `Minimum ${r.minStay} nights` : "", r.maxStay ? `Longest stay ${r.maxStay} nights` : "", r.noArrival ? "No arrivals" : "", r.noDeparture ? "No departures" : ""].filter(Boolean);
    return `${fmtDay(r.from)} to ${fmtDay(r.to)} · ${bits.join(", ") || "no limit"} · ${r.typeId ? types.find((t) => t.id === r.typeId)?.name ?? "one room type" : "all room types"}`;
  };
  const commitStay = async () => {
    if (!stay) return;
    if (!stay.name.trim()) return setError("Give this rule a name, for example Diwali or Closed for repairs.");
    if (!stay.from || !stay.to || stay.to < stay.from) return setError("The last date must not be before the first date.");
    if (!stay.stopSell && !(stay.minStay && stay.minStay > 1) && !stay.maxStay && !stay.noArrival && !stay.noDeparture) return setError("Choose what this rule does: a minimum stay, a longest stay, stop selling, no arrivals or no departures.");
    if (stay.minStay && stay.maxStay && stay.minStay > stay.maxStay) return setError("The minimum stay cannot be longer than the longest stay.");
    const list = p.stay ?? [];
    await save({ ...p, stay: list.some((r) => r.id === stay.id) ? list.map((r) => (r.id === stay.id ? stay : r)) : [...list, stay] }, "Stay rule saved");
    setStay(null);
  };
  const dis = busy || offline || !canEdit;
  return (
    <>
      <div className="top"><div><h1>Rates and items</h1><p className="mute">Set seasons, weekend rates and meal plans once. A new booking then fills in the right rate by itself. Staff can still change it for one booking.</p></div></div>
      {!canEdit && <div className="banner">Only the owner can change rates.</div>}
      {offline && <div className="banner">This page needs the internet.</div>}
      {error && <div className="banner bad" role="alert">{error}</div>}

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Seasons and weekends</h3>
        <p className="sm mute">Each room type has its normal rate under Rooms and floors. A season (a date range) wins over a weekend rate. A rate for one room type wins over a rate for all room types.</p>
        {p.rules.length === 0 && <p className="mute">No special rates yet. Every night is charged at the normal rate.</p>}
        {p.rules.map((r) => (
          <div key={r.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "8px 0", borderTop: "1px solid var(--line, #B0C1DD)" }}>
            <div style={{ flex: 1 }}><strong>{r.name}</strong> <span className="chip st-ready">{r.kind === "season" ? "Season" : "Weekend"}</span><div className="sm mute">{describe(r, types)}</div></div>
            <button className="btn sm sec" disabled={dis} onClick={() => { setDraft(r); setError(""); }}>Edit</button>
            <HoldButton className="btn sm sec" disabled={dis} onConfirm={() => del(r)}>Delete</HoldButton>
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
        <h3 style={{ marginTop: 0 }}>Stay rules</h3>
        <p className="sm mute">Limits for some dates: a minimum number of nights, a longest stay, stop selling, or no arrivals or departures. They are sent to Booking.com and the other sites, and your own online booking follows them. Staff can still make a booking by hand.</p>
        {(p.stay ?? []).length === 0 && <p className="mute">No stay rules. Any stay can be booked.</p>}
        {(p.stay ?? []).map((r) => (
          <div key={r.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "8px 0", borderTop: "1px solid var(--line, #B0C1DD)" }}>
            <div style={{ flex: 1 }}><strong>{r.name}</strong><div className="sm mute">{describeStay(r)}</div></div>
            <button className="btn sm sec" disabled={dis} onClick={() => { setStay(r); setError(""); }}>Edit</button>
            <HoldButton className="btn sm sec" disabled={dis} onConfirm={() => save({ ...p, stay: (p.stay ?? []).filter((x) => x.id !== r.id) }, "Stay rule deleted")}>Delete</HoldButton>
          </div>
        ))}
        {!stay && <button className="btn sm" style={{ marginTop: 10 }} disabled={dis} onClick={startStay}>Add a stay rule</button>}
        {stay && (
          <div className="card" style={{ marginTop: 12 }}>
            <div className="row">
              <div className="field"><label className="f" htmlFor="st-name">Name</label><input id="st-name" value={stay.name} placeholder="Diwali, Closed for repairs…" onChange={(e) => setStay({ ...stay, name: e.target.value })} /></div>
              <div className="field"><label className="f" htmlFor="st-type">Applies to</label>
                <select id="st-type" value={stay.typeId ?? ""} onChange={(e) => setStay({ ...stay, typeId: e.target.value || null })}><option value="">All room types</option>{types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
            </div>
            <div className="row">
              <div className="field"><label className="f" htmlFor="st-from">First night</label><input id="st-from" type="date" value={stay.from} onChange={(e) => setStay({ ...stay, from: e.target.value, to: stay.to < e.target.value ? e.target.value : stay.to })} /></div>
              <div className="field"><label className="f" htmlFor="st-to">Last night</label><input id="st-to" type="date" value={stay.to} min={stay.from} onChange={(e) => setStay({ ...stay, to: e.target.value })} /></div>
            </div>
            <div className="row">
              <div className="field"><label className="f" htmlFor="st-min">Minimum nights (counted from the night the guest arrives)</label><input id="st-min" type="number" min={1} max={60} value={stay.minStay ?? ""} placeholder="No minimum" onChange={(e) => setStay({ ...stay, minStay: e.target.value === "" ? undefined : Math.max(1, Math.floor(Number(e.target.value))) })} /></div>
              <div className="field"><label className="f" htmlFor="st-max">Longest stay (nights)</label><input id="st-max" type="number" min={1} max={365} value={stay.maxStay ?? ""} placeholder="No limit" onChange={(e) => setStay({ ...stay, maxStay: e.target.value === "" ? undefined : Math.max(1, Math.floor(Number(e.target.value))) })} /></div>
            </div>
            <div style={{ display: "grid", gap: 6, margin: "6px 0 12px" }}>
              <label><input type="checkbox" checked={!!stay.stopSell} onChange={(e) => setStay({ ...stay, stopSell: e.target.checked })} /> Stop selling these nights (no one can book them)</label>
              <label><input type="checkbox" checked={!!stay.noArrival} onChange={(e) => setStay({ ...stay, noArrival: e.target.checked })} /> No arrivals on these dates</label>
              <label><input type="checkbox" checked={!!stay.noDeparture} onChange={(e) => setStay({ ...stay, noDeparture: e.target.checked })} /> No departures on these dates (check-out day)</label>
            </div>
            <div style={{ display: "flex", gap: 8 }}><button className="btn" disabled={busy} onClick={commitStay}>Save rule</button><button className="btn sec" onClick={() => { setStay(null); setError(""); }}>Cancel</button></div>
          </div>
        )}
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h3 style={{ marginTop: 0 }}>Meal plans</h3>
        <p className="sm mute">Optional extras added to each night, for example breakfast. Staff pick one on the booking form.</p>
        {p.meals.length === 0 && <p className="mute">No meal plans yet.</p>}
        {p.meals.map((m) => (
          <div key={m.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "8px 0", borderTop: "1px solid var(--line, #B0C1DD)" }}>
            <div style={{ flex: 1 }}><strong>{m.name}</strong> <span className="mute">· ₹{m.perNight.toLocaleString("en-IN")} per night</span></div>
            <HoldButton className="btn sm sec" disabled={dis} onConfirm={() => save({ ...p, meals: p.meals.filter((x) => x.id !== m.id) }, "Meal plan deleted")}>Delete</HoldButton>
          </div>
        ))}
        <div className="row" style={{ marginTop: 10, alignItems: "flex-end" }}>
          <div className="field"><label className="f" htmlFor="ml-name">Name</label><input id="ml-name" value={meal.name} placeholder="Breakfast" onChange={(e) => setMeal({ ...meal, name: e.target.value })} /></div>
          <div className="field"><label className="f" htmlFor="ml-amt">Price per night (₹)</label><input id="ml-amt" type="number" value={meal.perNight || ""} onChange={(e) => setMeal({ ...meal, perNight: Number(e.target.value) })} /></div>
          <div className="field"><button className="btn" disabled={dis} onClick={addMeal}>Add</button></div>
        </div>
      </div>
      <div className="card" style={{ marginTop: 16 }}>
        <h3 style={{ marginTop: 0 }}>Items you sell</h3>
        <p className="sm mute">Water, laundry, snacks. They appear as buttons on a guest's bill, so adding one takes a single tap. Leave GST empty to use the hotel's usual rate.</p>
        {(p.items ?? []).length === 0 && <p className="mute">No items yet.</p>}
        {(p.items ?? []).map((it) => (
          <div key={it.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "8px 0", borderTop: "1px solid var(--line, #B0C1DD)" }}>
            <div style={{ flex: 1 }}><strong>{it.name}</strong> <span className="mute">· ₹{it.price.toLocaleString("en-IN")} · {it.category}{it.gst !== undefined ? ` · GST ${it.gst}%` : ""}</span></div>
            <HoldButton className="btn sm sec" disabled={dis} onConfirm={() => save({ ...p, items: (p.items ?? []).filter((x) => x.id !== it.id) }, "Item deleted")}>Delete</HoldButton>
          </div>
        ))}
        <div className="row" style={{ marginTop: 10, alignItems: "flex-end", flexWrap: "wrap" }}>
          <div className="field"><label className="f" htmlFor="it-name">Name</label><input id="it-name" value={item.name} placeholder="Water bottle" onChange={(e) => setItem({ ...item, name: e.target.value })} /></div>
          <div className="field"><label className="f" htmlFor="it-cat">Kind</label><select id="it-cat" value={item.category} onChange={(e) => setItem({ ...item, category: e.target.value as Item["category"] })}>{["food", "laundry", "minibar", "service", "other"].map((c) => <option key={c} value={c}>{c}</option>)}</select></div>
          <div className="field"><label className="f" htmlFor="it-price">Price (₹)</label><input id="it-price" type="number" value={item.price || ""} onChange={(e) => setItem({ ...item, price: Number(e.target.value) })} /></div>
          <div className="field"><label className="f" htmlFor="it-gst">GST %</label><input id="it-gst" type="number" value={item.gst} placeholder="usual" onChange={(e) => setItem({ ...item, gst: e.target.value })} /></div>
          <div className="field"><button className="btn" disabled={dis} onClick={addItem}>Add</button></div>
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h3 style={{ marginTop: 0 }}>Commission you pay</h3>
        <p className="sm mute">The percentage each site or agent takes. Reports then show how much commission you owe for the period. Leave empty if you pay none.</p>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))", gap: 10 }}>
          {SOURCES.filter((s) => s.site || s.id === "travel_agent").filter((s) => s.id !== "online").map((s) => (
            <div className="field" key={s.id}><label className="f" htmlFor={"cm-" + s.id}>{s.label} %</label>
              <input id={"cm-" + s.id} type="number" min={0} max={100} disabled={dis} defaultValue={p.commission?.[s.id] ?? ""} key={String(p.commission?.[s.id] ?? "")}
                onBlur={(e) => { const v = e.target.value === "" ? 0 : Number(e.target.value); if (v === (p.commission?.[s.id] ?? 0)) return; if (!(v >= 0 && v <= 100)) return setError("Commission must be between 0 and 100."); save({ ...p, commission: { ...(p.commission ?? {}), [s.id]: v } }, "Commission saved"); }} /></div>
          ))}
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h3 style={{ marginTop: 0 }}>Companies</h3>
        <p className="sm mute">Companies you bill. On the bill, pick one and the invoice is made out to the company with its GSTIN, so it can claim the tax.</p>
        {(p.companies ?? []).length === 0 && <p className="mute">No companies yet.</p>}
        {(p.companies ?? []).map((c) => (
          <div key={c.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "8px 0", borderTop: "1px solid var(--line, #B0C1DD)" }}>
            <div style={{ flex: 1 }}><strong>{c.name}</strong> <span className="mute">· GSTIN {c.gstin}</span></div>
            <HoldButton className="btn sm sec" disabled={dis} onConfirm={() => save({ ...p, companies: (p.companies ?? []).filter((x) => x.id !== c.id) }, "Company deleted")}>Delete</HoldButton>
          </div>
        ))}
        <div className="row" style={{ marginTop: 10, alignItems: "flex-end" }}>
          <div className="field"><label className="f" htmlFor="co-name">Company name</label><input id="co-name" value={co.name} onChange={(e) => setCo({ ...co, name: e.target.value })} /></div>
          <div className="field"><label className="f" htmlFor="co-gstin">GSTIN</label><input id="co-gstin" maxLength={15} value={co.gstin} onChange={(e) => setCo({ ...co, gstin: e.target.value.toUpperCase() })} /></div>
          <div className="field"><button className="btn" disabled={dis} onClick={addCompany}>Add</button></div>
        </div>
      </div>
    </>
  );
}
