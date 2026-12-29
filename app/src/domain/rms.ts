// Revenue management: from how full each night is, the day of the week, events and nearby hotels' rates,
// suggest a rate per room type per night. Every suggestion says why. Nothing changes until the owner accepts.
// An accepted suggestion becomes a one-night "season" rule, so the booking form, the hotel's own booking page
// and the booking sites all use it with no extra wiring.
import type { Day, ReservationRow } from "./types.ts";
import { addDays } from "./availability.ts";
import { nightRate, type Pricing, type Rule } from "./pricing.ts";

export interface RmsEvent { id: string; name: string; from: Day; to: Day; liftPct: number }
export interface CompRate { id: string; day: Day; name: string; rate: number }
export interface RmsLimit { min?: number; max?: number }
export interface RmsData { limits: Record<string, RmsLimit>; maxChangePct: number; events: RmsEvent[]; comps: CompRate[] }
export const DEFAULT_RMS: RmsData = { limits: {}, maxChangePct: 25, events: [], comps: [] };
export const RMS_RULE_NAME = "Revenue suggestion";
export const isRmsRule = (r: Rule) => r.id.startsWith("rms-");

export function readRms(raw: unknown): RmsData {
  const r = (raw ?? {}) as Partial<RmsData>;
  const n = (x: unknown, d: number) => (typeof x === "number" && Number.isFinite(x) ? x : d);
  return {
    limits: r.limits && typeof r.limits === "object" ? r.limits : {},
    maxChangePct: Math.min(Math.max(n(r.maxChangePct, 25), 5), 60),
    events: Array.isArray(r.events) ? r.events.filter((e) => e && typeof e.from === "string" && typeof e.to === "string") : [],
    comps: Array.isArray(r.comps) ? r.comps.filter((c) => c && typeof c.day === "string" && n(c.rate, 0) > 0) : [],
  };
}

const COUNTED = new Set(["booked", "checked_in", "checked_out"]);
export interface DayStat { sold: number; total: number; revenue: number }

/** Rooms sold on each night, per room type. A booking sells a room on every night from check-in up to (not including) check-out. */
export function dayStats(res: ReservationRow[], roomsByType: Map<string, number>, days: Day[]): Map<string, DayStat[]> {
  const out = new Map<string, DayStat[]>();
  for (const [t, total] of roomsByType) out.set(t, days.map(() => ({ sold: 0, total, revenue: 0 })));
  const idx = new Map(days.map((d, i) => [d, i] as const));
  for (const r of res) {
    if (!COUNTED.has(r.status)) continue;
    const rows = out.get(r.room_type_id); if (!rows) continue;
    for (let d = r.check_in; d < r.check_out; d = addDays(d, 1)) {
      const i = idx.get(d); if (i === undefined) continue;
      rows[i].sold++; rows[i].revenue += r.nightly_rate;
    }
  }
  return out;
}

export interface Totals { sold: number; total: number; revenue: number }
export function sumDays(stats: Map<string, DayStat[]>, i: number): Totals {
  let sold = 0, total = 0, revenue = 0;
  for (const rows of stats.values()) { const s = rows[i]; if (s) { sold += s.sold; total += s.total; revenue += s.revenue; } }
  return { sold, total, revenue };
}

const dow = (d: Day) => new Date(d + "T00:00:00Z").getUTCDay();
export const DOW_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Average occupancy (0 to 1) for each weekday, from nights that have already passed. */
export function dowProfile(pastDays: Day[], pastStats: Map<string, DayStat[]>): { avg: (number | null)[]; overall: number | null } {
  const sold = Array(7).fill(0), tot = Array(7).fill(0);
  pastDays.forEach((d, i) => { const t = sumDays(pastStats, i); sold[dow(d)] += t.sold; tot[dow(d)] += t.total; });
  const all = sold.reduce((a, b) => a + b, 0), allT = tot.reduce((a, b) => a + b, 0);
  return { avg: sold.map((s, k) => (tot[k] > 0 ? s / tot[k] : null)), overall: allT > 0 ? all / allT : null };
}

