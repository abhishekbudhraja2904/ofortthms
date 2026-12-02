// Stage 1.6: the numbers on the Reports page. One pure function, used by both data layers,
// so the in-browser demo and the real database always add up the same way.
import type { BoardRoom, Day, PaymentMode } from "./types.ts";
import { addDays } from "./availability.ts";

export interface ReportRaw {
  from: Day;
  to: Day;
  /** Rooms as on the front desk right now. */
  board: BoardRoom[];
  arrivalsToday: number;
  payments: Array<{ kind: "payment" | "refund"; mode: PaymentMode; amount: number; day: Day }>;
  /** Charges that were not voided, with the day they were posted. */
  charges: Array<{ category: string; amount: number; day: Day }>;
  invoices: Array<{ invoice_no: string; customer_name: string; taxable: number; cgst: number; sgst: number; igst: number; total: number; day: Day }>;
  /** Guests in house whose bill is not fully paid. */
  dues: Array<{ room_number: string; guest_name: string; balance: number }>;
}

export interface ReportData {
  /** Net money collected on each day from..to (at most 62 days). */
  daily: { day: Day; net: number }[];
  from: Day;
  to: Day;
  now: {
    total_rooms: number; in_house: number; ready: number; cleaning: number; out_of_order: number;
    /** In house out of rooms that are in service. */
    occupancy_pct: number;
    arrivals_today: number; leaving_today: number;
  };
  collected: { by_mode: Array<{ mode: PaymentMode; amount: number }>; received: number; refunded: number; net: number };
  sales: { by_category: Array<{ category: string; taxable: number }>; taxable: number };
  invoices: { count: number; taxable: number; cgst: number; sgst: number; igst: number; total: number; rows: ReportRaw["invoices"] };
  dues: { rows: ReportRaw["dues"]; total: number };
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const within = (d: Day, from: Day, to: Day) => d >= from && d <= to;

/** The calendar day (India time) an instant falls on. */
export const istDay = (iso: string): Day => new Date(Date.parse(iso) + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

export function buildReport(raw: ReportRaw, today: Day): ReportData {
  const { from, to } = raw;
  const count = (s: string) => raw.board.filter((r) => r.status === s).length;
  const inService = raw.board.length - count("out_of_order");
  const inHouse = count("in_house");

  const pays = raw.payments.filter((p) => within(p.day, from, to));
  const modes = new Map<PaymentMode, number>();
  let received = 0, refunded = 0;
  for (const p of pays) {
    const signed = p.kind === "payment" ? p.amount : -p.amount;
    modes.set(p.mode, r2((modes.get(p.mode) ?? 0) + signed));
    if (p.kind === "payment") received += p.amount; else refunded += p.amount;
  }

  const cats = new Map<string, number>();
  let taxable = 0;
  for (const c of raw.charges.filter((x) => within(x.day, from, to))) {
    cats.set(c.category, r2((cats.get(c.category) ?? 0) + c.amount));
    taxable += c.amount;
  }

  const invs = raw.invoices.filter((i) => within(i.day, from, to)).sort((a, b) => a.invoice_no.localeCompare(b.invoice_no));
  const sum = (k: "taxable" | "cgst" | "sgst" | "igst" | "total") => r2(invs.reduce((s, i) => s + i[k], 0));

  const dues = raw.dues.filter((d) => d.balance > 0).sort((a, b) => a.room_number.localeCompare(b.room_number));

  const byDay = new Map<string, number>();
  for (const p of pays) byDay.set(p.day, r2((byDay.get(p.day) ?? 0) + (p.kind === "payment" ? p.amount : -p.amount)));
  const daily: { day: Day; net: number }[] = [];
  for (let d = from; d <= to && daily.length < 62; d = addDays(d, 1)) daily.push({ day: d, net: byDay.get(d) ?? 0 });

  return {
    from, to, daily,
    now: {
      total_rooms: raw.board.length, in_house: inHouse, ready: count("ready") + count("arriving"), cleaning: count("cleaning"), out_of_order: count("out_of_order"),
      occupancy_pct: inService > 0 ? Math.round((inHouse / inService) * 100) : 0,
      arrivals_today: raw.arrivalsToday,
      leaving_today: raw.board.filter((r) => r.status === "in_house" && !!r.expected_out_at && istDay(r.expected_out_at) <= today).length,
    },
    collected: {
      by_mode: [...modes.entries()].map(([mode, amount]) => ({ mode, amount })).sort((a, b) => b.amount - a.amount),
      received: r2(received), refunded: r2(refunded), net: r2(received - refunded),
    },
    sales: { by_category: [...cats.entries()].map(([category, t]) => ({ category, taxable: t })).sort((a, b) => b.taxable - a.taxable), taxable: r2(taxable) },
    invoices: { count: invs.length, taxable: sum("taxable"), cgst: sum("cgst"), sgst: sum("sgst"), igst: sum("igst"), total: sum("total"), rows: invs },
    dues: { rows: dues, total: r2(dues.reduce((s, d) => s + d.balance, 0)) },
  };
}
