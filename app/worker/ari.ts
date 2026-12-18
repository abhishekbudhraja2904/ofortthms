// Works out what to tell Channex: free rooms per night and the price per night, and only the nights that changed.
// Pure functions (no network), so they can be tested on their own. The scheduled job in index.ts does the sending.
import { nightRate, readPricing, stayFor } from "../src/domain/pricing.ts";
import type { StayLimits } from "../src/domain/pricing.ts";
import { addDays, parseDay } from "../src/domain/availability.ts";

export interface JobRoomType {
  id: string;
  base_rate: number;
  channex_room_type_id: string;
  channex_rate_plan_id: string;
  /** Rooms of this type, and the most adults one room holds. Channex is told both, and told again when they change. */
  count?: number;
  max_adults?: number;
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
export interface Snapshot {
  from: string; a: Record<string, number[]>; r: Record<string, number[]>;
  /** The stay rules per night, as short text such as "m2|x0|s0|c0|d0". Missing in snapshots saved before stay rules existed. */
  q?: Record<string, string[]>;
  /** Rooms per type and adults per room, as last told to Channex. */
  n?: Record<string, number>; o?: Record<string, number>;
}

export interface AvailabilityValue { property_id: string; room_type_id: string; date_from: string; date_to: string; availability: number }
export interface RestrictionValue {
  property_id: string; rate_plan_id: string; date_from: string; date_to: string;
  /** Left out for a night with no price yet (Channex refuses 0). */
  rate?: string;
  min_stay_arrival: number; max_stay: number; stop_sell: boolean; closed_to_arrival: boolean; closed_to_departure: boolean;
}
/** A change to a room type at Channex: how many rooms, how many adults. */
export interface RoomTypeValue { channex_room_type_id: string; count_of_rooms?: number; occ_adults?: number }

/** One night's stay rules as short text, so equal nights compare equal and can be joined into runs. */
export function stayKey(l: StayLimits): string { return `m${l.minStay}|x${l.maxStay}|s${l.stopSell ? 1 : 0}|c${l.noArrival ? 1 : 0}|d${l.noDeparture ? 1 : 0}`; }
const UNLIMITED = "m1|x0|s0|c0|d0";
const parseKey = (k: string): StayLimits => {
  const [m, x, s, c, d] = k.split("|");
  return { minStay: Number(m.slice(1)) || 1, maxStay: Number(x.slice(1)) || 0, stopSell: s === "s1", noArrival: c === "c1", noDeparture: d === "d1" };
};

/** Everything Channex should know right now. */
export function desired(h: JobHotel): Snapshot {
  const pricing = readPricing(h.pricing);
  const a: Record<string, number[]> = {};
  const r: Record<string, number[]> = {};
  const q: Record<string, string[]> = {};
  const n: Record<string, number> = {};
  const o: Record<string, number> = {};
  for (const t of h.room_types) {
    const len = Math.min(h.days, t.avail.length);
    a[t.id] = t.avail.slice(0, len).map((x) => Math.max(0, Math.floor(Number(x) || 0)));
    r[t.id] = Array.from({ length: len }, (_, i) => nightRate(Number(t.base_rate) || 0, addDays(h.from, i), t.id, pricing).rate);
    q[t.id] = Array.from({ length: len }, (_, i) => stayKey(stayFor(addDays(h.from, i), t.id, pricing)));
    if (t.count !== undefined) n[t.id] = Math.max(0, Math.floor(Number(t.count) || 0));
    if (t.max_adults !== undefined) o[t.id] = Math.max(1, Math.floor(Number(t.max_adults) || 1));
  }
  return { from: h.from, a, r, q, n, o };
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

/** Nights where a per-night text value differs from the old snapshot, joined into runs of equal values. */
function textRuns(from: string, now: string[], old: { from: string; vals: string[] } | null): { date_from: string; date_to: string; v: string }[] {
  const out: { date_from: string; date_to: string; v: string }[] = [];
  let cur: { date_from: string; date_to: string; v: string } | null = null;
  for (let i = 0; i < now.length; i++) {
    const d = addDays(from, i);
    let changed = true;
    if (old) { const j = daysBetween(old.from, d); if (j >= 0 && j < old.vals.length && old.vals[j] === now[i]) changed = false; }
    if (!changed) { cur = null; continue; }
    if (cur && cur.v === now[i] && addDays(cur.date_to, 1) === d) cur.date_to = d;
    else { cur = { date_from: d, date_to: d, v: now[i] }; out.push(cur); }
  }
  return out;
}

/**
 * The values to send: only what changed since the snapshot. A price of 0 is never sent (Channex does not accept it).
 * Prices and stay rules go in the same restriction values, so one night is never sent twice. When a night's price and rules
 * changed together or the rules were never sent, the value carries both. Runs are cut where either one changes.
 */
export function changes(h: JobHotel, want: Snapshot): { availability: AvailabilityValue[]; restrictions: RestrictionValue[]; roomTypes: RoomTypeValue[] } {
  const availability: AvailabilityValue[] = [];
  const restrictions: RestrictionValue[] = [];
  const roomTypes: RoomTypeValue[] = [];
  const snap = h.full ? null : h.snapshot;
  for (const t of h.room_types) {
    for (const x of runs(h.from, want.a[t.id] ?? [], snap?.a[t.id] ? { from: snap.from, vals: snap.a[t.id] } : null, () => false)) {
      availability.push({ property_id: h.property_id, room_type_id: t.channex_room_type_id, date_from: x.date_from, date_to: x.date_to, availability: x.v });
    }
    // One combined text per night, so a run is cut wherever the price or the rules change.
    const rate = want.r[t.id] ?? [], rules = want.q?.[t.id] ?? rate.map(() => UNLIMITED);
    const nowKey = rate.map((v, i) => `${v}~${rules[i] ?? UNLIMITED}`);
    const oldRate = snap?.r[t.id], oldRules = snap?.q?.[t.id];
    // A snapshot from before stay rules existed has no rules: treat it as "no rules sent", so rules are sent once.
    const oldKey = oldRate ? oldRate.map((v, i) => `${v}~${oldRules ? (oldRules[i] ?? UNLIMITED) : "unsent"}`) : null;
    // A night with no rules and no price needs nothing, even on a full send.
    for (const x of textRuns(h.from, nowKey, oldKey && snap ? { from: snap.from, vals: oldKey } : null)) {
      const [rv, rk] = x.v.split("~");
      const l = parseKey(rk), price = Number(rv);
      const out: RestrictionValue = {
        property_id: h.property_id, rate_plan_id: t.channex_rate_plan_id, date_from: x.date_from, date_to: x.date_to,
        min_stay_arrival: l.minStay, max_stay: l.maxStay, stop_sell: l.stopSell, closed_to_arrival: l.noArrival, closed_to_departure: l.noDeparture,
      };
      if (price > 0) out.rate = price.toFixed(2);
      restrictions.push(out);
    }
    const wantN = want.n?.[t.id], wantO = want.o?.[t.id];
    if (t.channex_room_type_id && (wantN !== undefined || wantO !== undefined) && (h.full || snap?.n?.[t.id] !== wantN || snap?.o?.[t.id] !== wantO)) {
      const v: RoomTypeValue = { channex_room_type_id: t.channex_room_type_id };
      if (wantN !== undefined && (h.full || snap?.n?.[t.id] !== wantN)) v.count_of_rooms = wantN;
      if (wantO !== undefined && (h.full || snap?.o?.[t.id] !== wantO)) v.occ_adults = wantO;
      roomTypes.push(v);
    }
  }
  return { availability: availability, restrictions: restrictions, roomTypes };
}

/**
 * Channex allows 10 restriction requests and 10 availability requests per minute for each hotel, and a request may hold many values.
 * So: put as many values as fit in each request (500), never send more requests than that in a minute.
 */
export const VALUES_PER_REQUEST = 500;
export const REQUESTS_PER_MINUTE = 10;

/** How many requests this work needs: the number to expect, so the job knows whether it fits in one minute. */
export function requestsNeeded(c: { availability: unknown[]; restrictions: unknown[] }): { availability: number; restrictions: number } {
  return { availability: Math.ceil(c.availability.length / VALUES_PER_REQUEST), restrictions: Math.ceil(c.restrictions.length / VALUES_PER_REQUEST) };
}

/** What to do with a limit response: how many seconds to wait. Uses Retry-After, then the body, then a safe default. */
export function waitSeconds(retryAfter: string | null | undefined, body?: unknown): number {
  const h = Number(retryAfter);
  if (Number.isFinite(h) && h > 0) return Math.min(120, Math.ceil(h));
  const d = (body as { details?: { retry_after?: unknown } } | null | undefined)?.details?.retry_after;
  const b = Number(d);
  if (Number.isFinite(b) && b > 0) return Math.min(120, Math.ceil(b));
  return 60;
}

export function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/**
 * Keeps one hotel inside Channex's limit: no more than 10 requests of one kind in any 60 seconds.
 * Ask `before(kind)` before each request; it waits (using `sleep`) only when the limit has been reached.
 * Pure apart from the clock and sleep it is given, so it can be tested without waiting.
 */
export class Limiter {
  private sent: Record<string, number[]> = {};
  /** Total seconds this limiter has waited, so a job can give up instead of waiting for ever. */
  waited = 0;
  private now: () => number;
  private sleep: (ms: number) => Promise<void>;
  private limit: number;
  private maxWaitSeconds: number;
  constructor(now: () => number, sleep: (ms: number) => Promise<void>, limit = REQUESTS_PER_MINUTE, maxWaitSeconds = 110) {
    this.now = now; this.sleep = sleep; this.limit = limit; this.maxWaitSeconds = maxWaitSeconds;
  }
  /** Returns true when it is fine to send; false when waiting would go over the most this job may wait. */
  async before(kind: string): Promise<boolean> {
    const list = (this.sent[kind] ??= []);
    const t = this.now();
    while (list.length && t - list[0] >= 60_000) list.shift();
    if (list.length >= this.limit) {
      const ms = 60_000 - (t - list[0]) + 250;
      if (this.waited + ms / 1000 > this.maxWaitSeconds) return false;
      this.waited += ms / 1000;
      await this.sleep(ms);
      return this.before(kind);
    }
    list.push(this.now());
    return true;
  }
  /** Channex said slow down: wait as long as it asked, once. False when that is too long for this job. */
  async slowDown(seconds: number): Promise<boolean> {
    if (this.waited + seconds > this.maxWaitSeconds) return false;
    this.waited += seconds;
    await this.sleep(seconds * 1000);
    return true;
  }
}
