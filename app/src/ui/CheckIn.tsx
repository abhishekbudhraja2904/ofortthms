// One-sheet check-in. A side panel with everything in one scroll: stay, room, guest and ID, rate and advance.
// Works for a booking (filled in already) and for a walk-in (the booking is made behind the scenes).
// After check-in the same panel moves on to making key cards.
// Wording rule (docs/lock-sdk-notes.md): never say a key is cancelled "instantly" or "at the lock".
import { GuestCard } from "./GuestProfile.tsx";
import React, { useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { DataApi } from "../data/api.ts";
import type { BoardStatus, FreeRoom, PaymentMode, ReservationRow, RoomType } from "../domain/types.ts";
import { addDays, inr, nightsBetween, todayIn } from "../domain/availability.ts";
import { quote, readPricing } from "../domain/pricing.ts";
import type { LockProvider } from "../../../lock/types.ts";
import { FeaturesCtx, HotelCtx, fmtDay, useIsOffline, useToast } from "./kit.tsx";
import { guestCardsOff, isHls } from "../domain/hls.ts";
import { KeysPanel } from "./Keys.tsx";
import { IdFields, emptyId, idComplete, idLabel, toInput, type IdDraft } from "./GuestIds.tsx";
import { ActionButton } from "./fx.tsx";

const MODES: { value: PaymentMode; label: string }[] = [{ value: "cash", label: "Cash" }, { value: "upi", label: "UPI" }, { value: "card", label: "Card" }];

/** The side panel frame. Escape or a click on the dark area closes it. */
export function Sheet({ title, onClose, children, foot }: { title: string; onClose: () => void; children: React.ReactNode; foot?: React.ReactNode }) {
  const ovRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Escape closes only the panel on top.
    const k = (e: KeyboardEvent) => { if (e.key !== "Escape") return; const all = document.querySelectorAll(".ov"); if (all[all.length - 1] === ovRef.current) onClose(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  // Drawn on the page body so it always covers the screen, even when the page is scrolled.
  return createPortal(
    <div ref={ovRef} className="ov sheetov" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="sheet" role="dialog" aria-label={title}>
        <div className="sheethead"><h3>{title}</h3><button className="srchx" aria-label="Close" onClick={onClose}>×</button></div>
        <div className="sheetbody">{children}</div>
        {foot && <div className="sheetfoot">{foot}</div>}
      </aside>
    </div>,
    document.body,
  );
}

const Sec = ({ title, children }: { title: string; children: React.ReactNode }) => <section className="shsec"><div className="shlbl">{title}</div>{children}</section>;

/** arrival = the booking to check in; null = a walk-in with no booking yet. */
export function CheckInSheet({ api, lock, arrival, staff, onClose, onDone }: {
  api: DataApi; lock?: LockProvider; arrival: ReservationRow | null; staff: string; onClose: () => void; onDone: () => void;
}) {
  const walkIn = arrival === null;
  const today = todayIn();
  const toast = useToast();
  const offline = useIsOffline();
  const hotel = useContext(HotelCtx);
  const hls = isHls(useContext(FeaturesCtx)?.features);
  const cardsOff = guestCardsOff(useContext(FeaturesCtx)?.features);
  const pricing = readPricing(hotel?.pricing);
  // Same values on a retry, so pressing the button twice never makes two bookings, stays or payments.
  const [ref] = useState(() => Math.random().toString(36).slice(2, 10));

  // Stay (walk-in only; a booking already has these)
  const [types, setTypes] = useState<RoomType[]>([]);
  const [typeId, setTypeId] = useState(arrival?.room_type_id ?? "");
  const [checkOut, setCheckOut] = useState(arrival?.check_out ?? addDays(today, 1));
  const [adults, setAdults] = useState(arrival?.adults ?? 1);
  const checkInDay = arrival?.check_in ?? today;
  const nights = nightsBetween(checkInDay, checkOut);
  useEffect(() => {
    if (!walkIn) return;
    api.listRoomTypes().then((t) => { setTypes(t); if (t[0]) setTypeId((cur) => cur || t[0].id); }).catch(() => {});
  }, [api, walkIn]);

  // Room: free rooms of the type, with today's cleaning state from the room board.
  const [free, setFree] = useState<FreeRoom[] | null>(null);
  const [state, setState] = useState<Record<string, BoardStatus>>({});
  const [roomId, setRoomId] = useState(arrival?.room_id ?? "");
  const [changeRoom, setChangeRoom] = useState(false);
  useEffect(() => { api.listRoomBoard().then((b) => setState(Object.fromEntries(b.map((r) => [r.room_id, r.status])))).catch(() => {}); }, [api]);
  useEffect(() => {
    if (!typeId || nights < 1) { setFree([]); return; }
    let live = true;
    setFree(null);
    api.availableRooms(typeId, checkInDay, checkOut).then((f) => live && setFree(f)).catch(() => live && setFree([]));
    return () => { live = false; };
  }, [api, typeId, checkInDay, checkOut, nights]);
  // A lock-software hotel has no cleaning board, so a room never counts as dirty there.
  const dirty = !hls && !!roomId && state[roomId] !== undefined && state[roomId] !== "ready" && state[roomId] !== "arriving";
  const [dirtyOk, setDirtyOk] = useState(false);
  useEffect(() => setDirtyOk(false), [roomId]);

  // Guest
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [known, setKnown] = useState<{ notes: string | null; blocked: boolean; reason: string | null } | null>(null);
  useEffect(() => {
    if (!walkIn) return;
    const p = phone.trim();
    if (p.replace(/\D/g, "").length < 10) { setKnown(null); return; }
    let live = true;
    const t = setTimeout(() => {
      api.listGuests(p).then((g) => {
        if (!live) return;
        const hit = g.find((x) => x.phone === p);
        if (hit && !name.trim()) setName(hit.name);
        setKnown(hit && (hit.blocked || hit.notes) ? { notes: hit.notes ?? null, blocked: !!hit.blocked, reason: hit.block_reason ?? null } : null);
      }).catch(() => live && setKnown(null));
    }, 300);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, phone, walkIn]);

  // ID: every guest needs one. Without internet it is added later on the Guest IDs page.
  const [idOnFile, setIdOnFile] = useState<string | null>(null);
  const [idDraft, setIdDraft] = useState<IdDraft>(emptyId());
  const [idLater, setIdLater] = useState(false);
  useEffect(() => {
    if (hls || offline || !arrival) return;
    api.getGuestId(arrival.guest_id).then((g) => setIdOnFile(g.id_number ? idLabel(g.id_type) : null)).catch(() => {});
  }, [api, arrival, offline, hls]);
  // A lock-software hotel only makes key cards, so it never asks for an ID.
  const idNeeded = !hls && !offline && idOnFile === null;

  // Rate and advance
  const base = (walkIn ? types.find((t) => t.id === typeId)?.base_rate : arrival?.nightly_rate) ?? 0;
  const q = walkIn && nights > 0 ? quote(base, checkInDay, checkOut, typeId, pricing, 0) : null;
  const [rate, setRate] = useState(arrival?.nightly_rate ?? 0);
  const [rateTouched, setRateTouched] = useState(false);
  useEffect(() => { if (walkIn && !rateTouched && q && q.average > 0) setRate(q.average); }, [walkIn, rateTouched, q?.average]);
  const [advance, setAdvance] = useState(0);
  const [mode, setMode] = useState<PaymentMode>("cash");

  // Saving
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const resId = useRef<string | null>(arrival?.id ?? null);
  const [stayId, setStayId] = useState<string | null>(null);
  const [payNote, setPayNote] = useState("");

  // An old message goes away as soon as anything on the sheet changes.
  useEffect(() => setError(""), [name, phone, roomId, dirtyOk, checkOut, typeId, rate, advance, idDraft, idLater]);

  const problem = (): string => {
    if (walkIn && !name.trim()) return "Enter the guest's name.";
    if (walkIn && known?.blocked) return "This guest is on the do-not-book list.";
    if (nights < 1) return "Check-out must be after today.";
    if (!roomId) return "Choose a room.";
    if (dirty && !dirtyOk) return state[roomId] === "in_house" ? "The guest in this room has not checked out yet. Pick another room, or tick the box." : "This room is not marked clean. Tick the box to check in anyway, or pick another room.";
    if (walkIn && !hls && !(rate > 0)) return "Enter the nightly rate.";
    if (idNeeded && !idComplete(idDraft) && !idLater) return "Add the guest's ID, or tick that you will take it later.";
    if (!hls && advance < 0) return "The advance cannot be below zero.";
    return "";
  };

  const go = async () => {
    const p = problem();
    if (p) { setError(p); return; }
    setBusy(true); setError("");
    try {
      // 1. A walk-in gets its booking first (only once, even if this is a retry).
      if (!resId.current) {
        resId.current = await api.createReservation({
          guest: { name: name.trim(), phone: phone.trim() || undefined }, room_type_id: typeId, room_id: roomId,
          check_in: today, check_out: checkOut, adults, nightly_rate: rate, source: "walk_in", client_ref: "walkin-" + ref,
        });
      }
      // 2. The guest's ID.
      if (idNeeded && idComplete(idDraft)) {
        let guestId = arrival?.guest_id ?? null;
        if (!guestId) {
          const mine = await api.listReservations({ arrivingOn: today, q: phone.trim() || name.trim() }).catch(() => []);
          guestId = mine.find((r) => r.id === resId.current)?.guest_id ?? null;
        }
        if (guestId) await api.saveGuestId(guestId, toInput(idDraft));
      }
      // 3. Check in.
      const id = await api.checkIn({ reservation_id: resId.current, room_id: roomId || undefined, allow_dirty: hls || (dirty && dirtyOk), client_ref: "checkin-" + ref });
      // 4. The advance goes on the new bill. If it fails, the guest is still checked in; staff add it on the bill.
      if (advance > 0) {
        try {
          const f = await api.getFolio(id);
          await api.recordPayment({ folio_id: f.folio_id, mode, amount: advance, reference: "Advance at check-in", client_ref: "adv-" + ref });
        } catch (e) { setPayNote(`The advance of ${inr(advance)} was not saved (${(e as Error).message}). Add it on the bill.`); }
      }
      toast(`${walkIn ? name.trim() : arrival!.guest_name} is checked in`);
      setStayId(id); onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally { setBusy(false); }
  };

  const guestName = walkIn ? name.trim() || "walk-in guest" : arrival!.guest_name;

  if (stayId) {
    return (
      <Sheet title={`${guestName} is checked in`} onClose={onClose} foot={<button className="btn sec" onClick={onClose}>Done</button>}>
        {payNote && <div className="banner" role="alert" style={{ marginBottom: 12 }}>{payNote}</div>}
        {!payNote && advance > 0 && <p className="sm mute" style={{ marginBottom: 12 }}>Advance of {inr(advance)} ({MODES.find((m) => m.value === mode)?.label}) is on the bill.</p>}
        <KeysPanel api={api} lock={lock} stayId={stayId} staff={staff} onChanged={onDone} />
      </Sheet>
    );
  }

  // Clean rooms first, then rooms being cleaned, then rooms whose guest has not left yet.
  const rank = (id: string) => { const st = state[id]; return st === undefined || st === "ready" || st === "arriving" ? 0 : st === "cleaning" ? 1 : st === "in_house" ? 2 : 3; };
  const shownRooms = [...(free ?? [])].sort((a, b) => rank(a.room_id) - rank(b.room_id) || a.number.localeCompare(b.number, undefined, { numeric: true }));
  const assigned = !walkIn && arrival!.room_id && !changeRoom;
  const roomChip = (id: string, number: string) => {
    const st = state[id];
    const clean = st === undefined || st === "ready" || st === "arriving";
    return (
      <button key={id} type="button" className={"rchip " + (clean ? "ok" : "dirty") + (roomId === id ? " on" : "")} aria-pressed={roomId === id} onClick={() => setRoomId(id)}>
        {number}<small>{clean ? "clean" : st === "out_of_order" ? "out of order" : st === "in_house" ? "guest still in" : "not clean"}</small>
      </button>
    );
  };

  return (
    <Sheet title={walkIn ? "Walk-in check-in" : `Check in ${arrival!.guest_name}`} onClose={onClose}
      foot={<>
        <div className="err" role="alert" style={{ margin: "0 0 8px" }}>{error}</div>
        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", alignItems: "center" }}>
          <span className="sm mute" style={{ marginRight: "auto" }}>{cardsOff ? "Next: send the phone key" : lock ? "Next: make the key card" : "Keys can be made after check-in"}</span>
          <button className="btn sec" onClick={onClose}>Not now</button>
          <ActionButton busy={busy} onClick={go}>{busy ? "Checking in…" : lock && !cardsOff ? "Check in and make key" : "Check in"}</ActionButton>
        </div>
      </>}>

      <Sec title="Stay">
        {walkIn ? (
          <>
            <div className="rchips" role="group" aria-label="Room type">
              {types.map((t) => <button key={t.id} type="button" className={"tchip" + (typeId === t.id ? " on" : "")} aria-pressed={typeId === t.id} onClick={() => { setTypeId(t.id); setRoomId(""); }}>{t.name}</button>)}
            </div>
            <div className="row" style={{ marginTop: 10 }}>
              <div className="field"><label className="f" htmlFor="ci-out">Leaves on</label><input id="ci-out" type="date" min={addDays(today, 1)} value={checkOut} onChange={(e) => e.target.value && setCheckOut(e.target.value)} /></div>
              <div className="field"><label className="f" htmlFor="ci-ad">Adults</label><input id="ci-ad" type="number" min={1} max={10} value={adults} onChange={(e) => setAdults(Math.max(1, Number(e.target.value) || 1))} /></div>
            </div>
            <p className="sm mute">Today to {fmtDay(checkOut)} · {nights > 0 ? `${nights} night${nights > 1 ? "s" : ""}` : "choose a later date"}</p>
          </>
        ) : (
          <p>{fmtDay(arrival!.check_in)} to {fmtDay(arrival!.check_out)} · {arrival!.nights} night{arrival!.nights > 1 ? "s" : ""}<br /><span className="sm mute">{arrival!.type_name} · {arrival!.adults} adult{arrival!.adults > 1 ? "s" : ""}{arrival!.notes ? " · " + arrival!.notes : ""}</span></p>
        )}
      </Sec>

      {!walkIn && !hls && !offline && <GuestCard api={api} guestId={arrival!.guest_id} name={arrival!.guest_name} stay={{ reservation_id: arrival!.id, check_in: arrival!.check_in, check_out: arrival!.check_out }} />}

      <Sec title="Room">
        {assigned ? (
          <div className="rchips">
            {roomChip(arrival!.room_id!, arrival!.room_number ?? "?")}
            <button type="button" className="btn sec sm" onClick={() => setChangeRoom(true)}>Change room</button>
          </div>
        ) : free === null ? <p className="sm mute">Finding free rooms…</p>
          : shownRooms.length === 0 ? <p className="sm err" style={{ margin: 0 }}>No room of this type is free for these nights.</p>
          : <div className="rchips">{shownRooms.map((r) => roomChip(r.room_id, r.number))}</div>}
        {dirty && (
          <label className="sm shtick"><input type="checkbox" checked={dirtyOk} onChange={(e) => setDirtyOk(e.target.checked)} /> {state[roomId] === "in_house" ? "The guest here has not checked out yet." : "This room is not marked clean."} Check in anyway.</label>
        )}
      </Sec>

      {(!hls || walkIn || arrival!.guest_phone) && <Sec title={hls ? "Guest" : "Guest and ID"}>
        {walkIn ? (
          <div className="row">
            <div className="field"><label className="f" htmlFor="ci-ph">Phone</label><input id="ci-ph" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="10-digit mobile" /></div>
            <div className="field"><label className="f" htmlFor="ci-nm">Name</label><input id="ci-nm" value={name} onChange={(e) => setName(e.target.value)} /></div>
          </div>
        ) : arrival!.guest_phone && <p className="sm mute" style={{ marginBottom: 8 }}>Phone {arrival!.guest_phone}</p>}
        {known?.blocked && <div className="banner" role="alert" style={{ marginBottom: 10 }}>On the do-not-book list{known.reason ? ": " + known.reason : ""}.</div>}
        {known && !known.blocked && known.notes && <p className="sm" style={{ marginBottom: 10 }}><b>Note:</b> {known.notes}</p>}
        {idOnFile && <p className="sm mute">ID on file: {idOnFile}.</p>}
        {offline && <p className="sm mute">No internet: the ID cannot be saved now. Add it on the Guest IDs page once the connection is back.</p>}
        {idNeeded && (
          <>
            <IdFields idp="ci" value={idDraft} onChange={setIdDraft} />
            <label className="sm shtick"><input type="checkbox" checked={idLater} onChange={(e) => setIdLater(e.target.checked)} /> The guest has no ID with them now. I will take it later.</label>
          </>
        )}
      </Sec>}

      {!hls && (
      <Sec title="Rate and advance">
        <div className="row">
          {walkIn
            ? <div className="field"><label className="f" htmlFor="ci-rate">Rate per night (₹)</label><input id="ci-rate" type="number" min={0} value={rate || ""} onChange={(e) => { setRate(Number(e.target.value) || 0); setRateTouched(true); }} /></div>
            : <div className="field"><span className="f">Rate per night</span><p style={{ padding: "10px 0" }}>{inr(arrival!.nightly_rate)}</p></div>}
          <div className="field"><label className="f" htmlFor="ci-adv">Advance taken now (₹)</label><input id="ci-adv" type="number" min={0} value={advance || ""} placeholder="0" onChange={(e) => setAdvance(Number(e.target.value) || 0)} /></div>
        </div>
        {!walkIn && arrival!.advance_expected > 0 && <p className="sm mute" style={{ marginTop: -6, marginBottom: 8 }}>Advance asked for at booking: {inr(arrival!.advance_expected)}.</p>}
        {advance > 0 && (
          <div className="rchips" role="group" aria-label="Paid by">
            {MODES.map((m) => <button key={m.value} type="button" className={"tchip" + (mode === m.value ? " on" : "")} aria-pressed={mode === m.value} onClick={() => setMode(m.value)}>{m.label}</button>)}
          </div>
        )}
        {rate > 0 && nights > 0 && <p className="sm mute" style={{ marginTop: 8 }}>Room total about {inr(rate * nights)} before tax.</p>}
      </Sec>
      )}
    </Sheet>
  );
}
