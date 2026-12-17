import React, { useCallback, useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { LockProvider } from "../../../lock/types.ts";
import type { BoardRoom, ReservationRow } from "../domain/types.ts";
import { addDays, todayIn } from "../domain/availability.ts";
import { HLS_ROOM_WORD, checkHlsBooking, hlsRoomState } from "../domain/hls.ts";
import type { HlsRoomState } from "../domain/hls.ts";
import { CheckInSheet } from "./CheckIn.tsx";
import { KeysModal, SimpleCheckOut } from "./Keys.tsx";
import { Modal, fmtDay, useAction, useToast } from "./kit.tsx";

// The front desk of a lock-software (HLS) hotel: every room, and a guest card straight from the room.
// A guest card needs a booking, so a free room is booked first (a name and the days), then the card is made.

const CLS: Record<HlsRoomState, string> = { free: "s-ready", booked: "s-arriving", in_house: "s-inhouse", out_of_order: "s-ooo" };
const CHIP: Record<HlsRoomState, string> = { free: "st-ready", booked: "st-arriving", in_house: "st-inhouse", out_of_order: "st-ooo" };

export function HlsRooms({ api, lock, staff, goStaffCards }: { api: DataApi; lock?: LockProvider; staff: string; goStaffCards: () => void }) {
  const [rooms, setRooms] = useState<BoardRoom[] | null>(null);
  const [arrivals, setArrivals] = useState<ReservationRow[]>([]);
  const [open, setOpen] = useState<BoardRoom | null>(null);
  const [checkIn, setCheckIn] = useState<ReservationRow | null>(null);
  const [keysFor, setKeysFor] = useState<BoardRoom | null>(null);
  const [outFor, setOutFor] = useState<BoardRoom | null>(null);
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

  const state = (r: BoardRoom) => hlsRoomState(r.status);
  const count = (s: HlsRoomState) => rooms.filter((r) => state(r) === s).length;
  const floors = [...new Set(rooms.map((r) => r.floor))].sort((a, b) => a - b);
  const bookingFor = (r: BoardRoom) => arrivals.find((a) => a.room_id === r.room_id) ?? null;

  return (
    <>
      <div className="top"><div><h1>Front desk</h1><p className="mute">Tap a room to book it and make the guest card. {new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}</p></div>
        <div style={{ display: "flex", gap: 10 }}><button className="btn sec" onClick={goStaffCards}>Master and housekeeping cards</button></div></div>
      <div className="stats">
        <div className="stat" style={{ ["--tint" as string]: "#0A7D52" }}><div><b>{count("free")}</b><span>Free</span></div></div>
        <div className="stat" style={{ ["--tint" as string]: "#6A3FC4" }}><div><b>{count("booked")}</b><span>Booked today</span></div></div>
        <div className="stat" style={{ ["--tint" as string]: "#1D5FD1" }}><div><b>{count("in_house")}</b><span>In house</span></div></div>
      </div>
      <div className="two">
        <div className="card">
          <h2>Rooms</h2>
          <div id="rack">
            {floors.map((f) => (
              <div key={f}>
                <div className="flr">{f === 0 ? "GROUND FLOOR" : "FLOOR " + f}</div>
                <div className="rack">
                  {rooms.filter((r) => r.floor === f).map((r) => {
                    const s = state(r);
                    return (
                      <button key={r.room_id} className={"room " + CLS[s]} onClick={() => setOpen(r)} aria-label={`Room ${r.number}, ${HLS_ROOM_WORD[s]}`}>
                        <b>{r.number}</b>
                        <span className={"chip " + CHIP[s]}>{HLS_ROOM_WORD[s]}</span>
                        {r.guest_name && <span className="sm">{r.guest_name}</span>}
                        {s === "booked" && !r.guest_name && <span className="sm">{bookingFor(r)?.guest_name}</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="card">
          <h2>Booked for today</h2>
          {arrivals.length === 0 && <p className="mute" style={{ marginTop: 10 }}>No bookings for today. Tap a free room to book it.</p>}
          {arrivals.map((a) => (
            <div className="arr" key={a.id}>
              <div><b>{a.guest_name}</b><div className="sm mute">{a.nights} night{a.nights > 1 ? "s" : ""} · {a.room_number ? "Room " + a.room_number : "no room yet"}</div></div>
              <button className="btn sm" onClick={() => setCheckIn(a)}>Make guest card</button>
            </div>
          ))}
        </div>
      </div>
      {open && (
        <RoomSheet api={api} room={open} state={state(open)} booking={bookingFor(open)} onClose={() => setOpen(null)}
          onChanged={() => { setOpen(null); load(); }}
          onCard={(b) => { setOpen(null); setCheckIn(b); }}
          onKeys={() => { setKeysFor(open); setOpen(null); }}
          onOut={() => { setOutFor(open); setOpen(null); }} />
      )}
      {checkIn && <CheckInSheet api={api} lock={lock} arrival={checkIn} staff={staff} onClose={() => { setCheckIn(null); load(); }} onDone={load} />}
      {keysFor && <KeysModal api={api} lock={lock} room={keysFor} staff={staff} onClose={() => { setKeysFor(null); load(); }} onChanged={load} />}
      {outFor && <SimpleCheckOut api={api} room={outFor} onClose={() => { setOutFor(null); load(); }} />}
    </>
  );
}

function RoomSheet({ api, room, state, booking, onClose, onChanged, onCard, onKeys, onOut }: {
  api: DataApi; room: BoardRoom; state: HlsRoomState; booking: ReservationRow | null;
  onClose: () => void; onChanged: () => void; onCard: (b: ReservationRow) => void; onKeys: () => void; onOut: () => void;
}) {
  const today = todayIn();
  const toast = useToast();
  const { busy, error, run } = useAction();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [arrive, setArrive] = useState(today);
  const [leave, setLeave] = useState(addDays(today, 1));
  const [problem, setProblem] = useState("");
  const [ref] = useState(() => Math.random().toString(36).slice(2, 10));
  const [sure, setSure] = useState(false);

  const setArrival = (d: string) => { if (!d) return; setArrive(d); if (leave <= d) setLeave(addDays(d, 1)); };

  const book = async () => {
    const p = checkHlsBooking({ name, arrive, leave, today });
    if (p) return setProblem(p);
    setProblem("");
    const row = await run(async () => {
      const id = await api.createReservation({
        guest: { name: name.trim(), phone: phone.trim() || undefined }, room_type_id: room.room_type_id, room_id: room.room_id,
        check_in: arrive, check_out: leave, adults: 1, nightly_rate: room.base_rate, source: "walk_in", client_ref: "hls-" + ref,
      });
      // A booking for today goes straight on to the guest card.
      if (arrive !== today) return null;
      const rows = await api.listReservations({ arrivingOn: today });
      return rows.find((r) => r.id === id) ?? null;
    });
    if (row === undefined) return; // it failed; the error is shown
    toast(`Room ${room.number} booked for ${name.trim()}`);
    if (row) onCard(row); else onChanged();
  };

  const cancel = async () => {
    const ok = await run(async () => { await api.cancelReservation(booking!.id, "Cancelled at the front desk"); return true; });
    if (ok) { toast(`Booking for ${booking!.guest_name} cancelled`); onChanged(); }
  };

  return (
    <Modal title={`Room ${room.number}`} onClose={onClose}>
      <p className="sm mute" style={{ marginTop: 0 }}>{room.type_name} · {HLS_ROOM_WORD[state]}</p>

      {state === "free" && (
        <>
          <p style={{ margin: "0 0 10px" }}>A guest card needs a booking. Enter who is staying and for how long.</p>
          <div className="row">
            <div className="field"><label className="f" htmlFor="hr-name">Guest name</label><input id="hr-name" value={name} maxLength={80} onChange={(e) => { setName(e.target.value); setProblem(""); }} autoFocus /></div>
            <div className="field"><label className="f" htmlFor="hr-ph">Phone (not needed)</label><input id="hr-ph" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
          </div>
          <div className="row">
            <div className="field"><label className="f" htmlFor="hr-in">Arrives</label><input id="hr-in" type="date" min={today} value={arrive} onChange={(e) => setArrival(e.target.value)} /></div>
            <div className="field"><label className="f" htmlFor="hr-out">Leaves</label><input id="hr-out" type="date" min={addDays(arrive, 1)} value={leave} onChange={(e) => e.target.value && setLeave(e.target.value)} /></div>
          </div>
          <div className="err" role="alert">{problem || error}</div>
          <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
            <button className="btn sec" disabled={busy} onClick={onClose}>Not now</button>
            <button className="btn" disabled={busy} onClick={book}>{busy ? "Booking…" : arrive === today ? "Book and make guest card" : "Book"}</button>
          </div>
        </>
      )}

      {state === "booked" && booking && (
        <>
          <p style={{ margin: "0 0 4px" }}><b>{booking.guest_name}</b> arrives today.</p>
          <p className="sm mute" style={{ margin: "0 0 12px" }}>{fmtDay(booking.check_in)} to {fmtDay(booking.check_out)} · {booking.nights} night{booking.nights > 1 ? "s" : ""}</p>
          <div className="err" role="alert">{error}</div>
          {sure ? (
            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", alignItems: "center" }}>
              <span style={{ marginRight: "auto" }}>Cancel this booking?</span>
              <button className="btn sec" disabled={busy} onClick={() => setSure(false)}>Keep it</button>
              <button className="btn" disabled={busy} onClick={cancel}>Yes, cancel</button>
            </div>
          ) : (
            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button className="btn sec" onClick={() => setSure(true)}>Cancel booking</button>
              <button className="btn" onClick={() => onCard(booking)}>Make guest card</button>
            </div>
          )}
        </>
      )}

      {state === "in_house" && (
        <>
          <p style={{ margin: "0 0 12px" }}><b>{room.guest_name}</b> is in this room.</p>
          <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
            <button className="btn sec" onClick={onOut}>Check out</button>
            <button className="btn" onClick={onKeys}>Cards and keys</button>
          </div>
        </>
      )}

      {state === "out_of_order" && <p style={{ margin: 0 }}>This room is marked out of order, so it cannot be booked. It is changed in the HMS.</p>}
    </Modal>
  );
}
