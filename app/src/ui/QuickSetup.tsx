import React, { useEffect, useState } from "react";
import { buildQuickPayload, checkQuickRooms, floorLabel, quickKey, quickRooms } from "../domain/setup.ts";
import type { QuickArgs } from "../domain/setup.ts";
import type { DataApi } from "../data/api.ts";
import { isHls } from "../domain/hls.ts";
import { useAction } from "./kit.tsx";
import { Field, Stepper } from "./Wizard.tsx";
import { ActionButton } from "./fx.tsx";

/** The owner's first login when the platform owner has already made the hotel: floors, rooms and their numbers. */
export function QuickSetup({ api, hotelName, ownerName, onDone, onSignOut }: { api: DataApi; hotelName: string; ownerName: string; onDone: () => void; onSignOut?: () => void }) {
  // Rooms on floor 1, floor 2 ... Each floor can have its own number of rooms.
  const [counts, setCounts] = useState<number[]>([8, 8, 8]);
  const [groundOn, setGroundOn] = useState(false);
  const [groundCount, setGroundCount] = useState(4);
  const [digits, setDigits] = useState<2 | 3>(2);
  const [names, setNames] = useState<Record<string, string>>({});
  const [rate, setRate] = useState("2500");
  const [problem, setProblem] = useState("");
  // A lock-software-only (HLS) hotel has no billing, so it is not asked for a price. null = still finding out.
  const [hls, setHls] = useState<boolean | null>(null);
  useEffect(() => { api.myFeatures().then((f) => setHls(isHls(f.features)), () => setHls(false)); }, [api]);
  const { busy, error, run } = useAction();

  const price = Number(rate);
  const args: QuickArgs = { hotelName, ownerName, counts, groundCount: groundOn ? groundCount : 0, digits, names, rate: price };
  const rooms = quickRooms(args);
  const live = checkQuickRooms(rooms);
  const clash = new Set<string>();
  { const seen = new Set<string>(); for (const r of rooms) { const k = r.number.toLowerCase(); if (!k) continue; if (seen.has(k)) clash.add(k); seen.add(k); } }

  const setFloors = (n: number) => setCounts((c) => n <= c.length ? c.slice(0, n) : [...c, ...Array(n - c.length).fill(c[c.length - 1] ?? 8)]);
  const setCount = (i: number, v: number) => setCounts((c) => c.map((x, j) => (j === i ? v : x)));
  const setName = (key: string, auto: string, v: string) => setNames((m) => { const n = { ...m }; if (v === auto) delete n[key]; else n[key] = v; return n; });
  const edited = Object.keys(names).length;

  const finish = async () => {
    if (live) return setProblem(live);
    if (hls === false && !(price > 0)) return setProblem("Enter the usual price of a room per night, above zero.");
    setProblem("");
    const payload = buildQuickPayload(args);
    const ok = await run(async () => { await api.completeHotelSetup(payload); return true; });
    if (ok) onDone();
  };

  const floorsList = [...(groundOn ? [0] : []), ...counts.map((_, i) => i + 1)];

  return (
    <div className="wz">
      <aside>
        <div className="brand"><img src="logo-dark.svg" alt="OFORTT" /><small>HMS</small></div>
        <p className="sm" style={{ marginTop: 10, color: "#9DB2D8" }}>Almost there. One short step.</p>
      </aside>
      <section>
        <div className="wzc">
          <h1>Welcome{ownerName ? ", " + ownerName.split(" ")[0] : ""}</h1>
          <p className="mute" style={{ marginTop: 6 }}><b>{hotelName}</b> is ready. Tell us how many rooms each floor has. Everything else can be changed later.</p>
          <div className="card" style={{ marginTop: 18 }}>
            <div className="row">
              <Field label="Floors above the ground"><Stepper label="Floors" value={counts.length} min={1} max={30} onChange={setFloors} /></Field>
              <Field label="Rooms on the ground floor too"><label><input type="checkbox" checked={groundOn} onChange={(e) => setGroundOn(e.target.checked)} /> Yes</label></Field>
              <Field label="Room numbers look like">
                <select value={digits} onChange={(e) => setDigits(Number(e.target.value) as 2 | 3)} aria-label="Room number style">
                  <option value={2}>101, 102, 201 …</option>
                  <option value={3}>1001, 1002, 2001 …</option>
                </select>
              </Field>
            </div>

            <div className="field" style={{ marginTop: 10 }}>
              <label className="f">Rooms on each floor</label>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(190px,1fr))", gap: "8px 18px" }}>
                {floorsList.map((f) => (
                  <div key={f} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                    <span>{floorLabel(f)}</span>
                    {f === 0
                      ? <Stepper label="Ground floor rooms" value={groundCount} min={1} max={60} onChange={setGroundCount} />
                      : <Stepper label={floorLabel(f) + " rooms"} value={counts[f - 1]} min={1} max={60} onChange={(v) => setCount(f - 1, v)} />}
                  </div>
                ))}
              </div>
              {counts.length > 1 && (
                <button type="button" className="linkbtn" style={{ marginTop: 6 }} onClick={() => setCounts((c) => c.map(() => c[0]))}>Make every floor the same as Floor 1</button>
              )}
            </div>

            {hls === false && (
              <div className="field" style={{ maxWidth: 260 }}>
                <label className="f" htmlFor="qs-rate">Usual room price per night (₹)</label>
                <input id="qs-rate" inputMode="numeric" value={rate} onChange={(e) => setRate(e.target.value.replace(/[^\d.]/g, ""))} />
              </div>
            )}

            <details style={{ marginTop: 10 }}>
              <summary style={{ cursor: "pointer", fontWeight: 600 }}>Change room numbers{edited ? ` (${edited} changed)` : ""}</summary>
              <p className="mute sm" style={{ margin: "6px 0 10px" }}>Type over any number, for example 1A or Suite 1. Clear a box to get the usual number back.</p>
              {floorsList.map((f) => (
                <div key={f} style={{ marginBottom: 10 }}>
                  <div className="sm mute" style={{ marginBottom: 4 }}>{floorLabel(f)}</div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    {rooms.filter((r) => r.floor === f).map((r) => {
                      const typed = names[r.key];
                      const bad = !r.number || clash.has(r.number.toLowerCase());
                      return (
                        <input key={r.key} style={{ width: 84 }} maxLength={12} value={typed === undefined ? r.auto : typed}
                          aria-label={`Room number, ${floorLabel(f)}, position ${r.index}`} aria-invalid={bad}
                          onChange={(e) => setName(quickKey(f, r.index), r.auto, e.target.value)}
                          onBlur={(e) => { if (!e.target.value.trim()) setName(quickKey(f, r.index), r.auto, r.auto); }} />
                      );
                    })}
                  </div>
                </div>
              ))}
            </details>

            <p className="note" style={{ marginTop: 10 }}>
              {rooms.length} rooms: {floorsList.map((f) => `${floorLabel(f)} ${rooms.filter((r) => r.floor === f).length}`).join(", ")}.
              {live ? <b style={{ display: "block", marginTop: 4 }}>{live}</b> : null}
            </p>
          </div>
          <div className="err" role="alert">{problem || error}</div>
          <div className="foot">
            {onSignOut && <button className="btn sec" disabled={busy} onClick={onSignOut}>Sign out</button>}
            <ActionButton className="btn green" busy={busy} disabled={hls === null} onClick={finish}>{busy ? "Setting up…" : "Finish"}</ActionButton>
          </div>
        </div>
      </section>
    </div>
  );
}
