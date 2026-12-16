// One-sheet check-out, steps in order: last charges, payment, GST invoice, keys and check out.
// Each step is ticked off when done and the next one opens. Voids, moving charges, credit notes and date changes
// stay in the full bill (link at the top).
// Wording rule (docs/lock-sdk-notes.md): never say a key is cancelled "instantly" or "at the lock".
import React, { useCallback, useContext, useEffect, useRef, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { ChargeCategory, FolioInfo, PaymentMode } from "../domain/types.ts";
import { readPricing, type Item } from "../domain/pricing.ts";
import { FeaturesCtx, HotelCtx, fmtDay, useIsOffline, useToast } from "./kit.tsx";
import { BillModal, money } from "./Billing.tsx";
import { Sheet } from "./CheckIn.tsx";
import { removeKeysAtCheckout } from "./PhoneKeys.tsx";

const newRef = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const MODES: { value: PaymentMode; label: string }[] = [{ value: "cash", label: "Cash" }, { value: "upi", label: "UPI" }, { value: "card", label: "Card" }, { value: "other", label: "Other" }];
const CATS: Array<Exclude<ChargeCategory, "room">> = ["food", "minibar", "laundry", "service", "other"];
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

function Step({ n, title, done, open, summary, onEdit, children }: {
  n: number; title: string; done: boolean; open: boolean; summary?: React.ReactNode; onEdit?: () => void; children?: React.ReactNode;
}) {
  return (
    <section className={"costep" + (open ? " open" : "") + (done ? " done" : "")}>
      <div className="cohead">
        <span className="conum" aria-hidden="true">{done ? "✓" : n}</span>
        <b>{title}</b>
        {!open && summary && <span className="sm mute"> · {summary}</span>}
        {done && !open && onEdit && <button className="linkbtn sm" onClick={onEdit}>Change</button>}
        <span className="sr-only">{done ? "done" : open ? "now" : "waiting"}</span>
      </div>
      {open && <div className="cobody">{children}</div>}
    </section>
  );
}

export function CheckOutSheet({ api, stayId, onClose, onDone }: { api: DataApi; stayId: string; onClose: () => void; onDone?: () => void }) {
  const toast = useToast();
  const offline = useIsOffline();
  const hotel = useContext(HotelCtx);
  const feats = useContext(FeaturesCtx);
  const catalog = readPricing(hotel?.pricing);
  const items: Item[] = catalog.items ?? [];
  const companies = catalog.companies ?? [];

  const [f, setF] = useState<FolioInfo | null>(null);
  const [cards, setCards] = useState<number | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [full, setFull] = useState(false);
  const [chargesDone, setChargesDone] = useState(false);
  const [editCharges, setEditCharges] = useState(false);
  const [added, setAdded] = useState<string[]>([]);
  const [finished, setFinished] = useState("");

  const load = useCallback(async () => {
    try {
      setF(await api.getFolio(stayId)); setLoadErr("");
      api.getStay(stayId).then((s) => setCards(s.cards.filter((c) => c.status === "active").length)).catch(() => setCards(null));
    } catch (e) { setLoadErr((e as Error).message); }
  }, [api, stayId]);
  // Safety net: if an advance did not move onto the bill at check-in (offline check-in, a hiccup), do it now.
  useEffect(() => { api.applyAdvances(stayId).then((n) => { if (n > 0) load(); }).catch(() => load()); }, [api, stayId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);

  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true); setErr("");
    try { await fn(); if (ok) toast(ok); await load(); onDone?.(); return true; }
    catch (e) { setErr((e as Error).message); return false; }
    finally { setBusy(false); }
  };

  // Step 1: charges
  const [cat, setCat] = useState<Exclude<ChargeCategory, "room">>("food");
  const [desc, setDesc] = useState(""); const [amt, setAmt] = useState("");
  const chargeRef = useRef(newRef());
  // Step 2: payment
  const [mode, setMode] = useState<PaymentMode>("cash");
  const [payAmt, setPayAmt] = useState(""); const [payRef, setPayRef] = useState("");
  const payKey = useRef(newRef());
  // Step 3: invoice
  const [gstin, setGstin] = useState(""); const [companyId, setCompanyId] = useState("");
  const [keysBack, setKeysBack] = useState(false);
  useEffect(() => setErr(""), [desc, amt, payAmt, gstin]);

  if (full) return <BillModal api={api} stayId={stayId} onClose={() => { setFull(false); load(); onDone?.(); }} onChanged={onDone} />;
  if (loadErr) return <Sheet title="Check out" onClose={onClose}><div className="banner" role="alert">{loadErr}</div></Sheet>;
  if (!f) return <Sheet title="Check out" onClose={onClose}><p className="mute">Loading…</p></Sheet>;

  const inHouse = f.stay_status === "in_house";
  const closed = f.status === "closed";
  const head = (
    <>
      <p className="sm mute" style={{ margin: "10px 0" }}>{f.guest_name} · {fmtDay(f.check_in)} to {fmtDay(f.check_out)} · <button className="linkbtn sm" onClick={() => setFull(true)}>Open full bill</button></p>
      <div className="cototal"><span>Total {money(f.total)} · Paid {money(f.paid)}</span><b>{f.balance < 0 ? "To refund " + money(-f.balance) : "Balance " + money(f.balance)}</b></div>
    </>
  );

  if (finished) {
    return (
      <Sheet title={`${f.guest_name} checked out`} onClose={onClose} foot={<button className="btn" onClick={onClose}>Done</button>}>
        {head}
        <p className="note" role="status" style={{ marginTop: 12 }}>{finished}</p>
      </Sheet>
    );
  }

  // A room whose whole bill is paid on another room: nothing to take here, only keys and check-out.
  const redirected = !!f.pay_to && !closed;

  const paid = f.balance <= 0;
  const step1 = closed || (chargesDone && !editCharges);
  const step2 = closed || (step1 && paid);
  const step3 = closed;
  const now = redirected ? 4 : !step1 ? 1 : !step2 ? 2 : !step3 ? 3 : 4;

  const addCharge = () => {
    if (!desc.trim() || !(Number(amt) > 0)) { setErr("Enter what it is and the amount."); return; }
    act(async () => {
      await api.addCharge({ folio_id: f.folio_id, category: cat, description: desc.trim(), amount: Number(amt), client_ref: chargeRef.current });
      setAdded((a) => [...a, `${desc.trim()} ${money(Number(amt))}`]); setDesc(""); setAmt(""); chargeRef.current = newRef();
    });
  };
  const quick = (it: Item) => act(async () => {
    await api.addCharge({ folio_id: f.folio_id, category: it.category, description: it.name, amount: it.price, gst_rate: it.gst, client_ref: newRef() });
    setAdded((a) => [...a, `${it.name} ${money(it.price)}`]);
  }, `${it.name} added`);
  const pay = (kind: "payment" | "refund") => {
    const amount = Number(payAmt || Math.abs(f.balance));
    if (!(amount > 0)) { setErr("Enter the amount."); return; }
    act(async () => {
      await api.recordPayment({ folio_id: f.folio_id, kind, mode, amount, reference: payRef || undefined, client_ref: payKey.current });
      setPayAmt(""); setPayRef(""); payKey.current = newRef();
    }, kind === "refund" ? "Refund recorded" : "Payment recorded");
  };
  const invoice = () => act(async () => {
    const no = await api.issueInvoice(f.folio_id, { series: "A", customerGstin: gstin.trim() || undefined, customerName: companies.find((c) => c.id === companyId)?.name });
    toast(offline ? `Provisional bill ${no}. The GST invoice is issued when the internet is back.` : "Invoice " + no);
  });
  const checkOut = async () => {
    const early = Date.parse(f.expected_out_at) > Date.now();
    const ok = await act(() => api.checkOut(stayId), `${f.guest_name} checked out`);
    const phoneNote = ok ? await removeKeysAtCheckout(api, !!feats?.features.includes("phone_keys"), stayId) : "";
    if (ok) setFinished(`Room ${f.room_number} is marked for cleaning. The guest's keys are marked ended in our records.` + phoneNote +
      (early ? ` The lock itself still accepts them until ${when(f.expected_out_at)}, or until the next guest's new key is used on this door.` : "") +
      (offline ? " No internet: this is saved on this PC and sent to the server when the internet is back." : ""));
  };

  return (
    <Sheet title={`Check out room ${f.room_number}`} onClose={onClose}
      foot={err ? <div className="err" role="alert" style={{ margin: 0 }}>{err}</div> : undefined}>
      {head}
      {!inHouse && <p className="note" style={{ marginTop: 12 }}>This guest is already checked out.</p>}
      {redirected && f.pay_to && <p className="note" role="status" style={{ marginTop: 12 }}>Nothing to pay here. <b>Room {f.pay_to.room}</b> pays for this room, so its bill is settled there. You only need to collect the keys and check the guest out.</p>}

      {!redirected && <>
      <Step n={1} title="Last charges" done={step1} open={now === 1}
        summary={added.length ? added.join(", ") + " added" : "nothing added"} onEdit={closed ? undefined : () => setEditCharges(true)}>
        {items.length > 0 && (
          <div className="rchips" style={{ marginBottom: 10 }}>
            {items.map((it) => <button key={it.id} type="button" className="tchip" disabled={busy} onClick={() => quick(it)}>{it.name} {money(it.price)}</button>)}
          </div>
        )}
        <div className="row">
          <div className="field" style={{ flex: "0 0 120px" }}><label className="f" htmlFor="co-cat">Type</label>
            <select id="co-cat" value={cat} onChange={(e) => setCat(e.target.value as typeof cat)}>{CATS.map((c) => <option key={c} value={c}>{cap(c)}</option>)}</select></div>
          <div className="field"><label className="f" htmlFor="co-desc">What</label><input id="co-desc" value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Dinner, room 101" /></div>
          <div className="field" style={{ flex: "0 0 110px" }}><label className="f" htmlFor="co-amt">Amount ₹</label><input id="co-amt" type="number" min={0} value={amt} onChange={(e) => setAmt(e.target.value)} /></div>
        </div>
        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
          <button className="btn sec" disabled={busy || !desc.trim()} onClick={addCharge}>Add charge</button>
          <button className="btn" disabled={busy} onClick={() => { setChargesDone(true); setEditCharges(false); }}>{added.length ? "Done with charges" : "No more charges"}</button>
        </div>
      </Step>

      <Step n={2} title={f.balance < 0 ? "Refund" : "Payment"} done={step2} open={now === 2}
        summary={f.paid > 0 ? `${money(f.paid)} paid` : undefined}>
        <div className="row">
          <div className="field"><label className="f" htmlFor="co-pay">Amount ₹</label><input id="co-pay" type="number" min={0} placeholder={String(Math.abs(f.balance))} value={payAmt} onChange={(e) => setPayAmt(e.target.value)} /></div>
          <div className="field"><label className="f" htmlFor="co-ref">Reference (optional)</label><input id="co-ref" value={payRef} onChange={(e) => setPayRef(e.target.value)} placeholder="UPI or card slip number" /></div>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <div className="rchips" role="group" aria-label="Paid by">
            {MODES.map((m) => <button key={m.value} type="button" className={"tchip" + (mode === m.value ? " on" : "")} aria-pressed={mode === m.value} onClick={() => setMode(m.value)}>{m.label}</button>)}
          </div>
          <span style={{ marginLeft: "auto" }} />
          {f.balance < 0
            ? <button className="btn" disabled={busy} onClick={() => pay("refund")}>Refund {money(Number(payAmt || -f.balance))}</button>
            : <button className="btn" disabled={busy} onClick={() => pay("payment")}>Take {money(Number(payAmt || f.balance))}</button>}
        </div>
        {payAmt && Number(payAmt) > 0 && Number(payAmt) < Math.abs(f.balance) && <p className="sm mute" style={{ marginTop: 8 }}>Part payment: {money(Math.abs(f.balance) - Number(payAmt))} stays as the balance. Take it in a second payment, in another mode if needed.</p>}
      </Step>

      <Step n={3} title="GST invoice" done={step3} open={now === 3} summary={f.invoice ? f.invoice.invoice_no + (f.invoice.provisional ? " (provisional)" : "") : "GSTIN optional"}>
        <div className="row">
          {companies.length > 0 && <div className="field"><label className="f" htmlFor="co-co">Company</label>
            <select id="co-co" value={companyId} onChange={(e) => { setCompanyId(e.target.value); const c = companies.find((x) => x.id === e.target.value); if (c?.gstin) setGstin(c.gstin); }}>
              <option value="">Guest pays</option>{companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>}
          <div className="field"><label className="f" htmlFor="co-gst">Customer GSTIN (optional)</label><input id="co-gst" value={gstin} maxLength={15} onChange={(e) => setGstin(e.target.value.toUpperCase())} placeholder="15 letters and digits" /></div>
        </div>
        {offline && <p className="sm" style={{ color: "var(--amberText)", fontWeight: 600 }}>No internet: this prints a provisional bill. The GST invoice is numbered when the internet is back.</p>}
        {f.taxable === 0 && <p className="sm mute">There is nothing on this bill to invoice. Open the full bill to close it.</p>}
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <button className="btn green" disabled={busy || f.taxable === 0} onClick={invoice}>{offline ? "Make provisional bill" : "Issue GST invoice"}</button>
        </div>
      </Step>

      </>}

      <Step n={4} title="Keys and check out" done={false} open={now === 4 && inHouse} summary={cards === null ? undefined : cards === 0 ? "no key cards made" : `collect ${cards} card${cards === 1 ? "" : "s"}`}>
        {f.invoice && <p className="sm" style={{ marginBottom: 10 }}>Invoice {f.invoice.invoice_no} is ready. <button className="linkbtn sm" onClick={() => setFull(true)}>View or print it</button></p>}
        {cards === 0 ? <p className="sm mute" style={{ marginBottom: 12 }}>No key cards were made for this stay, so there are none to collect.</p> : <>
        <label className="sm shtick" style={{ marginTop: 0 }}>
          <input type="checkbox" checked={keysBack} onChange={(e) => setKeysBack(e.target.checked)} />
          {cards ? `I have collected the guest's ${cards} key card${cards === 1 ? "" : "s"}.` : "I have collected the guest's key cards."}
        </label>
        <p className="sm mute" style={{ margin: "8px 0 12px" }}>A card that is not returned keeps opening the door until its end time, or until the next guest's new key is used on this door.</p></>}
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <button className="btn" disabled={busy} onClick={checkOut}>{keysBack || cards === 0 ? "Check out" : "Check out without the cards"}</button>
        </div>
      </Step>
    </Sheet>
  );
}
