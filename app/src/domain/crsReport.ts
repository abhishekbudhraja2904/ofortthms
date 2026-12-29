// Central reservation report: where the revenue came from (booking channels), how the hotel performed
// (occupancy, average rate, revenue per room) against the period before, and plain suggestions.
// Revenue is nights x rate before tax. A stay is counted only for the nights that fall inside the period.
import type { Day, ReservationRow } from "./types.ts";
import { addDays } from "./availability.ts";
import { isSite, sourceLabel } from "./sources.ts";
import { toCsv } from "./csv.ts";

export interface Perf { nights: number; revenue: number; available: number; occupancy: number; adr: number; revpar: number }
export interface ChannelRow { source: string; label: string; bookings: number; nights: number; revenue: number; share: number; adr: number; commissionPct: number | null; commission: number; net: number; arrivals: number; lost: number; lostPct: number }
export interface TypeRow { typeId: string; name: string; rooms: number; nights: number; revenue: number; occupancy: number; adr: number }
export interface Tip { tone: "good" | "watch" | "act"; title: string; detail: string }
export interface CrsReport { from: Day; to: Day; days: number; now: Perf; before: Perf; channels: ChannelRow[]; types: TypeRow[]; direct: { share: number; revenue: number }; commissionTotal: number; netRevenue: number; tips: Tip[] }

const daysBetween = (a: Day, b: Day) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const r2 = (n: number) => Math.round(n * 100) / 100;
const rs = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
const pc = (n: number) => Math.round(n * 100) + "%";
const LIVE = new Set(["booked", "checked_in", "checked_out"]);
export const DIRECT = new Set(["walk_in", "phone", "website"]);

/** Nights of one stay that fall in from..to (both included). */
export function nightsIn(r: Pick<ReservationRow, "check_in" | "check_out">, from: Day, to: Day): number {
  const a = r.check_in > from ? r.check_in : from;
  const end = addDays(to, 1);
  const b = r.check_out < end ? r.check_out : end;
  return Math.max(0, daysBetween(a, b));
}

export function perf(rows: ReservationRow[], from: Day, to: Day, rooms: number): Perf {
  let nights = 0, revenue = 0;
  for (const r of rows) { if (!LIVE.has(r.status)) continue; const n = nightsIn(r, from, to); nights += n; revenue += n * r.nightly_rate; }
  const available = rooms * (daysBetween(from, to) + 1);
  return { nights, revenue: r2(revenue), available, occupancy: available ? nights / available : 0, adr: nights ? r2(revenue / nights) : 0, revpar: available ? r2(revenue / available) : 0 };
}

export function buildCrsReport(rows: ReservationRow[], from: Day, to: Day, rooms: number, roomsByType: Map<string, { name: string; rooms: number }>, commission: Record<string, number>): CrsReport {
  const days = daysBetween(from, to) + 1;
  const prevTo = addDays(from, -1), prevFrom = addDays(prevTo, -(days - 1));
  const now = perf(rows, from, to, rooms), before = perf(rows, prevFrom, prevTo, rooms);

  const ch = new Map<string, ChannelRow>();
  const get = (s: string) => { let c = ch.get(s); if (!c) { c = { source: s, label: sourceLabel(s), bookings: 0, nights: 0, revenue: 0, share: 0, adr: 0, commissionPct: commission[s] ?? null, commission: 0, net: 0, arrivals: 0, lost: 0, lostPct: 0 }; ch.set(s, c); } return c; };
  const tp = new Map<string, TypeRow>();
  for (const [id, t] of roomsByType) tp.set(id, { typeId: id, name: t.name, rooms: t.rooms, nights: 0, revenue: 0, occupancy: 0, adr: 0 });
  for (const r of rows) {
    if (r.check_in >= from && r.check_in <= to) { const c = get(r.source); c.arrivals++; if (r.status === "cancelled" || r.status === "no_show") c.lost++; }
    if (!LIVE.has(r.status)) continue;
    const n = nightsIn(r, from, to); if (!n) continue;
    const c = get(r.source); c.bookings++; c.nights += n; c.revenue += n * r.nightly_rate;
    const t = tp.get(r.room_type_id); if (t) { t.nights += n; t.revenue += n * r.nightly_rate; }
  }
  const total = [...ch.values()].reduce((a, c) => a + c.revenue, 0);
  let commissionTotal = 0;
  for (const c of ch.values()) {
    c.revenue = r2(c.revenue); c.share = total ? c.revenue / total : 0; c.adr = c.nights ? r2(c.revenue / c.nights) : 0;
    c.commission = c.commissionPct ? r2(c.revenue * c.commissionPct / 100) : 0; c.net = r2(c.revenue - c.commission); commissionTotal += c.commission;
    c.lostPct = c.arrivals ? c.lost / c.arrivals : 0;
  }
  const channels = [...ch.values()].filter((c) => c.bookings > 0 || c.arrivals > 0).sort((a, b) => b.revenue - a.revenue);
  const types = [...tp.values()].map((t) => ({ ...t, revenue: r2(t.revenue), occupancy: t.rooms ? t.nights / (t.rooms * days) : 0, adr: t.nights ? r2(t.revenue / t.nights) : 0 })).sort((a, b) => b.revenue - a.revenue);
  const directRev = channels.filter((c) => DIRECT.has(c.source)).reduce((a, c) => a + c.revenue, 0);
  const rep: CrsReport = { from, to, days, now, before, channels, types, direct: { share: total ? directRev / total : 0, revenue: r2(directRev) }, commissionTotal: r2(commissionTotal), netRevenue: r2(total - commissionTotal), tips: [] };
  rep.tips = suggest(rep);
  return rep;
}

