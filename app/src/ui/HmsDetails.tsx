import React, { useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { Hotel, RoomType } from "../domain/types.ts";
import { HMS_STEPS, checkInvoice, checkRates, checkTax, missingHmsSteps, taxPayload, type HmsStep, type InvoiceForm, type TaxForm } from "../domain/hmsdetails.ts";
import { Modal, useAction } from "./kit.tsx";

const skipKey = (hotelId: string) => `ofortt.hms.skip.${hotelId}`;
const wasSkipped = (id: string) => { try { return sessionStorage.getItem(skipKey(id)) === "1"; } catch { return false; } };

/** When a hotel moves from the lock software to the full HMS, the owner fills in the rest here, one short pop-up at a time. */
export function HmsDetailsPrompt({ api, hotel, onChanged }: { api: DataApi; hotel: Hotel; onChanged: () => void }) {
  const [skipped, setSkipped] = useState(() => wasSkipped(hotel.id));
  const missing = missingHmsSteps(hotel.hms_steps);
  if (skipped || missing.length === 0) return null;
  const step = missing[0];
  const later = () => { try { sessionStorage.setItem(skipKey(hotel.id), "1"); } catch { /* storage blocked: asked again next time */ } setSkipped(true); };
  const n = HMS_STEPS.indexOf(step) + 1;
  const title = step === "rates" ? "Room prices" : step === "tax" ? "GST rates" : "Invoice details";
  return (
    <Modal title={`${title}. Step ${n} of ${HMS_STEPS.length}`} onClose={later}>
      <p className="sm mute" style={{ marginTop: 0 }}>Your hotel now has the full OFORTT HMS. A few details are needed before billing. It takes about a minute.</p>
      {step === "rates" && <RatesStep api={api} onSaved={onChanged} onLater={later} />}
      {step === "tax" && <TaxStep api={api} hotel={hotel} onSaved={onChanged} onLater={later} />}
      {step === "invoice" && <InvoiceStep api={api} hotel={hotel} onSaved={onChanged} onLater={later} />}
    </Modal>
  );
}

function Foot({ busy, error, onLater, onSave, last }: { busy: boolean; error: string; onLater: () => void; onSave: () => void; last: boolean }) {
  return (
    <>
      {error && <div className="banner" role="alert">{error}</div>}
      <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 12 }}>
        <button className="btn sec" disabled={busy} onClick={onLater}>Later</button>
        <button className="btn" disabled={busy} onClick={onSave}>{busy ? "Saving…" : last ? "Save and finish" : "Save and continue"}</button>
      </div>
    </>
  );
}

function RatesStep({ api, onSaved, onLater }: { api: DataApi; onSaved: () => void; onLater: () => void }) {
  const [types, setTypes] = useState<RoomType[] | null>(null);
  const [rates, setRates] = useState<Record<string, string>>({});
  const { busy, error, setError, run } = useAction();
  useEffect(() => { api.listRoomTypes().then((t) => { setTypes(t); setRates(Object.fromEntries(t.map((x) => [x.id, String(x.base_rate)]))); }); }, [api]);
  if (!types) return <p className="mute">Loading…</p>;
  const save = async () => {
    const m = checkRates(types.map((t) => ({ name: t.name, rate: rates[t.id] ?? "" })));
    if (m) return setError(m);
    await run(async () => { await api.saveHmsStep("rates", { types: types.map((t) => ({ id: t.id, rate: Number(rates[t.id]) })) }); onSaved(); });
  };
  return (
    <>
      <p>What do you charge per night for each room type? This is before GST. The booking form fills it in for you.</p>
      {types.map((t) => (
        <div className="field" key={t.id}><label className="f" htmlFor={"hd-r-" + t.id}>{t.name} (₹ per night)</label>
          <input id={"hd-r-" + t.id} inputMode="numeric" value={rates[t.id] ?? ""} onChange={(e) => setRates({ ...rates, [t.id]: e.target.value.replace(/[^\d.]/g, "") })} /></div>
      ))}
      <p className="sm mute">The prices shown were put in when your rooms were set up. Please check each one.</p>
      <Foot busy={busy} error={error} onLater={onLater} onSave={save} last={false} />
    </>
  );
}

