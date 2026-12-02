import React, { useState } from "react";
import {
  STEP_TITLES, activeAreas, buildSetupPayload, defaultSetup, floorLabel, floorNumbers, groupOpens, roomNumber,
  roomsOnFloor, setupRooms, validateStep,
} from "../domain/setup.ts";
import type { SetupState } from "../domain/setup.ts";
import { inr } from "../domain/availability.ts";
import type { DataApi } from "../data/api.ts";
import { useAction } from "./kit.tsx";

type Set = (f: (s: SetupState) => void) => void;

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="field"><label className="f">{label}</label>{children}</div>;
}

function Stepper({ value, min, max, onChange, label }: { value: number; min: number; max: number; onChange: (n: number) => void; label: string }) {
  return (
    <div className="stepper">
      <button type="button" aria-label={label + " less"} onClick={() => onChange(Math.max(min, value - 1))}>−</button>
      <b>{value}</b>
      <button type="button" aria-label={label + " more"} onClick={() => onChange(Math.min(max, value + 1))}>+</button>
    </div>
  );
}

export function Wizard({ api, onDone }: { api: DataApi; onDone: () => void }) {
  const [s, setS] = useState<SetupState>(defaultSetup);
  const [step, setStep] = useState(0);
  const [problem, setProblem] = useState("");
  const { busy, error, run } = useAction();
  const set: Set = (f) => setS((old) => { const n = structuredClone(old); f(n); return n; });
  const uid = (p: string, n: SetupState) => p + n.nextId++;

  const next = () => {
    const m = validateStep(s, step);
    if (m) return setProblem(m);
    setProblem(""); setStep(step + 1);
  };
  const finish = async () => {
    for (let i = 0; i < STEP_TITLES.length - 1; i++) {
      const m = validateStep(s, i);
      if (m) { setStep(i); return setProblem(m); }
    }
    const ok = await run(async () => { await api.createHotelFromSetup(buildSetupPayload(s)); return true; });
    if (ok) onDone();
  };

  return (
    <div className="wz">
      <aside>
        <div className="brand"><img src="logo-dark.svg" alt="" /><div><b>OFORTT</b><small>HMS</small></div></div>
        <p className="sm" style={{ marginTop: 10, color: "#9DB2D8" }}>Let's set up your hotel. About 5 minutes.</p>
        <ol>
          {STEP_TITLES.map((t, i) => (
            <li key={t} className={i === step ? "on" : i < step ? "done" : ""}><i>{i < step ? "✓" : i + 1}</i>{t}</li>
          ))}
        </ol>
      </aside>
      <section>
        <div className="wzc">
          <h1>{STEP_TITLES[step]}</h1>
          <div className="card" style={{ marginTop: 18 }}>
            {step === 0 && <StepHotel s={s} set={set} />}
            {step === 1 && <StepTypes s={s} set={set} uid={uid} />}
            {step === 2 && <StepRooms s={s} set={set} />}
            {step === 3 && <StepAreas s={s} set={set} uid={uid} />}
            {step === 4 && <StepAccess s={s} set={set} uid={uid} />}
            {step === 5 && <StepBilling s={s} set={set} />}
            {step === 6 && <StepReview s={s} />}
          </div>
          <div className="err" role="alert">{problem || error}</div>
          <div className="foot">
            <button className="btn sec" disabled={step === 0 || busy} onClick={() => { setProblem(""); setStep(step - 1); }}>Back</button>
            {step < STEP_TITLES.length - 1
              ? <button className="btn" onClick={next}>Next</button>
              : <button className="btn green" disabled={busy} onClick={finish}>{busy ? "Setting up…" : "Finish setup"}</button>}
          </div>
        </div>
      </section>
    </div>
  );
}

function StepHotel({ s, set }: { s: SetupState; set: Set }) {
  const h = s.hotel;
  const up = (k: keyof SetupState["hotel"]) => (e: React.ChangeEvent<HTMLInputElement>) => set((n) => { n.hotel[k] = k === "gstin" ? e.target.value.toUpperCase() : e.target.value; });
  return (
    <>
      <Field label="Hotel name"><input value={h.name} onChange={up("name")} placeholder="e.g. Hotel Sunrise" autoFocus /></Field>
      <div className="row">
        <Field label="City"><input value={h.city} onChange={up("city")} /></Field>
        <Field label="Phone"><input value={h.phone} onChange={up("phone")} inputMode="tel" /></Field>
      </div>
      <Field label="GSTIN (optional now)"><input value={h.gstin} onChange={up("gstin")} maxLength={15} placeholder="15 characters" /></Field>
      <div className="row">
        <Field label="Check-in time"><input type="time" value={h.checkin} onChange={up("checkin")} /></Field>
        <Field label="Check-out time"><input type="time" value={h.checkout} onChange={up("checkout")} /></Field>
      </div>
      <Field label="Your name (owner)"><input value={s.ownerName} onChange={(e) => set((n) => { n.ownerName = e.target.value; })} /></Field>
    </>
  );
}

