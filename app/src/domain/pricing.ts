import type { Day } from "./types.ts";
import { addDays, nightsBetween } from "./availability.ts";

/** One pricing rule. A season is a date range; a weekend rule is a set of weekdays (0 = Sunday ... 6 = Saturday). */
export interface Rule {
  id: string;
  name: string;
  kind: "season" | "weekend";
  /** Season only: first and last night, inclusive. */
  from?: Day;
  to?: Day;
  /** Season only: repeat every year (compares month and day). */
  yearly?: boolean;
  /** Weekend only. */
  days?: number[];
  /** Empty or missing = every room type. */
  typeId?: string | null;
  /** fixed = this exact rate; percent = add or take off a percentage (-20 or 30); add = add or take off rupees. */
  mode: "fixed" | "percent" | "add";
  value: number;
}
export interface Meal { id: string; name: string; perNight: number }
/** Something the hotel sells and puts on a room bill with one tap: a water bottle, a laundry shirt. */
export interface Item { id: string; name: string; category: "food" | "laundry" | "minibar" | "service" | "other"; price: number; gst?: number }
/** A company the hotel bills, so its name and GSTIN go on the invoice. */
export interface Company { id: string; name: string; gstin: string }
export interface Pricing { rules: Rule[]; meals: Meal[]; items?: Item[]; companies?: Company[]; /** Commission percent per booking source, for example { booking_com: 15 }. */ commission?: Record<string, number> }

export const EMPTY_PRICING: Pricing = { rules: [], meals: [], items: [], companies: [] };

export function readPricing(raw: unknown): Pricing {
  const r = (raw ?? {}) as Partial<Pricing>;
  return { rules: Array.isArray(r.rules) ? r.rules : [], meals: Array.isArray(r.meals) ? r.meals : [], items: Array.isArray(r.items) ? r.items : [], companies: Array.isArray(r.companies) ? r.companies : [], commission: r.commission && typeof r.commission === "object" ? r.commission : {} };
}

const weekday = (d: Day) => new Date(d + "T00:00:00Z").getUTCDay();

function inSeason(r: Rule, d: Day): boolean {
  if (!r.from || !r.to) return false;
  if (!r.yearly) return d >= r.from && d <= r.to;
  const md = d.slice(5), a = r.from.slice(5), b = r.to.slice(5);
  return a <= b ? md >= a && md <= b : md >= a || md <= b; // a season like 20 Dec - 5 Jan
}

function applies(r: Rule, d: Day, typeId: string): boolean {
  if (r.typeId && r.typeId !== typeId) return false;
  return r.kind === "season" ? inSeason(r, d) : (r.days ?? []).includes(weekday(d));
}

function adjust(base: number, r: Rule): number {
  const v = r.mode === "fixed" ? r.value : r.mode === "percent" ? base * (1 + r.value / 100) : base + r.value;
  return Math.max(0, Math.round(v));
}

/** The rate for one night. A season beats a weekend rate; a rule for this room type beats one for all types. */
export function nightRate(base: number, d: Day, typeId: string, p: Pricing): { rate: number; label: string } {
  const hits = p.rules.filter((r) => applies(r, d, typeId));
  const best = (kind: Rule["kind"]) => { const k = hits.filter((r) => r.kind === kind); return k.find((r) => r.typeId) ?? k[0]; };
  const r = best("season") ?? best("weekend");
  return r ? { rate: adjust(base, r), label: r.name } : { rate: Math.round(base), label: "" };
}

export interface Quote {
  nights: { day: Day; rate: number; label: string }[];
  total: number;
  /** Average per night, to two decimals; this is what is saved as the booking's nightly rate. */
  average: number;
}

export function quote(base: number, checkIn: Day, checkOut: Day, typeId: string, p: Pricing, mealPerNight = 0): Quote {
  const n = Math.max(0, nightsBetween(checkIn, checkOut));
  const nights = Array.from({ length: n }, (_, i) => {
    const day = addDays(checkIn, i); const x = nightRate(base, day, typeId, p);
    return { day, rate: x.rate + mealPerNight, label: x.label };
  });
  const total = nights.reduce((s, x) => s + x.rate, 0);
  return { nights, total, average: n ? Math.round((total / n) * 100) / 100 : 0 };
}

/** A short line such as "2 nights at Weekend rate, 1 night at Diwali" for the booking form. */
export function quoteSummary(q: Quote, plainName = "Normal rate"): string {
  const groups = new Map<string, { n: number; rate: number }>();
  for (const x of q.nights) { const k = x.label || plainName; const g = groups.get(k); if (g) g.n++; else groups.set(k, { n: 1, rate: x.rate }); }
  return [...groups.entries()].map(([k, g]) => `${g.n} ${g.n === 1 ? "night" : "nights"} ${k} (₹${g.rate.toLocaleString("en-IN")})`).join(" + ");
}
