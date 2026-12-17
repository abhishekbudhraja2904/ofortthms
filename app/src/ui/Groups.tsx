// W5: group bookings. Book several rooms for one party, then change them together from the group sheet.
// Each room is still its own booking, so check-in, keys and bills work as for any guest.
import React, { useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { BoardRoom, FreeRoom, GroupBilling, GroupInfo, ReservationRow, ReservationSource, RoomType } from "../domain/types.ts";
import { addDays, inr, nightsBetween, todayIn } from "../domain/availability.ts";
import { quote, readPricing } from "../domain/pricing.ts";
import type { LockProvider } from "../../../lock/types.ts";
import { HotelCtx, Modal, fmtDay, useToast } from "./kit.tsx";
import { Sheet } from "./CheckIn.tsx";
import { AdvancePanel } from "./Advance.tsx";
import { CheckInSheet } from "./CheckIn.tsx";
import { HoldButton } from "./fx.tsx";

const ref = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const msg = (e: unknown) => (e as Error).message;
const SOURCES: { v: ReservationSource; l: string }[] = [{ v: "phone", l: "Phone" }, { v: "walk_in", l: "Walk-in" }, { v: "online", l: "Online" }, { v: "other", l: "Other" }];

/** Rate for a room type over these nights, using the hotel's seasons and weekend rates. */
function useRate() {
  const hotel = useContext(HotelCtx);
  const pricing = readPricing(hotel?.pricing);
  return (t: RoomType | undefined, ci: string, co: string) => {
    if (!t) return 0;
    if (nightsBetween(ci, co) < 1) return t.base_rate;
    return Math.round(quote(t.base_rate, ci, co, t.id, pricing, 0).average) || t.base_rate;
  };
}

interface Line { key: string; typeId: string; roomId: string; rate: number; touched: boolean; adults: number }

export interface GroupPrefill { name?: string; guest?: string; phone?: string; checkIn?: string; checkOut?: string; eventId?: string }
export function NewGroupSheet({ api, onClose, onSaved, prefill }: { api: DataApi; onClose: () => void; onSaved: (groupId: string) => void; prefill?: GroupPrefill }) {
  const today = todayIn();
  const toast = useToast();
  const rateFor = useRate();
  const [types, setTypes] = useState<RoomType[]>([]);
  const [name, setName] = useState(prefill?.name ?? ""); const [guest, setGuest] = useState(prefill?.guest ?? ""); const [phone, setPhone] = useState(prefill?.phone ?? "");
  const [ci, setCi] = useState(prefill?.checkIn && prefill.checkIn >= today ? prefill.checkIn : today); const [co, setCo] = useState(prefill?.checkOut && prefill.checkOut > (prefill.checkIn ?? today) ? prefill.checkOut : addDays(today, 1));
  const [billing, setBilling] = useState<GroupBilling>("lead");
  const [source, setSource] = useState<ReservationSource>("phone");
  const [advance, setAdvance] = useState(0); const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [free, setFree] = useState<Record<string, FreeRoom[]>>({});
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const [key] = useState(ref);
  const nights = nightsBetween(ci, co);

  useEffect(() => {
    api.listRoomTypes().then((t) => {
      setTypes(t);
      if (t[0]) setLines([1, 2].map(() => ({ key: ref(), typeId: t[0].id, roomId: "", rate: t[0].base_rate, touched: false, adults: 1 })));
    }).catch((e) => setErr(msg(e)));
  }, [api]);
  // Free rooms per type for the chosen nights.
  useEffect(() => {
    if (nights < 1 || !types.length) { setFree({}); return; }
    let live = true;
    Promise.all(types.map((t) => api.availableRooms(t.id, ci, co).then((f) => [t.id, f] as const).catch(() => [t.id, []] as const)))
      .then((x) => live && setFree(Object.fromEntries(x)));
    return () => { live = false; };
  }, [api, types, ci, co, nights]);
  // Rates follow the dates until someone types their own.
  useEffect(() => {
    setLines((ls) => ls.map((l) => (l.touched ? l : { ...l, rate: rateFor(types.find((t) => t.id === l.typeId), ci, co) })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ci, co, types]);
  useEffect(() => setErr(""), [name, guest, ci, co, lines]);

  const set = (k: string, p: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === k ? { ...l, ...p } : l)));
  const addLine = () => { const t = types.find((x) => x.id === lines[lines.length - 1]?.typeId) ?? types[0]; if (t) setLines((ls) => [...ls, { key: ref(), typeId: t.id, roomId: "", rate: rateFor(t, ci, co), touched: false, adults: 1 }]); };
  const total = lines.reduce((a, l) => a + l.rate * Math.max(nights, 0), 0);

  const save = async () => {
    if (!name.trim()) return setErr("Give the group a name, like \"Sharma wedding\".");
    if (!guest.trim()) return setErr("Enter the contact person's name.");
    if (nights < 1) return setErr("Check-out must be after check-in.");
    if (ci < today) return setErr("Check-in cannot be in the past.");
    if (!lines.length) return setErr("Add at least one room.");
    if (lines.some((l) => !(l.rate > 0))) return setErr("Every room needs a rate.");
    setBusy(true);
    try {
      const id = await api.createGroupBooking({
        name: name.trim(), guest: { name: guest.trim(), phone: phone.trim() || undefined }, check_in: ci, check_out: co, source,
        notes: notes.trim() || undefined, advance_expected: advance || 0, client_ref: "group-" + key, billing,
        rooms: lines.map((l) => ({ room_type_id: l.typeId, room_id: l.roomId || null, nightly_rate: l.rate, adults: l.adults })),
      });
      if (prefill?.eventId) await api.linkEventGroup(prefill.eventId, id).catch(() => toast("Rooms booked, but could not link them to the event."));
      toast(`${name.trim()}: ${lines.length} rooms booked`);
      onSaved(id);
    } catch (e) { setErr(msg(e)); } finally { setBusy(false); }
  };

  return (
    <Sheet title="Group booking" onClose={onClose} foot={<>
      <div className="err" role="alert" style={{ margin: "0 0 8px" }}>{err}</div>
      <div style={{ display: "flex", gap: 10, alignItems: "center", justifyContent: "flex-end" }}>
        <span className="sm mute" style={{ marginRight: "auto" }}>{lines.length} room{lines.length === 1 ? "" : "s"}{total > 0 ? ` · about ${inr(total)} before tax` : ""}</span>
        <button className="btn sec" onClick={onClose}>Not now</button>
        <button className="btn" disabled={busy} onClick={save}>{busy ? "Booking…" : `Book ${lines.length} rooms`}</button>
      </div></>}>
      <section className="shsec">
        <div className="shlbl">Group</div>
        <div className="field"><label className="f" htmlFor="gb-name">Group name</label><input id="gb-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Sharma wedding" /></div>
        <div className="row">
          <div className="field"><label className="f" htmlFor="gb-guest">Contact person</label><input id="gb-guest" value={guest} onChange={(e) => setGuest(e.target.value)} /></div>
          <div className="field"><label className="f" htmlFor="gb-ph">Phone</label><input id="gb-ph" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="10-digit mobile" /></div>
        </div>
        <div className="row">
          <div className="field"><label className="f" htmlFor="gb-in">Arrives</label><input id="gb-in" type="date" min={today} value={ci} onChange={(e) => { if (!e.target.value) return; setCi(e.target.value); if (co <= e.target.value) setCo(addDays(e.target.value, 1)); }} /></div>
          <div className="field"><label className="f" htmlFor="gb-out">Leaves</label><input id="gb-out" type="date" min={addDays(ci, 1)} value={co} onChange={(e) => e.target.value && setCo(e.target.value)} /></div>
        </div>
        <p className="sm mute">{nights > 0 ? `${nights} night${nights > 1 ? "s" : ""} · ${fmtDay(ci)} to ${fmtDay(co)}` : "Choose a later leaving date."}</p>
      </section>

      <section className="shsec">
        <div className="shlbl">Who pays</div>
        <div className="hkchips">
          <button className={"hkchip" + (billing === "lead" ? " on" : "")} onClick={() => setBilling("lead")}>One person pays for all</button>
          <button className={"hkchip" + (billing === "each" ? " on" : "")} onClick={() => setBilling("each")}>Each room pays for itself</button>
        </div>
        <p className="sm mute">{billing === "lead" ? "The first room that checks in becomes the paying room. Later rooms go on its bill by themselves." : "Every room gets its own bill at check-out."}</p>
      </section>

      <section className="shsec">
        <div className="shlbl">Rooms</div>
        {lines.map((l, i) => {
          const taken = new Set(lines.filter((x) => x.key !== l.key && x.roomId).map((x) => x.roomId));
          const opts = (free[l.typeId] ?? []).filter((r) => !taken.has(r.room_id));
          return (
            <div key={l.key} className="gline">
              <span className="gnum">{i + 1}</span>
              <select aria-label={`Room ${i + 1} type`} value={l.typeId} onChange={(e) => { const t = types.find((x) => x.id === e.target.value); set(l.key, { typeId: e.target.value, roomId: "", rate: l.touched ? l.rate : rateFor(t, ci, co) }); }}>
                {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
              <select aria-label={`Room ${i + 1} number`} value={l.roomId} onChange={(e) => set(l.key, { roomId: e.target.value })}>
                <option value="">Assign at arrival</option>
                {opts.map((r) => <option key={r.room_id} value={r.room_id}>Room {r.number}</option>)}
              </select>
              <input aria-label={`Room ${i + 1} rate per night`} type="number" min={0} value={l.rate || ""} onChange={(e) => set(l.key, { rate: Number(e.target.value) || 0, touched: true })} />
              <button className="srchx" aria-label={`Remove room ${i + 1}`} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>×</button>
            </div>
          );
        })}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 8 }}>
          <button className="btn sec sm" onClick={addLine}>+ Add a room</button>
          <span className="sm mute">Rate per night, each room can differ</span>
        </div>
      </section>

      <section className="shsec">
        <div className="shlbl">Booking details</div>
        <div className="rchips" role="group" aria-label="Booked by" style={{ marginBottom: 10 }}>
          {SOURCES.map((s) => <button key={s.v} type="button" className={"tchip" + (source === s.v ? " on" : "")} aria-pressed={source === s.v} onClick={() => setSource(s.v)}>{s.l}</button>)}
        </div>
        <div className="row">
          <div className="field"><label className="f" htmlFor="gb-adv">Advance to ask for, whole group (₹)</label><input id="gb-adv" type="number" min={0} value={advance || ""} placeholder="0" onChange={(e) => setAdvance(Number(e.target.value) || 0)} /></div>
        </div>
        <div className="field"><label className="f" htmlFor="gb-notes">Notes</label><input id="gb-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Late arrival, need extra beds" /></div>
      </section>
    </Sheet>
  );
}

