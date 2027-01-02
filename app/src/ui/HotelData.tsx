// "Download all my data" and the weekly reminder. The file is a normal Excel workbook the owner can keep, open or hand to the accountant.
import React, { useCallback, useContext, useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import { buildHotelWorkbook, exportDue, exportFileName, EXPORT_SETS } from "../domain/hotelExport.ts";
import { todayIn } from "../domain/availability.ts";
import { downloadBytes } from "./download.ts";
import { HotelCtx, useAction, useToast } from "./kit.tsx";

function useExport(api: DataApi) {
  const hotel = useContext(HotelCtx);
  const toast = useToast();
  const { busy, error, run } = useAction();
  const [status, setStatus] = useState("");
  const [last, setLast] = useState<string | null | undefined>(undefined);
  const refresh = useCallback(() => { api.exportStatus().then(setLast).catch(() => setLast(undefined)); }, [api]);
  useEffect(refresh, [refresh]);
  const download = () => run(async () => {
    const { bytes, counts } = await buildHotelWorkbook(api, (label, n) => setStatus(`Reading ${label.toLowerCase()}… ${n}`));
    downloadBytes(exportFileName(hotel?.name ?? "Hotel", todayIn()), bytes);
    await api.noteExport().catch(() => undefined);
    setStatus("");
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    toast(`Downloaded ${total} records. Keep the file somewhere safe.`);
    refresh();
  });
  return { busy, error, status, last, download };
}

/** A small line on Today when the weekly copy is due. Quiet for a person who is not allowed to download, or when the last copy is recent. */
export function BackupNudge({ api }: { api: DataApi }) {
  const e = useExport(api);
  if (e.last === undefined || !exportDue(e.last)) return null;
  return (
    <div className="card" style={{ marginBottom: 14, display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", justifyContent: "space-between" }}>
      <div style={{ minWidth: 0 }}>
        <b>Your weekly backup is due</b>
        <div className="sm mute">{e.last ? "The last copy is more than a week old." : "You have not downloaded a copy of your hotel's records yet."} One click saves all guests, bookings, bills and invoices as an Excel file.</div>
        {e.error && <div className="err" role="alert">{e.error}</div>}
      </div>
      <button className="btn" disabled={e.busy} onClick={e.download}>{e.busy ? (e.status || "Preparing…") : "Download now"}</button>
    </div>
  );
}

export function HotelDataCard({ api }: { api: DataApi }) {
  const e = useExport(api);
  if (e.last === undefined) return null;
  return (
    <div className="card" style={{ marginTop: 18 }}>
      <h2 style={{ marginTop: 0 }}>Download all my data</h2>
      <p className="mute">One Excel file with a sheet each for {EXPORT_SETS.map((s) => s.label.toLowerCase()).join(", ")}. Download it once a week and keep it somewhere safe, for example on your computer or in your email. Guest ID numbers are not included.</p>
      <p className="sm mute">{e.last ? `Last downloaded: ${new Date(e.last).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })}.` : "Not downloaded yet."}</p>
      {e.error && <div className="err" role="alert">{e.error}</div>}
      <button className="btn" disabled={e.busy} onClick={e.download}>{e.busy ? (e.status || "Preparing…") : "Download all my data"}</button>
    </div>
  );
}
