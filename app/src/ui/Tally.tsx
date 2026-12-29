// Tally export: one XML file of sales and receipt vouchers for the accountant to import into Tally.
import React, { useContext, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { Day } from "../domain/types.ts";
import { readPricing } from "../domain/pricing.ts";
import { addDays, todayIn } from "../domain/availability.ts";
import { buildTally, readTally, tallyFileName, type TallyResult, type TallySettings } from "../domain/tally.ts";
import { HotelCtx, useAction, useIsOffline, useToast } from "./kit.tsx";
import { downloadText } from "./download.ts";

const rs = (n: number) => "₹" + n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const FIELDS: { key: keyof TallySettings; label: string; hint: string }[] = [
  { key: "salesLedger", label: "Sales ledger", hint: "Room income, under Sales Accounts" },
  { key: "cgstLedger", label: "CGST ledger", hint: "Under Duties & Taxes" },
  { key: "sgstLedger", label: "SGST ledger", hint: "Under Duties & Taxes" },
  { key: "igstLedger", label: "IGST ledger", hint: "Under Duties & Taxes" },
  { key: "walkInLedger", label: "Guests ledger", hint: "One ledger for guests without a GSTIN, under Sundry Debtors" },
  { key: "cash", label: "Cash ledger", hint: "Cash taken at the desk" },
  { key: "upi", label: "UPI ledger", hint: "UPI payments" },
  { key: "card", label: "Card ledger", hint: "Card payments" },
  { key: "other", label: "Other payments ledger", hint: "Anything else" },
  { key: "roundOffLedger", label: "Round-off ledger (optional)", hint: "Takes a rupee difference between an invoice's parts and its total" },
];

export function TallyPage({ api, canEdit, onChanged }: { api: DataApi; canEdit: boolean; onChanged: () => void }) {
  const hotel = useContext(HotelCtx);
  const offline = useIsOffline();
  const toast = useToast();
  const { busy, error, setError, run } = useAction();
  const today = todayIn();
  const [from, setFrom] = useState<Day>(addDays(today, -1));
  const [to, setTo] = useState<Day>(addDays(today, -1));
  const [s, setS] = useState<TallySettings>(readTally(readPricing(hotel?.pricing).tally));
  const [result, setResult] = useState<TallyResult | null>(null);
  const saved = JSON.stringify(readTally(readPricing(hotel?.pricing).tally));
  const dirty = JSON.stringify(s) !== saved;

  const save = () => run(async () => { const p = readPricing(hotel?.pricing); await api.setPricing({ ...p, tally: s }); toast("Tally settings saved"); onChanged(); });
  const make = () => run(async () => {
    if (to < from) throw new Error("The last date must not be before the first date.");
    const data = await api.getExport(from, to);
    const r = buildTally(data, s, from, to);
    setResult(r);
    if (r.vouchers > 0) downloadText(tallyFileName(from, to), r.xml, "application/xml;charset=utf-8");
  });
  const dis = busy || offline;
  return <>
    <div className="top"><div><h1>Tally export</h1><p className="mute">Download your sales and payments for a date range as a file your accountant imports into Tally. Works with Tally Prime and Tally ERP 9.</p></div></div>
    {offline && <div className="banner">This page needs the internet.</div>}
    {error && <div className="banner bad" role="alert">{error}</div>}

    <div className="card" style={{ marginBottom: 14 }}>
      <h3 style={{ marginTop: 0 }}>1. Pick the dates</h3>
      <div className="row">
        <div className="field"><label className="f" htmlFor="ty-f">From</label><input id="ty-f" type="date" value={from} onChange={(e) => { setFrom(e.target.value); if (to < e.target.value) setTo(e.target.value); setResult(null); }} /></div>
        <div className="field"><label className="f" htmlFor="ty-t">To</label><input id="ty-t" type="date" value={to} min={from} onChange={(e) => { setTo(e.target.value); setResult(null); }} /></div>
      </div>
      <p className="sm mute">Import each date range into Tally once. Importing the same days again would put the vouchers in twice.</p>
      <button className="btn" disabled={dis || dirty} onClick={make}>Download Tally file</button>
      {dirty && <span className="sm mute"> Save the settings below first.</span>}
      {result && <div style={{ marginTop: 12 }}>
        {result.vouchers === 0 ? <div className="banner">Nothing to export for these dates.</div> : <>
          <p className="sm" style={{ margin: "0 0 6px" }}><strong>Check these against Tally after importing:</strong></p>
          <table className="tbl"><tbody>
            <tr><td>Sales vouchers</td><td>{result.sales.count}</td><td>Taxable {rs(result.sales.taxable)}</td></tr>
            <tr><td>GST on them</td><td></td><td>{rs(result.sales.tax)}</td></tr>
            <tr><td>Sales total</td><td></td><td>{rs(result.sales.total)}</td></tr>
            <tr><td>Receipts</td><td>{result.receipts.count}</td><td>{rs(result.receipts.amount)}</td></tr>
            <tr><td>Refunds</td><td>{result.refunds.count}</td><td>{rs(result.refunds.amount)}</td></tr>
          </tbody></table>
        </>}
        {result.warnings.map((w, i) => <div key={i} className="banner bad" style={{ marginTop: 8 }}>{w}</div>)}
      </div>}
    </div>

    <div className="card" style={{ marginBottom: 14 }}>
      <h3 style={{ marginTop: 0 }}>2. Import into Tally</h3>
      <ol className="sm" style={{ paddingLeft: 18, margin: 0 }}>
        <li>Open the right company in Tally.</li>
        <li>Press Alt+O (Import), choose Transactions, then Vouchers. In Tally ERP 9 it is Gateway of Tally, Import Data, Vouchers.</li>
        <li>Choose the file you just downloaded. Ledgers that are missing are created for you.</li>
        <li>Tally shows how many vouchers came in. Compare with the numbers above.</li>
      </ol>
    </div>

    <div className="card">
      <h3 style={{ marginTop: 0 }}>Tally settings (set once)</h3>
      {!canEdit && <div className="banner">Only the owner can change these. Ask your accountant for the exact ledger names.</div>}
      <p className="sm mute">Type the ledger names exactly as they are in the accountant's Tally. If a name is new, Tally creates it during the import.</p>
      <div className="row">
        <div className="field"><label className="f" htmlFor="ty-co">Company name in Tally (optional)</label><input id="ty-co" value={s.company} disabled={!canEdit} onChange={(e) => setS({ ...s, company: e.target.value })} /><span className="sm mute">Leave empty to import into whichever company is open.</span></div>
        <div className="field"><label className="f" htmlFor="ty-st">Voucher style</label>
          <select id="ty-st" value={s.style} disabled={!canEdit} onChange={(e) => { setS({ ...s, style: e.target.value === "daily" ? "daily" : "invoice" }); setResult(null); }}>
            <option value="invoice">One voucher per invoice and per payment</option>
            <option value="daily">One summary voucher per day</option>
          </select></div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(240px,1fr))", gap: 12 }}>
        {FIELDS.map((f) => <div className="field" key={f.key}><label className="f" htmlFor={"ty-" + f.key}>{f.label}</label><input id={"ty-" + f.key} value={String(s[f.key])} disabled={!canEdit} onChange={(e) => setS({ ...s, [f.key]: e.target.value })} /><span className="sm mute">{f.hint}</span></div>)}
      </div>
      <button className="btn sm" style={{ marginTop: 12 }} disabled={busy || offline || !canEdit || !dirty} onClick={save}>Save settings</button>
    </div>
  </>;
}