/** Plain suggestions from the numbers. Each one says what was seen, so the owner can judge it. */
export function suggest(r: CrsReport): Tip[] {
  const tips: Tip[] = [];
  if (r.now.nights === 0) return [{ tone: "watch", title: "No stays in this period", detail: "Pick a period that has bookings to get suggestions." }];
  const live = r.channels.filter((c) => c.bookings > 0);

  const noPct = live.filter((c) => isSite(c.source) && c.commissionPct === null && c.share >= 0.05);
  if (noPct.length) tips.push({ tone: "watch", title: "Enter the commission for " + noPct.map((c) => c.label).join(", "), detail: "Without it the report shows these sites as if they cost nothing, so what you keep is overstated. Set it under Rates and items." });

  const heavy = live.filter((c) => c.share >= 0.4 && (c.commissionPct ?? 0) >= 12).sort((a, b) => b.share - a.share)[0];
  if (heavy) tips.push({ tone: "act", title: `${heavy.label} is ${pc(heavy.share)} of your revenue at ${heavy.commissionPct}% commission`, detail: `That cost ${rs(heavy.commission)} in this period. Depending on one site is risky: a rank drop or a dispute hits most of your income. Offer repeat guests and callers a direct rate, and keep your own website's price a little below the site's.` });

  const otaRev = live.filter((c) => isSite(c.source)).reduce((a, c) => a + c.revenue, 0);
  if (r.direct.share < 0.3 && otaRev > 0 && r.commissionTotal > 0) {
    const moved = otaRev * 0.1; const avg = r.commissionTotal / otaRev;
    tips.push({ tone: "act", title: `Only ${pc(r.direct.share)} of revenue is direct`, detail: `Moving 10% of site bookings to direct (about ${rs(moved)}) would save about ${rs(moved * avg)} a period in commission. Ask every guest to book direct next time, and put a WhatsApp booking link at the front desk.` });
  } else if (r.direct.share >= 0.5) tips.push({ tone: "good", title: `${pc(r.direct.share)} of revenue is direct`, detail: "That keeps commission low. Keep your website and phone rates the best on offer." });

  for (const c of live.filter((c) => c.arrivals >= 4 && c.lostPct >= 0.25).sort((a, b) => b.lostPct - a.lostPct).slice(0, 2))
    tips.push({ tone: "watch", title: `${pc(c.lostPct)} of ${c.label} bookings were cancelled or no-shows`, detail: `${c.lost} of ${c.arrivals} arrivals. Ask for an advance, or use a stricter cancellation policy on this channel, so empty rooms are not left unsold.` });

  for (const c of live.filter((c) => c.bookings >= 5 && r.now.adr > 0 && c.adr <= r.now.adr * 0.9 && c.share >= 0.1).slice(0, 2))
    tips.push({ tone: "watch", title: `${c.label} sells ${pc(1 - c.adr / r.now.adr)} below your average rate`, detail: `${rs(c.adr)} a night against ${rs(r.now.adr)} overall. Check the rate and any discount or offer running on that site.` });

  const hot = r.types.filter((t) => t.rooms > 0 && t.occupancy >= 0.85);
  for (const t of hot.slice(0, 2)) tips.push({ tone: "act", title: `${t.name} was ${pc(t.occupancy)} full`, detail: "Nearly sold out. A higher rate for this room type on the busiest nights would earn more. See Rate suggestions." });
  const cold = r.types.filter((t) => t.rooms > 0 && t.occupancy < 0.35 && r.now.occupancy > 0);
  for (const t of cold.slice(0, 2)) tips.push({ tone: "watch", title: `${t.name} was only ${pc(t.occupancy)} full`, detail: "Rooms are going empty. Offer it as a free upgrade, a package with breakfast, or a lower rate on quiet days." });

  const dOcc = r.now.occupancy - r.before.occupancy;
  if (r.before.nights > 0) {
    if (dOcc <= -0.1) tips.push({ tone: "act", title: `Occupancy fell ${Math.round(-dOcc * 100)} points against the period before`, detail: `${pc(r.now.occupancy)} now, ${pc(r.before.occupancy)} before. Look at Rate suggestions for quiet nights and push offers on the sites you use.` });
    else if (dOcc >= 0.1) tips.push({ tone: "good", title: `Occupancy rose ${Math.round(dOcc * 100)} points`, detail: `${pc(r.now.occupancy)} now, ${pc(r.before.occupancy)} before. With more rooms filling, test slightly higher rates on the fullest nights.` });
    if (r.before.adr > 0 && r.now.adr <= r.before.adr * 0.92) tips.push({ tone: "watch", title: `Average rate fell ${Math.round((1 - r.now.adr / r.before.adr) * 100)}%`, detail: `${rs(r.now.adr)} now, ${rs(r.before.adr)} before. Check whether discounts or the mix of channels is pulling it down.` });
    if (dOcc >= 0.05 && r.before.adr > 0 && r.now.adr < r.before.adr) tips.push({ tone: "watch", title: "You filled more rooms but earned less per room", detail: "Occupancy went up while the average rate went down. Some of the extra rooms may have been sold too cheaply." });
  }
  if (!tips.some((t) => t.tone !== "good")) tips.push({ tone: "good", title: "Nothing unusual to flag", detail: "Channels, rates and occupancy look in line for this period." });
  return tips;
}

