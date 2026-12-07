import { useCallback, useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { AdvanceInfo, AdvanceTarget, PaymentMode } from "../domain/types.ts";
import { Modal, useAction, useToast } from "./kit.tsx";
import { money } from "./Billing.tsx";

const MODES: PaymentMode[] = ["cash", "upi", "card"];
const modeLabel = (m: PaymentMode | null) => (m === "upi" ? "UPI" : m ? m[0].toUpperCase() + m.slice(1) : "");
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Advance money held for one booking or one group: what is held, the receipts, take more, give back or keep. */
export function AdvancePanel({ api, target, who, cancelled, onChanged, canTake = true }: {
  api: DataApi; target: AdvanceTarget; who: string; cancelled?: boolean; onChanged?: () => void; canTake?: boolean;
}) {
  const [info, setInfo] = useState<AdvanceInfo | null>(null);
  const [taking, setTaking] = useState(false);
  const [settling, setSettling] = useState(false);
  const [receipt, setReceipt] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const key = "reservation_id" in target ? target.reservation_id : target.group_id;
  const load = useCallback(() => { api.getAdvances(target).then(setInfo).catch((e) => setErr((e as Error).message)); }, [api, key]);
  useEffect(() => { load(); }, [load]);
  const changed = () => { load(); onChanged?.(); };

  return (
    <div className="advp">
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <b>Advance held: {info ? money(info.held) : "…"}</b>
        <span style={{ flex: 1 }} />
        {canTake && !cancelled && <button className="btn sm" onClick={() => setTaking(true)}>Take advance</button>}
        {info && info.held > 0 && cancelled && <button className="btn sec sm" onClick={() => setSettling(true)}>Give back or keep</button>}
      </div>
      {err && <div className="err" role="alert">{err}</div>}
      {info && info.rows.length > 0 && (
        <table className="mx" style={{ width: "100%", borderCollapse: "collapse", marginTop: 8 }}>
          <tbody>
            {info.rows.map((r) => (
              <tr key={r.id} style={{ borderTop: "1px solid rgba(127,127,127,.25)" }}>
                <td style={{ padding: "6px 4px" }}>{when(r.received_at)}</td>
                <td style={{ padding: "6px 4px" }}>{r.kind === "advance" ? "Received" : r.kind === "refund" ? "Given back" : r.kind === "kept" ? "Kept" : "Put on bill"}{r.mode ? " · " + modeLabel(r.mode) : ""}</td>
                <td style={{ padding: "6px 4px", textAlign: "right" }}>{money(r.amount)}</td>
                <td style={{ padding: "6px 4px", textAlign: "right" }}>{r.receipt_no && <button className="btn sec sm" onClick={() => setReceipt(r.receipt_no!)}>{r.receipt_no}</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {taking && <TakeAdvance api={api} target={target} who={who} onClose={() => setTaking(false)} onDone={(no) => { setTaking(false); setReceipt(no); changed(); }} />}
      {settling && info && <SettleAdvance api={api} target={target} held={info.held} onClose={() => setSettling(false)} onDone={() => { setSettling(false); changed(); }} />}
      {receipt && info && <ReceiptView who={who} row={info.rows.find((r) => r.receipt_no === receipt)} no={receipt} onClose={() => setReceipt(null)} />}
    </div>
  );
}

export function TakeAdvance({ api, target, who, onClose, onDone, suggest = 0 }: {
  api: DataApi; target: AdvanceTarget; who: string; onClose: () => void; onDone: (receiptNo: string) => void; suggest?: number;
}) {
  const [mode, setMode] = useState<PaymentMode>("cash");
  const [amount, setAmount] = useState(suggest || 0);
  const [ref, setRef] = useState("");
  const [clientRef] = useState(() => "adv-" + Math.random().toString(36).slice(2) + Date.now());
  const { busy, error, run } = useAction();
  const toast = useToast();
  const go = async () => {
    const no = await run(() => api.takeAdvance(target, { mode, amount, reference: ref || undefined, client_ref: clientRef }));
    if (no) { toast("Advance received"); onDone(no); }
  };
  return (
    <Modal title={"Take advance: " + who} onClose={onClose}>
      <div className="hkchips">{MODES.map((m) => <button key={m} className={"hkchip" + (mode === m ? " on" : "")} onClick={() => setMode(m)}>{modeLabel(m)}</button>)}</div>
      <div className="field"><label className="f" htmlFor="adv-a">Amount (₹)</label><input id="adv-a" type="number" min={0} value={amount || ""} onChange={(e) => setAmount(Number(e.target.value))} autoFocus /></div>
      {mode !== "cash" && <div className="field"><label className="f" htmlFor="adv-r">Reference (optional)</label><input id="adv-r" value={ref} onChange={(e) => setRef(e.target.value)} /></div>}
      <p className="note">This money is counted today. It moves onto the bill at check-in.</p>
      <div className="err" role="alert">{error}</div>
      <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 8 }}>
        <button className="btn sec" onClick={onClose}>Close</button>
        <button className="btn" disabled={busy || amount <= 0} onClick={go}>Receive {amount > 0 ? money(amount) : ""}</button>
      </div>
    </Modal>
  );
}

function SettleAdvance({ api, target, held, onClose, onDone }: { api: DataApi; target: AdvanceTarget; held: number; onClose: () => void; onDone: () => void }) {
  const [keep, setKeep] = useState(false);
  const [amount, setAmount] = useState(held);
  const [mode, setMode] = useState<PaymentMode>("cash");
  const [note, setNote] = useState("");
  const { busy, error, run } = useAction();
  const toast = useToast();
  const go = async () => {
    const ok = await run(async () => { await api.settleAdvance(target, amount, keep ? { keep: true, note: note || undefined } : { keep: false, mode }); return true; });
    if (ok) { toast(keep ? "Advance kept" : "Advance given back"); onDone(); }
  };
  return (
    <Modal title="Cancelled booking: the advance" onClose={onClose}>
      <div className="hkchips">
        <button className={"hkchip" + (!keep ? " on" : "")} onClick={() => setKeep(false)}>Give back</button>
        <button className={"hkchip" + (keep ? " on" : "")} onClick={() => setKeep(true)}>Keep it</button>
      </div>
      <div className="field"><label className="f" htmlFor="st-a">Amount (₹), up to {money(held)}</label><input id="st-a" type="number" min={0} max={held} value={amount || ""} onChange={(e) => setAmount(Math.min(held, Number(e.target.value)))} /></div>
      {!keep ? <div className="hkchips">{MODES.map((m) => <button key={m} className={"hkchip" + (mode === m ? " on" : "")} onClick={() => setMode(m)}>{modeLabel(m)}</button>)}</div>
        : <div className="field"><label className="f" htmlFor="st-n">Why (optional)</label><input id="st-n" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Late cancellation" /></div>}
      {keep && <p className="note">Keeping an advance needs the owner's approval.</p>}
      <div className="err" role="alert">{error}</div>
      <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 8 }}>
        <button className="btn sec" onClick={onClose}>Close</button>
        <button className={keep ? "btn red" : "btn"} disabled={busy || amount <= 0} onClick={go}>{keep ? "Keep " : "Give back "}{money(amount)}</button>
      </div>
    </Modal>
  );
}

function ReceiptView({ who, row, no, onClose }: { who: string; row?: { amount: number; mode: PaymentMode | null; received_at: string; reference: string | null }; no: string; onClose: () => void }) {
  return (
    <Modal title={"Advance receipt " + no} onClose={onClose}>
      <div className="rcpt">
        <p><b>Received from:</b> {who}</p>
        {row && <>
          <p><b>Amount:</b> {money(row.amount)} by {modeLabel(row.mode)}{row.reference ? " (" + row.reference + ")" : ""}</p>
          <p><b>Date:</b> {when(row.received_at)}</p>
        </>}
        <p className="sm mute">This amount is adjusted on your final bill.</p>
      </div>
      <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 8 }}>
        <button className="btn sec" onClick={() => window.print()}>Print</button>
        <button className="btn" onClick={onClose}>Done</button>
      </div>
    </Modal>
  );
}
