// Stage 1.4: the bill, payments, GST invoice, check-out, and changing the check-out date.
import React, { useCallback, useContext, useEffect, useRef, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { BoardRoom, ChargeCategory, CreditNote, FolioInfo, InvoiceRow, InvoiceListRow, PaymentMode } from "../domain/types.ts";
import { todayIn } from "../domain/availability.ts";
import { readPricing } from "../domain/pricing.ts";
import type { Item } from "../domain/pricing.ts";
import { removeKeysAtCheckout } from "./PhoneKeys.tsx";
import { Empty, FeaturesCtx, HotelCtx, Modal, fmtDay, useAction, useIsOffline, useToast } from "./kit.tsx";
import { CheckOutSheet } from "./CheckOut.tsx";
import { Loading,  } from "./fx.tsx";

export const money = (n: number) => "₹" + n.toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const newRef = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const CATEGORIES: Array<Exclude<ChargeCategory, "room">> = ["food", "laundry", "minibar", "service", "other"];
const MODES: PaymentMode[] = ["cash", "upi", "card", "other"];
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

/** The hotel's name, address, phone and GSTIN, printed at the top of invoices and credit notes. */
function HotelHeader() {
  const h = useContext(HotelCtx);
  if (!h) return null;
  const place = [h.address, h.city].filter(Boolean).join(", ");
  return (
    <div style={{ marginBottom: 10, paddingBottom: 8, borderBottom: "1px solid var(--line, #B0C1DD)" }}>
      <div style={{ fontWeight: 700, fontSize: 16 }}>{h.name}</div>
      {place && <div className="sm">{place}</div>}
      {(h.phone || h.gstin) && <div className="sm">{[h.phone && "Phone " + h.phone, h.gstin && "GSTIN " + h.gstin].filter(Boolean).join(" · ")}</div>}
    </div>
  );
}

/** The printed tax invoice. Always dark text on white, whatever the screen theme. `details` are extra lines under "Billed to" (an event's name, date and hall, say);
 *  `received` lists money already taken against the bill. */
export function InvoiceView({ inv, details, received, balance }: { inv: InvoiceRow; details?: Array<[string, string]>; received?: Array<{ label: string; amount: number }>; balance?: number }) {
  const h = useContext(HotelCtx);
  const place = h ? [h.address, h.city].filter(Boolean).join(", ") : "";
  const th = (right: boolean): React.CSSProperties => ({ background: "transparent", textAlign: right ? "right" : "left", padding: "7px 6px", fontSize: 11, letterSpacing: ".06em", textTransform: "uppercase", borderTop: "1.5px solid #1A2B4C", borderBottom: "1.5px solid #1A2B4C" });
  const td = (right: boolean): React.CSSProperties => ({ textAlign: right ? "right" : "left", padding: "7px 6px", borderBottom: "1px solid var(--line, #B0C1DD)" });
  return (
    <div className="print-area inv" style={{ border: "1px solid var(--line, #B0C1DD)", borderRadius: 12, padding: 22, background: "#fff" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 16, paddingBottom: 12, borderBottom: "1px solid #1A2B4C" }}>
        <div style={{ fontWeight: 700, fontSize: 20 }}>{h?.name}</div>
        <div className="sm" style={{ textAlign: "right" }}>
          {place && <div>{place}</div>}
          {h?.phone && <div>Phone {h.phone}</div>}
          {h?.gstin && <div>GSTIN {h.gstin}</div>}
        </div>
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 16, margin: "18px 0" }}>
        <div>
          <div className="sm mute" style={{ textTransform: "uppercase", letterSpacing: ".06em" }}>Billed to</div>
          <div style={{ fontWeight: 600 }}>{inv.customer_name}</div>
          {inv.customer_gstin && <div className="sm">GSTIN {inv.customer_gstin}</div>}
          {details?.map(([k, v]) => <div key={k} className="sm"><span className="mute">{k}: </span>{v}</div>)}
        </div>
        <div style={{ textAlign: "right" }}>
          <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: ".04em", textTransform: "uppercase", whiteSpace: "nowrap" }}>{inv.provisional ? "Provisional bill" : "Tax invoice"}</div>
          <div className="sm">No. {inv.invoice_no}</div>
          <div className="sm">Date {when(inv.issued_at)}</div>
        </div>
      </div>
      {inv.provisional && <p className="sm" style={{ fontWeight: 600, margin: "4px 0" }}>This is not a GST tax invoice. The official GST invoice will be issued shortly and shared with you by the hotel.</p>}
      <table style={{ width: "100%", borderCollapse: "collapse", margin: "6px 0 12px" }}>
        <thead><tr><th style={th(false)}>Description</th><th style={th(true)}>Amount</th><th style={th(true)}>GST</th><th style={th(true)}>Tax</th><th style={th(true)}>Total</th></tr></thead>
        <tbody>{inv.lines.map((l, i) => (
          <tr key={i}>
            <td style={td(false)}>{l.description}</td><td style={td(true)}>{money(l.amount)}</td>
            <td style={td(true)}>{l.gst_rate}%</td><td style={td(true)}>{money(l.tax)}</td><td style={td(true)}>{money(l.amount + l.tax)}</td>
          </tr>))}</tbody>
      </table>
      <div style={{ marginLeft: "auto", width: 260 }}>
        {([["Taxable value", inv.taxable], ["CGST", inv.cgst], ["SGST", inv.sgst]] as Array<[string, number]>).map(([k, v]) => (
          <div key={k} style={{ display: "flex", justifyContent: "space-between", padding: "2px 0" }}><span>{k}</span><span>{money(v)}</span></div>))}
        <div style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", marginTop: 4, borderTop: "1.5px solid #1A2B4C", fontWeight: 700, fontSize: 17 }}><span>Total</span><span>{money(inv.total)}</span></div>
        {received?.map((r, i) => <div key={i} className="sm" style={{ display: "flex", justifyContent: "space-between", padding: "2px 0" }}><span>{r.label}</span><span>{money(r.amount)}</span></div>)}
        {balance !== undefined && <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 0", fontWeight: 600 }}><span>Balance due</span><span>{money(balance)}</span></div>}
      </div>
      <div className="sm mute" style={{ marginTop: 22, paddingTop: 8, borderTop: "1px solid var(--line, #B0C1DD)" }}>Thank you for choosing {h?.name ?? "us"}. This is a computer-generated invoice.</div>
    </div>
  );
}

