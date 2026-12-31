// Stage 1.3: check-in and key cards.
// Wording rule (docs/lock-sdk-notes.md): locks are offline. A key stops working only when a newer key
// for the room is used at the door, a lost-card card is shown there, or it expires. Never say "cancelled
// at the lock" or "instantly".
import React, { useCallback, useContext, useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { BoardRoom, CardRow, FreeRoom, ReservationRow, StayInfo } from "../domain/types.ts";
import { todayIn } from "../domain/availability.ts";
import type { LockProvider, LockStatus } from "../../../lock/types.ts";
import { LockError } from "../../../lock/types.ts";
import { FeaturesCtx, Modal, fmtDay, useAction, useIsOffline, useToast } from "./kit.tsx";
import { CheckInSheet } from "./CheckIn.tsx";
import { PhoneKeyBox, StayCardBox, removeKeysAtCheckout } from "./PhoneKeys.tsx";
import { guestCardsOff, isHls } from "../domain/hls.ts";
import type { IdDraft } from "./GuestIds.tsx";
import { Loading } from "./fx.tsx";

export const OLD_KEY_NOTE =
  "The old key is marked replaced in our records. The lock itself still accepts it until the new key has been used at that door.";

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

export function lockMessage(e: unknown): string {
  if (e instanceof LockError) {
    switch (e.code) {
      case "HELPER_UNREACHABLE": return "The key-card helper is not running on this computer. Start it and try again.";
      case "ENCODER_NOT_CONNECTED": return "The card encoder is not connected. Plug it in and try again.";
      case "NO_CARD_ON_ENCODER": return "Put a blank card on the encoder and try again.";
      case "CARD_VERIFY_FAILED": return "The card did not read back correctly, so it was not recorded. Use a fresh card and try again.";
      case "RATE_LIMITED": return "The encoder takes at most 16 cards a minute. Wait a moment and try again.";
    }
  }
  return (e as Error)?.message || "Something went wrong.";
}

/** Pairs this browser with the key-card helper running on this PC. The code is kept on this computer only. */
export function HelperSetup({ label = "Set up the key-card helper" }: { label?: string } = {}) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const save = () => {
    try { localStorage.setItem("ofortt.helperToken", code.trim()); } catch { /* storage blocked: nothing to do */ }
    location.reload();
  };
  return (
    <>
      <button className="btn sm sec" onClick={() => setOpen(true)}>{label}</button>
      {open && (
        <Modal title="Set up the key-card helper" onClose={() => setOpen(false)}>
          <ol className="sm" style={{ paddingLeft: 20, margin: "0 0 10px" }}>
            <li>On the front-desk PC, press <b>Download key card helper</b> below and extract the zip (right-click, Extract All).</li>
            <li>Plug in the card encoder, then double-click <b>Install.bat</b> in the new folder.</li>
            <li>Put a card that opens one of your doors on the encoder when it asks. It shows a pairing code and copies it. Paste it below.</li>
          </ol>
          <p style={{ margin: "0 0 12px" }}><a className="btn sm" href="/downloads/ofortt-key-helper.zip" download>Download key card helper</a></p>
          <div className="field"><label className="f" htmlFor="hp-code">Pairing code</label><input id="hp-code" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" /></div>
          <p className="sm mute">The code stays on this computer. Do not share it.</p>
          <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
            <button className="btn sec" onClick={() => setOpen(false)}>Cancel</button>
            <button className="btn" disabled={code.trim().length < 8} onClick={save}>Save</button>
          </div>
        </Modal>
      )}
    </>
  );
}

export function LockBadge({ lock }: { lock?: LockProvider }) {
  const [s, setS] = useState<LockStatus | "down" | "none" | null>(null);
  useEffect(() => {
    if (!lock) { setS("none"); return; }
    lock.status().then(setS, () => setS("down"));
  }, [lock]);
  if (s === null) return null;
  // A green "connected" is not shown: the helper cannot yet tell a plugged-in encoder from an unplugged one.
  if (s !== "none" && s !== "down" && s.encoderConnected) return null;
  const [cls, text] =
    s === "none" ? ["st-cleaning", "Key helper not set up"]
    : s === "down" ? ["st-ooo", "Key helper not running"]
    : !s.encoderConnected ? ["st-ooo", "Encoder not connected"]
    : ["st-ready", "Encoder connected"];
  return <><span className={"chip " + cls}>{text}</span>{s === "down" && <HelperSetup label="Set up again" />}</>;
}

