// Stage 1.8: CSV files for the accountant. Pure functions, so the in-browser demo and the real database give the same files.
// Opens in Excel as is: UTF-8 with a byte-order mark, Windows line endings, dates as YYYY-MM-DD, numbers as plain numbers.
import type { Day, ExportData } from "./types.ts";

type Cell = string | number | null;

/** Text that Excel would run as a formula (starts with = + - @ or a tab) gets a leading apostrophe. Numbers are left alone. */
function cell(v: Cell): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return String(v);
  const s = /^[=+\-@\t\r]/.test(v) ? "'" + v : v;
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function toCsv(headers: string[], rows: Cell[][]): string {
  return "﻿" + [headers, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

export function paymentsCsv(d: ExportData): string {
  return toCsv(["Date", "Time", "Room", "Guest", "Type", "Mode", "Amount (refunds negative)", "Reference", "Received by"],
    d.payments.map((p) => [p.day, p.time, p.room, p.guest, p.kind === "refund" ? "Refund" : "Payment", p.mode, p.kind === "refund" ? -p.amount : p.amount, p.reference, p.staff ?? ""]));
}

export function invoicesCsv(d: ExportData): string {
  return toCsv(["Invoice no", "Date", "Room", "Guest", "Guest GSTIN", "Taxable value", "CGST", "SGST", "IGST", "Total"],
    d.invoices.map((i) => [i.invoice_no, i.day, i.room, i.guest, i.gstin, i.taxable, i.cgst, i.sgst, i.igst, i.total]));
}

/** Charges that were not voided, one line each, with the day they were posted. */
export function salesCsv(d: ExportData): string {
  return toCsv(["Date", "Room", "Guest", "Category", "Description", "Amount before tax", "GST %", "GST amount", "Total"],
    d.charges.map((c) => [c.day, c.room, c.guest, c.category, c.description, c.amount, c.gst_rate, c.tax, Math.round((c.amount + c.tax) * 100) / 100]));
}

export const csvFileName = (kind: "payments" | "gst-invoices" | "sales", from: Day, to: Day) => `${kind}_${from}${from === to ? "" : "_to_" + to}.csv`;
