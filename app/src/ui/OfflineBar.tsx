// Stage 1.7: the strip at the top of every page that says whether the PC is online, what is waiting to be
// sent, what the server refused (needs attention), and which official GST invoice numbers the provisional
// bills became.
import React, { useSyncExternalStore } from "react";
import type { OfflineControl, OfflineStatus } from "../data/offline.ts";

const IDLE: OfflineStatus = { state: "online", pending: 0, problems: [], invoices: [], lastSyncAt: null, hasCopy: true };
const none = () => () => {};

export function useOfflineStatus(c?: OfflineControl): OfflineStatus {
  return useSyncExternalStore(c ? (fn) => c.subscribe(fn) : none, () => (c ? c.status() : IDLE));
}

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function OfflineBar({ control, demo }: { control?: OfflineControl; demo?: { down: boolean; toggle: () => void } }) {
  const s = useOfflineStatus(control);
  if (!control) return null;
  return (
    <div aria-live="polite">
      {demo && (
        <div className="sm" style={{ marginBottom: 10 }}>
          <button className="btn sec sm" onClick={demo.toggle}>{demo.down ? "Demo: switch the internet back on" : "Demo: pretend the internet is off"}</button>
        </div>)}

      {s.state === "offline" && (
        <div className="banner offline" role="status">
          {s.hasCopy
            ? <>No internet. You can keep working: changes are saved on this PC and sent automatically when the internet is back.
                {s.pending > 0 && <> <b>{plural(s.pending, "change is", "changes are")} waiting.</b></>}
                <div className="sm" style={{ fontWeight: 500, marginTop: 4 }}>
                  Bills printed now are <b>provisional</b>: the official GST invoice is issued when the internet returns. What you see is this PC's copy, so it will not show other PCs' newest changes.
                </div></>
            : <>No internet, and this PC has not saved the hotel's data yet. Connect to the internet once; after that offline mode works.</>}
          <div style={{ marginTop: 8 }}><button className="btn sec sm" onClick={() => void control.syncNow()}>Check the connection now</button></div>
        </div>)}

      {s.state === "syncing" && <div className="banner" role="status">Internet is back. Sending {plural(s.pending, "change", "changes")}…</div>}

      {s.problems.length > 0 && (
        <div className="banner bad" role="alert">
          <b>{plural(s.problems.length, "thing needs", "things need")} your attention.</b> The server did not accept {s.problems.length === 1 ? "it" : "them"}, so {s.problems.length === 1 ? "it was" : "they were"} not saved there. Nothing is lost: the details are below.
          {s.problems.map((p) => (
            <div key={p.id} className="problem">
              <div><b>{p.title}</b> <span className="sm">· {when(p.at)}</span></div>
              <div className="sm">{p.kind === "refused" ? "The server said: " : ""}{p.why}</div>
              <div className="sm"><b>What to do:</b> {p.advice}</div>
              <button className="btn sec sm" onClick={() => control.dismissProblem(p.id)}>Done, remove from list</button>
            </div>))}
        </div>)}

      {s.invoices.length > 0 && (
        <div className="banner good" role="status">
          <b>Official GST invoices were issued for bills given out without internet.</b> Send each guest the official number.
          <table style={{ width: "100%", borderCollapse: "collapse", marginTop: 8 }}>
            <thead><tr>{["Guest", "Room", "Provisional bill", "Official invoice"].map((h) => <th key={h} className="sm" style={{ textAlign: "left", padding: 4 }}>{h}</th>)}</tr></thead>
            <tbody>{s.invoices.map((i) => (
              <tr key={i.official} style={{ borderTop: "1px solid #BFE3D2" }}><td style={{ padding: 4 }}>{i.guest}</td><td style={{ padding: 4 }}>{i.room}</td><td style={{ padding: 4 }}>{i.provisional}</td><td style={{ padding: 4 }}><b>{i.official}</b></td></tr>))}</tbody>
          </table>
          <div style={{ marginTop: 8 }}><button className="btn sec sm" onClick={() => control.dismissInvoices()}>Done, remove from list</button></div>
        </div>)}
    </div>
  );
}