/** Writes one key with the stay's current dai, checks it read back, then records it. */
export async function issueKey(api: DataApi, lock: LockProvider, stay: StayInfo, staff: string, reason?: string): Promise<void> {
  if (!stay.lock_no) throw new Error(`Room ${stay.room_number} has no lock number yet. The owner needs to enter it first.`);
  if (Date.parse(stay.expected_out_at) <= Date.now())
    throw new Error("This stay's check-out time has passed, so a new key would not open the door. Change the stay's check-out time first.");
  const n = stay.cards.filter((c) => c.dai === stay.dai).length;
  const reference = `stay-${stay.stay_id}-dai${stay.dai}-${n}`;
  const card = await lock.issueCard({
    reference, cardType: "guest", room: stay.room_number, lockNo: stay.lock_no, dai: stay.dai, holder: stay.guest_name,
    validFrom: stay.checked_in_at, validUntil: stay.expected_out_at, issuedBy: staff,
  });
  if (!card.verified || !card.encoderCardId) throw new LockError("CARD_VERIFY_FAILED", "The card was not verified.");
  await api.recordCard({ stay_id: stay.stay_id, client_ref: reference, card_id: card.encoderCardId, card_slot: card.cardSlot ?? null, dai: stay.dai, reason });
}

export function KeysPanel({ api, lock, stayId, staff, onChanged }: { api: DataApi; lock?: LockProvider; stayId: string; staff: string; onChanged?: () => void }) {
  const [stay, setStay] = useState<StayInfo | null>(null);
  const [loadError, setLoadError] = useState("");
  const [lostPick, setLostPick] = useState<string>("");
  const [note, setNote] = useState("");
  const [lostIds, setLostIds] = useState<{ ids: string[]; dai: number } | null>(null);
  const { busy, error, run } = useAction();
  const toast = useToast();
  const feats = useContext(FeaturesCtx);

  const load = useCallback(async () => {
    try { setStay(await api.getStay(stayId)); setLoadError(""); } catch (e) { setLoadError((e as Error).message); }
  }, [api, stayId]);
  useEffect(() => { load(); }, [load]);

  if (loadError) return <div className="banner" role="alert">{loadError}</div>;
  if (!stay) return <p className="mute">Loading…</p>;
  const active = stay.cards.filter((c) => c.status === "active");
  const canWrite = !!lock && !!stay.lock_no;
  const cardsOff = guestCardsOff(feats?.features);

  const act = async (f: () => Promise<void>) => {
    const ok = await run(async () => { try { await f(); } catch (e) { throw new Error(lockMessage(e)); } return true; });
    await load(); onChanged?.();
    return ok;
  };

  const issueOne = async () => {
    if (await act(() => issueKey(api, lock!, stay, staff))) { toast("Key card written"); setNote(""); }
  };

  const replaceLost = async () => {
    const lost = stay.cards.find((c) => c.id === lostPick);
    if (!lost) return;
    const olderActive = active.map((c) => c);
    let newDai = 0;
    const ok = await act(async () => {
      newDai = await api.rekeyStay(stay.stay_id);
      const fresh = await api.getStay(stay.stay_id);
      await issueKey(api, lock!, fresh, staff, `Key ${lost.card_id} reported lost; all keys of this stay were re-coded`);
    });
    if (ok) {
      setLostPick("");
      setLostIds({ ids: olderActive.map((c) => c.card_id), dai: newDai });
      const others = olderActive.length - 1;
      setNote(OLD_KEY_NOTE + (others > 0 ? ` The guest's other ${others} key${others > 1 ? "s" : ""} share the old code and stop working once the new key is used, so issue ${others > 1 ? "them" : "it"} again.` : ""));
      toast("New key written");
    }
  };

  const writeLostCard = async () => {
    if (!lostIds || !lock) return;
    const ok = await act(async () => {
      await lock.writeLostCard({ reference: `lost-${stay.stay_id}-dai${lostIds.dai}`, dai: lostIds.dai, validFrom: stay.checked_in_at, lostCardIds: lostIds.ids });
    });
    if (ok) { toast("Blocking card written"); setNote("Blocking card written. Someone must carry it to the door and use it there before the lock refuses the old key."); setLostIds(null); }
  };

  return (
    <div>
      <p className="mute">Room {stay.room_number} · {stay.guest_name} · until {when(stay.expected_out_at)}</p>
      {cardsOff && <p className="note" style={{ marginTop: 10 }}>This hotel uses phone keys, so guest key cards are switched off. Send the guest a phone key below.</p>}
      {!cardsOff && !stay.lock_no && <p className="banner" style={{ marginTop: 10 }}>Room {stay.room_number} has no lock number yet. Enter it in the room's details before making keys.</p>}
      {!cardsOff && !lock && <p className="banner" style={{ marginTop: 10 }}>The key-card helper is not set up on this computer. <HelperSetup /></p>}
      <div style={{ margin: "14px 0" }}>
        {stay.cards.length === 0 && !cardsOff && <p className="mute">No keys made yet.</p>}
        {stay.cards.map((c) => <KeyRow key={c.id} c={c} picked={lostPick === c.id} onPick={c.status === "active" ? () => setLostPick(lostPick === c.id ? "" : c.id) : undefined}
          onReturned={c.status === "active" ? () => { act(async () => { await api.voidCard(c.id, "Key handed back"); setNote("Key marked as handed back in our records."); }); } : undefined} busy={busy} />)}
      </div>
      {note && <p className="note" style={{ marginBottom: 12 }} role="status">{note}</p>}
      <div className="err" role="alert">{error}</div>
      {!cardsOff && <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", flexWrap: "wrap" }}>
        {lostIds && <button className="btn sec" disabled={busy || !lock} onClick={writeLostCard}>Write blocking card</button>}
        {lostPick && <button className="btn red" disabled={busy || !canWrite} onClick={replaceLost}>Key lost: make a new key</button>}
        <button className="btn" disabled={busy || !canWrite} onClick={issueOne}>{busy ? "Writing…" : stay.cards.length ? "Make another key" : "Make key card"}</button>
      </div>}
      {!cardsOff && active.length > 0 && !lostPick && <p className="sm mute" style={{ marginTop: 10 }}>Tap a key above if the guest lost it.</p>}
      {!!feats?.features.includes("phone_keys") && <PhoneKeyBox api={api} stayId={stayId} guestName={stay.guest_name} room={stay.room_number} />}
      {!!feats?.features.includes("phone_keys") && <StayCardBox api={api} stayId={stayId} room={stay.room_number} />}
    </div>
  );
}

function KeyRow({ c, picked, onPick, onReturned, busy }: { c: CardRow; picked: boolean; onPick?: () => void; onReturned?: () => void; busy?: boolean }) {
  const gone = /^(Card erased|Key handed back)/.test(c.cancel_reason ?? "");
  const label = c.status === "active" ? "Active" : c.status === "expired" ? "Ended" : gone ? "Handed back" : "Replaced";
  return (
    <div className="arr" style={picked ? { outline: "2px solid #C62828" } : undefined}>
      <div>
        <b>Key {c.card_id}</b> <span className={"chip " + (c.status === "active" ? "st-ready" : "st-cleaning")}>{label}</span>
        <div className="sm mute">Slot {c.card_slot ?? "–"} · code {c.dai} · {when(c.valid_from)} to {when(c.valid_until)}</div>
        {c.cancel_reason && <div className="sm mute">{c.cancel_reason}</div>}
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        {onReturned && <button className="btn sec sm" disabled={busy} title="The guest gave the key back, or the card was erased" onClick={onReturned}>Handed back</button>}
        {onPick && <button className="btn sec sm" aria-pressed={picked} onClick={onPick}>{picked ? "Selected" : "Lost?"}</button>}
      </div>
    </div>
  );
}

export function KeysModal({ api, lock, room, staff, onClose, onChanged }: { api: DataApi; lock?: LockProvider; room: BoardRoom; staff: string; onClose: () => void; onChanged?: () => void }) {
  return (
    <Modal title={`Keys for room ${room.number}`} onClose={onClose}>
      <KeysPanel api={api} lock={lock} stayId={room.stay_id!} staff={staff} onChanged={onChanged} />
      <div style={{ textAlign: "right", marginTop: 14 }}><button className="btn sec" onClick={onClose}>Close</button></div>
    </Modal>
  );
}

/** Check-out for a lock-software-only hotel: no bill. It ends the stay and the key cards. */
export function SimpleCheckOut({ api, room, onClose }: { api: DataApi; room: BoardRoom; onClose: () => void }) {
  const toast = useToast();
  const feats = useContext(FeaturesCtx);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const go = async () => {
    setBusy(true); setErr("");
    try {
      await api.checkOut(room.stay_id!);
      const note = await removeKeysAtCheckout(api, !!feats?.features.includes("phone_keys"), room.stay_id!);
      toast(`${room.guest_name ?? "Guest"} is checked out.${note}`);
      onClose();
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  return (
    <Modal title={`Check out room ${room.number}`} onClose={onClose}>
      <p style={{ marginTop: 0 }}>Check out <b>{room.guest_name}</b> from room {room.number}? Their key cards are marked as ended.</p>
      <div className="err" role="alert">{err}</div>
      <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
        <button className="btn sec" disabled={busy} onClick={onClose}>Not now</button>
        <button className="btn" disabled={busy} onClick={go}>{busy ? "Checking out…" : "Check out"}</button>
      </div>
    </Modal>
  );
}

export function KeysPage({ api, lock, staff }: { api: DataApi; lock?: LockProvider; staff: string }) {
  const [arrivals, setArrivals] = useState<ReservationRow[]>([]);
  const [inHouse, setInHouse] = useState<BoardRoom[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [checkIn, setCheckIn] = useState<ReservationRow | "walkin" | null>(null);
  const [keys, setKeys] = useState<BoardRoom | null>(null);
  const feats = useContext(FeaturesCtx);
  const hls = isHls(feats?.features);
  const cardsOff = guestCardsOff(feats?.features);
  const [out, setOut] = useState<BoardRoom | null>(null);

  const load = useCallback(async () => {
    try {
      const [a, b] = await Promise.all([api.listReservations({ arrivingOn: todayIn() }), api.listRoomBoard()]);
      setArrivals(a); setInHouse(b.filter((r) => r.status === "in_house")); setLoaded(true); setLoadError("");
    } catch (e) { setLoadError((e as Error).message); }
  }, [api]);
  useEffect(() => { load(); }, [load]);

  if (loadError) return <div className="banner" role="alert">{loadError} <button className="btn sm sec" onClick={load}>Try again</button></div>;
  if (!loaded) return <Loading />;
  return (
    <>
      <div className="top"><div><h1>Check-in and keys</h1><p className="mute">{cardsOff ? "Check guests in and send their phone keys." : "Check guests in and make their key cards."}</p></div><div style={{ display: "flex", gap: 10, alignItems: "center" }}>{!cardsOff && !lock && <HelperSetup />}{!cardsOff && <LockBadge lock={lock} />}{!hls && <button className="btn" onClick={() => setCheckIn("walkin")}>+ Walk-in</button>}</div></div>
      <div className="two">
        <div className="card">
          <h2>Arriving today</h2>
          {arrivals.length === 0 && <p className="mute" style={{ marginTop: 10 }}>{hls ? "No bookings arriving today. To book a room, open Front desk and tap a free room." : "No arrivals waiting."}</p>}
          {arrivals.map((a) => (
            <div className="arr" key={a.id}>
              <div><b>{a.guest_name}</b><div className="sm mute">{a.type_name} · {a.nights} night{a.nights > 1 ? "s" : ""} · {a.room_number ? "Room " + a.room_number : "no room yet"}</div></div>
              <button className="btn sm" onClick={() => setCheckIn(a)}>Check in</button>
            </div>
          ))}
        </div>
        <div className="card">
          <h2>In house</h2>
          {inHouse.length === 0 && <p className="mute" style={{ marginTop: 10 }}>Nobody in house.</p>}
          {inHouse.map((r) => (
            <div className="arr" key={r.room_id}>
              <div><b>Room {r.number}</b> · {r.guest_name}<div className="sm mute">{r.lock_no ? "Lock " + r.lock_no : "No lock number yet"}</div></div>
              <div style={{ display: "flex", gap: 8 }}>
                <button className="btn sec sm" onClick={() => setKeys(r)}>Keys</button>
                {hls && <button className="btn sec sm" onClick={() => setOut(r)}>Check out</button>}
              </div>
            </div>
          ))}
        </div>
      </div>
      {checkIn && <CheckInSheet api={api} lock={lock} arrival={checkIn === "walkin" ? null : checkIn} staff={staff} onClose={() => { setCheckIn(null); load(); }} onDone={load} />}
      {out && <SimpleCheckOut api={api} room={out} onClose={() => { setOut(null); load(); }} />}
      {keys && <KeysModal api={api} lock={lock} room={keys} staff={staff} onClose={() => { setKeys(null); load(); }} onChanged={load} />}
    </>
  );
}
