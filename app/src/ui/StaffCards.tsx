// Stage 1.9: register of staff cards (master, housekeeping, floor and others). A record only: it does not make
// cards, and it cannot block a card at the doors. Cards are made in OFORT's lock software.
import React, { useCallback, useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { BoardRoom, NewStaffCard, StaffCard, StaffCardStatus, StaffCardType } from "../domain/types.ts";
import { fmtDay, Modal, useAction, useIsOffline, useToast } from "./kit.tsx";
import type { LockProvider } from "../../../lock/types.ts";

const TYPES: Array<{ value: StaffCardType; label: string }> = [
  { value: "master", label: "Master card" },
  { value: "housekeeping", label: "Housekeeping card (a floor card)" },
  { value: "floor", label: "Floor card" },
  { value: "building", label: "Building card" },
  { value: "group", label: "Group card" },
  { value: "other", label: "Other card" },
];
const typeLabel = (t: StaffCardType) => TYPES.find((x) => x.value === t)?.label ?? (t === "emergency" ? "Emergency card (old record)" : t);

interface Draft { holder: string; card_type: StaffCardType; label: string; card_id: string; floor: string; valid_until: string; hours_from: string; hours_to: string; public_doors: boolean; deadbolt: boolean; memo: string }
const blank = (): Draft => ({ holder: "", card_type: "housekeeping", label: "", card_id: "", floor: "", valid_until: "", hours_from: "", hours_to: "", public_doors: false, deadbolt: false, memo: "" });
const fromCard = (c: StaffCard): Draft => ({ holder: c.holder, card_type: c.card_type, label: c.label ?? "", card_id: c.card_id ?? "", floor: c.floor === null ? "" : String(c.floor), valid_until: c.valid_until ?? "", hours_from: c.hours_from ?? "", hours_to: c.hours_to ?? "", public_doors: c.public_doors, deadbolt: c.deadbolt, memo: c.memo ?? "" });
const toInput = (d: Draft): NewStaffCard => ({
  holder: d.holder.trim(), card_type: d.card_type, label: d.label.trim() || null, card_id: d.card_id.trim() || null,
  floor: d.floor.trim() === "" ? null : Number(d.floor), valid_until: d.valid_until || null,
  hours_from: d.hours_from || null, hours_to: d.hours_to || null, public_doors: d.public_doors, deadbolt: d.deadbolt, memo: d.memo.trim() || null,
});

export function StaffCardsPage({ api, lock, staff }: { api: DataApi; lock?: LockProvider; staff?: string }) {
  const offline = useIsOffline();
  const toast = useToast();
  const act = useAction();
  const [cards, setCards] = useState<StaffCard[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [edit, setEdit] = useState<{ id: string | null; draft: Draft } | null>(null);
  const [lostFor, setLostFor] = useState<StaffCard | null>(null);
  const [lostNote, setLostNote] = useState("");
  const [making, setMaking] = useState<StaffCard | null>(null);
  const [building, setBuilding] = useState("");
  const [made, setMade] = useState<string | null>(null);
  const makeCheckOut = () => act.run(async () => {
    if (!lock) return;
    const now = new Date();
    const card = await lock.issueCard({
      reference: `checkout-${Date.now()}`, cardType: "checkout", holder: "Check-out card", validFrom: now.toISOString(),
      validUntil: new Date(now.getTime() + 86400000).toISOString(), issuedBy: staff ?? "Front desk",
    });
    setMade(`A check-out card is made (card ${card.encoderCardId ?? ""}). Swipe it at a room's door: guest cards made before now stop opening that door. It does not work at other doors.`);
  });
  const canMake = (c: StaffCard) => c.status === "active" && ["master", "floor", "building", "housekeeping"].includes(c.card_type);
  const make = () => act.run(async () => {
    if (!making || !lock) return;
    const c = making;
    const isMaster = c.card_type === "master", isBuilding = c.card_type === "building";
    if (!c.valid_until) throw new Error("Set a 'Valid until' date first (Edit this card).");
    if (!isMaster && building.trim() === "") throw new Error("Type the building number (0 to 15).");
    if (!isMaster && !isBuilding && c.floor === null) throw new Error("This card needs a floor number first (Edit this card).");
    const card = await lock.issueCard({
      reference: `staff-${c.id}-${Date.now()}`, cardType: isMaster ? "master" : "staff", staffKind: isMaster ? undefined : isBuilding ? "building" : "floor",
      building: isMaster ? undefined : Number(building), floor: c.floor ?? undefined,
      hoursFrom: c.hours_from?.slice(0, 5), hoursTo: c.hours_to?.slice(0, 5), deadbolt: c.deadbolt || isMaster, publicDoors: c.public_doors || isMaster,
      holder: c.holder, validFrom: new Date().toISOString(), validUntil: c.valid_until + "T23:59:00+05:30", issuedBy: staff ?? "Front desk",
    });
    if (card.encoderCardId) await api.updateStaffCard(c.id, { card_id: card.encoderCardId });
    setMaking(null); setMade(`${c.holder}'s ${typeLabel(c.card_type).toLowerCase()} is made (card ${card.encoderCardId ?? ""}).`); await load();
  });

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
      <div className="arr" style={{ alignItems: "flex-start", gap: 12 }}>
        <div style={{ flex: "1 1 0", minWidth: 0 }}>
          <b>{c.holder}</b> <span className="chip" style={{ background: c.status === "lost" ? "#FBE1E0" : c.status === "returned" ? "#EEF1F6" : "#DDF3E8", color: c.status === "lost" ? "#7A1712" : c.status === "returned" ? "#4A5875" : "#0A5C3D" }}>{c.status === "active" ? "Active" : c.status === "lost" ? "Lost" : "Returned"}</span>
          <div className="sm mute">
            {typeLabel(c.card_type)}{c.label ? ` · ${c.label}` : ""}{c.floor !== null ? ` · floor ${c.floor}` : ""}
            {c.hours_from && c.hours_to ? ` · ${c.hours_from} to ${c.hours_to}` : ""}
            {c.valid_until ? ` · until ${fmtDay(c.valid_until)}` : ""}
            {c.public_doors ? " · public doors" : ""}{c.deadbolt ? " · deadbolt" : ""}
            {c.card_id ? ` · card ${c.card_id}` : ""}
          </div>
          {c.memo && <div className="sm">{c.memo}</div>}
          {c.status === "lost" && <BlockLost api={api} lock={lock} card={c} offline={offline} onChanged={load} />}
          {c.status !== "active" && c.status_changed_at && <div className="sm mute">{c.status === "lost" ? "Marked lost" : "Returned"} on {new Date(c.status_changed_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}{c.status_note ? `: ${c.status_note}` : ""}</div>}
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "nowrap", justifyContent: "flex-end", flex: "0 0 auto" }}>
          <button className="btn sm sec" disabled={offline} onClick={() => setEdit({ id: c.id, draft: fromCard(c) })}>Edit</button>
          {canMake(c) && <button className="btn sm" disabled={!lock} title={lock ? "" : "The key-card helper is not connected"} onClick={() => { setMaking(c); setBuilding(""); act.setError(""); }}>Make card</button>}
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
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn sec" disabled={offline || !lock || act.busy} title={lock ? "Put a blank card on the encoder first" : "The key-card helper is not connected"} onClick={makeCheckOut}>Make check-out card</button>
          <button className="btn" disabled={offline} onClick={() => { setEdit({ id: null, draft: blank() }); act.setError(""); }}>Add a card</button>
        </div>
      </div>
      <div className="banner">Master, floor and building cards can be made here with Make card. A lost card is blocked by a blocking card shown at each door; see the lost card below. Only the owner and managers can see this page.</div>
      {act.error && !edit && !making && <div className="banner bad" role="alert">{act.error}</div>}
      {offline && <div className="banner">The register needs the internet. It will work again once the connection is back.</div>}
      {loadError && <div className="banner" role="alert">{loadError} <button className="btn sm sec" onClick={load}>Try again</button></div>}
      {lostMasters.length > 0 && (
        <div className="banner bad" role="alert">
          <b>{lostMasters.length === 1 ? "A master card is lost." : `${lostMasters.length} master cards are lost.`}</b> Until a door has been shown the blocking card, whoever finds it can open that door. Make the blocking card below, then carry it to every door and tick each door off: {lostMasters.map((c) => c.holder).join(", ")}.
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

      {made && (
        <Modal title="Card made" onClose={() => setMade(null)}>
          <p>{made}</p>
          <p className="sm mute">Try it at a door before you hand it over, and tell OFORT if it does not open what you expect.</p>
          <div style={{ display: "flex", justifyContent: "flex-end" }}><button className="btn" onClick={() => setMade(null)}>Done</button></div>
        </Modal>
      )}

      {making && (
        <Modal title={`Make ${making.holder}'s ${typeLabel(making.card_type).toLowerCase()}`} onClose={() => setMaking(null)}>
          {making.card_type === "master" && <p className="sm"><b>A master card opens every door.</b> If one is lost, it can be blocked, but only at doors where a blocking card is shown. Make only as many as you need and keep them safe.</p>}
          {making.card_type !== "master" && (
            <div className="field"><label className="f" htmlFor="sc-bld">Building number (0 to 15)</label><input id="sc-bld" inputMode="numeric" value={building} onChange={(e) => setBuilding(e.target.value)} placeholder="1" /></div>
          )}
          <p className="sm mute">
            {making.floor !== null && making.card_type !== "building" ? `Floor ${making.floor}. ` : ""}
            Works {making.hours_from && making.hours_to ? `${making.hours_from.slice(0, 5)} to ${making.hours_to.slice(0, 5)}` : "all day"}{making.valid_until ? `, until ${fmtDay(making.valid_until)}` : ""}. Put a blank card on the encoder, then press Make the card.
          </p>
          {act.error && <div className="err" role="alert">{act.error}</div>}
          <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
            <button className="btn sec" onClick={() => setMaking(null)}>Cancel</button>
            <button className="btn" disabled={act.busy} onClick={make}>{act.busy ? "Making…" : "Make the card"}</button>
          </div>
        </Modal>
      )}

      {lostFor && (
        <Modal title={`Mark ${lostFor.holder}'s card as lost`} onClose={() => setLostFor(null)}>
          {lostFor.card_type === "master"
            ? <p className="sm"><b>This cannot be undone at the doors.</b> This records that it is lost. To block it at the doors, make a blocking card afterwards and show it at each door.</p>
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

/** Makes a blocking card for a lost staff card and keeps a checklist of the doors where it has been shown. */
function BlockLost({ api, lock, card, offline, onChanged }: { api: DataApi; lock?: LockProvider; card: StaffCard; offline: boolean; onChanged: () => void }) {
  const { busy, error, run } = useAction();
  const toast = useToast();
  const [rooms, setRooms] = useState<BoardRoom[]>([]);
  const [open, setOpen] = useState(false);
  const [extra, setExtra] = useState("");
  const doors = card.blocked_doors ?? [];
  useEffect(() => { if (open) api.listRoomBoard().then(setRooms).catch(() => {}); }, [api, open]);
  const make = () => run(async () => {
    if (!lock || !card.card_id) return;
    await lock.writeLostCard({ reference: `lostcard-${card.id}-${Date.now()}`, dai: 0, validFrom: new Date().toISOString(), lostCardIds: [card.card_id] });
    await api.markBlockCardMade(card.id);
    toast("Blocking card made");
    onChanged();
  });
  const toggle = (d: string) => run(async () => { await api.setBlockedDoors(card.id, doors.includes(d) ? doors.filter((x) => x !== d) : [...doors, d]); onChanged(); });
  const addExtra = () => run(async () => { const d = extra.trim(); if (!d) return; await api.setBlockedDoors(card.id, [...doors, d]); setExtra(""); onChanged(); });
  const extras = doors.filter((d) => !rooms.some((r) => "Room " + r.number === d));
  return (
    <div style={{ marginTop: 8, padding: 10, border: "1px solid var(--line)", borderRadius: 8 }}>
      <b className="sm">Block this lost card at the doors</b>
      {!card.card_id ? <p className="sm mute" style={{ margin: "4px 0 0" }}>Add this card's ID first (Edit). The encoder shows it as "Card ID" when the card is read.</p> : <>
        <p className="sm" style={{ margin: "4px 0" }}>
          {card.block_card_made_at ? `Blocking card made on ${new Date(card.block_card_made_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}. ` : "Blocking card not made yet. "}
          A door forgets this lost card only after the blocking card is shown at that door. {doors.length ? "Doors not ticked in the list are not confirmed blocked." : "No door is confirmed blocked yet."}
        </p>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button className="btn sm" disabled={offline || busy || !lock} title={lock ? "Put a blank card on the encoder first" : "The key-card helper is not connected"} onClick={make}>{card.block_card_made_at ? "Make another blocking card" : "Make blocking card"}</button>
          <button className="btn sm sec" onClick={() => setOpen(!open)}>{open ? "Hide doors" : `Doors shown (${doors.length})`}</button>
        </div>
        {open && <div style={{ marginTop: 8 }}>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {rooms.map((r) => { const d = "Room " + r.number; return <label key={r.room_id} className="sm" style={{ display: "flex", gap: 4, alignItems: "center" }}><input type="checkbox" checked={doors.includes(d)} disabled={busy || offline} onChange={() => toggle(d)} />{r.number}</label>; })}
          </div>
          {extras.length > 0 && <div className="sm" style={{ marginTop: 6 }}>Other doors: {extras.map((d) => <span key={d}>{d} <button className="srchx" aria-label={"Remove " + d} onClick={() => toggle(d)}>×</button> </span>)}</div>}
          <div style={{ display: "flex", gap: 6, marginTop: 6 }}><input aria-label="Another door" placeholder="Another door, like Store room" value={extra} onChange={(e) => setExtra(e.target.value)} /><button className="btn sm sec" disabled={busy || !extra.trim()} onClick={addExtra}>Add</button></div>
        </div>}
      </>}
      {error && <div className="err" role="alert">{error}</div>}
    </div>
  );
}
