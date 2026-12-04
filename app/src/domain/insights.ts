// Room performance numbers for the Reports page: average rate, revenue per room, agent commission.
// Pure functions over the booking list, so the demo and the real database add up the same way.
import type { Day, ReservationRow } from "./types.ts";
import { addDays, nightsBetween } from "./availability.ts";
import { sourceLabel } from "./sources.ts";

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Nights of this stay that fall on the days from..to (both included). */
export function nightsIn(r: Pick<ReservationRow, "check_in" | "check_out">, from: Day, to: Day): number {
  const a = r.check_in > from ? r.check_in : from;
  const end = addDays(to, 1);
  const b = r.check_out < end ? r.check_out : end;
  return Math.max(0, nightsBetween(a, b));
}

export interface Insights {
  roomNights: number;
  roomRevenue: number;
  /** Average daily rate: room revenue per room-night sold. */
  adr: number;
  /** Revenue per available room: room revenue per room-night that could have been sold. */
  revpar: number;
  occupancyPct: number;
  byType: Array<{ type: string; nights: number; revenue: number; adr: number }>;
  byRoom: Array<{ room: string; nights: number; revenue: number }>;
  commission: Array<{ source: string; label: string; bookings: number; value: number; pct: number; amount: number }>;
  commissionTotal: number;
}

/** Only stays that happened (checked in or out) count as sold. Revenue is before tax. */
export function buildInsights(rows: ReservationRow[], from: Day, to: Day, roomsInService: number, commissionPct: Record<string, number> = {}): Insights {
  const days = Math.max(1, nightsBetween(from, addDays(to, 1)));
  const sold = rows.filter((r) => (r.status === "checked_in" || r.status === "checked_out") && nightsIn(r, from, to) > 0);
  const type = new Map<string, { type: string; nights: number; revenue: number }>();
  const room = new Map<string, { room: string; nights: number; revenue: number }>();
  const src = new Map<string, { bookings: number; value: number }>();
  let nights = 0, revenue = 0;
  for (const r of sold) {
    const n = nightsIn(r, from, to), v = n * r.nightly_rate;
    nights += n; revenue += v;
    const t = type.get(r.type_name) ?? { type: r.type_name, nights: 0, revenue: 0 }; t.nights += n; t.revenue += v; type.set(r.type_name, t);
    if (r.room_number) { const x = room.get(r.room_number) ?? { room: r.room_number, nights: 0, revenue: 0 }; x.nights += n; x.revenue += v; room.set(r.room_number, x); }
    const s = src.get(r.source) ?? { bookings: 0, value: 0 }; s.bookings += 1; s.value += v; src.set(r.source, s);
  }
  const available = roomsInService * days;
  const commission = [...src.entries()]
    .filter(([id]) => (commissionPct[id] ?? 0) > 0)
    .map(([id, s]) => ({ source: id, label: sourceLabel(id), bookings: s.bookings, value: r2(s.value), pct: commissionPct[id], amount: r2((s.value * commissionPct[id]) / 100) }))
    .sort((a, b) => b.amount - a.amount);
  return {
    roomNights: nights, roomRevenue: r2(revenue),
    adr: nights ? r2(revenue / nights) : 0,
    revpar: available ? r2(revenue / available) : 0,
    occupancyPct: available ? Math.round((nights / available) * 100) : 0,
    byType: [...type.values()].map((t) => ({ ...t, revenue: r2(t.revenue), adr: t.nights ? r2(t.revenue / t.nights) : 0 })).sort((a, b) => b.revenue - a.revenue),
    byRoom: [...room.values()].map((x) => ({ ...x, revenue: r2(x.revenue) })).sort((a, b) => b.revenue - a.revenue),
    commission, commissionTotal: r2(commission.reduce((s, c) => s + c.amount, 0)),
  };
}

export interface StaffTotal { staff: string; payments: number; received: number; refunded: number; net: number }
/** Money taken by each person over a period (from the payments export). */
export function collectionsByStaff(payments: Array<{ kind: "payment" | "refund"; amount: number; staff?: string }>): StaffTotal[] {
  const m = new Map<string, StaffTotal>();
  for (const p of payments) {
    const k = p.staff?.trim() || "Not recorded";
    const t = m.get(k) ?? { staff: k, payments: 0, received: 0, refunded: 0, net: 0 };
    if (p.kind === "payment") { t.received += p.amount; t.payments += 1; } else t.refunded += p.amount;
    m.set(k, t);
  }
  return [...m.values()].map((t) => ({ ...t, received: r2(t.received), refunded: r2(t.refunded), net: r2(t.received - t.refunded) })).sort((a, b) => b.net - a.net);
}
