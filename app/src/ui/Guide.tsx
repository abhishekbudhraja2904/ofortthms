import React, { useContext, useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import { PHONE_STEPS, START_STEPS, TTLOCK_ANDROID, TTLOCK_IOS, canDoStep, guideSteps, progress, type GuideId, type GuideStep } from "../domain/guide.ts";
import { isHls } from "../domain/hls.ts";
import { teamHello, teamNumber, whatsappLink, emptyServiceState, type ServiceState } from "../domain/service.ts";
import { FeaturesCtx, HotelCtx } from "./kit.tsx";

const keyOf = (hotel: string, id: GuideId) => `ofortt.guide.${id}.${hotel}`;
const load = (k: string): string[] => { try { const v = JSON.parse(localStorage.getItem(k) || "[]"); return Array.isArray(v) ? v.map(String) : []; } catch { return []; } };
const save = (k: string, v: string[]) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage blocked: ticks last until the page closes */ } };

/** "Setup guide": simple steps for starting the HMS, and for phone keys. Ticks are kept on this device. */
export function GuidePage({ api, go, isOwner, canTick = true }: { api: DataApi; go: (page: string) => void; isOwner: boolean; canTick?: boolean }) {
  const hotel = useContext(HotelCtx);
  const feats = useContext(FeaturesCtx);
  const hls = isHls(feats?.features);
  const phoneOn = !!feats?.features.includes("phone_keys");
  const [which, setWhich] = useState<GuideId>("start");
  const hname = hotel?.name ?? "hotel";
  const [doneBy, setDoneBy] = useState<Record<GuideId, string[]>>(() => ({ start: load(keyOf(hname, "start")), phone: load(keyOf(hname, "phone")) }));
  useEffect(() => { setDoneBy({ start: load(keyOf(hname, "start")), phone: load(keyOf(hname, "phone")) }); }, [hname]);
  const [st, setSt] = useState<ServiceState>(emptyServiceState());
  useEffect(() => { api.getServiceState().then(setSt).catch(() => { /* the office number is used */ }); }, [api]);

  const steps = guideSteps(which, { hls, owner: isOwner });
  const done = doneBy[which];
  const p = progress(steps, done);
  const toggle = (id: string) => {
    const next = done.includes(id) ? done.filter((x) => x !== id) : [...done, id];
    save(keyOf(hname, which), next); setDoneBy({ ...doneBy, [which]: next });
  };
  const tab = (id: GuideId, label: string) => <button role="tab" aria-selected={which === id} className={which === id ? "on" : ""} onClick={() => setWhich(id)}>{label}</button>;

  return (
    <>
      <div className="top"><div><h1>Setup guide</h1><p className="mute">Simple steps, one at a time. Tick each one when it is done.</p></div></div>
      <div className="pagetabs" role="tablist">{tab("start", "Start the HMS")}{tab("phone", "Phone keys")}</div>

      {which === "phone" && !phoneOn && (
        <div className="banner" role="status">Phone keys is not switched on for your hotel yet. You can read the steps now. To use it, ask OFORT to switch it on.</div>
      )}
      {which === "start" && hls && <div className="banner" role="status">Your hotel has the lock software. The steps for bookings, bills and reports are part of the HMS and are not shown.</div>}

      <div className="card" style={{ maxWidth: 720, marginBottom: 14 }}>
        <b>{p.done} of {p.total} steps done</b>
        <div aria-hidden="true" style={{ height: 8, background: "var(--line)", borderRadius: 4, marginTop: 8, overflow: "hidden" }}>
          <div style={{ width: `${p.total ? (p.done / p.total) * 100 : 0}%`, height: "100%", background: "var(--green, #2e7d32)" }} />
        </div>
        {p.next ? <p className="sm mute" style={{ margin: "8px 0 0" }}>Next: {p.next.title}</p> : <p className="sm" style={{ margin: "8px 0 0" }}>All done. You are ready.</p>}
      </div>

      <ol style={{ listStyle: "none", padding: 0, margin: 0, maxWidth: 720 }}>
        {steps.map((s, i) => <StepCard key={s.id} n={i + 1} s={s} done={done.includes(s.id)} mine={canDoStep(s, isOwner)} canTick={canTick} onToggle={() => toggle(s.id)} go={go} showApps={s.id === "account" || s.id === "addlocks"} />)}
      </ol>

      <div className="card" style={{ maxWidth: 720, marginTop: 14 }}>
        <b>Stuck on a step?</b>
        <p className="sm mute" style={{ margin: "6px 0 10px" }}>Message your OFORT service executive on WhatsApp.</p>
        <a className="btn green sm" href={whatsappLink(`${teamHello(st, "service")}, ${hotel?.name ?? "our hotel"} needs help with the setup guide (${which === "phone" ? "Phone keys" : "Start the HMS"}).`, teamNumber(st, "service"))} target="_blank" rel="noreferrer">Ask on WhatsApp</a>
      </div>
    </>
  );
}

function StepCard({ n, s, done, mine, canTick, onToggle, go, showApps }: { n: number; s: GuideStep; done: boolean; mine: boolean; canTick: boolean; onToggle: () => void; go: (page: string) => void; showApps: boolean }) {
  return (
    <li className="card" style={{ marginBottom: 10, opacity: done ? 0.75 : 1 }}>
      <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
        <span className="conum" aria-hidden="true" style={{ flex: "none" }}>{done ? "✓" : n}</span>
        <div style={{ flex: 1 }}>
          <h3 style={{ margin: "0 0 6px" }}>{s.title}{s.ownerOnly && <span className="chip st-arriving" style={{ marginLeft: 8, fontSize: 11 }}>Owner</span>}</h3>
          {s.lines.map((l, i) => <p key={i} style={{ margin: "0 0 6px" }}>{l}</p>)}
          {showApps && <p className="sm" style={{ margin: "0 0 6px" }}>Get the TTLock app: <a href={TTLOCK_ANDROID} target="_blank" rel="noopener noreferrer">Android</a> · <a href={TTLOCK_IOS} target="_blank" rel="noopener noreferrer">iPhone</a></p>}
          {!mine && <p className="sm mute" style={{ margin: "0 0 6px" }}>Only the hotel owner can do this one. Ask them.</p>}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
            {s.download && mine && <a className="btn sm green" href={s.download.href} download>{s.download.label}</a>}
            {s.go && mine && <button className="btn sm" onClick={() => go(s.go!.page)}>{s.go.label}</button>}
            {canTick && <button className="btn sm sec" aria-pressed={done} onClick={onToggle}>{done ? "Done. Undo" : "Mark as done"}</button>}
          </div>
        </div>
      </div>
    </li>
  );
}
