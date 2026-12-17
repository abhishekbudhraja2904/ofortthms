// Stage 1.5: rooms and floors after setup. Owner and manager add or remove rooms and change types.
import React, { useCallback, useContext, useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { BoardRoom, RoomType } from "../domain/types.ts";
import { floorLabel } from "../domain/setup.ts";
import { PhoneLocksCard, StaffPhoneKeys } from "./PhoneKeys.tsx";
import { parseBulkLockNumbers, bulkSaveOrder } from "../domain/lockbulk.ts";
import { FeaturesCtx, useAction, useToast } from "./kit.tsx";

export function RoomsPage({ api, onChanged, canSetLocks = true }: { api: DataApi; onChanged?: () => void; canSetLocks?: boolean }) {
  const toast = useToast();
  const feats = useContext(FeaturesCtx);
  const { busy, error, setError, run } = useAction();
  const [rooms, setRooms] = useState<BoardRoom[] | null>(null);
  const [types, setTypes] = useState<RoomType[]>([]);
  const [loadError, setLoadError] = useState("");
  const [floor, setFloor] = useState("1");
  const [count, setCount] = useState("1");
  const [typeId, setTypeId] = useState("");
  const [confirm, setConfirm] = useState<string | null>(null);
  const [bulk, setBulk] = useState("");
  const [bulkOpen, setBulkOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const [r, t] = await Promise.all([api.listRoomBoard(), api.listRoomTypes()]);
      setRooms(r); setTypes(t); setTypeId((cur) => cur || t[0]?.id || ""); setLoadError("");
    } catch (e) { setLoadError((e as Error).message); }
  }, [api]);
  useEffect(() => { load(); }, [load]);

  if (loadError) return <div className="banner" role="alert">{loadError} <button className="btn sm sec" onClick={load}>Try again</button></div>;
  if (!rooms) return <p className="mute">Loading…</p>;

  const floors = [...new Set(rooms.map((r) => r.floor))].sort((a, b) => a - b);
  const after = async () => { await load(); onChanged?.(); };

  const add = async () => {
    const made = await run(() => api.addRooms({ floor: Number(floor), count: Number(count), typeId }));
    if (made) { toast(made.length === 1 ? `Room ${made[0]} added` : `${made.length} rooms added (${made[0]} to ${made[made.length - 1]})`); await after(); }
  };
  const remove = async (r: BoardRoom) => {
    const ok = await run(async () => { await api.removeRoom(r.room_id); return true; });
    setConfirm(null);
    if (ok) { toast(`Room ${r.number} removed`); await after(); }
  };
  const retype = async (r: BoardRoom, id: string) => {
    const ok = await run(async () => { await api.setRoomType(r.room_id, id); return true; });
    if (ok) { toast(`Room ${r.number} is now ${types.find((t) => t.id === id)?.name}`); await after(); }
  };

  const check = bulk.trim() ? parseBulkLockNumbers(bulk, rooms.map((r) => ({ room_id: r.room_id, number: r.number, lock_no: r.lock_no ?? null }))) : null;
  const saveBulk = async () => {
    if (!check || check.problems.length || !check.ok.length) return;
    const plan = bulkSaveOrder(check.ok);
    const ok = await run(async () => {
      for (const id of plan.clear) await api.setRoomLockNo(id, null);
      for (const x of plan.set) await api.setRoomLockNo(x.roomId, x.lockNo);
      return true;
    });
    if (ok) { toast(`${plan.set.length} lock number${plan.set.length === 1 ? "" : "s"} saved`); setBulk(""); await after(); }
    else await load();
  };

  return (
    <>
      <div className="top"><div><h1>Rooms and floors</h1><p className="mute">{rooms.length} rooms on {floors.length} floor{floors.length === 1 ? "" : "s"}. Each floor can have a different number of rooms.</p></div></div>
      {error && <div className="banner" role="alert" onClick={() => setError("")}>{error}</div>}
      <div className="card" style={{ marginBottom: 18 }}>
        <h3 style={{ marginTop: 0 }}>Add rooms</h3>
        <div className="row">
          <div className="field"><label htmlFor="rp-floor">Floor (0 = ground)</label><input id="rp-floor" type="number" min={0} max={99} value={floor} onChange={(e) => setFloor(e.target.value)} /></div>
          <div className="field"><label htmlFor="rp-count">How many rooms</label><input id="rp-count" type="number" min={1} max={40} value={count} onChange={(e) => setCount(e.target.value)} /></div>
          <div className="field"><label htmlFor="rp-type">Room type</label>
            <select id="rp-type" value={typeId} onChange={(e) => setTypeId(e.target.value)}>{types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
        </div>
        <button className="btn" disabled={busy || !typeId} onClick={add}>Add rooms</button>
        <p className="sm mute" style={{ marginBottom: 0 }}>New rooms are numbered after the last room on that floor. A new floor number makes a new floor.</p>
      </div>
      {canSetLocks && !!feats?.features.includes("phone_keys") && <PhoneLocksCard api={api} rooms={rooms} />}
      {canSetLocks && !!feats?.features.includes("phone_keys") && <StaffPhoneKeys api={api} rooms={rooms} />}
      {canSetLocks && <div className="card" style={{ marginBottom: 18 }}>
        <h3 style={{ marginTop: 0 }}>Lock numbers in bulk <span className="sm mute">· {rooms.filter((r) => r.lock_no).length} of {rooms.length} rooms have one</span></h3>
        {!bulkOpen ? <button className="btn sec" onClick={() => setBulkOpen(true)}>Paste lock numbers</button> : <>
          <p className="sm mute" style={{ marginTop: 0 }}>One room per line: the room number, then its 8-digit lock number, from OFORT's software. For example <code>101 01010101</code>. Nothing is saved until every line is correct.</p>
          <textarea aria-label="Room and lock number lines" rows={8} style={{ width: "100%", fontFamily: "monospace" }} value={bulk} onChange={(e) => setBulk(e.target.value)} placeholder={"101 01010101\n102 01010102"} />
          {check && <div style={{ margin: "8px 0" }}>
            {check.problems.map((l) => <div key={l.line} className="banner" role="alert">Line {l.line} ({l.text}): {l.problem}</div>)}
            {!check.problems.length && <p className="sm" style={{ margin: 0 }}>{check.ok.length} to save{check.unchanged ? `, ${check.unchanged} already set` : ""}. No mistakes found.</p>}
          </div>}
          <button className="btn" disabled={busy || !check || !!check.problems.length || !check.ok.length} onClick={saveBulk}>Save all</button>{" "}
          <button className="btn sec" onClick={() => { setBulkOpen(false); setBulk(""); }}>Close</button>
        </>}
      </div>}
      {floors.map((f) => (
        <div className="card" key={f} style={{ marginBottom: 14 }}>
          <h3 style={{ marginTop: 0 }}>{floorLabel(f)} <span className="sm mute">· {rooms.filter((r) => r.floor === f).length} rooms</span></h3>
          {rooms.filter((r) => r.floor === f).map((r) => (
            <div className="arr" key={r.room_id}>
              <div><b>Room {r.number}</b>{r.status === "in_house" && <span className="sm mute"> · guest in house</span>}{!canSetLocks && <span className="sm mute"> · {r.lock_no ? `lock ${r.lock_no}` : "no lock number"}</span>}{canSetLocks && <LockNoEdit api={api} room={r} onSaved={load} />}</div>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <select aria-label={`Type of room ${r.number}`} style={{ width: 170 }} value={r.room_type_id} disabled={busy} onChange={(e) => retype(r, e.target.value)}>
                  {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
                {confirm === r.room_id
                  ? <><button className="btn sm red" disabled={busy} onClick={() => remove(r)}>Yes, remove</button><button className="btn sm sec" onClick={() => setConfirm(null)}>No</button></>
                  : <button className="btn sm red" disabled={busy || r.status === "in_house"} onClick={() => setConfirm(r.room_id)}>Remove</button>}
              </div>
            </div>
          ))}
        </div>
      ))}
    </>
  );
}

/** The lock number of one room, edited in place. Saves only when it changed and is empty or exactly 8 digits. */
function LockNoEdit({ api, room, onSaved }: { api: DataApi; room: BoardRoom; onSaved: () => void }) {
  const toast = useToast();
  const { busy, error, run } = useAction();
  const [v, setV] = useState(room.lock_no ?? "");
  useEffect(() => { setV(room.lock_no ?? ""); }, [room.lock_no]);
  const changed = v !== (room.lock_no ?? "");
  const valid = v === "" || v.length === 8;
  const save = async () => {
    const ok = await run(async () => { await api.setRoomLockNo(room.room_id, v === "" ? null : v); return true; });
    if (ok) { toast(`Lock number saved for room ${room.number}`); onSaved(); }
  };
  return (
    <span style={{ display: "inline-flex", gap: 6, alignItems: "center", marginLeft: 10, verticalAlign: "middle" }}>
      <input aria-label={`Lock number of room ${room.number}`} inputMode="numeric" maxLength={8} style={{ width: 130, padding: "6px 10px" }} value={v} placeholder="lock number"
        onChange={(e) => setV(e.target.value.replace(/\D/g, ""))} onKeyDown={(e) => { if (e.key === "Enter" && changed && valid && !busy) save(); }} />
      {changed && <button className="btn sm" disabled={busy || !valid} onClick={save}>Save</button>}
      {error && <span className="sm" role="alert" style={{ color: "var(--red, #e57373)" }}>{error}</span>}
    </span>
  );
}