function StepTypes({ s, set, uid }: { s: SetupState; set: Set; uid: (p: string, n: SetupState) => string }) {
  return (
    <>
      <p className="mute sm" style={{ marginBottom: 12 }}>Name each kind of room and its usual rate per night, before tax.</p>
      {s.types.map((t, i) => (
        <div className="row" key={t.id} style={{ alignItems: "end", marginBottom: 10 }}>
          <Field label={i === 0 ? "Room type" : " "}><input value={t.name} onChange={(e) => set((n) => { n.types[i].name = e.target.value; })} aria-label={"Room type " + (i + 1)} /></Field>
          <Field label={i === 0 ? "Rate per night (₹)" : " "}><input type="number" min={1} value={t.rate} onChange={(e) => set((n) => { n.types[i].rate = Number(e.target.value); })} aria-label={"Rate " + (i + 1)} /></Field>
          <div style={{ flex: "none", width: 90 }}><button className="btn red sm" style={{ marginBottom: 14 }} onClick={() => set((n) => { n.types.splice(i, 1); })}>Remove</button></div>
        </div>
      ))}
      <button className="btn sec sm" onClick={() => set((n) => { n.types.push({ id: uid("t", n), name: "", rate: 3000 }); })}>+ Add room type</button>
    </>
  );
}

function StepRooms({ s, set }: { s: SetupState; set: Set }) {
  const rooms = setupRooms(s);
  const idx = (id: string) => s.types.findIndex((t) => t.id === id);
  const cycle = (num: string, cur: string) => set((n) => { n.paint[num] = n.types[(idx(cur) + 1) % n.types.length].id; });
  return (
    <>
      <div className="row">
        <Field label="Floors"><Stepper label="Floors" value={s.floors} min={1} max={30} onChange={(v) => set((n) => { n.floors = v; })} /></Field>
        <Field label="Rooms per floor (usual)"><Stepper label="Rooms per floor" value={s.perFloor} min={1} max={40} onChange={(v) => set((n) => { n.perFloor = v; n.floorRooms = {}; })} /></Field>
        <Field label="Ground floor has rooms"><label><input type="checkbox" checked={s.ground} onChange={(e) => set((n) => { n.ground = e.target.checked; })} /> Yes</label></Field>
      </div>
      <p className="mute sm" style={{ margin: "4px 0 10px" }}>{rooms.length} rooms. Floors can have different numbers of rooms: use the + and − beside each floor. Click a room to change its type.</p>
      {floorNumbers(s).map((f) => (
        <div key={f}>
          <div className="flr" style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <span>{floorLabel(f).toUpperCase()}</span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6, textTransform: "none", letterSpacing: 0 }}>
              <Stepper label={floorLabel(f) + " rooms"} value={roomsOnFloor(s, f)} min={1} max={40} onChange={(v) => set((n) => { n.floorRooms[f] = v; })} />
              <small>rooms</small>
            </span>
          </div>
          <div className="grid">
            {rooms.filter((r) => r.floor === f).map((r) => (
              <button key={r.number} className={"rm t" + (idx(r.typeId) % 5)} onClick={() => cycle(r.number, r.typeId)}>
                {r.number}<small>{s.types[idx(r.typeId)]?.name}</small>
              </button>
            ))}
          </div>
        </div>
      ))}
    </>
  );
}

function StepAreas({ s, set, uid }: { s: SetupState; set: Set; uid: (p: string, n: SetupState) => string }) {
  const [custom, setCustom] = useState("");
  return (
    <>
      <p className="mute sm" style={{ marginBottom: 12 }}>Which common areas have a key card lock? Guests open the ones you tick below.</p>
      <div className="pick">
        {s.common.map((c, i) => (
          <button key={c.id} className={"tog" + (c.on ? " on" : "")} aria-pressed={c.on} onClick={() => set((n) => { n.common[i].on = !n.common[i].on; })}>{c.name}</button>
        ))}
      </div>
      <div className="row" style={{ margin: "16px 0", alignItems: "end" }}>
        <Field label="Another area"><input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="e.g. Banquet hall" /></Field>
        <div style={{ flex: "none" }}><button className="btn sec" style={{ marginBottom: 14 }} onClick={() => { if (!custom.trim()) return; set((n) => { n.common.push({ id: uid("c", n), name: custom.trim(), on: true }); }); setCustom(""); }}>Add</button></div>
      </div>
      <h3 style={{ margin: "6px 0 8px" }}>Guest cards open</h3>
      <div className="pick">
        {activeAreas(s).map((a) => (
          <button key={a.id} className={"tog" + (s.guestAccess[a.id] ? " on" : "")} aria-pressed={!!s.guestAccess[a.id]} onClick={() => set((n) => { n.guestAccess[a.id] = !n.guestAccess[a.id]; })}>{a.name}</button>
        ))}
      </div>
      <p className="note" style={{ marginTop: 14 }}>The key card encoder can currently only set deadbolt and public doors. Area-by-area access will be switched on once the lock maker confirms how.</p>
    </>
  );
}