export function crsCsv(r: CrsReport): string {
  const rows: (string | number | null)[][] = [];
  rows.push(["Period", `${r.from} to ${r.to}`, "", "", "", "", "", "", "", "", ""]);
  rows.push(["Occupancy", Math.round(r.now.occupancy * 1000) / 10 + "%", "Average rate", r.now.adr, "Revenue per available room", r.now.revpar, "Revenue", r.now.revenue, "Commission", r.commissionTotal, ""]);
  rows.push([]);
  rows.push(["Channel", "Bookings", "Nights", "Revenue", "Share %", "Average rate", "Commission %", "Commission", "Net revenue", "Cancelled or no-show", "Arrivals"]);
  for (const c of r.channels) rows.push([c.label, c.bookings, c.nights, c.revenue, Math.round(c.share * 1000) / 10, c.adr, c.commissionPct, c.commission, c.net, c.lost, c.arrivals]);
  rows.push([]);
  rows.push(["Room type", "Rooms", "Nights sold", "Revenue", "Occupancy %", "Average rate", "", "", "", "", ""]);
  for (const t of r.types) rows.push([t.name, t.rooms, t.nights, t.revenue, Math.round(t.occupancy * 1000) / 10, t.adr, "", "", "", "", ""]);
  rows.push([]);
  rows.push(["Suggestion", "Detail", "", "", "", "", "", "", "", "", ""]);
  for (const t of r.tips) rows.push([t.title, t.detail, "", "", "", "", "", "", "", "", ""]);
  return toCsv([], rows).replace(/^\uFEFF\r\n/, "\uFEFF");
}