export function CreditNoteView({ n }: { n: CreditNote }) {
  return (
    <div className="print-area" style={{ border: "1px solid #E8C9C9", borderRadius: 12, padding: 16, background: "#fff", marginTop: 10 }}>
      <HotelHeader />
      <h3 style={{ margin: 0 }}>Credit note {n.note_no}</h3>
      <p className="sm mute">Against tax invoice {n.invoice_no} · {when(n.issued_at)}</p>
      <p className="sm">Reason: {n.reason}</p>
      <table style={{ width: "100%", borderCollapse: "collapse", margin: "10px 0" }}>
        <thead><tr>{["Item", "Credited", "GST", "Tax"].map((h) => <th key={h} style={{ textAlign: h === "Item" ? "left" : "right", padding: 6 }}>{h}</th>)}</tr></thead>
        <tbody>{n.lines.map((l, i) => (
          <tr key={i} style={{ borderTop: "1px solid var(--line, #B0C1DD)" }}>
            <td style={{ padding: 6 }}>{l.description}</td><td style={{ padding: 6, textAlign: "right" }}>{money(l.amount)}</td>
            <td style={{ padding: 6, textAlign: "right" }}>{l.gst_rate}%</td><td style={{ padding: 6, textAlign: "right" }}>{money(l.tax)}</td>
          </tr>))}</tbody>
      </table>
      <div style={{ textAlign: "right" }}>
        <div>Taxable value {money(n.taxable)}</div><div>CGST {money(n.cgst)}</div><div>SGST {money(n.sgst)}</div>
        <div><b>Total credited {money(n.total)}</b></div>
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
  const [companyId, setCompanyId] = useState("");
  const [others, setOthers] = useState<BoardRoom[]>([]);
  const [moving, setMoving] = useState<string | null>(null); // charge being moved, or "all"
  const [target, setTarget] = useState("");
  const pickTarget = async (what: string) => {
    setMoving(what); setTarget("");
    try { setOthers((await api.listRoomBoard()).filter((r) => r.status === "in_house" && r.stay_id && r.stay_id !== stayId)); } catch { setOthers([]); }
  };
  const hotelInfo = useContext(HotelCtx);
  const feats = useContext(FeaturesCtx);
  const catalog = readPricing(hotelInfo?.pricing);
  const companies = catalog.companies ?? [];
  const items = catalog.items ?? [];
  const [newOut, setNewOut] = useState("");
  const [voiding, setVoiding] = useState<string | null>(null); const [voidWhy, setVoidWhy] = useState("");
  const [notes, setNotes] = useState<CreditNote[]>([]);
  const [cnOpen, setCnOpen] = useState(false);
  const [cnReason, setCnReason] = useState("");
  const [cnPick, setCnPick] = useState<Record<number, { on: boolean; amount: string }>>({});

  const load = useCallback(async () => {
    try {
      const x = await api.getFolio(stayId); setF(x); setNewOut((v) => v || x.check_out); setLoadError("");
      if (x.invoice && !x.invoice.provisional) { try { setNotes(await api.listCreditNotes(x.folio_id)); } catch { setNotes([]); } } else setNotes([]);
    } catch (e) { setLoadError((e as Error).message); }
  }, [api, stayId]);
  useEffect(() => { load(); }, [load]);

  if (loadError) return <Modal title="Bill" onClose={onClose}><div className="banner" role="alert">{loadError}</div></Modal>;
  if (!f) return <Modal title="Bill" onClose={onClose}><p className="mute">Loading…</p></Modal>;
  const open = f.status === "open";
  const creditedTotal = notes.reduce((a, n) => a + n.total, 0);
  const refundable = open ? Math.max(-f.balance, 0) : Math.max(Math.round((creditedTotal - f.balance) * 100) / 100, 0);
  const left = (i: number) => (f.invoice ? Math.round((f.invoice.lines[i].amount - notes.flatMap((n) => n.lines).filter((l) => l.line === i).reduce((a, l) => a + l.amount, 0)) * 100) / 100 : 0);
  const canCredit = !!f.invoice && !f.invoice.provisional && !offline && f.invoice.lines.some((_, i) => left(i) > 0);
  const startCredit = () => {
    const pick: Record<number, { on: boolean; amount: string }> = {};
    f.invoice!.lines.forEach((_, i) => { pick[i] = { on: false, amount: left(i) > 0 ? String(left(i)) : "" }; });
    setCnPick(pick); setCnReason(""); setCnOpen(true);
  };
  const issueCredit = async () => {
    const items = Object.entries(cnPick).filter(([, v]) => v.on).map(([i, v]) => ({ line: Number(i), amount: Number(v.amount) }));
    const no = await act(() => api.issueCreditNote({ folio_id: f.folio_id, reason: cnReason, items }));
    if (no) { setCnOpen(false); toast("Credit note " + no); }
  };
  const inHouse = f.stay_status === "in_house";
  const act = async <T,>(fn: () => Promise<T>) => { const r = await run(fn); await load(); onChanged?.(); return r; };

  const addCharge = async () => {
    const ok = await act(async () => { await api.addCharge({ folio_id: f.folio_id, category: cat, description: desc, amount: Number(amt), gst_rate: rate === "" ? undefined : Number(rate), client_ref: chargeRef.current }); return true; });
    if (ok) { setDesc(""); setAmt(""); setRate(""); chargeRef.current = newRef(); }
  };
  const quickAdd = async (it: Item) => {
    await act(async () => { await api.addCharge({ folio_id: f.folio_id, category: it.category, description: it.name, amount: it.price, gst_rate: it.gst, client_ref: newRef() }); return true; });
    toast(`${it.name} added`);
  };
  const doMove = async () => {
    if (!target || !moving) return;
    const room = others.find((r) => r.stay_id === target)?.number;
    const ok = await act(async () => { if (moving === "all") await api.setPayTo(stayId, target); else await api.moveCharge(moving, target); return true; });
    if (ok) { setMoving(null); toast(moving === "all" ? `The whole bill now goes to room ${room}` : `Charge now billed to room ${room}`); }
  };
  const bringBack = async (chargeId: string) => { if (await act(async () => { await api.moveCharge(chargeId, null); return true; })) toast("Charge is back on its own bill"); };
  const takeBack = async () => { if (await act(async () => { await api.setPayTo(stayId, null); return true; })) toast("This room's bill is its own again"); };
  const closeEmpty = async () => { if (await act(async () => { await api.closeMovedBill(stayId); return true; })) setNote("This bill is closed because everything on it is paid on room " + (f.charges.find((c) => c.billed_to_room)?.billed_to_room ?? "") + "'s bill. The guest can be checked out."); };
  const doVoid = async () => {
    const ok = await act(async () => { await api.voidCharge(voiding!, voidWhy); return true; });
    if (ok) { setVoiding(null); setVoidWhy(""); }
  };
  const pay = async (kind: "payment" | "refund" = "payment") => {
    const amount = Number(payAmt || (kind === "refund" ? refundable : f.balance));
    const ok = await act(async () => { await api.recordPayment({ folio_id: f.folio_id, kind, mode, amount, reference: payRef || undefined, client_ref: payKey.current }); return true; });
    if (ok) { setPayAmt(""); setPayRef(""); payKey.current = newRef(); toast(kind === "refund" ? "Refund recorded" : "Payment recorded"); }
  };
  const invoice = async () => {
    const no = await act(() => api.issueInvoice(f.folio_id, { series: "A", customerGstin: gstin || undefined, customerName: companies.find((c) => c.id === companyId)?.name }));
    if (no) toast(offline ? `Provisional bill ${no}. The GST invoice is issued when the internet is back.` : "Invoice " + no);
  };
  const checkOut = async () => {
    const early = Date.parse(f.expected_out_at) > Date.now();
    const ok = await act(async () => { await api.checkOut(stayId); return true; });
    if (ok) {
      toast(`${f.guest_name} checked out`);
      const phoneNote = await removeKeysAtCheckout(api, !!feats?.features.includes("phone_keys"), stayId);
      setNote("Room " + f.room_number + " is marked for cleaning. The guest's keys are marked ended in our records." + phoneNote +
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
          {f.charges.map((c) => {
            const away = !!c.billed_to_room && !c.voided;
            return (
            <tr key={c.id} style={{ borderTop: "1px solid var(--line, #B0C1DD)", opacity: c.voided || away ? .55 : 1 }}>
              <td style={{ padding: 6, textDecoration: c.voided ? "line-through" : undefined }}>
                {c.from_room ? `Room ${c.from_room}: ` : ""}{c.description}
                {c.voided && <div className="sm mute">Voided: {c.void_reason}</div>}
                {away && <div className="sm mute">Billed to room {c.billed_to_room}'s bill</div>}
              </td>
              <td style={{ padding: 6, textAlign: "right" }}>{money(c.amount)}</td>
              <td style={{ padding: 6, textAlign: "right" }}>{c.gst_rate}%</td>
              <td style={{ padding: 6, textAlign: "right" }}>{away ? "—" : money(c.amount + c.tax)}</td>
              <td style={{ padding: 6, textAlign: "right", whiteSpace: "nowrap" }}>
                {open && !c.voided && (c.from_room || away) && !offline && <button className="btn sec sm" onClick={() => bringBack(c.id)}>{c.from_room ? "Send back" : "Bring back"}</button>}
                {open && !c.voided && !c.from_room && !away && !offline && <button className="btn sec sm" onClick={() => pickTarget(c.id)}>Move</button>}{" "}
                {open && !c.voided && !c.from_room && c.category !== "room" && <button className="btn red sm" onClick={() => setVoiding(c.id)}>Void</button>}
              </td>
            </tr>); })}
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

      {moving && moving !== "all" && (
        <div className="note" style={{ marginBottom: 12 }}>
          <label className="f" htmlFor="mvto">Bill this charge to which room?</label>
          <div style={{ display: "flex", gap: 8 }}>
            <select id="mvto" value={target} onChange={(e) => setTarget(e.target.value)}><option value="">Choose a room</option>{others.map((r) => <option key={r.room_id} value={r.stay_id!}>Room {r.number} · {r.guest_name}</option>)}</select>
            <button className="btn sm" disabled={busy || !target} onClick={doMove}>Move</button>
            <button className="btn sec sm" onClick={() => setMoving(null)}>Cancel</button>
          </div>
        </div>)}
      {open && items.length > 0 && (
        <div style={{ marginBottom: 12 }}>
          <span className="f">Tap to add</span>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 4 }}>
            {items.map((it) => <button key={it.id} className="btn sm sec" disabled={busy} onClick={() => quickAdd(it)}>{it.name} · {money(it.price)}</button>)}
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

      {open && !offline && (
        <div className="note" style={{ marginBottom: 12 }}>
          {f.pay_to ? (
            <>This room's whole bill goes to <b>room {f.pay_to.room}</b>. Take the payment and issue the invoice there. <button className="btn sec sm" disabled={busy} onClick={takeBack}>Take it back</button></>
          ) : moving === "all" ? (
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <label className="f" htmlFor="mvall" style={{ margin: 0 }}>Send this room's whole bill to</label>
              <select id="mvall" value={target} onChange={(e) => setTarget(e.target.value)}><option value="">Choose a room</option>{others.map((r) => <option key={r.room_id} value={r.stay_id!}>Room {r.number} · {r.guest_name}</option>)}</select>
              <button className="btn sm" disabled={busy || !target} onClick={doMove}>Send</button>
              <button className="btn sec sm" onClick={() => setMoving(null)}>Cancel</button>
            </div>
          ) : (
            <>Group or company paying for several rooms? <button className="btn sec sm" onClick={() => pickTarget("all")}>Send this whole bill to another room</button></>
          )}
          {f.total === 0 && f.charges.some((c) => c.billed_to_room && !c.voided) && <div style={{ marginTop: 8 }}>Everything here is on another bill. <button className="btn sm" disabled={busy || f.paid !== 0} onClick={closeEmpty}>Close this bill</button>{f.paid !== 0 && <span className="sm mute"> Payments were taken on this bill; refund them or take payment on the main bill first.</span>}</div>}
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

      {(open || f.balance < 0 || refundable > 0) && (
        <div className="row" style={{ alignItems: "flex-end", marginBottom: 14, flexWrap: "wrap" }}>
          <div className="field"><label className="f" htmlFor="pmode">{open ? "Take payment" : "Refund"}</label>
            <select id="pmode" value={mode} onChange={(e) => setMode(e.target.value as any)}>{MODES.map((m) => <option key={m} value={m}>{m === "upi" ? "UPI" : cap(m)}</option>)}</select></div>
          <div className="field"><label className="f" htmlFor="pamt">Amount ₹</label><input id="pamt" type="number" min={0} placeholder={String(refundable > 0 && !open ? refundable : Math.abs(f.balance))} value={payAmt} onChange={(e) => setPayAmt(e.target.value)} /></div>
          <div className="field"><label className="f" htmlFor="pref">Reference (optional)</label><input id="pref" value={payRef} onChange={(e) => setPayRef(e.target.value)} /></div>
          <div className="field" style={{ display: "flex", gap: 6 }}>
            {open && <button className="btn" disabled={busy || (!payAmt && f.balance <= 0)} onClick={() => pay("payment")}>Record</button>}
            {refundable > 0 && <button className="btn sec" disabled={busy} onClick={() => pay("refund")}>Refund</button>}
          </div>
        </div>)}

      {open && (
        <div className="row" style={{ alignItems: "flex-end", marginBottom: 14, flexWrap: "wrap" }}>
          {companies.length > 0 && <div className="field"><label className="f" htmlFor="company">Bill to a company</label>
            <select id="company" value={companyId} onChange={(e) => { setCompanyId(e.target.value); const c = companies.find((x) => x.id === e.target.value); if (c) setGstin(c.gstin); }}>
              <option value="">The guest</option>{companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>}
          <div className="field"><label className="f" htmlFor="gstin">{companyId ? "Company's GSTIN" : "Guest's GSTIN (optional)"}</label><input id="gstin" maxLength={15} value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} /></div>
          <div className="field"><button className="btn green" disabled={busy || f.balance > 0 || f.taxable === 0} onClick={invoice}>{offline ? "Print provisional bill" : "Issue GST invoice"}</button></div>
        </div>)}
      {open && f.balance > 0 && <p className="sm mute">Take the full balance before the invoice.</p>}
      {open && offline && <p className="sm" style={{ color: "var(--amberText)", fontWeight: 600 }}>No internet: this prints a provisional bill, not a GST invoice. The official invoice is numbered by the server when the internet is back. The GSTIN above is kept for it.</p>}

      {open && inHouse && (
        <div className="row" style={{ alignItems: "flex-end", marginTop: 10, flexWrap: "wrap" }}>
          <div className="field"><label className="f" htmlFor="newout">Check-out date</label><input id="newout" type="date" min={todayIn()} value={newOut} onChange={(e) => setNewOut(e.target.value)} /></div>
          <div className="field"><button className="btn sec" disabled={busy || !newOut || newOut === f.check_out} onClick={saveOut}>Change date</button></div>
        </div>)}

      {f.invoice && <div style={{ margin: "12px 0" }}><InvoiceView inv={f.invoice} />
        {notes.map((n) => <CreditNoteView key={n.id} n={n} />)}
        {notes.length > 0 && <p className="sm mute">A credit note does not return money by itself. Use the Refund box above to pay the guest back, up to {money(refundable)}.</p>}
        {canCredit && !cnOpen && <div style={{ marginTop: 10 }}><button className="btn sec sm" disabled={busy} onClick={startCredit}>Issue a credit note</button></div>}
        {cnOpen && f.invoice && (
          <div className="note" style={{ marginTop: 10 }}>
            <b>Credit note against {f.invoice.invoice_no}</b>
            <p className="sm mute" style={{ margin: "4px 0 8px" }}>Tick the lines to credit and change the amount (before GST) if it is only part. A credit note cannot be edited or deleted afterwards. Only the owner or a manager can issue one.</p>
            {f.invoice.lines.map((l, i) => left(i) > 0 && (
              <div key={i} style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 6 }}>
                <input type="checkbox" id={`cn-${i}`} checked={!!cnPick[i]?.on} onChange={(e) => setCnPick({ ...cnPick, [i]: { ...cnPick[i], on: e.target.checked } })} />
                <label htmlFor={`cn-${i}`} style={{ flex: 1 }}>{l.description} <span className="sm mute">(up to {money(left(i))}, GST {l.gst_rate}%)</span></label>
                <input aria-label={`Amount to credit for ${l.description}`} type="number" min={0} max={left(i)} style={{ width: 110 }} value={cnPick[i]?.amount ?? ""} onChange={(e) => setCnPick({ ...cnPick, [i]: { ...cnPick[i], amount: e.target.value } })} />
              </div>))}
            <label className="f" htmlFor="cn-why">Why is this credit note being issued?</label>
            <input id="cn-why" value={cnReason} onChange={(e) => setCnReason(e.target.value)} />
            <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
              <button className="btn red sm" disabled={busy || !cnReason.trim() || !Object.values(cnPick).some((v) => v.on && Number(v.amount) > 0)} onClick={issueCredit}>Issue credit note</button>
              <button className="btn sec sm" onClick={() => setCnOpen(false)}>Cancel</button>
            </div>
          </div>)}
      </div>}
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
  const [out, setOut] = useState<string | null>(null);
  const [bill, setBill] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setRooms((await api.listRoomBoard()).filter((r) => r.status === "in_house")); setLoadError(""); } catch (e) { setLoadError((e as Error).message); }
  }, [api]);
  useEffect(() => { load(); }, [load]);
  if (loadError) return <div className="banner" role="alert">{loadError} <button className="btn sm sec" onClick={load}>Try again</button></div>;
  if (!rooms) return <Loading />;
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
              <div style={{ display: "flex", gap: 8 }}><button className="btn sm sec" onClick={() => setBill(r.stay_id!)}>Open bill</button><button className="btn sm" onClick={() => setOut(r.stay_id!)}>Check out</button></div>
            </div>);
        })}
      </div>
      {bill && <BillModal api={api} stayId={bill} onClose={() => { setBill(null); load(); }} onChanged={() => { load(); onChanged?.(); }} />}
      {out && <CheckOutSheet api={api} stayId={out} onClose={() => { setOut(null); load(); }} onDone={() => { load(); onChanged?.(); }} />}
    </>
  );
}

