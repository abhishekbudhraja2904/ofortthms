import React, { useEffect, useState } from "react";
import { buildQuickPayload, floorLabel, floorNumbers, quickSetupState, roomsOnFloor, setupRooms } from "../domain/setup.ts";
import type { DataApi } from "../data/api.ts";
import { isHls } from "../domain/hls.ts";
import { useAction } from "./kit.tsx";
import { Field, Stepper } from "./Wizard.tsx";

/** The owner's first login when the platform owner has already made the hotel: only floors and rooms. */
export function QuickSetup({ api, hotelName, ownerName, onDone, onSignOut }: { api: DataApi; hotelName: string; ownerName: string; onDone: () => void; onSignOut?: () => void }) {
  const [floors, setFloors] = useState(3);
  const [perFloor, setPerFloor] = useState(8);
  const [ground, setGround] = useState(false);
  const [rate, setRate] = useState("2500");
  const [problem, setProblem] = useState("");
  // A lock-software-only (HLS) hotel has no billing, so it is not asked for a price. null = still finding out.
  const [hls, setHls] = useState<boolean | null>(null);
  useEffect(() => { api.myFeatures().then((f) => setHls(isHls(f.features)), () => setHls(false)); }, [api]);
  const { busy, error, run } = useAction();

  const price = Number(rate);
  const args = { hotelName, ownerName, floors, perFloor, ground, rate: price };
  const s = quickSetupState(args);
  const rooms = setupRooms(s);

  const finish = async () => {
    if (hls === false && !(price > 0)) return setProblem("Enter the usual price of a room per night, above zero.");
    setProblem("");
    const payload = buildQuickPayload(args);
    const ok = await run(async () => { await api.completeHotelSetup(payload); return true; });
    if (ok) onDone();
  };

  return (
    <div className="wz">
      <aside>
        <div className="brand"><img src="logo-dark.svg" alt="OFORTT" /><small>HMS</small></div>
        <p className="sm" style={{ marginTop: 10, color: "#9DB2D8" }}>Almost there. One short step.</p>
      </aside>
      <section>
        <div className="wzc">
          <h1>Welcome{ownerName ? ", " + ownerName.split(" ")[0] : ""}</h1>
          <p className="mute" style={{ marginTop: 6 }}><b>{hotelName}</b> is ready. Just tell us how many rooms it has. Everything else can be changed later.</p>
          <div className="card" style={{ marginTop: 18 }}>
            <div className="row">
              <Field label="Floors"><Stepper label="Floors" value={floors} min={1} max={30} onChange={setFloors} /></Field>
              <Field label="Rooms on each floor"><Stepper label="Rooms per floor" value={perFloor} min={1} max={40} onChange={setPerFloor} /></Field>
              <Field label="Rooms on the ground floor too"><label><input type="checkbox" checked={ground} onChange={(e) => setGround(e.target.checked)} /> Yes</label></Field>
            </div>
            {hls === false && (
              <div className="field" style={{ maxWidth: 260 }}>
                <label className="f" htmlFor="qs-rate">Usual room price per night (₹)</label>
                <input id="qs-rate" inputMode="numeric" value={rate} onChange={(e) => setRate(e.target.value.replace(/[^\d.]/g, ""))} />
              </div>
            )}
            <p className="note" style={{ marginTop: 6 }}>
              {rooms.length} rooms: {floorNumbers(s).map((f) => `${floorLabel(f)} ${roomsOnFloor(s, f)}`).join(", ")}. Room numbers are made for you (like {rooms[0]?.number}, {rooms[1]?.number}). You can rename rooms and add room types later.
            </p>
          </div>
          <div className="err" role="alert">{problem || error}</div>
          <div className="foot">
            {onSignOut && <button className="btn sec" disabled={busy} onClick={onSignOut}>Sign out</button>}
            <button className="btn green" disabled={busy || hls === null} onClick={finish}>{busy ? "Setting up…" : "Finish"}</button>
          </div>
        </div>
      </section>
    </div>
  );
}
