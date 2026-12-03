import { CountUp } from "./charts.tsx";
import React, { useCallback, useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { LockProvider } from "../../../lock/types.ts";
import { BillModal } from "./Billing.tsx";
import { CheckInModal, KeysModal } from "./Keys.tsx";
import type { BoardRoom, ReservationRow } from "../domain/types.ts";
import { todayIn, inr } from "../domain/availability.ts";
import { Chip, Modal, STATUS, fmtDay, useAction, useToast } from "./kit.tsx";

const Pic = ({ d }: { d: string }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>;

export function FrontDesk({ api, lock, staff, goReservations, canSetLocks = true }: { api: DataApi; lock?: LockProvider; staff: string; goReservations: (q?: string) => void; canSetLocks?: boolean }) {
  const [rooms, setRooms] = useState<BoardRoom[] | null>(null);
  const [arrivals, setArrivals] = useState<ReservationRow[]>([]);
  const [open, setOpen] = useState<BoardRoom | null>(null);
  const [checkIn, setCheckIn] = useState<ReservationRow | null>(null);
  const [keysFor, setKeysFor] = useState<BoardRoom | null>(null);
  const [billFor, setBillFor] = useState<string | null>(null);
  const [loadError, setLoadError] = useState("");

  const load = useCallback(async () => {
    try {
      const [b, a] = await Promise.all([api.listRoomBoard(), api.listReservations({ arrivingOn: todayIn() })]);
      setRooms(b); setArrivals(a); setLoadError("");
    } catch (e) { setLoadError((e as Error).message); }
  }, [api]);
  useEffect(() => { load(); }, [load]);

  if (loadError) return <div className="banner" role="alert">{loadError} <button className="btn sm sec" onClick={load}>Try again</button></div>;
  if (!rooms) return <p className="mute">Loading rooms…</p>;

  const count = (s: BoardRoom["status"]) => rooms.filter((r) => r.status === s).length;
  const floors = [...new Set(rooms.map((r) => r.floor))].sort((a, b) => a - b);

  return (
    <>
      <div className="top"><div><h1>Front desk</h1><p className="mute">{new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}</p></div>
        <button className="btn" onClick={() => goReservations("new")}>+ New booking</button></div>
      <div className="stats">
        <div className="stat" style={{ borderTopColor: "#0A7D52", ["--tint" as string]: "#0A7D52" }}><Pic d="M3 12l5 5L21 6" /><div><b><CountUp value={count("ready")} /></b><span>Ready</span></div></div>
        <div className="stat" style={{ borderTopColor: "#1D5FD1" }}><Pic d="M3 18v-6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v6 M3 18h18 M3 21v-3 M21 21v-3 M7 9V6h4v3" /><div><b><CountUp value={count("in_house")} /></b><span>In house</span></div></div>
        <div className="stat" style={{ borderTopColor: "#6A3FC4", ["--tint" as string]: "#6A3FC4" }}><Pic d="M5 12h14 M13 6l6 6-6 6" /><div><b><CountUp value={arrivals.length} /></b><span>Arriving today</span></div></div>
        <div className="stat" style={{ borderTopColor: "#D99A1B", ["--tint" as string]: "#D99A1B" }}><Pic d="M12 3v2 M5 7l1.5 1.5 M19 7l-1.5 1.5 M4 15h16 M7 15a5 5 0 0 1 10 0" /><div><b><CountUp value={count("cleaning") + count("out_of_order")} /></b><span>Cleaning or out of order</span></div></div>
      </div>
      <div className="two">
        <div className="card">
          <h2>Rooms</h2>
          <div id="rack">
            {floors.map((f) => (
              <div key={f}>
                <div className="flr">{f === 0 ? "GROUND FLOOR" : "FLOOR " + f}</div>
                <div className="rack">
                  {rooms.filter((r) => r.floor === f).map((r) => (
                    <button key={r.room_id} className={"room " + STATUS[r.status].cls} onClick={() => setOpen(r)} aria-label={`Room ${r.number}, ${STATUS[r.status].label}`}>
                      <b>{r.number}</b><span className="ty">{r.type_name}</span>
                      <Chip status={r.status} />
                      {r.guest_name && <span className="sm">{r.guest_name}</span>}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="card">
          <h2>Arriving today</h2>
          {arrivals.length === 0 && <p className="mute" style={{ marginTop: 10 }}>No arrivals today.</p>}
          {arrivals.map((a) => (
            <div className="arr" key={a.id}>
              <div><b>{a.guest_name}</b><div className="sm mute">{a.type_name} · {a.nights} night{a.nights > 1 ? "s" : ""} · {a.room_number ? "Room " + a.room_number : "no room yet"}</div></div>
              <span style={{ display: "flex", gap: 6 }}>
                <button className="btn sm" onClick={() => setCheckIn(a)}>Check in</button>
                <button className="btn sec sm" onClick={() => goReservations(a.guest_name)}>Open</button>
              </span>
            </div>
          ))}
        </div>
      </div>
      {open && <RoomModal api={api} canSetLocks={canSetLocks} room={open} onClose={() => setOpen(null)} onChanged={() => { setOpen(null); load(); }} onKeys={() => { setKeysFor(open); setOpen(null); }} onBill={() => { setBillFor(open.stay_id); setOpen(null); }} />}
      {billFor && <BillModal api={api} stayId={billFor} onClose={() => { setBillFor(null); load(); }} onChanged={load} />}
      {checkIn && <CheckInModal api={api} lock={lock} arrival={checkIn} staff={staff} onClose={() => { setCheckIn(null); load(); }} onDone={load} />}
      {keysFor && <KeysModal api={api} lock={lock} room={keysFor} staff={staff} onClose={() => { setKeysFor(null); load(); }} onChanged={load} />}
    </>
  );
}

function RoomModal({ api, canSetLocks, room, onClose, onChanged, onKeys, onBill }: { api: DataApi; canSetLocks: boolean; room: BoardRoom; onClose: () => void; onChanged: () => void; onKeys: () => void; onBill: () => void }) {
  const [lockNo, setLockNo] = useState(room.lock_no ?? "");
  const { busy, error, run } = useAction();
  const toast = useToast();
  const ooo = room.status === "out_of_order";
  const canToggle = ooo || room.status === "ready" || room.status === "cleaning";
  const saveLockNo = async () => {
    const ok = await run(async () => { await api.setRoomLockNo(room.room_id, lockNo === "" ? null : lockNo); return true; });
    if (ok) { toast(`Lock number saved for room ${room.number}`); onChanged(); }
  };
  const toggle = async () => {
    const ok = await run(async () => { await api.setRoomOutOfOrder(room.room_id, !ooo); return true; });
    if (ok) { toast(ooo ? `Room ${room.number} is back in service` : `Room ${room.number} marked out of order`); onChanged(); }
  };
  return (
    <Modal title={`Room ${room.number}`} onClose={onClose}>
      <p className="mute">{room.type_name} · Floor {room.floor} · {inr(room.base_rate)} per night</p>
      <p style={{ margin: "12px 0" }}><Chip status={room.status} /></p>
      {room.guest_name && <p>Guest: <b>{room.guest_name}</b></p>}
      {canSetLocks ? (
        <div className="field" style={{ margin: "14px 0" }}>
          <label className="f" htmlFor="lockno">Lock number (8 digits, from the lock software)</label>
          <div style={{ display: "flex", gap: 8 }}>
            <input id="lockno" inputMode="numeric" maxLength={8} value={lockNo} onChange={(e) => setLockNo(e.target.value.replace(/\D/g, ""))} placeholder="e.g. 01020300" />
            <button className="btn sec sm" disabled={busy || lockNo === (room.lock_no ?? "") || (lockNo !== "" && lockNo.length !== 8)} onClick={saveLockNo}>Save</button>
          </div>
        </div>
      ) : (
        <p className="sm mute" style={{ margin: "14px 0" }}>{room.lock_no ? "Lock number is set." : "No lock number yet. The owner sets lock numbers."}</p>
      )}
      <div className="err" role="alert">{error}</div>
      <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
        {room.status === "in_house" && room.stay_id && <button className="btn sec" onClick={onBill}>Bill and check-out</button>}
        {room.status === "in_house" && room.stay_id && <button className="btn" onClick={onKeys}>Keys</button>}
        {canToggle && <button className={"btn " + (ooo ? "green" : "red")} disabled={busy} onClick={toggle}>{ooo ? "Put back in service" : "Mark out of order"}</button>}
        <button className="btn sec" onClick={onClose}>Close</button>
      </div>
    </Modal>
  );
}

export { fmtDay };
