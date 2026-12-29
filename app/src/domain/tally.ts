// HMS to Tally: builds one XML file of vouchers that Tally Prime or Tally ERP 9 imports
// (Gateway of Tally, Import, Transactions). Pure, so it can be tested. Nothing here talks to Tally.
// Sales: one voucher per GST invoice (or one per day). Receipts and refunds: money taken or paid back, by mode.
import type { Day, ExportData, PaymentMode } from "./types.ts";

export interface TallySettings {
  /** The company name exactly as it is in Tally. Empty = import into whichever company is open. */
  company: string;
  style: "invoice" | "daily";
  salesLedger: string;
  cgstLedger: string;
  sgstLedger: string;
  igstLedger: string;
  /** Guests without a GSTIN are booked to this one ledger, so Tally does not fill up with one ledger per guest. */
  walkInLedger: string;
  cash: string; upi: string; card: string; other: string;
  /** A value is rounded off to the rupee in Tally; this ledger takes the difference. Empty = no rounding entry. */
  roundOffLedger: string;
}
export const DEFAULT_TALLY: TallySettings = {
  company: "", style: "invoice", salesLedger: "Room Sales", cgstLedger: "CGST Output", sgstLedger: "SGST Output", igstLedger: "IGST Output",
  walkInLedger: "Hotel Guests", cash: "Cash", upi: "UPI Collections", card: "Card Collections", other: "Other Receipts", roundOffLedger: "",
};
export function readTally(raw: unknown): TallySettings {
  const r = (raw ?? {}) as Partial<TallySettings>;
  const s = (v: unknown, d: string) => (typeof v === "string" ? v.trim() : d);
  return {
    company: s(r.company, ""), style: r.style === "daily" ? "daily" : "invoice",
    salesLedger: s(r.salesLedger, DEFAULT_TALLY.salesLedger) || DEFAULT_TALLY.salesLedger,
    cgstLedger: s(r.cgstLedger, DEFAULT_TALLY.cgstLedger) || DEFAULT_TALLY.cgstLedger,
    sgstLedger: s(r.sgstLedger, DEFAULT_TALLY.sgstLedger) || DEFAULT_TALLY.sgstLedger,
    igstLedger: s(r.igstLedger, DEFAULT_TALLY.igstLedger) || DEFAULT_TALLY.igstLedger,
    walkInLedger: s(r.walkInLedger, DEFAULT_TALLY.walkInLedger) || DEFAULT_TALLY.walkInLedger,
    cash: s(r.cash, DEFAULT_TALLY.cash) || DEFAULT_TALLY.cash, upi: s(r.upi, DEFAULT_TALLY.upi) || DEFAULT_TALLY.upi,
    card: s(r.card, DEFAULT_TALLY.card) || DEFAULT_TALLY.card, other: s(r.other, DEFAULT_TALLY.other) || DEFAULT_TALLY.other,
    roundOffLedger: s(r.roundOffLedger, ""),
  };
}

/** Text safe inside XML, with control characters that Tally refuses taken out. */
export const xml = (v: string) => v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
const tdate = (d: Day) => d.replace(/-/g, "");
const money = (n: number) => (Math.round(n * 100) / 100).toFixed(2);
const clean = (s: string) => s.replace(/\s+/g, " ").trim();

interface Line { ledger: string; /** Positive amount; debit true = money owed to or received by the hotel side that Tally calls "deemed positive". */ amount: number; debit: boolean }
interface Voucher { type: "Sales" | "Receipt" | "Payment"; day: Day; number: string; party: string; narration: string; lines: Line[] }

export interface TallyResult { xml: string; vouchers: number; sales: { count: number; taxable: number; tax: number; total: number }; receipts: { count: number; amount: number }; refunds: { count: number; amount: number }; ledgers: string[]; warnings: string[] }

