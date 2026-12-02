// Stage 1.9: register of staff cards (master, housekeeping, floor and others). A record only: it does not make
// cards, and it cannot block a card at the doors. Cards are made in OFORT's lock software.
import React, { useCallback, useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { NewStaffCard, StaffCard, StaffCardStatus, StaffCardType } from "../domain/types.ts";
import { fmtDay, Modal, useAction, useIsOffline, useToast } from "./kit.tsx";

const TYPES: Array<{ value: StaffCardType; label: string }> = [
  { value: "master", label: "Master card" },
  { value: "housekeeping", label: "Housekeeping card (a floor card)" },
  { value: "floor", label: "Floor card" },
  { value: "building", label: "Building card" },
  { value: "group", label: "Group card" },
  { value: "emergency", label: "Emergency card" },
  { value: "other", label: "Other card" },
];
const typeLabel = (t: StaffCardType) => TYPES.find((x) => x.value === t)!.label;

interface Draft { holder: string; card_type: StaffCardType; label: string; card_id: string; floor: string; valid_until: string; hours_from: string; hours_to: string; public_doors: boolean; deadbolt: boolean; memo: string }
const blank = (): Draft => ({ holder: "", card_type: "housekeeping", label: "", card_id: "", floor: "", valid_until: "", hours_from: "", hours_to: "", public_doors: false, deadbolt: false, memo: "" });
const fromCard = (c: StaffCard): Draft => ({ holder: c.holder, card_type: c.card_type, label: c.label ?? "", card_id: c.card_id ?? "", floor: c.floor === null ? "" : String(c.floor), valid_until: c.valid_until ?? "", hours_from: c.hours_from ?? "", hours_to: c.hours_to ?? "", public_doors: c.public_doors, deadbolt: c.deadbolt, memo: c.memo ?? "" });
const toInput = (d: Draft): NewStaffCard => ({
  holder: d.holder.trim(), card_type: d.card_type, label: d.label.trim() || null, card_id: d.card_id.trim() || null,
  floor: d.floor.trim() === "" ? null : Number(d.floor), valid_until: d.valid_until || null,
  hours_from: d.hours_from || null, hours_to: d.hours_to || null, public_doors: d.public_doors, deadbolt: d.deadbolt, memo: d.memo.trim() || null,
});

export function StaffCardsPage({ api }: { api: DataApi }) {
  const offline = useIsOffline();
  const toast = useToast();
  const act = useAction();
  const [cards, setCards] = useState<StaffCard[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [edit, setEdit] = useState<{ id: string | null; draft: Draft } | null>(null);
  const [lostFor, setLostFor] = useState<StaffCard | null>(null);
  const [lostNote, setLostNote] = useState("");

  const load = useCallback(async () => {
    try { setCards(await api.listStaffCards()); setLoaded(true); setLoadError(""); }
    catch (e) { setLoadError((e as Error).message); }
  }, [api]);
  useEffect(() => { load(); }, [load]);

  const save = () => act.run(async () => {
    if (!edit) return;
    const d = edit.draft;
    if (!d.holder.trim()) throw new Error("Type who holds this card.");
    if ((d.card_type === "floor" || d.card_type === "housekeeping") && d.floor.trim() === "") throw new Error(d.card_type === "floor" ? "A floor card needs a floor number." : "A housekeeping card is a floor card, so it needs a floor number.");
    if (!!d.hours_from !== !!d.hours_to) throw new Error("Give both the start and the end of the operating hours, or neither.");
    if (d.floor.trim() !== "" && Number.isNaN(Number(d.floor))) throw new Error("The floor must be a number.");
    if (edit.id) await api.updateStaffCard(edit.id, toInput(d)); else await api.addStaffCard(toInput(d));
    setEdit(null); toast("Saved"); await load();
  });
  const setStatus = (c: StaffCard, status: StaffCardStatus, note?: string) => act.run(async () => {
    await api.setStaffCardStatus(c.id, status, note); setLostFor(null); setLostNote(""); toast("Updated"); await load();
  });

  const lostMasters = cards.filter((c) => c.status === "lost" && c.card_type === "master");
  const active = cards.filter((c) => c.status === "active");
  const closed = cards.filter((c) => c.status !== "active");

  const row = (c: StaffCard) => (
    <div key={c.id} style={{ borderTop: "1px solid var(--line)", padding: "12px 0" }}>
      <div className="arr">
        <div>
          <b>{c.holder}</b> <span className="chip" style={{ background: c.status === "lost" ? "#FBE1E0" : c.status === "returned" ? "#EEF1F6" : "#DDF3E8", color: c.status === "lost" ? "#7A1712" : c.status === "returned" ? "#4A5875" : "#0A5C3D" }}>{c.status === "active" ? "Active" : c.status === "lost" ? "Lost" : "Returned"}</span>
          <div className="sm mute">
            {typeLabel(c.card_type)}{c.label ? ` · ${c.label}` : ""}{c.floor !== null ? ` · floor ${c.floor}` : ""}
            {c.hours_from && c.hours_to ? ` · ${c.hours_from} to ${c.hours_to}` : ""}
            {c.valid_until ? ` · until ${fmtDay(c.valid_until)}` : ""}
            {c.public_doors ? " · public doors" : ""}{c.deadbolt ? " · deadbolt" : ""}
            {c.card_id ? ` · card ${c.card_id}` : ""}
          </div>
          {c.memo && <div className="sm">{c.memo}</div>}
          {c.status !== "active" && c.status_changed_at && <div className="sm mute">{c.status === "lost" ? "Marked lost" : "Returned"} on {new Date(c.status_changed_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}{c.status_note ? `: ${c.status_note}` : ""}</div>}
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
          <button className="btn sm sec" disabled={offline} onClick={() => setEdit({ id: c.id, draft: fromCard(c) })}>Edit</button>
          {c.status === "active" && <button className="btn sm sec" disabled={offline || act.busy} onClick={() => setStatus(c, "returned")}>Mark returned</button>}
          {c.status === "active" && <button className="btn sm red" disabled={offline} onClick={() => { setLostFor(c); act.setError(""); }}>Mark lost</button>}
          {c.status !== "active" && <button className="btn sm sec" disabled={offline || act.busy} onClick={() => setStatus(c, "active")}>Active again</button>}
        </div>
      </div>
    </div>
  );

  const d = edit?.draft;
  const up = (p: Partial<Draft>) => edit && setEdit({ ...edit, draft: { ...edit.draft, ...p } });

  return (
    <>
      <div className="top">
        <div><h1>Staff cards</h1><p className="mute">A record of who holds each master, housekeeping or other card.</p></div>
        <button className="btn" disabled={offline} onClick={() => { setEdit({ id: null, draft: blank() }); act.setError(""); }}>Add a card</button>
      </div>
      <div className="banner">This is a register only. It does not make cards, change what a card opens, or block a card at the doors. Cards are made in OFORT's lock software. Only the owner and managers can see this page.</div>
      {offline && <div className="banner">The register needs the internet. It will work again once the connection is back.</div>}
      {loadError && <div className="banner" role="alert">{loadError} <button className="btn sm sec" onClick={load}>Try again</button></div>}
      {lostMasters.length > 0 && (
        <div className="banner bad" role="alert">
          <b>{lostMasters.length === 1 ? "A master card is lost." : `${lostMasters.length} master cards are lost.`}</b> OFORT has confirmed that a lost master card cannot be blocked, and that making a new master card does not stop the old one. Whoever finds it can still open every door it was made for. Treat this as a security risk and talk to OFORT about what can be done: {lostMasters.map((c) => c.holder).join(", ")}.
        </div>
      )}

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Cards in use</h3>
        {loaded && active.length === 0 && <p className="mute">No cards recorded yet.</p>}
        {active.map(row)}
      </div>
      {closed.length > 0 && (
        <div className="card" style={{ marginTop: 16 }}>
          <h3 style={{ marginTop: 0 }}>Lost and returned</h3>
          {closed.map(row)}
        </div>
      )}

      {edit && d && (
        <Modal title={edit.id ? "Edit card" : "Add a card"} onClose={() => setEdit(null)}>
          <div className="field"><label className="f" htmlFor="sc-holder">Held by</label><input id="sc-holder" value={d.holder} onChange={(e) => up({ holder: e.target.value })} /></div>
          <div className="row">
            <div className="field"><label className="f" htmlFor="sc-type">Kind of card</label>
              <select id="sc-type" value={d.card_type} onChange={(e) => up({ card_type: e.target.value as StaffCardType })}>{TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select></div>
            <div className="field"><label className="f" htmlFor="sc-label">Label (optional)</label><input id="sc-label" value={d.label} onChange={(e) => up({ label: e.target.value })} placeholder="Night supervisor" /></div>
          </div>
          <div className="row">
            <div className="field"><label className="f" htmlFor="sc-floor">Floor{d.card_type === "floor" || d.card_type === "housekeeping" ? "" : " (if limited to one)"}</label><input id="sc-floor" inputMode="numeric" value={d.floor} onChange={(e) => up({ floor: e.target.value })} /></div>
            <div className="field"><label className="f" htmlFor="sc-until">Valid until (optional)</label><input id="sc-until" type="date" value={d.valid_until} onChange={(e) => up({ valid_until: e.target.value })} /></div>
          </div>
          <div className="row">
            <div className="field"><label className="f" htmlFor="sc-from">Works from (time)</label><input id="sc-from" type="time" value={d.hours_from} onChange={(e) => up({ hours_from: e.target.value })} /></div>
            <div className="field"><label className="f" htmlFor="sc-to">Works until (time)</label><input id="sc-to" type="time" value={d.hours_to} onChange={(e) => up({ hours_to: e.target.value })} /></div>
          </div>
          <div className="field" style={{ display: "flex", gap: 18 }}>
            <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" style={{ width: "auto" }} checked={d.public_doors} onChange={(e) => up({ public_doors: e.target.checked })} />Opens public doors</label>
            <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" style={{ width: "auto" }} checked={d.deadbolt} onChange={(e) => up({ deadbolt: e.target.checked })} />Opens the deadbolt</label>
          </div>
          <div className="field"><label className="f" htmlFor="sc-cardid">Card ID (optional)</label><input id="sc-cardid" value={d.card_id} onChange={(e) => up({ card_id: e.target.value })} placeholder="The 8 characters the encoder reads from the card" /></div>
          <div className="field"><label className="f" htmlFor="sc-memo">Memo (optional)</label><input id="sc-memo" value={d.memo} onChange={(e) => up({ memo: e.target.value })} /></div>
          <p className="sm mute">What is written here must match what the card was made to open in OFORT's software. This register does not check it.</p>
          {act.error && <div className="err" role="alert">{act.error}</div>}
          <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
            <button className="btn sec" onClick={() => setEdit(null)}>Cancel</button>
            <button className="btn" disabled={act.busy} onClick={save}>Save</button>
          </div>
        </Modal>
      )}

      {lostFor && (
        <Modal title={`Mark ${lostFor.holder}'s card as lost`} onClose={() => setLostFor(null)}>
          {lostFor.card_type === "master"
            ? <p className="sm"><b>This cannot be undone at the doors.</b> A lost master card cannot be blocked, and a new master card does not stop it. This only records that it is lost.</p>
            : <p className="sm">This only records that the card is lost. It does not block anything at the doors.</p>}
          <div className="field"><label className="f" htmlFor="sc-lost">What happened (optional)</label><input id="sc-lost" value={lostNote} onChange={(e) => setLostNote(e.target.value)} /></div>
          {act.error && <div className="err" role="alert">{act.error}</div>}
          <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
            <button className="btn sec" onClick={() => setLostFor(null)}>Cancel</button>
            <button className="btn red" disabled={act.busy} onClick={() => setStatus(lostFor, "lost", lostNote)}>Mark lost</button>
          </div>
        </Modal>
      )}
    </>
  );
}