export interface Suggestion {
  day: Day; typeId: string; typeName: string;
  current: number; suggested: number; changePct: number; direction: "raise" | "lower" | "hold";
  occupancy: number; sold: number; total: number; daysOut: number;
  reasons: string[];
}

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const rupees = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
const roundTo = (n: number, step: number) => Math.round(n / step) * step;
export const MIN_MOVE_PCT = 3;

/** The pressure from how full the night is already, given how far away it is. Returns the change in percent and a short reason. */
export function occupancyMove(occ: number, daysOut: number): { pct: number; why: string } {
  const p = Math.round(occ * 100);
  if (daysOut <= 3) {
    if (occ >= 0.85) return { pct: 15, why: `${p}% full and only ${daysOut === 0 ? "today" : daysOut + (daysOut === 1 ? " day" : " days") + " away"}` };
    if (occ >= 0.7) return { pct: 8, why: `${p}% full with ${daysOut} ${daysOut === 1 ? "day" : "days"} to go` };
    if (occ < 0.3) return { pct: -10, why: `Only ${p}% full with ${daysOut} ${daysOut === 1 ? "day" : "days"} to go` };
  } else if (daysOut <= 14) {
    if (occ >= 0.7) return { pct: 10, why: `${p}% full, ${daysOut} days away` };
    if (occ >= 0.5) return { pct: 4, why: `${p}% full, ${daysOut} days away` };
    if (occ < 0.15 && daysOut <= 7) return { pct: -8, why: `Only ${p}% full, ${daysOut} days away` };
  } else {
    if (occ >= 0.5) return { pct: 6, why: `Already ${p}% full, ${daysOut} days away` };
    if (occ >= 0.3) return { pct: 2, why: `Already ${p}% full, ${daysOut} days away` };
  }
  return { pct: 0, why: "" };
}

export interface SuggestInput {
  day: Day; today: Day; typeId: string; typeName: string; baseRate: number;
  sold: number; total: number; pricing: Pricing; rms: RmsData;
  dow: { avg: (number | null)[]; overall: number | null };
}

/** Pricing as it was before any accepted suggestion, so a new suggestion is measured against the normal rate, not against itself. */
export const withoutRms = (p: Pricing): Pricing => ({ ...p, rules: p.rules.filter((r) => !isRmsRule(r)) });

