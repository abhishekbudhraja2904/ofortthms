import { GuestBadges } from "./GuestProfile.tsx";
import type { GuestMark } from "../domain/guestProfile.ts";
import React, { useCallback, useContext, useEffect, useRef, useState } from "react";
import { CheckinLinkWindow } from "./GuestLinks.tsx";
import type { DataApi } from "../data/api.ts";
import type { FreeRoom, ReservationFilter, ReservationRow, ReservationSource, RoomType } from "../domain/types.ts";
import { PICKABLE, isSite, sourceLabel } from "../domain/sources.ts";
import { readBookingText, whatWasFound } from "../domain/pasteBooking.ts";
import { addDays, inr, nightsBetween, todayIn } from "../domain/availability.ts";
import { quote, quoteSummary, readPricing, stayProblem } from "../domain/pricing.ts";
import { ImportBookings } from "./ImportBookings.tsx";
import { ChangeDates, GroupSheet, NewGroupSheet } from "./Groups.tsx";
import type { LockProvider } from "../../../lock/types.ts";
import { AdvancePanel } from "./Advance.tsx";
import { Empty, HotelCtx, Modal, fmtDay, useAction, useToast } from "./kit.tsx";
import { HoldButton } from "./fx.tsx";

type Tab = "upcoming" | "today" | "cancelled";

const PAGE = 50;