function voucherXml(v: Voucher): string {
  const entries = v.lines.map((l) => `     <ALLLEDGERENTRIES.LIST>
      <LEDGERNAME>${xml(l.ledger)}</LEDGERNAME>
      <ISDEEMEDPOSITIVE>${l.debit ? "Yes" : "No"}</ISDEEMEDPOSITIVE>
      <ISPARTYLEDGER>${l.ledger === v.party ? "Yes" : "No"}</ISPARTYLEDGER>
      <AMOUNT>${l.debit ? "-" : ""}${money(l.amount)}</AMOUNT>
     </ALLLEDGERENTRIES.LIST>`).join("\n");
  return `    <TALLYMESSAGE xmlns:UDF="TallyUDF">
    <VOUCHER VCHTYPE="${v.type}" ACTION="Create" OBJVIEW="Accounting Voucher View">
     <DATE>${tdate(v.day)}</DATE>
     <VOUCHERTYPENAME>${v.type}</VOUCHERTYPENAME>
     <VOUCHERNUMBER>${xml(v.number)}</VOUCHERNUMBER>
     <PARTYLEDGERNAME>${xml(v.party)}</PARTYLEDGERNAME>
     <NARRATION>${xml(v.narration)}</NARRATION>
     <PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>
${entries}
    </VOUCHER>
    </TALLYMESSAGE>`;
}

function ledgerXml(name: string, parent: string, extra = ""): string {
  return `    <TALLYMESSAGE xmlns:UDF="TallyUDF">
    <LEDGER NAME="${xml(name)}" ACTION="Create">
     <NAME>${xml(name)}</NAME>
     <PARENT>${xml(parent)}</PARENT>${extra}
    </LEDGER>
    </TALLYMESSAGE>`;
}

