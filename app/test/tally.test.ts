import assert from "node:assert/strict";
import { buildTally, DEFAULT_TALLY, readTally, xml } from "../src/domain/tally.ts";
import type { ExportData } from "../src/domain/types.ts";

const d: ExportData = {
  invoices: [
    { day: "2026-12-28", invoice_no: "INV-1", room: "101", guest: "Rahul & Sons <Pvt>", gstin: "07ABCDE1234F1Z5", taxable: 5000, cgst: 300, sgst: 300, igst: 0, total: 5600 },
    { day: "2026-12-28", invoice_no: "INV-2", room: "102", guest: "A Guest", gstin: "", taxable: 2000, cgst: 120, sgst: 120, igst: 0, total: 2240 },
    { day: "2026-12-29", invoice_no: "INV-3", room: "103", guest: "B Guest", gstin: "", taxable: 1000, cgst: 0, sgst: 0, igst: 120, total: 1120 },
  ],
  payments: [
    { day: "2026-12-28", time: "10:00", room: "101", guest: "Rahul", kind: "payment", mode: "upi", amount: 5600, reference: "u1" },
    { day: "2026-12-28", time: "11:00", room: "102", guest: "A Guest", kind: "payment", mode: "cash", amount: 2240, reference: "" },
    { day: "2026-12-29", time: "12:00", room: "103", guest: "B Guest", kind: "refund", mode: "cash", amount: 100, reference: "" },
    { day: "2026-12-29", time: "12:30", room: "103", guest: "B Guest", kind: "payment", mode: "card", amount: 1120, reference: "" },
  ],
  charges: [],
};

// escaping
assert.equal(xml(`A & B <c> "d" 'e'\u0001`), "A &amp; B &lt;c&gt; &quot;d&quot; &apos;e&apos;");

// one voucher per invoice
{
  const r = buildTally(d, DEFAULT_TALLY, "2026-12-28", "2026-12-29");
  assert.equal(r.sales.count, 3); assert.equal(r.sales.taxable, 8000); assert.equal(r.sales.total, 8960);
  assert.equal(r.receipts.count, 3); assert.equal(r.refunds.count, 1); assert.equal(r.vouchers, 7);
  assert.match(r.xml, /Rahul &amp; Sons &lt;Pvt&gt;/);                                  // company ledger for the GSTIN invoice
  assert.match(r.xml, /<PARTYGSTIN>07ABCDE1234F1Z5<\/PARTYGSTIN>/);
  assert.match(r.xml, /<VOUCHERNUMBER>INV-2<\/VOUCHERNUMBER>/);
  assert.match(r.xml, /<PARTYLEDGERNAME>Hotel Guests<\/PARTYLEDGERNAME>/);
  assert.match(r.xml, /<DATE>20261228<\/DATE>/);
  assert.match(r.xml, /<LEDGERNAME>IGST Output<\/LEDGERNAME>/);
  assert.match(r.xml, /<GSTDUTYHEAD>CGST<\/GSTDUTYHEAD>/);
  assert.ok(r.xml.indexOf("<LEDGER NAME") < r.xml.indexOf("<VOUCHER "));              // masters come before vouchers
  assert.equal(r.warnings.length, 0);
  // every voucher balances: debits equal credits
  for (const v of r.xml.split("<VOUCHER ").slice(1)) {
    const amts = [...v.matchAll(/<AMOUNT>(-?[\d.]+)<\/AMOUNT>/g)].map((m) => Math.round(Number(m[1]) * 100));
    assert.equal(amts.reduce((a, b) => a + b, 0), 0, v.slice(0, 120));
  }
  // the company's receipt follows its invoice's ledger
  assert.ok(r.xml.includes("<PARTYLEDGERNAME>Rahul &amp; Sons &lt;Pvt&gt;</PARTYLEDGERNAME>\n     <NARRATION>Received upi"));
  assert.ok(r.ledgers.includes("UPI Collections") && r.ledgers.includes("Cash") && r.ledgers.includes("Card Collections"));
  assert.ok(!r.xml.includes("SVCURRENTCOMPANY"));
}

// one voucher per day
{
  const r = buildTally(d, { ...DEFAULT_TALLY, style: "daily", company: "Hotel Sunrise Pvt Ltd" }, "2026-12-28", "2026-12-29");
  assert.equal(r.sales.count, 2); assert.equal(r.sales.total, 8960);
  assert.match(r.xml, /<VOUCHERNUMBER>HMS-20261228<\/VOUCHERNUMBER>/);
  assert.match(r.xml, /<SVCURRENTCOMPANY>Hotel Sunrise Pvt Ltd<\/SVCURRENTCOMPANY>/);
  assert.equal(r.receipts.count, 3); assert.equal(r.refunds.count, 1);
  for (const v of r.xml.split("<VOUCHER ").slice(1)) {
    const amts = [...v.matchAll(/<AMOUNT>(-?[\d.]+)<\/AMOUNT>/g)].map((m) => Math.round(Number(m[1]) * 100));
    assert.equal(amts.reduce((a, b) => a + b, 0), 0);
  }
}

// a total that is a rupee off needs a round-off ledger, otherwise it is flagged and the voucher still balances
{
  const odd: ExportData = { invoices: [{ day: "2026-12-28", invoice_no: "INV-9", room: "1", guest: "G", gstin: "", taxable: 1000, cgst: 59.5, sgst: 59.5, igst: 0, total: 1120 }], payments: [], charges: [] };
  const a = buildTally(odd, DEFAULT_TALLY, "2026-12-28", "2026-12-28");
  assert.equal(a.warnings.length, 1);
  const b = buildTally(odd, { ...DEFAULT_TALLY, roundOffLedger: "Round Off" }, "2026-12-28", "2026-12-28");
  assert.equal(b.warnings.length, 0); assert.match(b.xml, /Round Off/);
  for (const v of b.xml.split("<VOUCHER ").slice(1)) {
    const amts = [...v.matchAll(/<AMOUNT>(-?[\d.]+)<\/AMOUNT>/g)].map((m) => Math.round(Number(m[1]) * 100));
    assert.equal(amts.reduce((x, y) => x + y, 0), 0);
  }
}

// nothing to export is still a valid file
{
  const r = buildTally({ invoices: [], payments: [], charges: [] }, DEFAULT_TALLY, "2026-12-28", "2026-12-28");
  assert.equal(r.vouchers, 0); assert.match(r.xml, /<ENVELOPE>/);
}

// saved settings are read forgivingly
assert.equal(readTally({ style: "weird", salesLedger: "  " }).style, "invoice");
assert.equal(readTally({ salesLedger: "  " }).salesLedger, "Room Sales");
assert.equal(readTally(null).cash, "Cash");
console.log("tally: ok");
