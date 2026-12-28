// Phone keys (Bluetooth locks via TTLock). A separate module from the RFID card system; a hotel sees it only when the platform owner switches it on.
import React, { useCallback, useContext, useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { BoardRoom, HotelTtAccount, HotelTtlock, PhoneKeyRow, StayCardRow, PhoneLockRow, PlatformHotel, StaffKeyBatch, StaffKeyKind, StaffKeyStep, TtlockAccountStatus, TtlockTestResult } from "../domain/types.ts";
import { floorLabel } from "../domain/setup.ts";
import { buildKeyMessage, mailtoLink, whatsappLink, type KeyMessageInput } from "../domain/keymessage.ts";
import { HotelCtx, useAction, useToast } from "./kit.tsx";
import { HoldButton } from "./fx.tsx";

/** Tell the person their key is ready: WhatsApp or email opens with the message already written, ready to send from the front desk's own phone or mail app. */
export function NotifyRow({ msg }: { msg: Omit<KeyMessageInput, "hotel"> }) {
  const hotel = useContext(HotelCtx);
  const toast = useToast();
  const m = buildKeyMessage({ ...msg, hotel: hotel?.name ?? "the hotel" });
  const copy = async () => { try { await navigator.clipboard.writeText(m.text); toast("Message copied"); } catch { toast("Could not copy. Select the message and copy it."); } };
  return (
    <span style={{ display: "inline-flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
      <span className="sm mute">Tell them:</span>
      <a className="btn sm sec" href={whatsappLink(msg.receiver, m.text)} target="_blank" rel="noopener noreferrer">WhatsApp</a>
      <a className="btn sm sec" href={mailtoLink(msg.receiver, m.subject, m.text)}>Email</a>
      <button type="button" className="btn sm sec" onClick={copy}>Copy message</button>
    </span>
  );
}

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
  const [own, setOwn] = useState<HotelTtAccount[]>([]);
  const load = useCallback(async () => {
    try { setList(await api.adminListTtlocks()); } catch { /* the buttons show errors when used */ }
    try { setOwn(await api.adminTtAccounts()); } catch { /* same */ }
  }, [api]);
  useEffect(() => { load(); }, [load]);

  const ownIds = new Set(own.map((o) => o.hotel_id));
  const eligible = hotels.filter((h) => h.features?.includes("phone_keys") && !ownIds.has(h.hotel_id));
  const switchBack = (id: string) => run(async () => { await api.adminRemoveTtAccount(id); toast("This hotel now uses OFORT's TTLock account"); await load(); });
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
      {own.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <b>Hotels with their own TTLock account</b>
          <div className="sm mute">These hotels are not in the list above, because their locks come from their own account. To give such a hotel OFORT's locks instead, switch it back.</div>
          <div style={{ marginTop: 6, display: "grid", gap: 6 }}>
            {own.map((o) => (
              <div key={o.hotel_id} className="arr">
                <div><b>{o.hotel}</b> <span className="sm mute">· {o.username} · {o.locks} {o.locks === 1 ? "lock" : "locks"} in that account</span>
                  <div className="sm mute">Switching back deletes the saved login and the room-to-lock links made from it. Keys already sent keep working until they end.</div>
                </div>
                <HoldButton className="btn sm sec" disabled={busy} onConfirm={() => switchBack(o.hotel_id)}>Use OFORT's account instead</HoldButton>
              </div>
            ))}
          </div>
        </div>
      )}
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

const whenIst = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

/** In the keys sheet of a stay: send the guest a phone key, see the keys sent, take them back. */
export function PhoneKeyBox({ api, stayId, guestName, room }: { api: DataApi; stayId: string; guestName: string; room: string }) {
  const toast = useToast();
  const { busy, error, run } = useAction();
  const [keys, setKeys] = useState<PhoneKeyRow[]>([]);
  const [to, setTo] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(async () => { try { setKeys(await api.listPhoneKeys(stayId)); } catch { /* shown when an action is used */ } }, [api, stayId]);
  useEffect(() => { load(); }, [load]);
  const active = keys.filter((k) => k.status === "active");
  const send = () => run(async () => {
    setMsg(null); const r = await api.issuePhoneKey(stayId, to.trim()); setMsg({ ok: r.ok, text: r.message });
    if (r.ok) { setTo(""); toast("Phone key sent"); } await load();
  });
  const remove = () => run(async () => { setMsg(null); const r = await api.removePhoneKeys(stayId); setMsg({ ok: r.ok, text: r.message }); await load(); });
  return (
    <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--line)" }}>
      <b>Phone key</b>
      <div className="sm mute">Sends a key to the guest's phone through the TTLock app. They need the TTLock app and an account; type the email or phone number they used for it. The key works until check-out.</div>
      {keys.map((k) => (
        <div key={k.id} className="sm" style={{ marginTop: 6 }}>
          {k.receiver} · {k.status === "active" ? `works until ${whenIst(k.ends_at)}` : "removed"}
          {k.status === "active" && <div style={{ marginTop: 4 }}><NotifyRow msg={{ kind: "guest", name: guestName, receiver: k.receiver, room, endsAt: k.ends_at }} /></div>}
        </div>
      ))}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
        <input aria-label="Guest's TTLock email or phone" style={{ flex: "1 1 200px" }} placeholder="Guest's TTLock email or phone" value={to} onChange={(e) => setTo(e.target.value)} />
        <button className="btn" disabled={busy || to.trim().length < 3} onClick={send}>{busy ? "Working…" : "Send phone key"}</button>
        {active.length > 0 && <HoldButton className="btn sec" disabled={busy} onConfirm={remove}>Remove phone keys</HoldButton>}
      </div>
      {error && <div className="sm" style={bad}>{error}</div>}
      {msg && <div className="sm" style={{ marginTop: 8, fontWeight: 600, color: msg.ok ? "var(--ok, #1b7a3a)" : "var(--bad, #b3261e)" }}>{msg.text}</div>}
    </div>
  );
}

/** A room card for the stay: tap the card on the USB reader (it types its number) and the HMS adds it to the room's lock through the gateway. */
export function StayCardBox({ api, stayId, room }: { api: DataApi; stayId: string; room: string }) {
  const toast = useToast();
  const { busy, error, run } = useAction();
  const [cards, setCards] = useState<StayCardRow[]>([]);
  const [no, setNo] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(async () => { try { setCards(await api.listStayCards(stayId)); } catch { /* shown when an action is used */ } }, [api, stayId]);
  useEffect(() => { load(); }, [load]);
  const active = cards.filter((c) => c.status === "active");
  const add = () => run(async () => {
    setMsg(null);
    if (no.replace(/\D/g, "").length > 12) { setMsg({ ok: false, text: "That is too long for one card. Two cards may have been tapped one after the other. Clear the box and tap just one card." }); setNo(""); return; }
    const r = await api.issueStayCard(stayId, no.trim()); setMsg({ ok: r.ok, text: r.message });
    if (r.ok) { setNo(""); toast("Card added to the lock"); } await load();
  });
  const remove = () => run(async () => { setMsg(null); const r = await api.removeStayCards(stayId); setMsg({ ok: r.ok, text: r.message }); await load(); });
  return (
    <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--line)" }}>
      <b>Room card (TTLock)</b>
      <div className="sm mute">Click in the box, then tap a card on the reader. Its number is typed in for you. Press Add card and the card opens room {room} until check-out. Lost card? Remove it, then add a new one.</div>
      {cards.map((c) => (
        <div key={c.id} className="sm" style={{ marginTop: 6 }}>Card ending {c.card_number.slice(-4)} · {c.status === "active" ? `works until ${whenIst(c.ends_at)}` : "removed"}</div>
      ))}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
        <input aria-label="Card number" style={{ flex: "1 1 200px" }} inputMode="numeric" autoComplete="off" placeholder="Tap the card on the reader" value={no} onChange={(e) => setNo(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !busy && no.trim().length >= 4) { e.preventDefault(); add(); } }} />
        <button className="btn" disabled={busy || no.trim().length < 4} onClick={add}>{busy ? "Working…" : "Add card"}</button>
        {active.length > 0 && <HoldButton className="btn sec" disabled={busy} onConfirm={remove}>Remove cards</HoldButton>}
      </div>
      {error && <div className="sm" style={bad}>{error}</div>}
      {msg && <div className="sm" style={{ marginTop: 8, fontWeight: 600, color: msg.ok ? "var(--ok, #1b7a3a)" : "var(--bad, #b3261e)" }}>{msg.text}</div>}
    </div>
  );
}

