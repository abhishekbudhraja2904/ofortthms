import React, { useCallback, useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { BoardRoom, LostItem, Ticket, TicketPriority } from "../domain/types.ts";
import { fmtDay, useAction, useIsOffline, useToast } from "./kit.tsx";

const PRIORITY: Record<TicketPriority, { word: string; chip: string }> = {
  urgent: { word: "Urgent", chip: "st-ooo" }, normal: { word: "Normal", chip: "st-cleaning" }, low: { word: "Low", chip: "st-ready" },
};
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

/** Things that need fixing: a leaking tap, a dead light, the lift. Anyone on staff can report one. */
export function MaintenancePage({ api }: { api: DataApi }) {
  const offline = useIsOffline();
  const toast = useToast();
  const { busy, error, setError, run } = useAction();
  const [rows, setRows] = useState<Ticket[] | null>(null);
  const [rooms, setRooms] = useState<BoardRoom[]>([]);
  const [loadError, setLoadError] = useState("");
  const [f, setF] = useState<{ roomId: string; place: string; title: string; detail: string; priority: TicketPriority }>({ roomId: "", place: "", title: "", detail: "", priority: "normal" });
  const [doneFor, setDoneFor] = useState<string | null>(null);
  const [doneNote, setDoneNote] = useState("");
  const [showDone, setShowDone] = useState(false);

  const load = useCallback(async () => {
    try { setRows(await api.listTickets()); setLoadError(""); } catch (e) { setLoadError((e as Error).message); }
  }, [api]);
  useEffect(() => { load(); api.listRoomBoard().then(setRooms).catch(() => setRooms([])); }, [load, api]);

  const add = async () => {
    if (!f.title.trim()) return setError("Say what the problem is.");
    if (!f.roomId && !f.place.trim()) return setError("Pick a room, or say where it is (for example the lobby lift).");
    const id = await run(() => api.createTicket({ room_id: f.roomId || null, place: f.place, title: f.title, detail: f.detail, priority: f.priority }));
    if (id) { toast("Problem reported"); setF({ roomId: "", place: "", title: "", detail: "", priority: "normal" }); await load(); }
  };
  const setStatus = async (t: Ticket, status: Ticket["status"], note?: string) => {
    if (await run(async () => { await api.updateTicket(t.id, { status, done_note: note }); return true; })) { setDoneFor(null); setDoneNote(""); await load(); }
  };
  const open = (rows ?? []).filter((t) => t.status !== "done");
  const done = (rows ?? []).filter((t) => t.status === "done");

  return (
    <>
      <div className="top"><div><h1>Maintenance</h1><p className="mute">Report anything that needs fixing, and see what is still open. Staff in housekeeping can report too.</p></div></div>
      {offline && <div className="banner">This page needs the internet.</div>}
      {loadError && <div className="banner" role="alert">{loadError} <button className="btn sm sec" onClick={load}>Try again</button></div>}
      {error && <div className="banner bad" role="alert">{error}</div>}

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Report a problem</h3>
        <div className="row">
          <div className="field"><label className="f" htmlFor="mt-room">Room</label>
            <select id="mt-room" value={f.roomId} onChange={(e) => setF({ ...f, roomId: e.target.value })}><option value="">Not a room</option>{rooms.map((r) => <option key={r.room_id} value={r.room_id}>Room {r.number}</option>)}</select></div>
          <div className="field"><label className="f" htmlFor="mt-place">Or where</label><input id="mt-place" value={f.place} placeholder="Lobby lift, pool, terrace" disabled={!!f.roomId} onChange={(e) => setF({ ...f, place: e.target.value })} /></div>
        </div>
        <div className="row">
          <div className="field"><label className="f" htmlFor="mt-title">What is wrong</label><input id="mt-title" value={f.title} placeholder="AC is leaking" onChange={(e) => setF({ ...f, title: e.target.value })} /></div>
          <div className="field"><label className="f" htmlFor="mt-pri">How urgent</label>
            <select id="mt-pri" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value as TicketPriority })}><option value="urgent">Urgent</option><option value="normal">Normal</option><option value="low">Low</option></select></div>
        </div>
        <div className="field"><label className="f" htmlFor="mt-detail">More detail (optional)</label><input id="mt-detail" value={f.detail} onChange={(e) => setF({ ...f, detail: e.target.value })} /></div>
        <button className="btn" disabled={busy || offline} onClick={add}>Report it</button>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h3 style={{ marginTop: 0 }}>Still open</h3>
        {rows && open.length === 0 && <p className="mute">Nothing is waiting to be fixed.</p>}
        {open.map((t) => (
          <div key={t.id} style={{ borderTop: "1px solid var(--line)", padding: "10px 0" }}>
            <div className="arr" style={{ borderBottom: 0, padding: 0 }}>
              <div>
                <b>{t.room_number ? `Room ${t.room_number}` : t.place}</b> · {t.title} <span className={"chip " + PRIORITY[t.priority].chip}>{PRIORITY[t.priority].word}</span>{t.status === "in_progress" && <span className="chip st-inhouse" style={{ marginLeft: 6 }}>Being fixed</span>}
                <div className="sm mute">{when(t.created_at)}{t.detail ? ` · ${t.detail}` : ""}</div>
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                {t.status === "open" && <button className="btn sm sec" disabled={busy || offline} onClick={() => setStatus(t, "in_progress")}>Start</button>}
                <button className="btn sm" disabled={busy || offline} onClick={() => { setDoneFor(t.id); setDoneNote(""); }}>Fixed</button>
              </div>
            </div>
            {doneFor === t.id && (
              <div className="note" style={{ marginTop: 8, display: "flex", gap: 8 }}>
                <input aria-label="What was done" value={doneNote} placeholder="What was done (optional)" onChange={(e) => setDoneNote(e.target.value)} />
                <button className="btn sm" disabled={busy} onClick={() => setStatus(t, "done", doneNote)}>Mark fixed</button>
                <button className="btn sm sec" onClick={() => setDoneFor(null)}>Cancel</button>
              </div>)}
          </div>
        ))}
        {done.length > 0 && <p><button className="btn sm sec" onClick={() => setShowDone(!showDone)}>{showDone ? "Hide" : "Show"} fixed ({done.length})</button></p>}
        {showDone && done.map((t) => (
          <div key={t.id} style={{ borderTop: "1px solid var(--line)", padding: "8px 0", opacity: .7 }}>
            <b>{t.room_number ? `Room ${t.room_number}` : t.place}</b> · {t.title}
            <div className="sm mute">Fixed {t.done_at ? when(t.done_at) : ""}{t.done_note ? ` · ${t.done_note}` : ""}</div>
          </div>
        ))}
      </div>
    </>
  );
}

