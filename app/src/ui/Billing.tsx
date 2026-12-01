// Stage 1.4: the bill, payments, GST invoice, check-out, and changing the check-out date.
import React, { useCallback, useEffect, useRef, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { BoardRoom, ChargeCategory, FolioInfo, InvoiceRow, PaymentMode } from "../domain/types.ts";
import { todayIn } from "../domain/availability.ts";
import { Modal, fmtDay, useAction, useIsOffline, useToast } from "./kit.tsx";

export const money = (n: number) => "₹" + n.toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const newRef = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const CATEGORIES: Array<Exclude<ChargeCategory, "room">> = ["food", "laundry", "minibar", "service", "other"];
const MODES: PaymentMode[] = ["cash", "upi", "card", "other"];
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

export function InvoiceView({ inv }: { inv: InvoiceRow }) {
  return (
    <div className="print-area" style={{ border: "1px solid #CFDAEC", borderRadius: 12, padding: 16, background: "#fff" }}>
      <h3 style={{ margin: 0 }}>{inv.provisional ? "PROVISIONAL BILL " : "Tax invoice "}{inv.invoice_no}</h3>
      {inv.provisional && <p className="sm" style={{ color: "#8A5A00", fontWeight: 600, margin: "4px 0" }}>This is not a GST tax invoice. The official GST invoice will be issued shortly and shared with you by the hotel.</p>}
      <p className="sm mute">{when(inv.issued_at)} · {inv.customer_name}{inv.customer_gstin ? " · GSTIN " + inv.customer_gstin : ""}</p>
      <table style={{ width: "100%", borderCollapse: "collapse", margin: "10px 0" }}>
        <thead><tr>{["Item", "Amount", "GST", "Tax"].map((h) => <th key={h} style={{ textAlign: h === "Item" ? "left" : "right", padding: 6 }}>{h}</th>)}</tr></thead>
        <tbody>{inv.lines.map((l, i) => (
          <tr key={i} style={{ borderTop: "1px solid #E1E8F3" }}>
            <td style={{ padding: 6 }}>{l.description}</td><td style={{ padding: 6, textAlign: "right" }}>{money(l.amount)}</td>
            <td style={{ padding: 6, textAlign: "right" }}>{l.gst_rate}%</td><td style={{ padding: 6, textAlign: "right" }}>{money(l.tax)}</td>
          </tr>))}</tbody>
      </table>
      <div style={{ textAlign: "right" }}>
        <div>Taxable value {money(inv.taxable)}</div><div>CGST {money(inv.cgst)}</div><div>SGST {money(inv.sgst)}</div>
        <div><b>Total {money(inv.total)}</b></div>
      </div>
    </div>
  );
}

export function BillModal({ api, stayId, onClose, onChanged }: { api: DataApi; stayId: string; onClose: () => void; onChanged?: () => void }) {
  const [f, setF] = useState<FolioInfo | null>(null);
  const [loadError, setLoadError] = useState("");
  const [note, setNote] = useState("");
  const { busy, error, run } = useAction();
  const toast = useToast();
  const offline = useIsOffline();
  const [cat, setCat] = useState<Exclude<ChargeCategory, "room">>("food");
  const [desc, setDesc] = useState(""); const [amt, setAmt] = useState(""); const [rate, setRate] = useState("");
  const chargeRef = useRef(newRef());
  const [mode, setMode] = useState<PaymentMode>("cash"); const [payAmt, setPayAmt] = useState(""); const [payRef, setPayRef] = useState("");
  const payKey = useRef(newRef());
  const [gstin, setGstin] = useState("");
  const [newOut, setNewOut] = useState("");
  const [voiding, setVoiding] = useState<string | null>(null); const [voidWhy, setVoidWhy] = useState("");

  const load = useCallback(async () => {
    try { const x = await api.getFolio(stayId); setF(x); setNewOut((v) => v || x.check_out); setLoadError(""); } catch (e) { setLoadError((e as Error).message); }
  }, [api, stayId]);
  useEffect(() => { load(); }, [load]);

  if (loadError) return <Modal title="Bill" onClose={onClose}><div className="banner" role="alert">{loadError}</div></Modal>;
  if (!f) return <Modal title="Bill" onClose={onClose}><p className="mute">Loading…</p></Modal>;
  const open = f.status === "open";
  const inHouse = f.stay_status === "in_house";
  const act = async <T,>(fn: () => Promise<T>) => { const r = await run(fn); await load(); onChanged?.(); return r; };

  const addCharge = async () => {
    const ok = await act(async () => { await api.addCharge({ folio_id: f.folio_id, category: cat, description: desc, amount: Number(amt), gst_rate: rate === "" ? undefined : Number(rate), client_ref: chargeRef.current }); return true; });
    if (ok) { setDesc(""); setAmt(""); setRate(""); chargeRef.current = newRef(); }
  };
  const doVoid = async () => {
    const ok = await act(async () => { await api.voidCharge(voiding!, voidWhy); return true; });
    if (ok) { setVoiding(null); setVoidWhy(""); }
  };
  const pay = async (kind: "payment" | "refund" = "payment") => {
    const amount = Number(payAmt || f.balance);
    const ok = await act(async () => { await api.recordPayment({ folio_id: f.folio_id, kind, mode, amount, reference: payRef || undefined, client_ref: payKey.current }); return true; });
    if (ok) { setPayAmt(""); setPayRef(""); payKey.current = newRef(); toast(kind === "refund" ? "Refund recorded" : "Payment recorded"); }
  };
  const invoice = async () => {
    const no = await act(() => api.issueInvoice(f.folio_id, { series: "A", customerGstin: gstin || undefined }));
    if (no) toast(offline ? `Provisional bill ${no}. The GST invoice is issued when the internet is back.` : "Invoice " + no);
  };
  const checkOut = async () => {
    const early = Date.parse(f.expected_out_at) > Date.now();
    const ok = await act(async () => { await api.checkOut(stayId); return true; });
    if (ok) {
      toast(`${f.guest_name} checked out`);
      setNote("Room " + f.room_number + " is marked for cleaning. The guest's keys are marked ended in our records." +
        (early ? ` The lock itself still accepts them until ${when(f.expected_out_at)}.` : "") +
        (offline ? " No internet: this is saved on this PC and is sent to the server when the internet is back." : ""));
    }
  };
  const saveOut = async () => {
    if (await act(async () => { await api.changeCheckout(stayId, newOut); return true; }))
      setNote("Check-out moved to " + fmtDay(newOut) + ". Keys already made keep their old end time, so make a new key if the stay got longer.");
  };

  return (
    <Modal title={`Bill: room ${f.room_number}`} onClose={onClose}>
      <p className="mute">{f.guest_name} · {fmtDay(f.check_in)} to {fmtDay(f.check_out)}{!inHouse && " · checked out"}</p>
      {note && <p className="note" style={{ margin: "10px 0" }} role="status">{note}</p>}

      <table style={{ width: "100%", borderCollapse: "collapse", margin: "12px 0" }}>
        <thead><tr>{["Item", "Amount", "GST", "Total", ""].map((h) => <th key={h} className="sm" style={{ textAlign: h === "Item" ? "left" : "right", padding: 6 }}>{h}</th>)}</tr></thead>
        <tbody>
          {f.charges.map((c) => (
            <tr key={c.id} style={{ borderTop: "1px solid #E1E8F3", opacity: c.voided ? .5 : 1 }}>
              <td style={{ padding: 6, textDecoration: c.voided ? "line-through" : undefined }}>{c.description}{c.voided && <div className="sm mute">Voided: {c.void_reason}</div>}</td>
              <td style={{ padding: 6, textAlign: "right" }}>{money(c.amount)}</td>
              <td style={{ padding: 6, textAlign: "right" }}>{c.gst_rate}%</td>
              <td style={{ padding: 6, textAlign: "right" }}>{money(c.amount + c.tax)}</td>
              <td style={{ padding: 6, textAlign: "right" }}>{open && !c.voided && c.category !== "room" && <button className="btn red sm" onClick={() => setVoiding(c.id)}>Void</button>}</td>
            </tr>))}
        </tbody>
      </table>
      {voiding && (
        <div className="note" style={{ marginBottom: 12 }}>
          <label className="f" htmlFor="voidwhy">Why is this charge being voided?</label>
          <div style={{ display: "flex", gap: 8 }}>
            <input id="voidwhy" value={voidWhy} onChange={(e) => setVoidWhy(e.target.value)} />
            <button className="btn red sm" disabled={busy || !voidWhy.trim()} onClick={doVoid}>Void</button>
            <button className="btn sec sm" onClick={() => setVoiding(null)}>Keep</button>
          </div>
        </div>)}

      {open && (
        <div className="row" style={{ alignItems: "flex-end", marginBottom: 14, flexWrap: "wrap" }}>
          <div className="field"><label className="f" htmlFor="chcat">Add a charge</label>
            <select id="chcat" value={cat} onChange={(e) => setCat(e.target.value as any)}>{CATEGORIES.map((c) => <option key={c} value={c}>{cap(c)}</option>)}</select></div>
          <div className="field"><label className="f" htmlFor="chdesc">What for</label><input id="chdesc" value={desc} onChange={(e) => setDesc(e.target.value)} /></div>
          <div className="field"><label className="f" htmlFor="chamt">Amount ₹</label><input id="chamt" type="number" min={0} value={amt} onChange={(e) => setAmt(e.target.value)} /></div>
          <div className="field"><label className="f" htmlFor="chrate">GST %</label><input id="chrate" type="number" min={0} placeholder="hotel default" value={rate} onChange={(e) => setRate(e.target.value)} /></div>
          <div className="field"><button className="btn sec" disabled={busy || !desc.trim() || !(Number(amt) > 0)} onClick={addCharge}>Add</button></div>
        </div>)}

      <div className="card" style={{ padding: 14, marginBottom: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between" }}><span>Taxable value</span><span>{money(f.taxable)}</span></div>
        <div style={{ display: "flex", justifyContent: "space-between" }}><span>GST</span><span>{money(f.tax)}</span></div>
        <div style={{ display: "flex", justifyContent: "space-between" }}><b>Total</b><b>{money(f.total)}</b></div>
        <div style={{ display: "flex", justifyContent: "space-between" }}><span>Paid</span><span>{money(f.paid)}</span></div>
        <div style={{ display: "flex", justifyContent: "space-between" }}><b>{f.balance < 0 ? "To refund" : "Balance"}</b><b>{money(Math.abs(f.balance))}</b></div>
      </div>

      {f.payments.length > 0 && <div style={{ marginBottom: 10 }}>{f.payments.map((p) => (
        <div key={p.id} className="sm">{p.kind === "refund" ? "Refund" : "Paid"} {money(p.amount)} by {p.mode}{p.reference ? " (" + p.reference + ")" : ""} · {when(p.received_at)}</div>))}</div>}

      {(open || f.balance < 0) && (
        <div className="row" style={{ alignItems: "flex-end", marginBottom: 14, flexWrap: "wrap" }}>
          <div className="field"><label className="f" htmlFor="pmode">{open ? "Take payment" : "Refund"}</label>
            <select id="pmode" value={mode} onChange={(e) => setMode(e.target.value as any)}>{MODES.map((m) => <option key={m} value={m}>{m === "upi" ? "UPI" : cap(m)}</option>)}</select></div>
          <div className="field"><label className="f" htmlFor="pamt">Amount ₹</label><input id="pamt" type="number" min={0} placeholder={String(Math.abs(f.balance))} value={payAmt} onChange={(e) => setPayAmt(e.target.value)} /></div>
          <div className="field"><label className="f" htmlFor="pref">Reference (optional)</label><input id="pref" value={payRef} onChange={(e) => setPayRef(e.target.value)} /></div>
          <div className="field" style={{ display: "flex", gap: 6 }}>
            {open && <button className="btn" disabled={busy || (!payAmt && f.balance <= 0)} onClick={() => pay("payment")}>Record</button>}
            {f.balance < 0 && <button className="btn sec" disabled={busy} onClick={() => pay("refund")}>Refund</button>}
          </div>
        </div>)}

      {open && (
        <div className="row" style={{ alignItems: "flex-end", marginBottom: 14, flexWrap: "wrap" }}>
          <div className="field"><label className="f" htmlFor="gstin">Guest's GSTIN (optional)</label><input id="gstin" maxLength={15} value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} /></div>
          <div className="field"><button className="btn green" disabled={busy || f.balance > 0 || f.taxable === 0} onClick={invoice}>{offline ? "Print provisional bill" : "Issue GST invoice"}</button></div>
        </div>)}
      {open && f.balance > 0 && <p className="sm mute">Take the full balance before the invoice.</p>}
      {open && offline && <p className="sm" style={{ color: "#8A5A00", fontWeight: 600 }}>No internet: this prints a provisional bill, not a GST invoice. The official invoice is numbered by the server when the internet is back. The GSTIN above is kept for it.</p>}

      {open && inHouse && (
        <div className="row" style={{ alignItems: "flex-end", marginTop: 10, flexWrap: "wrap" }}>
          <div className="field"><label className="f" htmlFor="newout">Check-out date</label><input id="newout" type="date" min={todayIn()} value={newOut} onChange={(e) => setNewOut(e.target.value)} /></div>
          <div className="field"><button className="btn sec" disabled={busy || !newOut || newOut === f.check_out} onClick={saveOut}>Change date</button></div>
        </div>)}

      {f.invoice && <div style={{ margin: "12px 0" }}><InvoiceView inv={f.invoice} /></div>}
      <div className="err" role="alert">{error}</div>
      <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", flexWrap: "wrap" }}>
        {f.invoice && <button className="btn sec" onClick={() => window.print()}>{f.invoice.provisional ? "Print provisional bill" : "Print invoice"}</button>}
        {!open && inHouse && <button className="btn" disabled={busy} onClick={checkOut}>Check out</button>}
        <button className="btn sec" onClick={onClose}>Close</button>
      </div>
    </Modal>
  );
}

export function BillingPage({ api, onChanged }: { api: DataApi; onChanged?: () => void }) {
  const [rooms, setRooms] = useState<BoardRoom[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [bill, setBill] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setRooms((await api.listRoomBoard()).filter((r) => r.status === "in_house")); setLoadError(""); } catch (e) { setLoadError((e as Error).message); }
  }, [api]);
  useEffect(() => { load(); }, [load]);
  if (loadError) return <div className="banner" role="alert">{loadError} <button className="btn sm sec" onClick={load}>Try again</button></div>;
  if (!rooms) return <p className="mute">Loading…</p>;
  const today = todayIn();
  return (
    <>
      <div className="top"><div><h1>Billing and check-out</h1><p className="mute">Open a guest's bill to add charges, take payment, issue the GST invoice and check them out.</p></div></div>
      <div className="card">
        {rooms.length === 0 && <p className="mute">Nobody in house.</p>}
        {rooms.map((r) => {
          const leaving = !!r.expected_out_at && r.expected_out_at.slice(0, 10) <= today;
          return (
            <div className="arr" key={r.room_id}>
              <div><b>Room {r.number}</b> · {r.guest_name}
                <div className="sm mute">{r.expected_out_at ? "Check-out " + when(r.expected_out_at) : ""} {leaving && <span className="chip st-arriving">Leaving today</span>}</div></div>
              <button className="btn sm" onClick={() => setBill(r.stay_id!)}>Open bill</button>
            </div>);
        })}
      </div>
      {bill && <BillModal api={api} stayId={bill} onClose={() => { setBill(null); load(); }} onChanged={() => { load(); onChanged?.(); }} />}
    </>
  );
}
