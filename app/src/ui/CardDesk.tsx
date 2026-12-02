// Card desk: the three everyday card jobs from OFORT's lock software, done inside the HMS.
// Card Information (read a card), CK-Out with Card (guest hands the key back), Card Erase (make a card blank).
// Wording rule (docs/lock-sdk-notes.md): locks are offline, so erasing or returning a card never "cancels" anything at a door.
import React, { useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { StayInfo } from "../domain/types.ts";
import type { CardInfo, LockProvider } from "../../../lock/types.ts";
import { Modal, useAction, useToast } from "./kit.tsx";
import { LockBadge } from "./Keys.tsx";

type Mode = "info" | "checkout" | "erase";

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

/** Finds the in-house stay a guest card belongs to, by the card ID the encoder reads. */
async function findStay(api: DataApi, cardId: string): Promise<StayInfo | null> {
  const board = await api.listRoomBoard();
  const stays = await Promise.all(board.filter((r) => r.stay_id).map((r) => api.getStay(r.stay_id!)));
  for (const st of stays) if (st.cards.some((c) => c.card_id === cardId)) return st;
  return null;
}

const TILES: { mode: Mode; title: string; text: string; icon: string }[] = [
  { mode: "checkout", title: "CK-Out with Card", text: "The guest hands the key back. Find the room, then erase the card.", icon: "M9 11l3 3L22 4 M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" },
  { mode: "info", title: "Card Information", text: "Put any card on the encoder to see what it is and who it was made for.", icon: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z M12 16v-4 M12 8h.01" },
  { mode: "erase", title: "Card Erase", text: "Make a card blank so it can be used again.", icon: "M20 20H7L3 16l10-10 7 7-3.5 3.5 M6.5 17.5l5-5" },
];

export function CardDeskPage({ api, lock, goBilling }: { api: DataApi; lock?: LockProvider; goBilling: () => void }) {
  const [mode, setMode] = useState<Mode | null>(null);
  const [info, setInfo] = useState<CardInfo | null>(null);
  const [stay, setStay] = useState<StayInfo | null | undefined>(undefined);
  const [done, setDone] = useState("");
  const { busy, error, setError, run } = useAction();
  const toast = useToast();

  const close = () => { setMode(null); setInfo(null); setStay(undefined); setDone(""); setError(""); };

  const start = (m: Mode) => run(async () => {
    if (!lock) throw new Error("The key-card helper is not connected. Start it on this computer.");
    setDone(""); setStay(undefined);
    const i = await lock.readCard();
    setInfo(i); setMode(m);
    if (i.kind === "guest") setStay(await findStay(api, i.encoderCardId)); else setStay(null);
  });

  const erase = () => run(async () => {
    const r = await lock!.eraseCard();
    toast("Card erased");
    // The card is blank now, so close our record of it too. If that fails the card is still blank; say so.
    let note = "";
    try {
      for (const c of stay?.cards ?? []) if (c.card_id === r.encoderCardId && c.status === "active") await api.voidCard(c.id, "Card erased");
      if (info && info.kind !== "guest" && info.kind !== "blank") {
        for (const sc of await api.listStaffCards()) if (sc.card_id === r.encoderCardId && sc.status === "active") await api.setStaffCardStatus(sc.id, "returned", "Card erased");
      }
    } catch (e) { note = ` The card is blank, but the HMS record could not be updated (${(e as Error).message}). Update it from the stay's page.`; }
    setInfo(null); setStay(undefined);
    setDone(`Card ${r.encoderCardId} is blank again. Doors that already know this card may still open for it until a newer card is used there.` + note);
  });

  const title = mode === "checkout" ? "CK-Out with Card" : mode === "info" ? "Card Information" : "Card Erase";
  const isBlank = info?.kind === "blank";

  return (
    <>
      <div className="top">
        <div><h1>Card desk</h1><p className="mute">Put the card flat on the encoder, then press a button.</p></div>
        <LockBadge lock={lock} />
      </div>
      {error && !mode && <div className="banner bad" role="alert">{error}</div>}
      <div className="tiles">
        {TILES.map((t) => (
          <button key={t.mode} className="tile" disabled={busy || !lock} onClick={() => start(t.mode)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={t.icon} /></svg>
            <b>{t.title}</b>
            <span>{t.text}</span>
          </button>
        ))}
      </div>
      {!lock && <p className="mute" style={{ marginTop: 14 }}>The key-card helper is not connected, so the buttons are off.</p>}

      {(mode || done) && (
        <Modal title={done ? "Done" : title} onClose={close}>
          {done && <p>{done}</p>}
          {info && !done && (
            <>
              <p><b>{info.kindName}</b>, card {info.encoderCardId}</p>
              {info.kind === "guest" && (
                <ul className="sm" style={{ margin: "8px 0", paddingLeft: 18 }}>
                  {info.lockNo && <li>Lock number on the card: {info.lockNo}</li>}
                  {info.validUntil && <li>Works until: {when(info.validUntil)}</li>}
                </ul>
              )}
              {info.record && <p className="sm mute">Made by this HMS for {info.record.holder}{info.record.area ? ` (${info.record.area})` : ""}.</p>}
              {stay === undefined && info.kind === "guest" && <p className="mute">Looking for the guest…</p>}
              {stay && (
                <div className="banner">
                  <b>Room {stay.room_number}</b>, {stay.guest_name}. Checked in {when(stay.checked_in_at)}, check-out due {when(stay.expected_out_at)}.
                </div>
              )}
              {stay === null && info.kind === "guest" && <div className="banner">This guest card is not linked to a stay that is in the house now.</div>}

              {mode === "checkout" && info.kind !== "guest" && <div className="banner bad">This is not a guest card. CK-Out with Card is for a guest's key.</div>}
              {mode === "checkout" && stay && (
                <p className="sm mute">Settle the bill in Billing, then erase this card. Erasing the card does not close the stay or the bill.</p>
              )}
              {mode === "erase" && !isBlank && (
                <div className="banner bad">Erasing is permanent for this card.{info.kind === "master" || info.kind === "floor" || info.kind === "building" ? " This is a staff card: it will stop being a staff card." : ""}</div>
              )}
              {mode === "erase" && isBlank && <div className="banner">This card is already blank.</div>}
              {error && <div className="err" role="alert">{error}</div>}
              <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 12, flexWrap: "wrap" }}>
                <button className="btn sec" onClick={close}>{mode === "info" ? "Close" : "Cancel"}</button>
                {mode === "checkout" && stay && <button className="btn sec" onClick={() => { close(); goBilling(); }}>Go to Billing</button>}
                {mode === "checkout" && info.kind === "guest" && <button className="btn red" disabled={busy} onClick={erase}>{busy ? "Erasing…" : "Erase this card"}</button>}
                {mode === "erase" && !isBlank && <button className="btn red" disabled={busy} onClick={erase}>{busy ? "Erasing…" : "Erase this card"}</button>}
              </div>
            </>
          )}
        </Modal>
      )}
    </>
  );
}