// Stage 1.12: find an issued GST invoice (also after the guest has left) to see its bill or issue a credit note.
export function InvoicesPage({ api, onChanged }: { api: DataApi; onChanged?: () => void }) {
  const [rows, setRows] = useState<InvoiceListRow[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [q, setQ] = useState("");
  const [bill, setBill] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setRows(await api.listInvoices(200)); setLoadError(""); } catch (e) { setLoadError((e as Error).message); }
  }, [api]);
  useEffect(() => { load(); }, [load]);
  if (loadError) return <div className="banner" role="alert">{loadError} <button className="btn sm sec" onClick={load}>Try again</button></div>;
  if (!rows) return <Loading />;
  const shown = rows.filter((r) => !q.trim() || (r.invoice_no + " " + r.customer_name + " " + r.room).toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <>
      <div className="top"><div><h1>Invoices and credit notes</h1><p className="mute">Find a GST invoice to look at it, print it, or issue a credit note against it. Only the owner or a manager can issue a credit note.</p></div></div>
      <input aria-label="Search invoices" placeholder="Search by invoice number, guest or room" style={{ maxWidth: 380, marginBottom: 12 }} value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="card">
        {shown.length === 0 && (rows.length === 0 ? <Empty title="No GST invoice yet" hint="An invoice is made when a guest checks out. It shows here." /> : <Empty title="Nothing matches" hint="Try the invoice number, the guest name or the room." />)}
        {shown.map((r) => (
          <div className="arr" key={r.folio_id}>
            <div><b>{r.invoice_no}</b> · {r.customer_name}{r.room ? ` · room ${r.room}` : ""}
              <div className="sm mute">{when(r.issued_at)} · {money(r.total)}{r.credited > 0 ? ` · credited ${money(r.credited)}` : ""}</div></div>
            <button className="btn sm sec" disabled={!r.stay_id} onClick={() => setBill(r.stay_id)}>Open</button>
          </div>))}
      </div>
      {bill && <BillModal api={api} stayId={bill} onClose={() => { setBill(null); load(); }} onChanged={() => { load(); onChanged?.(); }} />}
    </>
  );
}