/** Change one booking's dates (not yet arrived). */
export function ChangeDates({ api, res, onClose, onSaved }: { api: DataApi; res: ReservationRow; onClose: () => void; onSaved: () => void }) {
  const today = todayIn();
  const [ci, setCi] = useState(res.check_in < today ? today : res.check_in);
  const [co, setCo] = useState(res.check_out);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const toast = useToast();
  const save = async () => {
    if (nightsBetween(ci, co) < 1) return setErr("Check-out must be after check-in.");
    setBusy(true); setErr("");
    try { await api.changeBookingDates(res.id, ci, co); toast("Dates changed"); onSaved(); } catch (e) { setErr(msg(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Change dates: ${res.guest_name}`} onClose={onClose}>
      <p className="mute">Now {fmtDay(res.check_in)} to {fmtDay(res.check_out)} · {res.room_number ? "Room " + res.room_number : res.type_name}</p>
      <div className="row" style={{ marginTop: 12 }}>
        <div className="field"><label className="f" htmlFor="cd-in">Arrives</label><input id="cd-in" type="date" min={today} value={ci} onChange={(e) => { if (!e.target.value) return; setCi(e.target.value); if (co <= e.target.value) setCo(addDays(e.target.value, 1)); }} /></div>
        <div className="field"><label className="f" htmlFor="cd-out">Leaves</label><input id="cd-out" type="date" min={addDays(ci, 1)} value={co} onChange={(e) => e.target.value && setCo(e.target.value)} /></div>
      </div>
      <p className="sm mute">The rate per night stays the same. If the room is taken on the new dates, nothing changes and you will see which room clashes.</p>
      <div className="err" role="alert">{err}</div>
      <div className="act"><button className="btn sec" onClick={onClose}>Not now</button><button className="btn" disabled={busy} onClick={save}>Change dates</button></div>
    </Modal>
  );
}

type Panel = null | "dates" | "add" | "bill" | "adv" | "cancel";

/** The group sheet: every room of the group, tick boxes, and actions on the ticked rooms. */
export function GroupSheet({ api, groupId, lock, staff, onClose, onChanged }: {
  api: DataApi; groupId: string; lock?: LockProvider; staff: string; onClose: () => void; onChanged?: () => void;
}) {
  const today = todayIn();
  const toast = useToast();
  const rateFor = useRate();
  const [rows, setRows] = useState<ReservationRow[] | null>(null);
  const [board, setBoard] = useState<BoardRoom[]>([]);
  const [types, setTypes] = useState<RoomType[]>([]);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [panel, setPanel] = useState<Panel>(null);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(""); const [note, setNote] = useState("");
  const [checkIn, setCheckIn] = useState<ReservationRow | null>(null);
  const [info, setInfo] = useState<GroupInfo | null>(null);

  const load = useCallback(async () => {
    api.getGroup(groupId).then(setInfo).catch(() => {});
    try {
      const [r, b] = await Promise.all([api.listReservations({ groupId, statuses: ["booked", "checked_in", "checked_out", "cancelled"] }), api.listRoomBoard().catch(() => [])]);
      setRows(r); setBoard(b);
      setTicked((t) => (t.size ? new Set([...t].filter((id) => r.some((x) => x.id === id && (x.status === "booked" || x.status === "checked_in"))))
        : new Set(r.filter((x) => x.status === "booked" || x.status === "checked_in").map((x) => x.id))));
    } catch (e) { setErr(msg(e)); }
  }, [api, groupId]);
  useEffect(() => { load(); api.listRoomTypes().then(setTypes).catch(() => {}); }, [load, api]);

  const open = useMemo(() => (rows ?? []).filter((r) => r.status === "booked" || r.status === "checked_in"), [rows]);
  const done = useMemo(() => (rows ?? []).filter((r) => r.status === "checked_out" || r.status === "cancelled"), [rows]);
  const sel = open.filter((r) => ticked.has(r.id));
  const stayOf = (r: ReservationRow) => (r.status === "checked_in" && r.room_id ? board.find((b) => b.room_id === r.room_id)?.stay_id ?? null : null);
  const first = rows?.[0];
  const ci0 = open.map((r) => r.check_in).sort()[0] ?? first?.check_in ?? today;
  const co0 = open.map((r) => r.check_out).sort().slice(-1)[0] ?? first?.check_out ?? addDays(today, 1);

  // panel state
  const [dIn, setDIn] = useState(""); const [dOut, setDOut] = useState("");
  const [aType, setAType] = useState(""); const [aRoom, setARoom] = useState(""); const [aRate, setARate] = useState(0); const [aFree, setAFree] = useState<FreeRoom[]>([]);
  const [lead, setLead] = useState(""); const [why, setWhy] = useState("");
  useEffect(() => { setErr(""); if (panel === "dates") { setDIn(ci0 < today ? today : ci0); setDOut(co0); } if (panel === "add" && types[0]) { setAType(types[0].id); } if (panel === "bill") { setLead(info?.lead_reservation_id ?? ""); setBBilling(info?.billing ?? "lead"); } }, [panel]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (panel !== "add" || !aType) return;
    setARoom(""); setARate(rateFor(types.find((t) => t.id === aType), ci0, co0));
    api.availableRooms(aType, ci0, co0).then(setAFree).catch(() => setAFree([]));
  }, [panel, aType]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (fn: () => Promise<unknown>, ok: string, after?: string) => {
    setBusy(true); setErr("");
    try { await fn(); toast(ok); setNote(after ?? ""); setPanel(null); await load(); onChanged?.(); }
    catch (e) { setErr(msg(e)); } finally { setBusy(false); }
  };
  const anyIn = sel.some((r) => r.status === "checked_in");
  const changeDates = () => run(() => api.changeGroupDates(groupId, sel.map((r) => r.id), dIn, dOut), `Dates changed for ${sel.length} room${sel.length === 1 ? "" : "s"}`,
    anyIn ? "Rooms already checked in kept their arrival and got the new check-out. Keys already made keep their old end time, so make new keys for those rooms if the stay got longer." : "");
  const addRoom = () => run(() => api.addGroupRoom(groupId, { room_type_id: aType, room_id: aRoom || null, nightly_rate: aRate, client_ref: "gadd-" + ref() }), "Room added to the group");
  const inHouse = open.filter((r) => stayOf(r));
  const [bBilling, setBBilling] = useState<GroupBilling>("lead");
  const setBill = () => {
    const lr = bBilling === "lead" && lead ? lead : undefined;
    run(() => api.setGroupBilling(groupId, bBilling, lr), bBilling === "lead" ? "One person pays for all" : "Each room pays for itself");
  };
  const cancel = () => run(() => api.cancelGroupRooms(groupId, sel.filter((r) => r.status === "booked").map((r) => r.id), why), "Rooms cancelled");

  const status = (r: ReservationRow) => {
    if (r.status === "checked_in") return <span className="chip st-inhouse">In house</span>;
    if (r.status === "checked_out") return <span className="chip">Checked out</span>;
    if (r.status === "cancelled") return <span className="chip st-cancelled">Cancelled</span>;
    if (!r.room_id) return <span className="chip st-cleaning">Room at arrival</span>;
    return <span className="chip st-arriving">Booked</span>;
  };
  const allTicked = open.length > 0 && sel.length === open.length;

  return (
    <Sheet title={first?.group_name ? `Group: ${first.group_name}` : "Group"} onClose={onClose}
      foot={err ? <div className="err" role="alert" style={{ margin: 0 }}>{err}</div> : undefined}>
      {!rows ? <p className="mute">Loading…</p> : <>
        <p className="sm mute" style={{ margin: "10px 0" }}>Contact {first?.guest_name}{first?.guest_phone ? " · " + first.guest_phone : ""} · {fmtDay(ci0)} to {fmtDay(co0)} · {open.length} open room{open.length === 1 ? "" : "s"}</p>
        {note && <p className="note" role="status" style={{ marginBottom: 10 }}>{note}</p>}
        <div className="grow ghead">
          <input type="checkbox" aria-label="Tick all open rooms" checked={allTicked} onChange={(e) => setTicked(new Set(e.target.checked ? open.map((r) => r.id) : []))} />
          <span className="sm mute">{sel.length} of {open.length} ticked</span>
        </div>
        {open.map((r) => (
          <div key={r.id} className="grow">
            <input type="checkbox" aria-label={`Tick ${r.room_number ? "room " + r.room_number : r.type_name}`} checked={ticked.has(r.id)}
              onChange={(e) => setTicked((t) => { const n = new Set(t); if (e.target.checked) n.add(r.id); else n.delete(r.id); return n; })} />
            <b className="groom">{r.room_number ?? "—"}</b>
            <div style={{ minWidth: 0, flex: 1 }}><div className="sm">{r.type_name} · {inr(r.nightly_rate)}/night</div><div className="sm mute">{fmtDay(r.check_in)} to {fmtDay(r.check_out)}</div></div>
            {status(r)}
            {r.status === "booked" && r.check_in <= today && <button className="btn sm" onClick={() => setCheckIn(r)}>Check in</button>}
          </div>
        ))}
        {done.length > 0 && <p className="sm mute" style={{ marginTop: 8 }}>Also: {done.map((r) => `${r.room_number ?? r.type_name} (${r.status === "cancelled" ? "cancelled" : "checked out"})`).join(", ")}</p>}

        <div className="rchips" style={{ marginTop: 14 }}>
          <button className={"btn sm" + (panel === "dates" ? "" : " sec")} disabled={!sel.length} onClick={() => setPanel(panel === "dates" ? null : "dates")}>Change dates</button>
          <button className={"btn sm" + (panel === "bill" ? "" : " sec")} onClick={() => setPanel(panel === "bill" ? null : "bill")}>Who pays</button>
          <button className={"btn sm" + (panel === "adv" ? "" : " sec")} onClick={() => setPanel(panel === "adv" ? null : "adv")}>Advance</button>
          <button className={"btn sm" + (panel === "add" ? "" : " sec")} disabled={!open.length} onClick={() => setPanel(panel === "add" ? null : "add")}>Add a room</button>
          <button className={"btn sm" + (panel === "cancel" ? " red" : " sec")} disabled={!sel.some((r) => r.status === "booked")} onClick={() => setPanel(panel === "cancel" ? null : "cancel")}>Cancel ticked</button>
        </div>

        {panel === "dates" && (
          <div className="gpanel">
            <b className="sm">New dates for {sel.length} ticked room{sel.length === 1 ? "" : "s"}</b>
            <div className="row" style={{ marginTop: 8 }}>
              <div className="field"><label className="f" htmlFor="gd-in">Arrives</label><input id="gd-in" type="date" min={today} value={dIn} onChange={(e) => { if (!e.target.value) return; setDIn(e.target.value); if (dOut <= e.target.value) setDOut(addDays(e.target.value, 1)); }} /></div>
              <div className="field"><label className="f" htmlFor="gd-out">Leaves</label><input id="gd-out" type="date" min={addDays(dIn || today, 1)} value={dOut} onChange={(e) => e.target.value && setDOut(e.target.value)} /></div>
            </div>
            {anyIn && <p className="sm mute">Rooms already checked in keep their arrival; only their check-out changes.</p>}
            <p className="sm mute">If any room is taken on the new dates, nothing changes and you will see which room clashes.</p>
            <div style={{ display: "flex", justifyContent: "flex-end" }}><button className="btn" disabled={busy || nightsBetween(dIn, dOut) < 1} onClick={changeDates}>Change {sel.length} room{sel.length === 1 ? "" : "s"}</button></div>
          </div>
        )}
        {panel === "add" && (
          <div className="gpanel">
            <b className="sm">Add a room for {fmtDay(ci0)} to {fmtDay(co0)}</b>
            <div className="gline" style={{ marginTop: 8 }}>
              <select aria-label="Room type" value={aType} onChange={(e) => setAType(e.target.value)}>{types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
              <select aria-label="Room" value={aRoom} onChange={(e) => setARoom(e.target.value)}><option value="">Assign at arrival</option>{aFree.map((r) => <option key={r.room_id} value={r.room_id}>Room {r.number}</option>)}</select>
              <input aria-label="Rate per night" type="number" min={0} value={aRate || ""} onChange={(e) => setARate(Number(e.target.value) || 0)} />
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end" }}><button className="btn" disabled={busy || !(aRate > 0)} onClick={addRoom}>Add room</button></div>
          </div>
        )}
        {panel === "bill" && (
          <div className="gpanel">
            <b className="sm">Who pays for this group?</b>
            <div className="hkchips" style={{ marginTop: 8 }}>
              <button className={"hkchip" + (bBilling === "lead" ? " on" : "")} onClick={() => setBBilling("lead")}>One person pays for all</button>
              <button className={"hkchip" + (bBilling === "each" ? " on" : "")} onClick={() => setBBilling("each")}>Each room pays for itself</button>
            </div>
            {bBilling === "lead" && <div className="field" style={{ marginTop: 8 }}><label className="f" htmlFor="gb-lead">Paying room</label>
              <select id="gb-lead" value={lead} onChange={(e) => setLead(e.target.value)}><option value="">First room that checks in</option>{open.map((r) => <option key={r.id} value={r.id}>{r.room_number ? "Room " + r.room_number : r.type_name}</option>)}</select>
              <p className="sm mute">All rooms, now and later, go on this room's bill. Other rooms show "Nothing to pay here" at check-out.</p></div>}
            <div style={{ display: "flex", justifyContent: "flex-end" }}><button className="btn" disabled={busy} onClick={setBill}>Save</button></div>
          </div>
        )}
        {panel === "adv" && (
          <div className="gpanel">
            <p className="sm mute" style={{ marginTop: 0 }}>{info?.billing === "lead" ? "Advance for the whole group. It goes on the paying room's bill when it checks in." : "Advance for the whole group. Put it on a room's bill from here."}</p>
            <AdvancePanel api={api} target={{ group_id: groupId }} who={info ? info.name : "Group"} onChanged={() => { load(); onChanged?.(); }} />
            {info?.billing === "each" && inHouse.length > 0 && <ApplyToRoom api={api} groupId={groupId} rooms={inHouse.map((r) => ({ id: r.id, label: "Room " + r.room_number, stay: stayOf(r)! }))} onDone={() => { setPanel(null); toast("Advance put on the bill"); }} />}
          </div>
        )}
        {panel === "cancel" && (
          <div className="gpanel">
            <b className="sm">Cancel {sel.filter((r) => r.status === "booked").length} ticked booking{sel.filter((r) => r.status === "booked").length === 1 ? "" : "s"}</b>
            {anyIn && <p className="sm mute">Rooms already checked in are not cancelled.</p>}
            <div className="field" style={{ marginTop: 8 }}><label className="f" htmlFor="gc-why">Reason (optional)</label><input id="gc-why" value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Fewer guests coming" /></div>
            <div style={{ display: "flex", justifyContent: "flex-end" }}><HoldButton className="btn red" disabled={busy} onConfirm={cancel}>Cancel bookings</HoldButton></div>
          </div>
        )}
      </>}
      {checkIn && <CheckInSheet api={api} lock={lock} arrival={checkIn} staff={staff} onClose={() => { setCheckIn(null); load(); }} onDone={() => { load(); onChanged?.(); }} />}
    </Sheet>
  );
}

function ApplyToRoom({ api, groupId, rooms, onDone }: { api: DataApi; groupId: string; rooms: { id: string; label: string; stay: string }[]; onDone: () => void }) {
  const [stay, setStay] = useState(rooms[0]?.stay ?? ""); const [amt, setAmt] = useState(0); const [e, setE] = useState("");
  const go = async () => { try { await api.applyGroupAdvance(groupId, stay, amt); onDone(); } catch (x) { setE(msg(x)); } };
  return (
    <div style={{ marginTop: 12, borderTop: "1px solid rgba(127,127,127,.25)", paddingTop: 10 }}>
      <b className="sm">Put some of it on one room's bill</b>
      <div className="row" style={{ marginTop: 6 }}>
        <select aria-label="Room" value={stay} onChange={(x) => setStay(x.target.value)}>{rooms.map((r) => <option key={r.id} value={r.stay}>{r.label}</option>)}</select>
        <input aria-label="Amount" type="number" min={0} value={amt || ""} onChange={(x) => setAmt(Number(x.target.value))} placeholder="Amount" />
        <button className="btn sm" disabled={amt <= 0} onClick={go}>Apply</button>
      </div>
      <div className="err" role="alert">{e}</div>
    </div>
  );
}
