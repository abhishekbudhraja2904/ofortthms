// Phone keys (Bluetooth locks via TTLock). A separate module from the RFID card system; a hotel sees it only when the platform owner switches it on.
import { useCallback, useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { BoardRoom, HotelTtlock, PhoneLockRow, PlatformHotel, TtlockTestResult } from "../domain/types.ts";
import { useAction, useToast } from "./kit.tsx";

const bad = { marginTop: 8, color: "var(--bad, #b3261e)" } as const;

/** Rooms page, for owner and manager: pick which of the hotel's locks is on which room. */
export function PhoneLocksCard({ api, rooms }: { api: DataApi; rooms: BoardRoom[] }) {
  const toast = useToast();
  const { busy, error, run } = useAction();
  const [acct, setAcct] = useState<TtlockTestResult | null>(null);
  const [maps, setMaps] = useState<PhoneLockRow[]>([]);
  const [loadError, setLoadError] = useState("");
  const load = useCallback(async () => {
    try { const [a, m] = await Promise.all([api.phoneAccountLocks(), api.listPhoneLocks()]); setAcct(a); setMaps(m); setLoadError(""); }
    catch (e) { setLoadError((e as Error).message); }
  }, [api]);
  useEffect(() => { load(); }, [load]);

  const locks = acct?.locks ?? [];
  const lockOf = (roomId: string) => maps.find((m) => m.room_id === roomId)?.ttlock_lock_id ?? null;
  const usedBy = (lockId: number) => rooms.find((r) => maps.some((m) => m.ttlock_lock_id === lockId && m.room_id === r.room_id))?.number;
  const change = (roomId: string, v: string) => run(async () => { await api.setPhoneLock(roomId, v ? Number(v) : null); toast(v ? "Lock saved for the room" : "Lock removed from the room"); await load(); });

  return (
    <div className="card" style={{ marginBottom: 18 }}>
      <h3 style={{ marginTop: 0 }}>Phone keys: lock on each room <span className="sm mute">· {maps.length} of {rooms.length} rooms</span></h3>
      <p className="sm mute" style={{ marginTop: 0 }}>Choose which Bluetooth lock is on which room. This is separate from the card lock numbers above; a room can have both.</p>
      {loadError && <div className="sm" role="alert" style={bad}>{loadError} <button className="btn sm sec" onClick={load}>Try again</button></div>}
      {acct && !acct.ok && <div className="sm" style={bad}>{acct.message}</div>}
      {acct?.ok && locks.length === 0 && <div className="sm mute">{acct.message}</div>}
      {acct?.ok && locks.length > 0 && (
        <div style={{ display: "grid", gap: 8 }}>
          {rooms.map((r) => (
            <div key={r.room_id} className="arr">
              <b>Room {r.number}</b>
              <select aria-label={`Phone lock of room ${r.number}`} disabled={busy} value={lockOf(r.room_id) ?? ""} onChange={(e) => change(r.room_id, e.target.value)}>
                <option value="">No phone lock</option>
                {locks.map((l) => { const u = usedBy(l.id); const mine = lockOf(r.room_id) === l.id; return <option key={l.id} value={l.id} disabled={!!u && !mine}>{l.name}{u && !mine ? ` (on room ${u})` : ""}</option>; })}
              </select>
            </div>
          ))}
        </div>
      )}
      {error && <div className="sm" style={bad}>{error}</div>}
    </div>
  );
}

/** Platform page, platform owner only: give TTLock locks to hotels. */
export function PhoneLocksAdmin({ api, hotels, accountLocks }: { api: DataApi; hotels: PlatformHotel[]; accountLocks: TtlockTestResult | null }) {
  const toast = useToast();
  const { busy, error, run } = useAction();
  const [list, setList] = useState<HotelTtlock[]>([]);
  const [hotel, setHotel] = useState("");
  const [lock, setLock] = useState("");
  const load = useCallback(async () => { try { setList(await api.adminListTtlocks()); } catch { /* the buttons show errors when used */ } }, [api]);
  useEffect(() => { load(); }, [load]);

  const eligible = hotels.filter((h) => h.features?.includes("phone_keys"));
  const free = (accountLocks?.locks ?? []).filter((l) => !list.some((x) => x.ttlock_lock_id === l.id));
  const nameOf = (id: number) => accountLocks?.locks?.find((l) => l.id === id)?.name;
  const assign = () => run(async () => { await api.adminAssignTtlock(hotel, Number(lock), nameOf(Number(lock)) ?? null); toast("Lock given to the hotel"); setLock(""); await load(); });
  const take = (id: number) => run(async () => { await api.adminUnassignTtlock(id); toast("Lock taken back"); await load(); });

  return (
    <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--line)" }}>
      <b>Give locks to hotels</b>
      <div className="sm mute">A hotel can only use phone keys on locks you give it here, and only if Phone keys is ticked for it. Press "Test TTLock connection" first so the locks are listed.</div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8, alignItems: "center" }}>
        <select aria-label="Hotel" value={hotel} onChange={(e) => setHotel(e.target.value)}>
          <option value="">{eligible.length ? "Pick a hotel" : "No hotel has Phone keys ticked"}</option>
          {eligible.map((h) => <option key={h.hotel_id} value={h.hotel_id}>{h.name}</option>)}
        </select>
        <select aria-label="Lock" value={lock} onChange={(e) => setLock(e.target.value)}>
          <option value="">{accountLocks?.locks ? (free.length ? "Pick a lock" : "No free locks") : "Test the connection first"}</option>
          {free.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        <button className="btn" disabled={busy || !hotel || !lock} onClick={assign}>Give lock</button>
      </div>
      {error && <div className="sm" style={bad}>{error}</div>}
      {list.length > 0 && (
        <div style={{ marginTop: 10, display: "grid", gap: 6 }}>
          {list.map((x) => (
            <div key={x.ttlock_lock_id} className="arr">
              <div><b>{x.hotel}</b> <span className="sm mute">· {nameOf(x.ttlock_lock_id) ?? x.label ?? x.ttlock_lock_id}{x.room ? ` · on room ${x.room}` : " · not on a room yet"}</span></div>
              <button className="btn sm sec" disabled={busy} onClick={() => take(x.ttlock_lock_id)}>Take back</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
