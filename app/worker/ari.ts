// Works out what to tell Channex: free rooms per night and the price per night, and only the nights that changed.
// Pure functions (no network), so they can be tested on their own. The scheduled job in index.ts does the sending.
import { nightRate, readPricing } from "../src/domain/pricing.ts";
import { addDays, parseDay } from "../src/domain/availability.ts";

export interface JobRoomType {
  id: string;
  base_rate: number;
  channex_room_type_id: string;
  channex_rate_plan_id: string;
  /** Free rooms for each night, starting at `from`. */
  avail: number[];
}
export interface JobHotel {
  hotel_id: string;
  name: string;
  property_id: string;
  seq: number;
  full: boolean;
  from: string;
  days: number;
  pricing: unknown;
  snapshot: Snapshot | null;
  room_types: JobRoomType[];
}
/** What Channex was last told. `a` is free rooms and `r` is the price in rupees, per HMS room type id, one number per night from `from`. */
export interface Snapshot { from: string; a: Record<string, number[]>; r: Record<string, number[]> }

export interface AvailabilityValue { property_id: string; room_type_id: string; date_from: string; date_to: string; availability: number }
export interface RestrictionValue { property_id: string; rate_plan_id: string; date_from: string; date_to: string; rate: string }

/** Everything Channex should know right now. */
export function desired(h: JobHotel): Snapshot {
  const pricing = readPricing(h.pricing);
  const a: Record<string, number[]> = {};
  const r: Record<string, number[]> = {};
  for (const t of h.room_types) {
    const n = Math.min(h.days, t.avail.length);
    a[t.id] = t.avail.slice(0, n).map((x) => Math.max(0, Math.floor(Number(x) || 0)));
    r[t.id] = Array.from({ length: n }, (_, i) => nightRate(Number(t.base_rate) || 0, addDays(h.from, i), t.id, pricing).rate);
  }
  return { from: h.from, a, r };
}

const daysBetween = (a: string, b: string) => Math.round((parseDay(b) - parseDay(a)) / 86400000);

/** Nights whose value differs from the last snapshot (every night when there is no snapshot), joined into runs of equal values. */
function runs(from: string, now: number[], old: { from: string; vals: number[] } | null, skip: (v: number) => boolean): { date_from: string; date_to: string; v: number }[] {
  const out: { date_from: string; date_to: string; v: number }[] = [];
  let cur: { date_from: string; date_to: string; v: number } | null = null;
  for (let i = 0; i < now.length; i++) {
    const v = now[i];
    const d = addDays(from, i);
    let changed = true;
    if (old) {
      const j = daysBetween(old.from, d);
      if (j >= 0 && j < old.vals.length && old.vals[j] === v) changed = false;
    }
    if (!changed || skip(v)) { cur = null; continue; }
    if (cur && cur.v === v && addDays(cur.date_to, 1) === d) cur.date_to = d;
    else { cur = { date_from: d, date_to: d, v }; out.push(cur); }
  }
  return out;
}

/** The values to send: only what changed since the snapshot. A price of 0 is never sent (Channex does not accept it). */
export function changes(h: JobHotel, want: Snapshot): { availability: AvailabilityValue[]; restrictions: RestrictionValue[] } {
  const availability: AvailabilityValue[] = [];
  const restrictions: RestrictionValue[] = [];
  const snap = h.full ? null : h.snapshot;
  for (const t of h.room_types) {
    for (const x of runs(h.from, want.a[t.id] ?? [], snap?.a[t.id] ? { from: snap.from, vals: snap.a[t.id] } : null, () => false)) {
      availability.push({ property_id: h.property_id, room_type_id: t.channex_room_type_id, date_from: x.date_from, date_to: x.date_to, availability: x.v });
    }
    for (const x of runs(h.from, want.r[t.id] ?? [], snap?.r[t.id] ? { from: snap.from, vals: snap.r[t.id] } : null, (v) => !(v > 0))) {
      restrictions.push({ property_id: h.property_id, rate_plan_id: t.channex_rate_plan_id, date_from: x.date_from, date_to: x.date_to, rate: x.v.toFixed(2) });
    }
  }
  return { availability, restrictions };
}

export function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}