function TaxStep({ api, hotel, onSaved, onLater }: { api: DataApi; hotel: Hotel; onSaved: () => void; onLater: () => void }) {
  const t0 = hotel.tax ?? { thr: 7500, low: 5, high: 18, other: 18 };
  const [t, setT] = useState<TaxForm>({ thr: String(t0.thr), low: String(t0.low), high: String(t0.high), other: String(t0.other) });
  const { busy, error, setError, run } = useAction();
  const up = (k: keyof TaxForm) => (e: React.ChangeEvent<HTMLInputElement>) => setT({ ...t, [k]: e.target.value.replace(/[^\d.]/g, "") });
  const save = async () => {
    const m = checkTax(t); if (m) return setError(m);
    await run(async () => { await api.saveHmsStep("tax", taxPayload(t)); onSaved(); });
  };
  return (
    <>
      <p>GST on a room depends on the price charged for that room for one night, before GST. The whole room price is taxed at one rate.</p>
      <div className="row">
        <div className="field"><label className="f" htmlFor="hd-thr">Rooms up to this price (₹)</label><input id="hd-thr" inputMode="numeric" value={t.thr} onChange={up("thr")} /></div>
        <div className="field"><label className="f" htmlFor="hd-low">are charged GST of (%)</label><input id="hd-low" inputMode="decimal" value={t.low} onChange={up("low")} /></div>
      </div>
      <div className="row">
        <div className="field"><label className="f" htmlFor="hd-high">Rooms above that price are charged GST of (%)</label><input id="hd-high" inputMode="decimal" value={t.high} onChange={up("high")} /></div>
        <div className="field"><label className="f" htmlFor="hd-oth">Food and other services (%)</label><input id="hd-oth" inputMode="decimal" value={t.other} onChange={up("other")} /></div>
      </div>
      <p className="note">The usual rates since 22 September 2025: 5% up to ₹7,500 a night and 18% above it. Please confirm them with your accountant.</p>
      <Foot busy={busy} error={error} onLater={onLater} onSave={save} last={false} />
    </>
  );
}

function InvoiceStep({ api, hotel, onSaved, onLater }: { api: DataApi; hotel: Hotel; onSaved: () => void; onLater: () => void }) {
  const [f, setF] = useState<InvoiceForm>({ gstin: hotel.gstin ?? "", address: hotel.address ?? "", city: hotel.city ?? "", phone: hotel.phone ?? "", invoice_prefix: hotel.invoice_prefix ?? "INV" });
  const { busy, error, setError, run } = useAction();
  const up = (k: keyof InvoiceForm) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: k === "gstin" ? e.target.value.toUpperCase() : e.target.value });
  const save = async () => {
    const m = checkInvoice(f); if (m) return setError(m);
    await run(async () => { await api.saveHmsStep("invoice", { ...f, invoice_prefix: f.invoice_prefix.trim() || "INV" }); onSaved(); });
  };
  return (
    <>
      <p>These appear on every bill and GST invoice.</p>
      <div className="field"><label className="f" htmlFor="hd-gst">GSTIN</label><input id="hd-gst" maxLength={15} value={f.gstin} onChange={up("gstin")} placeholder="15 characters. Leave blank if not GST registered" /></div>
      <div className="field"><label className="f" htmlFor="hd-addr">Address</label><input id="hd-addr" value={f.address} onChange={up("address")} /></div>
      <div className="row">
        <div className="field"><label className="f" htmlFor="hd-city">City</label><input id="hd-city" value={f.city} onChange={up("city")} /></div>
        <div className="field"><label className="f" htmlFor="hd-ph">Hotel phone</label><input id="hd-ph" inputMode="tel" value={f.phone} onChange={up("phone")} /></div>
      </div>
      <div className="field" style={{ maxWidth: 220 }}><label className="f" htmlFor="hd-pre">Invoice number prefix</label><input id="hd-pre" maxLength={10} value={f.invoice_prefix} onChange={up("invoice_prefix")} /></div>
      <Foot busy={busy} error={error} onLater={onLater} onSave={save} last />
    </>
  );
}
