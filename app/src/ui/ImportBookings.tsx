import React, { useEffect, useRef, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { RoomType } from "../domain/types.ts";
import { SAMPLE_CSV, readBookingsCsv, type ImportRow } from "../domain/importCsv.ts";
import { todayIn } from "../domain/availability.ts";
import { Modal, useIsOffline, useToast } from "./kit.tsx";
import { downloadText } from "./download.ts";
import { money } from "./Billing.tsx";

/** Bring in a list of bookings from a CSV file. Shows what was understood first; nothing is saved until the person confirms. */
export function ImportBookings({ api, onClose, onDone }: { api: DataApi; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const offline = useIsOffline();
  const [types, setTypes] = useState<RoomType[]>([]);
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ saved: number; failed: Array<{ line: number; why: string }> } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => { api.listRoomTypes().then(setTypes); }, [api]);

  const parsed = text.trim() ? readBookingsCsv(text, types, todayIn()) : null;
  const good = (parsed?.rows ?? []).filter((r) => r.booking);
  const bad = (parsed?.rows ?? []).filter((r) => !r.booking);

  const pick = async (f: File | undefined) => {
    if (!f) return;
    setFileName(f.name); setResult(null);
    setText(await f.text());
  };
  const run = async () => {
    setBusy(true);
    let saved = 0; const failed: Array<{ line: number; why: string }> = [];
    for (const r of good) {
      try { await api.createReservation(r.booking!); saved++; } catch (e) { failed.push({ line: r.line, why: (e as Error).message }); }
    }
    setBusy(false); setResult({ saved, failed });
    if (saved) { toast(`${saved} booking${saved === 1 ? "" : "s"} imported`); onDone(); }
  };
  const row = (r: ImportRow) => (
    <tr key={r.line} style={{ borderTop: "1px solid var(--line)" }}>
      <td style={{ padding: 6 }}>{r.line}</td><td style={{ padding: 6 }}>{r.summary.name || "–"}</td>
      <td style={{ padding: 6 }}>{r.summary.check_in} to {r.summary.check_out}</td><td style={{ padding: 6 }}>{r.summary.type || "–"}</td>
      <td style={{ padding: 6 }}>{r.summary.rate ? money(r.summary.rate) : "–"}</td>
      <td style={{ padding: 6, color: r.booking ? "var(--green)" : "var(--red)" }}>{r.booking ? "Ready" : r.problems.join("; ")}</td>
    </tr>
  );

  return (
    <Modal title="Import bookings from a file" onClose={onClose}>
      <p className="sm mute" style={{ marginTop: 0 }}>For bookings you keep in Excel or another system. Save the sheet as CSV. It needs the guest's name, check-in and check-out. Phone, room type, rate, source, booking ID, advance and notes are used if present. No rate means the room type's usual rate.</p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
        <input ref={fileRef} type="file" accept=".csv,text/csv" style={{ display: "none" }} aria-label="Choose a CSV file" onChange={(e) => pick(e.target.files?.[0])} />
        <button className="btn" onClick={() => fileRef.current?.click()}>Choose a CSV file</button>
        <button className="btn sec" onClick={() => downloadText("bookings-sample.csv", SAMPLE_CSV)}>Download a sample file</button>
        {fileName && <span className="sm mute" style={{ alignSelf: "center" }}>{fileName}</span>}
      </div>
      {offline && <div className="banner">Importing needs the internet.</div>}
      {parsed && parsed.missing.length > 0 && <div className="banner bad" role="alert">The file has no column for: {parsed.missing.join(", ")}. Add it in the first row and choose the file again.</div>}
      {parsed && parsed.missing.length === 0 && (
        <>
          <p><b>{good.length}</b> ready to import{bad.length > 0 && <>, <b style={{ color: "var(--red)" }}>{bad.length}</b> with problems (these are skipped)</>}.
            {parsed.unknownColumns.length > 0 && <span className="sm mute"> Ignored columns: {parsed.unknownColumns.join(", ")}.</span>}</p>
          <div style={{ maxHeight: 260, overflow: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead><tr>{["Row", "Guest", "Dates", "Room type", "Rate", ""].map((h) => <th key={h} style={{ textAlign: "left", padding: 6 }}>{h}</th>)}</tr></thead>
              <tbody>{[...bad, ...good].map(row)}</tbody>
            </table>
          </div>
          {!result && <div style={{ marginTop: 12 }}><button className="btn green" disabled={busy || offline || good.length === 0} onClick={run}>{busy ? "Importing…" : `Import ${good.length} booking${good.length === 1 ? "" : "s"}`}</button></div>}
        </>
      )}
      {result && (
        <div className={result.failed.length ? "banner bad" : "note"} role="status" style={{ marginTop: 12 }}>
          {result.saved} saved{result.failed.length > 0 && <>, {result.failed.length} could not be saved:<ul style={{ margin: "4px 0 0" }}>{result.failed.map((f) => <li key={f.line}>Row {f.line}: {f.why}</li>)}</ul></>}
          {" "}Importing the same file again would make the bookings twice.
        </div>)}
    </Modal>
  );
}