export function suggestRate(i: SuggestInput): Suggestion {
  const normal = nightRate(i.baseRate, i.day, i.typeId, withoutRms(i.pricing)).rate;
  const daysOut = Math.max(0, Math.round((Date.parse(i.day) - Date.parse(i.today)) / 86400000));
  const occ = i.total > 0 ? i.sold / i.total : 0;
  const reasons: string[] = [];
  let pct = 0;

  const o = occupancyMove(occ, daysOut); if (o.pct) { pct += o.pct; reasons.push(o.why); }

  const wd = i.dow.avg[dow(i.day)], all = i.dow.overall;
  if (wd !== null && all !== null && daysOut > 0) {
    const gap = wd - all;
    if (gap >= 0.15) { pct += 5; reasons.push(`${DOW_NAMES[dow(i.day)]}s are usually busier here (${Math.round(wd * 100)}% against ${Math.round(all * 100)}% on average)`); }
    else if (gap <= -0.15) { pct -= 5; reasons.push(`${DOW_NAMES[dow(i.day)]}s are usually quieter here (${Math.round(wd * 100)}% against ${Math.round(all * 100)}% on average)`); }
  }

  for (const e of i.rms.events) if (i.day >= e.from && i.day <= e.to && e.liftPct) { pct += e.liftPct; reasons.push(`${e.name}: ${e.liftPct > 0 ? "+" : ""}${e.liftPct}% for expected demand`); }

  let target = normal * (1 + pct / 100);
  const comps = i.rms.comps.filter((c) => c.day === i.day).map((c) => c.rate);
  if (comps.length) {
    const m = median(comps);
    if (target > m * 1.15 && occ < 0.85) { target = m * 1.15; reasons.push(`Nearby hotels charge about ${rupees(m)}, so the rate is held within 15% of that`); }
    else if (target < m * 0.85 && occ >= 0.5) { target = m * 0.9; reasons.push(`Nearby hotels charge about ${rupees(m)} and you are filling, so there is room to raise`); }
  }

  const lim = i.rms.limits[i.typeId] ?? {};
  const maxMove = i.rms.maxChangePct / 100;
  const lo0 = normal * (1 - maxMove), hi0 = normal * (1 + maxMove);
  const before = target;
  target = Math.min(Math.max(target, lo0), hi0);
  if (target !== before) reasons.push(`Changes are limited to ${i.rms.maxChangePct}% either way`);
  if (lim.max && target > lim.max) { target = lim.max; reasons.push(`Kept at your highest rate of ${rupees(lim.max)}`); }
  if (lim.min && target < lim.min) { target = lim.min; reasons.push(`Kept at your lowest rate of ${rupees(lim.min)}`); }

  let suggested = roundTo(target, 50);
  if (lim.max && suggested > lim.max) suggested = Math.floor(lim.max / 10) * 10;
  if (lim.min && suggested < lim.min) suggested = Math.ceil(lim.min / 10) * 10;
  const changePct = normal > 0 ? ((suggested - normal) / normal) * 100 : 0;
  if (Math.abs(changePct) < MIN_MOVE_PCT) {
    return { day: i.day, typeId: i.typeId, typeName: i.typeName, current: normal, suggested: normal, changePct: 0, direction: "hold", occupancy: occ, sold: i.sold, total: i.total, daysOut, reasons: reasons.length ? reasons : ["Nothing points to a change"] };
  }
  return { day: i.day, typeId: i.typeId, typeName: i.typeName, current: normal, suggested, changePct, direction: suggested > normal ? "raise" : "lower", occupancy: occ, sold: i.sold, total: i.total, daysOut, reasons };
}

/** Accepting a suggestion: a one-night rule at the suggested rate. Placed first, so it wins over a wider season for the same room type. */
export function acceptSuggestion(p: Pricing, s: Pick<Suggestion, "day" | "typeId" | "suggested">): Pricing {
  const id = `rms-${s.typeId}-${s.day}`;
  const rule: Rule = { id, name: RMS_RULE_NAME, kind: "season", from: s.day, to: s.day, yearly: false, typeId: s.typeId, mode: "fixed", value: s.suggested };
  return { ...p, rules: [rule, ...p.rules.filter((r) => r.id !== id)] };
}
export function revertSuggestion(p: Pricing, typeId: string, day: Day): Pricing {
  const id = `rms-${typeId}-${day}`;
  return { ...p, rules: p.rules.filter((r) => r.id !== id) };
}
/** Accepted suggestions for nights that have passed are of no use; drop them whenever the rules are saved. */
export function pruneRms(p: Pricing, today: Day): Pricing {
  return { ...p, rules: p.rules.filter((r) => !(isRmsRule(r) && (r.to ?? "") < today)) };
}
export function acceptedRate(p: Pricing, typeId: string, day: Day): number | null {
  const r = p.rules.find((x) => x.id === `rms-${typeId}-${day}`);
  return r ? r.value : null;
}

export interface Kpis { occupancy: number; adr: number; revpar: number; revenue: number; sold: number; available: number }
export function kpis(stats: Map<string, DayStat[]>, from: number, to: number): Kpis {
  let sold = 0, available = 0, revenue = 0;
  for (let i = from; i <= to; i++) { const t = sumDays(stats, i); sold += t.sold; available += t.total; revenue += t.revenue; }
  return { occupancy: available ? sold / available : 0, adr: sold ? revenue / sold : 0, revpar: available ? revenue / available : 0, revenue, sold, available };
}