export function buildTally(d: ExportData, s: TallySettings, from: Day, to: Day): TallyResult {
  const warnings: string[] = [];
  const vouchers: Voucher[] = [];
  const ledgers = new Map<string, string>(); // name -> group
  const ledgerExtra = new Map<string, string>();
  const need = (name: string, group: string, extra = "") => { if (!ledgers.has(name)) { ledgers.set(name, group); if (extra) ledgerExtra.set(name, extra); } };
  const modeLedger: Record<PaymentMode, string> = { cash: s.cash, upi: s.upi, card: s.card, other: s.other };
  const modeGroup: Record<PaymentMode, string> = { cash: "Cash-in-Hand", upi: "Bank Accounts", card: "Bank Accounts", other: "Bank Accounts" };
  const gstExtra = (kind: string) => `\n     <TAXTYPE>GST</TAXTYPE>\n     <GSTDUTYHEAD>${kind}</GSTDUTYHEAD>`;

  // who a room's money is booked to: the company or guest on a GST invoice, else the shared walk-in ledger
  const partyOfInvoice = (i: ExportData["invoices"][number]) => (i.gstin ? clean(i.guest) || s.walkInLedger : s.walkInLedger);

  const sales = { count: 0, taxable: 0, tax: 0, total: 0 };
  const taxLines = (taxable: number, cgst: number, sgst: number, igst: number): Line[] => {
    const out: Line[] = [{ ledger: s.salesLedger, amount: taxable, debit: false }]; need(s.salesLedger, "Sales Accounts");
    if (cgst) { out.push({ ledger: s.cgstLedger, amount: cgst, debit: false }); need(s.cgstLedger, "Duties & Taxes", gstExtra("CGST")); }
    if (sgst) { out.push({ ledger: s.sgstLedger, amount: sgst, debit: false }); need(s.sgstLedger, "Duties & Taxes", gstExtra("SGST/UTGST")); }
    if (igst) { out.push({ ledger: s.igstLedger, amount: igst, debit: false }); need(s.igstLedger, "Duties & Taxes", gstExtra("IGST")); }
    return out;
  };

  if (s.style === "invoice") {
    for (const i of d.invoices) {
      const party = partyOfInvoice(i);
      need(party, "Sundry Debtors", i.gstin && party !== s.walkInLedger ? `\n     <PARTYGSTIN>${xml(i.gstin)}</PARTYGSTIN>\n     <GSTREGISTRATIONTYPE>Regular</GSTREGISTRATIONTYPE>` : "");
      const lines = taxLines(i.taxable, i.cgst, i.sgst, i.igst);
      const sum = lines.reduce((a, l) => a + Math.round(l.amount * 100), 0);
      const total = Math.round(i.total * 100);
      const diff = total - sum;
      if (diff !== 0) {
        if (s.roundOffLedger && Math.abs(diff) <= 100) { lines.push({ ledger: s.roundOffLedger, amount: Math.abs(diff) / 100, debit: diff < 0 }); need(s.roundOffLedger, "Indirect Expenses"); }
        else warnings.push(`Invoice ${i.invoice_no}: the parts add up to ₹${money(sum / 100)} but the total is ₹${money(total / 100)}. Set a round-off ledger, or check this invoice.`);
      }
      const dr = lines.reduce((a, l) => a + (l.debit ? 0 : Math.round(l.amount * 100)), 0) - lines.reduce((a, l) => a + (l.debit ? Math.round(l.amount * 100) : 0), 0);
      lines.unshift({ ledger: party, amount: dr / 100, debit: true });
      vouchers.push({ type: "Sales", day: i.day, number: i.invoice_no, party, narration: clean(`Room ${i.room} ${i.guest}`), lines });
      sales.count++; sales.taxable += i.taxable; sales.tax += i.cgst + i.sgst + i.igst; sales.total += dr / 100;
    }
  } else {
    const byDay = new Map<Day, ExportData["invoices"]>();
    for (const i of d.invoices) { const a = byDay.get(i.day) ?? []; a.push(i); byDay.set(i.day, a); }
    for (const [day, list] of [...byDay].sort((a, b) => a[0].localeCompare(b[0]))) {
      const t = list.reduce((a, i) => ({ taxable: a.taxable + i.taxable, cgst: a.cgst + i.cgst, sgst: a.sgst + i.sgst, igst: a.igst + i.igst, total: a.total + i.total }), { taxable: 0, cgst: 0, sgst: 0, igst: 0, total: 0 });
      need(s.walkInLedger, "Sundry Debtors");
      const lines = taxLines(t.taxable, t.cgst, t.sgst, t.igst);
      const cr = lines.reduce((a, l) => a + Math.round(l.amount * 100), 0);
      if (Math.round(t.total * 100) !== cr) warnings.push(`${day}: the day's invoices do not add up to their total (difference ₹${money(Math.abs(Math.round(t.total * 100) - cr) / 100)}).`);
      lines.unshift({ ledger: s.walkInLedger, amount: cr / 100, debit: true });
      const nos = list.map((i) => i.invoice_no);
      vouchers.push({ type: "Sales", day, number: `HMS-${tdate(day)}`, party: s.walkInLedger, narration: `Hotel sales for the day, invoices ${nos[0]} to ${nos[nos.length - 1]} (${nos.length})`, lines });
      sales.count++; sales.taxable += t.taxable; sales.tax += t.cgst + t.sgst + t.igst; sales.total += cr / 100;
    }
  }

  // money in and out, by day and mode
  const receipts = { count: 0, amount: 0 }, refunds = { count: 0, amount: 0 };
  const bank = (p: ExportData["payments"][number]) => { const l = modeLedger[p.mode] ?? s.other; need(l, modeGroup[p.mode] ?? "Bank Accounts"); return l; };
  // A payment follows its room's company invoice only when exactly one company invoice exists for that room in this file; otherwise it goes to the shared ledger.
  const partyOfPayment = (p: ExportData["payments"][number]) => { const c = d.invoices.filter((i) => i.gstin && i.room && i.room === p.room); return c.length === 1 ? partyOfInvoice(c[0]) : s.walkInLedger; };
  if (s.style === "invoice") {
    let n = 0;
    for (const p of d.payments) {
      if (!(p.amount > 0)) continue;
      const party = partyOfPayment(p); need(party, "Sundry Debtors");
      const l = bank(p); n++;
      const isRefund = p.kind === "refund";
      vouchers.push({ type: isRefund ? "Payment" : "Receipt", day: p.day, number: `HMS-${isRefund ? "PAY" : "RCT"}-${tdate(p.day)}-${n}`, party, narration: clean(`${isRefund ? "Refund" : "Received"} ${p.mode} room ${p.room} ${p.guest} ${p.reference}`),
        lines: isRefund ? [{ ledger: party, amount: p.amount, debit: true }, { ledger: l, amount: p.amount, debit: false }] : [{ ledger: l, amount: p.amount, debit: true }, { ledger: party, amount: p.amount, debit: false }] });
      if (isRefund) { refunds.count++; refunds.amount += p.amount; } else { receipts.count++; receipts.amount += p.amount; }
    }
  } else {
    const groups = new Map<string, { day: Day; mode: PaymentMode; kind: "payment" | "refund"; amount: number; n: number }>();
    for (const p of d.payments) {
      if (!(p.amount > 0)) continue;
      const k = `${p.day}|${p.mode}|${p.kind}`; const g = groups.get(k) ?? { day: p.day, mode: p.mode, kind: p.kind, amount: 0, n: 0 };
      g.amount += p.amount; g.n++; groups.set(k, g);
    }
    need(s.walkInLedger, "Sundry Debtors");
    for (const g of [...groups.values()].sort((a, b) => a.day.localeCompare(b.day) || a.mode.localeCompare(b.mode))) {
      const l = modeLedger[g.mode] ?? s.other; need(l, modeGroup[g.mode] ?? "Bank Accounts");
      const isRefund = g.kind === "refund";
      vouchers.push({ type: isRefund ? "Payment" : "Receipt", day: g.day, number: `HMS-${isRefund ? "PAY" : "RCT"}-${tdate(g.day)}-${g.mode}`, party: s.walkInLedger, narration: `${isRefund ? "Refunds" : "Collections"} by ${g.mode}, ${g.n} ${g.n === 1 ? "entry" : "entries"}`,
        lines: isRefund ? [{ ledger: s.walkInLedger, amount: g.amount, debit: true }, { ledger: l, amount: g.amount, debit: false }] : [{ ledger: l, amount: g.amount, debit: true }, { ledger: s.walkInLedger, amount: g.amount, debit: false }] });
      if (isRefund) { refunds.count++; refunds.amount += g.amount; } else { receipts.count++; receipts.amount += g.amount; }
    }
  }
  if (d.invoices.some((i) => i.igst === 0 && i.cgst === 0 && i.sgst === 0 && i.taxable > 0)) warnings.push("Some invoices carry no GST. They were exported as sales with no tax lines.");

  vouchers.sort((a, b) => a.day.localeCompare(b.day) || (a.type === b.type ? 0 : a.type === "Sales" ? -1 : 1));
  const company = s.company ? `\n    <STATICVARIABLES>\n     <SVCURRENTCOMPANY>${xml(s.company)}</SVCURRENTCOMPANY>\n    </STATICVARIABLES>` : "";
  const masters = [...ledgers].map(([n, g]) => ledgerXml(n, g, ledgerExtra.get(n) ?? ""));
  const body = [...masters, ...vouchers.map(voucherXml)].join("\n");
  const text = `<ENVELOPE>
 <HEADER>
  <TALLYREQUEST>Import Data</TALLYREQUEST>
 </HEADER>
 <BODY>
  <IMPORTDATA>
   <REQUESTDESC>
    <REPORTNAME>Vouchers</REPORTNAME>${company}
   </REQUESTDESC>
   <REQUESTDATA>
${body}
   </REQUESTDATA>
  </IMPORTDATA>
 </BODY>
</ENVELOPE>
`;
  return { xml: text, vouchers: vouchers.length, sales, receipts, refunds, ledgers: [...ledgers.keys()], warnings };
}

export const tallyFileName = (from: Day, to: Day) => `hms-tally-${from}${from === to ? "" : "-to-" + to}.xml`;