/** After a check-out: take the guest's phone keys back. Returns a short note for the check-out message, or "" when there was nothing to do. */
export async function removeKeysAtCheckout(api: DataApi, enabled: boolean, stayId: string): Promise<string> {
  if (!enabled) return "";
  let note = "";
  try {
    const r = await api.removePhoneKeys(stayId);
    if (r.ok) note += r.removed ? " Phone keys were removed." : "";
    else note += " Phone keys could not be removed automatically (" + r.message + ") They still end at the planned check-out time. You can retry from the room's Keys.";
  } catch { note += " Phone keys could not be removed because TTLock could not be reached. They still end at the planned check-out time."; }
  try {
    const c = await api.removeStayCards(stayId);
    if (c.ok) note += c.removed ? " Room cards were taken off the lock." : "";
    else note += " Room cards could not be removed automatically (" + c.message + ") They still end at the planned check-out time. You can retry from the room's Keys.";
  } catch { note += " Room cards could not be removed because TTLock could not be reached. They still end at the planned check-out time."; }
  return note;
}

/** Rooms page, owner and manager: master and housekeeping phone keys for staff. */
export function StaffPhoneKeys({ api, rooms }: { api: DataApi; rooms: BoardRoom[] }) {
  const toast = useToast();
  const { busy, error, run } = useAction();
  const [list, setList] = useState<StaffKeyBatch[]>([]);
  const [kind, setKind] = useState<StaffKeyKind>("housekeeping");
  const [holder, setHolder] = useState("");
  const [to, setTo] = useState("");
  const [days, setDays] = useState("30");
  const [floors, setFloors] = useState<number[]>([]);
  const [progress, setProgress] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const allFloors = [...new Set(rooms.map((r) => r.floor))].sort((a, b) => a - b);
  const load = useCallback(async () => { try { setList(await api.listStaffPhoneKeys()); } catch { /* shown when an action is used */ } }, [api]);
  useEffect(() => { load(); }, [load]);

  const ready = holder.trim().length > 0 && to.trim().length >= 3 && (kind === "master" || floors.length > 0);
  const send = () => run(async () => {
    setMsg(null);
    const batch = crypto.randomUUID();
    let offset: number | null = 0, last: StaffKeyStep | null = null;
    while (offset !== null) {
      last = await api.issueStaffPhoneKeys({ batch, kind, holder: holder.trim(), receiver: to.trim(), floors, days: Number(days), offset, deadbolt: false });
      if (!last.ok) break;
      if (last.total) setProgress(`Sending keys… ${Math.min((offset ?? 0) + (last.sent ?? 0), last.total)} of ${last.total}`);
      offset = last.next_offset ?? null;
    }
    setProgress("");
    setMsg({ ok: !!last?.ok, text: last?.message ?? "" });
    if (last?.ok) { toast("Staff key sent"); setHolder(""); setTo(""); }
    await load();
  });
  const remove = (b: StaffKeyBatch) => run(async () => {
    setMsg(null);
    let last: StaffKeyStep | null = null;
    do {
      last = await api.removeStaffPhoneKeys(b.batch_id);
      if (!last.ok) break;
      setProgress(last.remaining ? `Removing keys… ${last.remaining} left` : "");
    } while ((last.remaining ?? 0) > 0);
    setProgress("");
    setMsg({ ok: !!last?.ok, text: last?.ok ? `${b.holder}'s keys were removed.` : (last?.message ?? "") });
    await load();
  });
  const toggle = (f: number) => setFloors((cur) => (cur.includes(f) ? cur.filter((x) => x !== f) : [...cur, f].sort((a, b) => a - b)));

  return (
    <div className="card" style={{ marginBottom: 18 }}>
      <h3 style={{ marginTop: 0 }}>Staff phone keys</h3>
      <p className="sm mute" style={{ marginTop: 0 }}>A <b>master key</b> opens every lock the hotel has. A <b>housekeeping key</b> opens only the guest rooms on the floors you choose. Staff need the free TTLock app and an account; type the email or phone they used. Keys end by themselves after the days you choose.</p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <select aria-label="Kind of key" value={kind} onChange={(e) => setKind(e.target.value as StaffKeyKind)}><option value="housekeeping">Housekeeping key</option><option value="master">Master key</option></select>
        <input aria-label="Staff member's name" style={{ flex: "1 1 140px" }} placeholder="Staff member's name" value={holder} onChange={(e) => setHolder(e.target.value)} />
        <input aria-label="Staff member's TTLock email or phone" style={{ flex: "1 1 200px" }} placeholder="Their TTLock email or phone" value={to} onChange={(e) => setTo(e.target.value)} />
        <select aria-label="Days the key lasts" value={days} onChange={(e) => setDays(e.target.value)}>{[1, 7, 15, 30, 60, 90].map((d) => <option key={d} value={d}>{d} {d === 1 ? "day" : "days"}</option>)}</select>
      </div>
      {kind === "master" && (
        <div style={{ marginTop: 10 }}>
          <div className="sm mute" style={{ marginTop: 4 }}>A double-locked door (deadbolt thrown) cannot be opened by a phone key. Use the emergency key for those.</div>
        </div>
      )}
      {kind === "housekeeping" && (
        <div style={{ marginTop: 10 }}>
          <div className="sm mute">Floors this person can open:</div>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 4 }}>
            {allFloors.map((f) => <label key={f} className="sm" style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={floors.includes(f)} onChange={() => toggle(f)} />{floorLabel(f)}</label>)}
          </div>
        </div>
      )}
      <div style={{ marginTop: 10, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <button className="btn" disabled={busy || !ready} onClick={send}>{busy ? "Working…" : "Send staff key"}</button>
        {progress && <span className="sm mute">{progress}</span>}
      </div>
      {error && <div className="sm" style={bad}>{error}</div>}
      {msg && <div className="sm" style={{ marginTop: 8, fontWeight: 600, color: msg.ok ? "var(--ok, #1b7a3a)" : "var(--bad, #b3261e)" }}>{msg.text}</div>}
      {list.length > 0 && (
        <div style={{ marginTop: 12, display: "grid", gap: 6 }}>
          {list.map((b) => (
            <div key={b.batch_id} className="arr">
              <div><b>{b.holder}</b> <span className="sm mute">· {b.kind === "master" ? (b.deadbolt ? "Master key, deadbolt" : "Master key") : `Housekeeping, ${(b.floors ?? []).map(floorLabel).join(", ")}`} · {b.locks} {b.locks === 1 ? "lock" : "locks"} · ends {whenIst(b.ends_at)}</span></div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <NotifyRow msg={{ kind: b.kind, name: b.holder, receiver: b.receiver, floors: b.floors?.map(floorLabel) ?? null, endsAt: b.ends_at }} />
                <HoldButton className="btn sm sec" disabled={busy} onConfirm={() => remove(b)}>Remove</HoldButton>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export const TTLOCK_ANDROID = "https://play.google.com/store/apps/details?id=com.tongtongsuo.app";
export const TTLOCK_IOS = "https://apps.apple.com/app/id1033046018";

/** Owner: connect the hotel's own TTLock account, so the hotel's locks belong to the hotel. Manager: sees whether it is connected. */
export function ConnectTtlockCard({ api, isOwner, onChanged }: { api: DataApi; isOwner: boolean; onChanged: () => void }) {
  const toast = useToast();
  const { busy, error, setError, run } = useAction();
  const [st, setSt] = useState<TtlockAccountStatus | null>(null);
  const [loadError, setLoadError] = useState("");
  const [user, setUser] = useState("");
  const [pass, setPass] = useState("");
  const [sure, setSure] = useState(false);
  const load = useCallback(async () => { try { setSt(await api.ttlockAccountStatus()); setLoadError(""); } catch (e) { setLoadError((e as Error).message); } }, [api]);
  useEffect(() => { load(); }, [load]);

  const connect = () => run(async () => {
    const r = await api.ttlockAccountConnect(user.trim(), pass);
    if (!r.ok) { setError(r.message); return; }
    setPass(""); setUser(""); toast(r.message); await load(); onChanged();
  });
  const refresh = () => run(async () => { const r = await api.phoneAccountLocks(); if (!r.ok) { setError(r.message); return; } toast(r.message); onChanged(); });
  const disconnect = () => run(async () => {
    const r = await api.ttlockAccountDisconnect();
    if (!r.ok) { setError(r.message); return; }
    setSure(false); toast(r.message); await load(); onChanged();
  });

  return (
    <div className="card" style={{ marginBottom: 18 }}>
      <h3 style={{ marginTop: 0 }}>Your TTLock account</h3>
      {loadError && <div className="banner bad" role="alert">{loadError}</div>}
      {st?.connected ? (
        <>
          <p style={{ marginTop: 0 }}>Connected as <b>{st.username}</b>. The locks in that TTLock account are your hotel's locks.</p>
          <p className="sm mute">Added a new lock in the TTLock app? Press <b>Refresh locks</b> so it shows up below. Your locks not showing? They may be in OFORT's account and not in this one. Disconnect, then ask OFORT to give them to your hotel.</p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className="btn sm" disabled={busy} onClick={refresh}>Refresh locks</button>
            {isOwner && <HoldButton className="btn sm sec" disabled={busy} onConfirm={disconnect}>Disconnect</HoldButton>}
          </div>
          {isOwner && <p className="sm mute" style={{ marginBottom: 0 }}>Disconnect deletes the saved login and clears which lock is on which room. Phone keys already sent keep working until they end.</p>}
        </>
      ) : st && isOwner ? (
        <>
          <p className="sm mute" style={{ marginTop: 0 }}>
            Connect the TTLock account that your hotel's locks are added to, so the locks belong to your hotel. Use the same email or phone number and password you log in with in the free <b>TTLock</b> app
            ({" "}<a href={TTLOCK_ANDROID} target="_blank" rel="noopener noreferrer">Android</a>{" · "}<a href={TTLOCK_IOS} target="_blank" rel="noopener noreferrer">iPhone</a>). The password is stored encrypted and is never shown again.
          </p>
          <div className="row">
            <div className="field"><label htmlFor="tt-user">TTLock email or phone number</label><input id="tt-user" autoComplete="off" value={user} onChange={(e) => setUser(e.target.value)} /></div>
            <div className="field"><label htmlFor="tt-pass">TTLock password</label><input id="tt-pass" type="password" autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)} /></div>
          </div>
          <button className="btn" disabled={busy || user.trim().length < 3 || !pass} onClick={connect}>{busy ? "Checking with TTLock…" : "Connect"}</button>
        </>
      ) : st ? (
        <p className="sm mute" style={{ margin: 0 }}>No TTLock account of your own is connected. The hotel's owner can connect one here. Until then, OFORT gives you locks from its shared account.</p>
      ) : !loadError ? <p className="mute" style={{ margin: 0 }}>Loading…</p> : null}
      {error && <div className="banner bad" role="alert" style={bad}>{error}</div>}
    </div>
  );
}

/** The Phone keys page: which lock is on which room, and master and housekeeping keys. Guest keys are sent from the stay's Keys sheet. */
export function PhoneKeysPage({ api, isOwner }: { api: DataApi; isOwner: boolean }) {
  const [v, setV] = useState(0);
  const [rooms, setRooms] = useState<BoardRoom[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { api.listRoomBoard().then(setRooms).catch((e) => setErr((e as Error).message)); }, [api]);
  return (
    <div>
      <h2 style={{ marginTop: 0 }}>Phone keys</h2>
      <p className="sm mute">Guests get their key from the stay's <b>Keys</b> sheet, under <b>Phone key</b>. Set up the locks and staff keys here.</p>
      {err && <div className="banner bad" role="alert">{err}</div>}
      {!rooms && !err && <p className="mute">Loading…</p>}
      <ConnectTtlockCard api={api} isOwner={isOwner} onChanged={() => setV((n) => n + 1)} />
      {rooms && <React.Fragment key={v}><StaffPhoneKeys api={api} rooms={rooms} /><PhoneLocksCard api={api} rooms={rooms} /></React.Fragment>}
    </div>
  );
}