function StepAccess({ s, set, uid }: { s: SetupState; set: Set; uid: (p: string, n: SetupState) => string }) {
  const areas = activeAreas(s), floors = floorNumbers(s);
  const [name, setName] = useState("");
  const flip = (g: SetupState["groups"][number], key: string) => set((n) => { n.access[g.id + "|" + key] = !groupOpens(s, g, key); });
  return (
    <>
      <p className="mute sm" style={{ marginBottom: 12 }}>Staff key card groups. Tick what each group can open.</p>
      <div style={{ overflowX: "auto" }}>
        <table className="mx" style={{ borderCollapse: "collapse", width: "100%" }}>
          <thead><tr><th style={{ textAlign: "left", padding: 8 }}>Group</th>
            {floors.map((f) => <th key={"f" + f} style={{ padding: 8 }}>{f === 0 ? "G" : "F" + f}</th>)}
            {areas.map((a) => <th key={a.id} style={{ padding: 8, fontSize: 12 }}>{a.name}</th>)}</tr></thead>
          <tbody>
            {s.groups.map((g) => (
              <tr key={g.id}>
                <td style={{ padding: 8, fontWeight: 600 }}>{g.name}</td>
                {[...floors.map((f) => "f" + f), ...areas.map((a) => a.id)].map((k) => (
                  <td key={k} style={{ textAlign: "center", padding: 8 }}>
                    <input type="checkbox" aria-label={g.name + " " + k} checked={groupOpens(s, g, k)} onChange={() => flip(g, k)} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row" style={{ marginTop: 16, alignItems: "end" }}>
        <Field label="Add a group"><input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Front office" /></Field>
        <div style={{ flex: "none" }}><button className="btn sec" style={{ marginBottom: 14 }} onClick={() => { if (!name.trim()) return; set((n) => { n.groups.push({ id: uid("g", n), name: name.trim() }); }); setName(""); }}>Add</button></div>
      </div>
    </>
  );
}

function StepBilling({ s, set }: { s: SetupState; set: Set }) {
  const num = (k: keyof SetupState["tax"]) => (e: React.ChangeEvent<HTMLInputElement>) => set((n) => { n.tax[k] = Number(e.target.value); });
  return (
    <>
      <p className="note" style={{ marginBottom: 14 }}>These are example GST rates, not tax advice. Please confirm them with your accountant. You can change them later.</p>
      <div className="row">
        <Field label="Rooms up to ₹ per night"><input type="number" value={s.tax.thr} onChange={num("thr")} /></Field>
        <Field label="GST on those rooms (%)"><input type="number" value={s.tax.low} onChange={num("low")} /></Field>
      </div>
      <div className="row">
        <Field label="GST on dearer rooms (%)"><input type="number" value={s.tax.high} onChange={num("high")} /></Field>
        <Field label="GST on other services (%)"><input type="number" value={s.tax.other} onChange={num("other")} /></Field>
      </div>
      <Field label="Invoice number prefix"><input value={s.prefix} onChange={(e) => set((n) => { n.prefix = e.target.value.toUpperCase(); })} maxLength={8} /></Field>
    </>
  );
}

function StepReview({ s }: { s: SetupState }) {
  const rooms = setupRooms(s);
  const row = (k: string, v: React.ReactNode) => <div className="sumrow"><span className="mute">{k}</span><b>{v}</b></div>;
  return (
    <>
      {row("Hotel", s.hotel.name + (s.hotel.city ? ", " + s.hotel.city : ""))}
      {row("Check-in / check-out", s.hotel.checkin + " / " + s.hotel.checkout)}
      {row("Rooms", rooms.length + " on " + s.floors + " floors")}
      {s.types.map((t) => row(t.name, rooms.filter((r) => r.typeId === t.id).length + " rooms at " + inr(t.rate)))}
      {row("Locked common areas", activeAreas(s).map((a) => a.name).join(", ") || "None")}
      {row("Staff card groups", s.groups.map((g) => g.name).join(", "))}
      {row("GST", s.tax.low + "% up to " + inr(s.tax.thr) + ", then " + s.tax.high + "%")}
      <p className="mute sm" style={{ marginTop: 12 }}>Room numbers like {roomNumber(floorNumbers(s)[0], 1)} follow the floor. Everything here can be changed later.</p>
    </>
  );
}