/** Things guests left behind, until they are given back or thrown away. */
export function LostFoundPage({ api, canClose }: { api: DataApi; canClose: boolean }) {
  const offline = useIsOffline();
  const toast = useToast();
  const { busy, error, setError, run } = useAction();
  const [rows, setRows] = useState<LostItem[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [f, setF] = useState({ item: "", where: "", notes: "" });
  const [giving, setGiving] = useState<string | null>(null);
  const [who, setWho] = useState("");

  const load = useCallback(async () => {
    try { setRows(await api.listLostFound()); setLoadError(""); } catch (e) { setLoadError((e as Error).message); }
  }, [api]);
  useEffect(() => { load(); }, [load]);

  const add = async () => {
    if (!f.item.trim()) return setError("Say what was found.");
    if (await run(async () => { await api.addLostItem({ item: f.item, found_where: f.where, notes: f.notes }); return true; })) { toast("Logged"); setF({ item: "", where: "", notes: "" }); await load(); }
  };
  const close = async (i: LostItem, status: "returned" | "discarded") => {
    if (status === "discarded" && !window.confirm(`Mark "${i.item}" as thrown away?`)) return;
    if (await run(async () => { await api.closeLostItem(i.id, status, who); return true; })) { setGiving(null); setWho(""); await load(); }
  };
  const kept = (rows ?? []).filter((i) => i.status === "kept");
  const closed = (rows ?? []).filter((i) => i.status !== "kept");

  return (
    <>
      <div className="top"><div><h1>Lost and found</h1><p className="mute">Log what is found in rooms, and who it was given back to, so there is a record if a guest calls.</p></div></div>
      {offline && <div className="banner">This page needs the internet.</div>}
      {loadError && <div className="banner" role="alert">{loadError} <button className="btn sm sec" onClick={load}>Try again</button></div>}
      {error && <div className="banner bad" role="alert">{error}</div>}
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Log a found item</h3>
        <div className="row">
          <div className="field"><label className="f" htmlFor="lf-item">What was found</label><input id="lf-item" value={f.item} placeholder="Black umbrella" onChange={(e) => setF({ ...f, item: e.target.value })} /></div>
          <div className="field"><label className="f" htmlFor="lf-where">Where</label><input id="lf-where" value={f.where} placeholder="Room 101" onChange={(e) => setF({ ...f, where: e.target.value })} /></div>
        </div>
        <div className="field"><label className="f" htmlFor="lf-notes">Notes (optional)</label><input id="lf-notes" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></div>
        <button className="btn" disabled={busy || offline} onClick={add}>Add</button>
      </div>
      <div className="card" style={{ marginTop: 16 }}>
        <h3 style={{ marginTop: 0 }}>Being kept</h3>
        {rows && kept.length === 0 && <p className="mute">Nothing is being kept.</p>}
        {kept.map((i) => (
          <div key={i.id} style={{ borderTop: "1px solid var(--line)", padding: "10px 0" }}>
            <div className="arr" style={{ borderBottom: 0, padding: 0 }}>
              <div><b>{i.item}</b><div className="sm mute">{i.found_where ? `${i.found_where} · ` : ""}found {fmtDay(i.found_on)}{i.notes ? ` · ${i.notes}` : ""}</div></div>
              {canClose && <div style={{ display: "flex", gap: 6 }}>
                <button className="btn sm" disabled={busy || offline} onClick={() => { setGiving(i.id); setWho(""); }}>Given back</button>
                <button className="btn sm sec" disabled={busy || offline} onClick={() => close(i, "discarded")}>Thrown away</button>
              </div>}
            </div>
            {giving === i.id && (
              <div className="note" style={{ marginTop: 8, display: "flex", gap: 8 }}>
                <input aria-label="Who it was given to" value={who} placeholder="Given to (name)" onChange={(e) => setWho(e.target.value)} />
                <button className="btn sm" disabled={busy || !who.trim()} onClick={() => close(i, "returned")}>Save</button>
                <button className="btn sm sec" onClick={() => setGiving(null)}>Cancel</button>
              </div>)}
          </div>
        ))}
        {closed.length > 0 && <>
          <h4 style={{ marginBottom: 4 }}>Done</h4>
          {closed.map((i) => <div key={i.id} style={{ borderTop: "1px solid var(--line)", padding: "8px 0", opacity: .7 }}>
            <b>{i.item}</b> · {i.status === "returned" ? `given to ${i.returned_to}` : "thrown away"}<span className="sm mute"> · {i.closed_on ? fmtDay(i.closed_on) : ""}</span></div>)}
        </>}
      </div>
    </>
  );
}