export function Reservations({ api, initial, lock, staff = "" }: { api: DataApi; initial?: string; lock?: LockProvider; staff?: string }) {
  const [tab, setTab] = useState<Tab>("upcoming");
  const [q, setQ] = useState(initial && initial !== "new" && initial !== "newgroup" && !initial.startsWith("group:") ? initial : "");
  const [rows, setRows] = useState<ReservationRow[] | null>(null);
  const [creating, setCreating] = useState(initial === "new");
  const [importing, setImporting] = useState(false);
  const [assign, setAssign] = useState<ReservationRow | null>(null);
  const [linkFor, setLinkFor] = useState<ReservationRow | null>(null);
  const [cancel, setCancel] = useState<ReservationRow | null>(null);
  const [dates, setDates] = useState<ReservationRow | null>(null);
  const [newGroup, setNewGroup] = useState(initial === "newgroup");
  const [held, setHeld] = useState<Record<string, number>>({});
  const [adv, setAdv] = useState<ReservationRow | null>(null);
  const [group, setGroup] = useState<string | null>(initial?.startsWith("group:") ? initial.slice(6) : null);
  const [loadError, setLoadError] = useState("");
  const [marks, setMarks] = useState<Record<string, GuestMark>>({});

  const [more, setMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const filterOf = useCallback((): ReservationFilter => {
    const today = todayIn();
    return tab === "cancelled" ? { statuses: ["cancelled"], q } : tab === "today" ? { arrivingOn: today, q } : { q };
  }, [tab, q]);
  const loadMore = async () => {
    if (!rows) return;
    setLoadingMore(true);
    try {
      const next = await api.listReservations({ ...filterOf(), limit: PAGE, offset: rows.length });
      setRows([...rows, ...next]); setMore(next.length === PAGE);
      api.guestMarks([...new Set(next.map((x) => x.guest_id))]).then((m) => setMarks((o) => ({ ...o, ...m }))).catch(() => {});
    } catch (e) { setLoadError((e as Error).message); }
    setLoadingMore(false);
  };
  const load = useCallback(async () => {
    try {
      const r = await api.listReservations({ ...filterOf(), limit: PAGE });
      setRows(r); setMore(r.length === PAGE); setLoadError("");
      api.guestMarks([...new Set(r.map((x) => x.guest_id))]).then(setMarks).catch(() => {});
      api.heldAdvances().then(setHeld).catch(() => {});
    } catch (e) { setLoadError((e as Error).message); }
  }, [api, filterOf]);
  useEffect(() => { load(); }, [load]);

  return (
    <>
      <div className="top"><div><h1>Reservations</h1><p className="mute">Bookings made by phone, walk-in or online.</p></div>
        <div style={{ display: "flex", gap: 8 }}><button className="btn sec" onClick={() => setImporting(true)}>Import from file</button><button className="btn sec" onClick={() => setNewGroup(true)}>+ Group booking</button><button className="btn" onClick={() => setCreating(true)}>+ New booking</button></div></div>
      <div className="card">
        <div className="row" style={{ alignItems: "center", marginBottom: 14 }}>
          <div className="pick" style={{ flex: "none" }}>
            {(["upcoming", "today", "cancelled"] as Tab[]).map((t) => (
              <button key={t} className={"tog" + (tab === t ? " on" : "")} aria-pressed={tab === t} onClick={() => setTab(t)}>{t === "today" ? "Arriving today" : t[0].toUpperCase() + t.slice(1)}</button>
            ))}
          </div>
          <input placeholder="Search name, phone or room" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search bookings" />
        </div>
        {loadError && <div className="banner" role="alert">{loadError}</div>}
        {!rows ? <p className="mute">Loading…</p> : rows.length === 0 ? (q.trim() ? <Empty title="No booking matches that" hint="Check the spelling, or try a phone number or room." /> : tab === "cancelled" ? <Empty title="No cancelled bookings" hint="Bookings you cancel are kept here." /> : tab === "today" ? <Empty title="No one is arriving today" hint="Bookings with today as the arrival date show here." /> : <Empty title="No bookings yet" hint="Add the first one by phone or walk-in. Online bookings appear here too." action={{ label: "+ New booking", onClick: () => setCreating(true) }} />) : (
          <div style={{ overflowX: "auto" }}>
            <table className="mx tl" style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr>{["Guest", "Stay", "Room", "Rate", "Advance", ""].map((h) => <th key={h} style={{ textAlign: "left", padding: 10 }}>{h}</th>)}</tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} style={{ borderTop: "1px solid var(--line, #B0C1DD)" }}>
                    <td style={{ padding: 10 }}><b>{r.guest_name}</b><GuestBadges mark={marks[r.guest_id]} />{r.group_id && <button className="gchip" onClick={() => setGroup(r.group_id!)}>Group: {r.group_name}</button>}<div className="sm mute">{r.guest_phone ?? "no phone"}</div><div className="sm mute">{sourceLabel(r.source)}{r.external_ref ? " · " + r.external_ref : ""}{r.notes?.startsWith("[Paid by") ? " · paid by site" : ""}</div></td>
                    <td style={{ padding: 10 }}>{fmtDay(r.check_in)} to {fmtDay(r.check_out)}<div className="sm mute">{r.nights} night{r.nights > 1 ? "s" : ""} · {r.type_name}</div></td>
                    <td style={{ padding: 10 }}>{r.room_number ?? <span className="mute">Not assigned</span>}</td>
                    <td style={{ padding: 10 }}>{inr(r.nightly_rate)}</td>
                    <td style={{ padding: 10 }}>{held["r:" + r.id] ? <b>{inr(held["r:" + r.id])} held</b> : r.advance_expected ? <span className="mute">{inr(r.advance_expected)} expected</span> : "–"}</td>
                    <td style={{ padding: 10, whiteSpace: "nowrap" }}>
                      {r.status === "booked" && <>
                        <button className="btn sec sm" onClick={() => setAdv(r)}>Advance</button>{" "}
                        <button className="btn sec sm" onClick={() => setLinkFor(r)}>Check-in link</button>{" "}
                        <button className="btn sec sm" onClick={() => setAssign(r)}>{r.room_number ? "Change room" : "Assign room"}</button>{" "}
                        <button className="btn sec sm" onClick={() => setDates(r)}>Change dates</button>{" "}
                        <button className="btn red sm" onClick={() => setCancel(r)}>Cancel</button></>}
                      {r.status === "cancelled" && <><span className="chip st-cancelled">Cancelled</span>{(held["r:" + r.id] ?? 0) > 0 && <>{" "}<button className="btn sec sm" onClick={() => setAdv(r)}>Advance</button></>}</>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {rows && rows.length > 0 && <p className="mute sm" style={{ margin: "10px 0 0" }}>Showing {rows.length} booking{rows.length === 1 ? "" : "s"}.{more && <> <button className="btn sec sm" disabled={loadingMore} onClick={loadMore}>{loadingMore ? "Loading…" : "Show more"}</button></>}</p>}
      </div>
      {importing && <ImportBookings api={api} onClose={() => setImporting(false)} onDone={load} />}
      {creating && <NewBooking api={api} onClose={() => setCreating(false)} onSaved={() => { setCreating(false); load(); }} />}
      {linkFor && <CheckinLinkWindow api={api} res={linkFor} onClose={() => setLinkFor(null)} />}
      {assign && <AssignRoom api={api} res={assign} onClose={() => setAssign(null)} onSaved={() => { setAssign(null); load(); }} />}
      {dates && <ChangeDates api={api} res={dates} onClose={() => setDates(null)} onSaved={() => { setDates(null); load(); }} />}
      {newGroup && <NewGroupSheet api={api} onClose={() => setNewGroup(false)} onSaved={(id) => { setNewGroup(false); load(); setGroup(id); }} />}
      {group && <GroupSheet api={api} groupId={group} lock={lock} staff={staff} onClose={() => setGroup(null)} onChanged={load} />}
      {adv && <Modal title={"Advance: " + adv.guest_name} onClose={() => { setAdv(null); load(); }}><AdvancePanel api={api} target={{ reservation_id: adv.id }} who={adv.guest_name} cancelled={adv.status === "cancelled"} onChanged={load} /></Modal>}
      {cancel && <CancelBooking api={api} res={cancel} heldAmt={held["r:" + cancel.id] ?? 0} onClose={() => setCancel(null)} onSaved={() => { setCancel(null); load(); }} />}
    </>
  );
}

export interface BookingPrefill { typeId?: string; roomId?: string; checkIn?: string }
export function NewBooking({ api, onClose, onSaved, prefill }: { api: DataApi; onClose: () => void; onSaved: () => void; prefill?: BookingPrefill }) {
  const [types, setTypes] = useState<RoomType[]>([]);
  const [typeId, setTypeId] = useState("");
  const [checkIn, setCheckIn] = useState(prefill?.checkIn ?? todayIn());
  const [checkOut, setCheckOut] = useState(addDays(prefill?.checkIn ?? todayIn(), 1));
  const wantRoom = useRef(prefill?.roomId ?? "");
  const [rate, setRate] = useState(0);
  const [rateTouched, setRateTouched] = useState(false);
  const hotel = useContext(HotelCtx);
  const pricing = readPricing(hotel?.pricing);
  const [mealId, setMealId] = useState("");
  const [known, setKnown] = useState<{ name: string; notes: string | null; blocked: boolean; reason: string | null } | null>(null);
  const meal = pricing.meals.find((m) => m.id === mealId);
  const [free, setFree] = useState<FreeRoom[] | null>(null);
  const [roomId, setRoomId] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [adults, setAdults] = useState(1);
  const [advance, setAdvance] = useState(0);
  const [source, setSource] = useState<ReservationSource>("phone");
  const [extRef, setExtRef] = useState("");
  const [notes, setNotes] = useState("");
  const [paidBySite, setPaidBySite] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasted, setPasted] = useState("");
  const [pasteMsg, setPasteMsg] = useState<{ found: string[]; check: string[]; empty: boolean } | null>(null);
  const { busy, error, setError, run } = useAction();
  const toast = useToast();

  useEffect(() => { api.listRoomTypes().then((t) => { setTypes(t); const first = t.find((x) => x.id === prefill?.typeId) ?? t[0]; if (first) { setTypeId(first.id); setRate(first.base_rate); } }); }, [api]);
  const nights = nightsBetween(checkIn, checkOut);
  const datesOk = nights > 0;
  // A returning guest's notes, and the do-not-book list, show as soon as the phone number is typed.
  useEffect(() => {
    const digits = phone.replace(/\D/g, "");
    if (digits.length < 10) { setKnown(null); return; }
    let live = true;
    const t = setTimeout(() => {
      api.listGuests(phone.trim()).then((g) => {
        if (!live) return;
        const hit = g.find((x) => x.phone === phone.trim() && (x.blocked || x.notes)) ?? g.find((x) => x.phone === phone.trim());
        setKnown(hit && (hit.blocked || hit.notes) ? { name: hit.name, notes: hit.notes ?? null, blocked: !!hit.blocked, reason: hit.block_reason ?? null } : null);
      }).catch(() => live && setKnown(null));
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [api, phone]);
  // The rate follows the seasons, weekends and meal plan the owner set, until staff type their own.
  const base = types.find((t) => t.id === typeId)?.base_rate ?? 0;
  const q = quote(base, checkIn, checkOut, typeId, pricing, meal?.perNight ?? 0);
  const special = q.nights.some((x) => x.label) || !!meal;
  useEffect(() => { if (!rateTouched && datesOk && base > 0) setRate(q.average); }, [rateTouched, datesOk, base, q.average]);

  useEffect(() => {
    setRoomId(""); setFree(null);
    if (!typeId || !datesOk) return;
    let live = true;
    api.availableRooms(typeId, checkIn, checkOut).then((f) => { if (!live) return; setFree(f); if (wantRoom.current && f.some((x) => x.room_id === wantRoom.current)) setRoomId(wantRoom.current); wantRoom.current = ""; }).catch(() => live && setFree([]));
    return () => { live = false; };
  }, [api, typeId, checkIn, checkOut, datesOk]);

  const fillFromText = () => {
    const p = readBookingText(pasted, types);
    const r = whatWasFound(p);
    const nothing = !p.name && !p.check_in && !p.rate && !p.external_ref && !p.source;
    setPasteMsg({ ...r, empty: nothing });
    if (nothing) return;
    if (p.name) setName(p.name);
    if (p.phone) setPhone(p.phone);
    if (p.adults) setAdults(p.adults);
    if (p.source) setSource(p.source);
    if (p.external_ref) setExtRef(p.external_ref);
    if (p.check_in) { setCheckIn(p.check_in); setCheckOut(p.check_out && p.check_out > p.check_in ? p.check_out : addDays(p.check_in, 1)); }
    if (p.type_id) { setTypeId(p.type_id); }
    if (p.rate) { setRate(p.rate); setRateTouched(true); }
    else if (p.type_id) { setRate(types.find((t) => t.id === p.type_id)?.base_rate ?? 0); }
    if (p.paid_by_site !== undefined) setPaidBySite(p.paid_by_site);
    setError("");
  };

  const pickType = (id: string) => {
    setTypeId(id);
    if (!rateTouched) setRate(types.find((t) => t.id === id)?.base_rate ?? 0);
  };

  const save = async () => {
    if (!name.trim()) return setError("Please enter the guest's name.");
    if (!datesOk) return setError("Check-out must be after check-in.");
    if (!(rate > 0)) return setError("Please enter the nightly rate.");
    if (free && free.length === 0) return setError("No room of this type is free for those nights.");
    const id = await run(() => api.createReservation({
      guest: { name: name.trim(), phone: phone.trim() || undefined }, room_type_id: typeId, room_id: roomId || null,
      check_in: checkIn, check_out: checkOut, adults, nightly_rate: rate, advance_expected: advance, source,
      notes: [paidBySite ? `[Paid by ${sourceLabel(source)}]` : "", meal ? `[Meal plan: ${meal.name}]` : "", notes].filter(Boolean).join(" "),
      external_ref: isSite(source) ? extRef.trim() || undefined : undefined,
    }));
    if (id) { toast("Booking saved for " + name.trim()); onSaved(); }
  };

  return (
    <Modal title="New booking" onClose={onClose}>
      <div style={{ marginBottom: 12 }}>
        {!pasteOpen
          ? <button className="btn sec sm" onClick={() => setPasteOpen(true)}>Paste a booking email to fill this in</button>
          : <div className="card" style={{ padding: 12 }}>
              <label className="f" htmlFor="nb-paste">Paste the booking email or message here</label>
              <textarea id="nb-paste" rows={6} style={{ width: "100%" }} value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder="Copy the whole confirmation from Booking.com, MakeMyTrip etc. and paste it here" />
              <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                <button className="btn sm" disabled={!pasted.trim()} onClick={fillFromText}>Fill the form</button>
                <button className="btn sec sm" onClick={() => { setPasteOpen(false); setPasted(""); setPasteMsg(null); }}>Hide</button>
              </div>
              {pasteMsg && (pasteMsg.empty
                ? <p className="sm err" style={{ margin: "8px 0 0" }}>Could not find booking details in that text. You can still fill the form by hand.</p>
                : <p className="sm" style={{ margin: "8px 0 0" }}>
                    {pasteMsg.found.length > 0 && <>Filled in: {pasteMsg.found.join(", ")}. </>}
                    {pasteMsg.check.length > 0 && <b>Please fill or check: {pasteMsg.check.join(", ")}.</b>}
                    {" "}Always read the form once before saving.</p>)}
            </div>}
      </div>
      <div className="field"><label className="f" htmlFor="nb-name">Guest name</label><input id="nb-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus /></div>
      <div className="row">
        <div className="field"><label className="f" htmlFor="nb-phone">Phone</label><input id="nb-phone" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" /></div>
        <div className="field"><label className="f" htmlFor="nb-adults">Guests</label><input id="nb-adults" type="number" min={1} value={adults} onChange={(e) => setAdults(Math.max(1, Number(e.target.value)))} /></div>
      </div>
      <div className="row">
        <div className="field"><label className="f" htmlFor="nb-in">Check-in</label><input id="nb-in" type="date" value={checkIn} onChange={(e) => { setCheckIn(e.target.value); if (e.target.value >= checkOut) setCheckOut(addDays(e.target.value, 1)); }} /></div>
        <div className="field"><label className="f" htmlFor="nb-out">Check-out</label><input id="nb-out" type="date" value={checkOut} min={addDays(checkIn, 1)} onChange={(e) => setCheckOut(e.target.value)} /></div>
      </div>
      {known && <div className={known.blocked ? "banner bad" : "note"} role="status" style={{ marginBottom: 10 }}>
        {known.blocked ? <><b>Do not book {known.name}.</b> {known.reason}</> : <>About {known.name}: {known.notes}</>}
        {known.blocked && known.notes ? <div className="sm">{known.notes}</div> : null}
      </div>}
      <div className="row">
        <div className="field"><label className="f" htmlFor="nb-type">Room type</label>
          <select id="nb-type" value={typeId} onChange={(e) => pickType(e.target.value)}>{types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
        <div className="field"><label className="f" htmlFor="nb-rate">Rate per night (₹)</label><input id="nb-rate" type="number" min={1} value={rate} onChange={(e) => { setRate(Number(e.target.value)); setRateTouched(true); }} /></div>
      </div>
      {pricing.meals.length > 0 && <div className="field"><label className="f" htmlFor="nb-meal">Meal plan</label>
        <select id="nb-meal" value={mealId} onChange={(e) => setMealId(e.target.value)}><option value="">No meals</option>{pricing.meals.map((m) => <option key={m.id} value={m.id}>{m.name} (+{inr(m.perNight)} per night)</option>)}</select></div>}
      {datesOk && stayProblem(checkIn, checkOut, typeId, pricing) && <p className="sm" style={{ margin: "-4px 0 10px", color: "var(--amber, #e0a030)" }}>Stay rule: {stayProblem(checkIn, checkOut, typeId, pricing)} You can still save this booking.</p>}
      {datesOk && special && !rateTouched && <p className="sm mute" style={{ margin: "-4px 0 10px" }}>{quoteSummary(q)}. Rate shown is the average per night.</p>}
      {rateTouched && special && <p className="sm" style={{ margin: "-4px 0 10px" }}>You changed the rate by hand. <button className="btn sm sec" type="button" onClick={() => setRateTouched(false)}>Use the listed rate ({inr(q.average)})</button></p>}
      <div className="field"><label className="f" htmlFor="nb-room">Room {free && <span className="mute" style={{ fontWeight: 400 }}>({free.length} free)</span>}</label>
        <select id="nb-room" value={roomId} onChange={(e) => setRoomId(e.target.value)} disabled={!free || free.length === 0}>
          <option value="">Choose later</option>{(free ?? []).map((r) => <option key={r.room_id} value={r.room_id}>{r.number} (floor {r.floor})</option>)}
        </select>
        {free && free.length === 0 && datesOk && <p className="err" style={{ margin: "6px 0 0" }}>No room of this type is free for these nights.</p>}
      </div>
      <div className="row">
        <div className="field"><label className="f" htmlFor="nb-adv">Advance expected (₹)</label><input id="nb-adv" type="number" min={0} value={advance} onChange={(e) => setAdvance(Math.max(0, Number(e.target.value)))} /></div>
        <div className="field"><label className="f" htmlFor="nb-src">Booked through</label>
          <select id="nb-src" value={source} onChange={(e) => setSource(e.target.value as typeof source)}>
            {PICKABLE.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select></div>
      </div>
      {isSite(source) && <div className="field"><label className="f" htmlFor="nb-ref">{sourceLabel(source)} booking ID <span className="mute" style={{ fontWeight: 400 }}>(optional)</span></label><input id="nb-ref" value={extRef} onChange={(e) => setExtRef(e.target.value)} /></div>}
      {isSite(source) && <label className="sm" style={{ display: "flex", gap: 8, alignItems: "center", margin: "0 0 10px" }}><input type="checkbox" checked={paidBySite} onChange={(e) => setPaidBySite(e.target.checked)} />{sourceLabel(source)} has already collected the payment from the guest</label>}
      <div className="field"><label className="f" htmlFor="nb-notes">Notes</label><input id="nb-notes" value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
      {datesOk && <p className="sumrow t"><span>{nights} night{nights > 1 ? "s" : ""} before tax</span><span>{inr(nights * rate)}</span></p>}
      <div className="err" role="alert">{error}</div>
      <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 8 }}>
        <button className="btn sec" onClick={onClose}>Close</button>
        <button className="btn green" disabled={busy || !!known?.blocked} onClick={save}>{busy ? "Saving…" : "Save booking"}</button>
      </div>
    </Modal>
  );
}

function AssignRoom({ api, res, onClose, onSaved }: { api: DataApi; res: ReservationRow; onClose: () => void; onSaved: () => void }) {
  const [free, setFree] = useState<FreeRoom[] | null>(null);
  const [pick, setPick] = useState(res.room_id ?? "");
  const { busy, error, run } = useAction();
  const toast = useToast();
  useEffect(() => { api.availableRooms(res.room_type_id, res.check_in, res.check_out).then(setFree); }, [api, res]);
  const save = async () => {
    const ok = await run(async () => { await api.assignRoom(res.id, pick || null); return true; });
    if (ok) { toast(pick ? "Room assigned" : "Room cleared"); onSaved(); }
  };
  // the current room is "busy" with this very booking, so keep it in the list
  const options = [...(free ?? [])];
  if (res.room_id && !options.some((o) => o.room_id === res.room_id)) options.unshift({ room_id: res.room_id, number: res.room_number!, floor: 0 });
  return (
    <Modal title={`Room for ${res.guest_name}`} onClose={onClose}>
      <p className="mute" style={{ marginBottom: 12 }}>{res.type_name} · {fmtDay(res.check_in)} to {fmtDay(res.check_out)}</p>
      {!free ? <p className="mute">Loading…</p> : (
        <div className="pick" style={{ marginBottom: 12 }}>
          <button className={"tog" + (pick === "" ? " on" : "")} onClick={() => setPick("")}>No room yet</button>
          {options.map((o) => <button key={o.room_id} className={"tog" + (pick === o.room_id ? " on" : "")} aria-pressed={pick === o.room_id} onClick={() => setPick(o.room_id)}>{o.number}</button>)}
        </div>
      )}
      {free && free.length === 0 && !res.room_id && <p className="err">No room of this type is free for these nights.</p>}
      <div className="err" role="alert">{error}</div>
      <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
        <button className="btn sec" onClick={onClose}>Close</button>
        <button className="btn" disabled={busy || !free} onClick={save}>Save</button>
      </div>
    </Modal>
  );
}

function CancelBooking({ api, res, heldAmt, onClose, onSaved }: { api: DataApi; res: ReservationRow; heldAmt: number; onClose: () => void; onSaved: () => void }) {
  const [why, setWhy] = useState("");
  const { busy, error, run } = useAction();
  const toast = useToast();
  const go = async () => {
    const ok = await run(async () => { await api.cancelReservation(res.id, why); return true; });
    if (ok) { toast("Booking cancelled"); onSaved(); }
  };
  return (
    <Modal title="Cancel this booking?" onClose={onClose}>
      <p>{res.guest_name}, {fmtDay(res.check_in)} to {fmtDay(res.check_out)}{res.room_number ? ", room " + res.room_number : ""}.</p>
      <div className="field" style={{ marginTop: 12 }}><label className="f" htmlFor="cx-why">Reason (optional)</label><input id="cx-why" value={why} onChange={(e) => setWhy(e.target.value)} /></div>
      {heldAmt > 0 && <p className="note">{inr(heldAmt)} advance is held. After cancelling, choose to give it back or keep it.</p>}
      <div className="err" role="alert">{error}</div>
      <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 8 }}>
        <button className="btn sec" onClick={onClose}>Keep booking</button>
        <HoldButton className="btn red" disabled={busy} onConfirm={go}>Cancel booking</HoldButton>
      </div>
    </Modal>
  );
}
