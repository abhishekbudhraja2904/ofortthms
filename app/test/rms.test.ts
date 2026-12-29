import assert from "node:assert/strict";
import { acceptSuggestion, acceptedRate, dayStats, dowProfile, kpis, occupancyMove, pruneRms, readRms, revertSuggestion, suggestRate, withoutRms, DEFAULT_RMS } from "../src/domain/rms.ts";
import { nightRate, readPricing, type Pricing } from "../src/domain/pricing.ts";
import type { ReservationRow } from "../src/domain/types.ts";

const res = (o: Partial<ReservationRow>): ReservationRow => ({ id: Math.random().toString(), status: "booked", source: "walk_in", check_in: "2026-12-30", check_out: "2026-12-31", nights: 1, adults: 2, nightly_rate: 3000, advance_expected: 0, notes: null, guest_id: "g", guest_name: "G", guest_phone: null, room_type_id: "t1", type_name: "Std", room_id: null, room_number: null, ...o } as ReservationRow);
const days = ["2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01"];

// 1. rooms sold per night: check-out night is free, cancelled bookings do not count
{
  const s = dayStats([res({ check_in: "2026-12-29", check_out: "2026-12-31" }), res({ status: "cancelled" }), res({ check_in: "2026-12-30", check_out: "2027-01-02", nightly_rate: 4000 })], new Map([["t1", 4]]), days);
  const row = s.get("t1")!;
  assert.deepEqual(row.map((x) => x.sold), [1, 2, 1, 1]);
  assert.equal(row[1].revenue, 7000);
  const k = kpis(s, 0, 3); assert.equal(k.sold, 5); assert.equal(k.available, 16); assert.equal(Math.round(k.adr), Math.round(18000 / 5));
}

// 2. the weekday profile
{
  const past = ["2026-12-21", "2026-12-22", "2026-12-28", "2026-12-29"]; // Mon, Tue, Mon, Tue
  const stats = new Map([["t1", [{ sold: 4, total: 4, revenue: 0 }, { sold: 0, total: 4, revenue: 0 }, { sold: 4, total: 4, revenue: 0 }, { sold: 0, total: 4, revenue: 0 }]]]);
  const p = dowProfile(past, stats);
  assert.equal(p.avg[1], 1); assert.equal(p.avg[2], 0); assert.equal(p.overall, 0.5); assert.equal(p.avg[0], null);
}

// 3. occupancy rules by lead time
assert.equal(occupancyMove(0.9, 1).pct, 15); assert.equal(occupancyMove(0.75, 2).pct, 8); assert.equal(occupancyMove(0.1, 1).pct, -10);
assert.equal(occupancyMove(0.75, 10).pct, 10); assert.equal(occupancyMove(0.55, 10).pct, 4); assert.equal(occupancyMove(0.05, 6).pct, -8); assert.equal(occupancyMove(0.05, 10).pct, 0);
assert.equal(occupancyMove(0.6, 30).pct, 6); assert.equal(occupancyMove(0.35, 30).pct, 2); assert.equal(occupancyMove(0.1, 30).pct, 0);

// 4. a suggestion, with reasons, limits and rounding
const P: Pricing = { rules: [], meals: [] };
const base = { today: "2026-12-29", typeId: "t1", typeName: "Std", baseRate: 3000, pricing: P, dow: { avg: Array(7).fill(null), overall: null } as any };
{
  const s = suggestRate({ ...base, day: "2026-12-30", sold: 4, total: 4, rms: DEFAULT_RMS });
  assert.equal(s.direction, "raise"); assert.equal(s.suggested, 3450); assert.equal(s.current, 3000); assert.match(s.reasons[0], /100% full/);
  const q = suggestRate({ ...base, day: "2026-12-30", sold: 1, total: 4, rms: DEFAULT_RMS });
  assert.equal(q.direction, "lower"); assert.equal(q.suggested, 2700);
  const h = suggestRate({ ...base, day: "2026-12-30", sold: 2, total: 4, rms: DEFAULT_RMS });
  assert.equal(h.direction, "hold"); assert.equal(h.suggested, 3000);
  // limits and the change cap
  const cap = suggestRate({ ...base, day: "2026-12-30", sold: 4, total: 4, rms: { ...DEFAULT_RMS, maxChangePct: 10 } });
  assert.equal(cap.suggested, 3300); assert.ok(cap.reasons.some((r) => /limited to 10%/.test(r)));
  const mx = suggestRate({ ...base, day: "2026-12-30", sold: 4, total: 4, rms: { ...DEFAULT_RMS, limits: { t1: { max: 3200 } } } });
  assert.equal(mx.suggested, 3200);
  const mn = suggestRate({ ...base, day: "2026-12-30", sold: 1, total: 4, rms: { ...DEFAULT_RMS, limits: { t1: { min: 2900 } } } });
  assert.equal(mn.suggested, 2900);
  // events add to the move; nearby hotels hold a high price down unless nearly full
  const ev = suggestRate({ ...base, day: "2027-01-10", sold: 1, total: 4, rms: { ...DEFAULT_RMS, events: [{ id: "e", name: "Wedding season", from: "2027-01-09", to: "2027-01-11", liftPct: 12 }] } });
  assert.equal(ev.suggested, 3350); assert.match(ev.reasons[0], /Wedding season/);
  const comp = suggestRate({ ...base, day: "2026-12-30", sold: 3, total: 4, rms: { ...DEFAULT_RMS, comps: [{ id: "c", day: "2026-12-30", name: "Rival", rate: 2400 }] } });
  assert.equal(comp.suggested, 2750); assert.ok(comp.reasons.some((r) => /Nearby hotels/.test(r)));
  const comp2 = suggestRate({ ...base, day: "2026-12-30", sold: 4, total: 4, rms: { ...DEFAULT_RMS, comps: [{ id: "c", day: "2026-12-30", name: "Rival", rate: 2400 }] } });
  assert.equal(comp2.suggested, 3450);                                                      // nearly full: the nearby rate does not hold it down
  // weekday pattern
  const wd = suggestRate({ ...base, day: "2027-01-02", sold: 1, total: 4, rms: DEFAULT_RMS, dow: { avg: [0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.9], overall: 0.5 } });
  assert.equal(wd.direction, "raise"); assert.match(wd.reasons[0], /Saturdays are usually busier/);
}

// 5. accepting makes a one-night rule that wins over a wider season; accepting again replaces it; the next suggestion is measured against the normal rate
{
  const season = { id: "s1", name: "Diwali", kind: "season" as const, from: "2026-12-20", to: "2027-01-05", typeId: "t1", mode: "percent" as const, value: 20 };
  const p0: Pricing = { rules: [season], meals: [] };
  const sug = suggestRate({ ...base, pricing: p0, day: "2026-12-30", sold: 4, total: 4, rms: DEFAULT_RMS });
  assert.equal(sug.current, 3600); assert.equal(sug.suggested, 4150);                       // 3600 * 1.15 = 4140, rounded to 50
  const p1 = acceptSuggestion(p0, sug);
  assert.equal(nightRate(3000, "2026-12-30", "t1", p1).rate, 4150); assert.equal(nightRate(3000, "2026-12-31", "t1", p1).rate, 3600);
  assert.equal(acceptedRate(p1, "t1", "2026-12-30"), 4150);
  const again = suggestRate({ ...base, pricing: p1, day: "2026-12-30", sold: 4, total: 4, rms: DEFAULT_RMS });
  assert.equal(again.current, 3600);                                                         // not compounding on its own earlier suggestion
  const p2 = acceptSuggestion(p1, { ...again, suggested: 4000 });
  assert.equal(p2.rules.filter((r) => r.id.startsWith("rms-")).length, 1); assert.equal(nightRate(3000, "2026-12-30", "t1", p2).rate, 4000);
  assert.equal(nightRate(3000, "2026-12-30", "t1", revertSuggestion(p2, "t1", "2026-12-30")).rate, 3600);
  assert.equal(withoutRms(p2).rules.length, 1);
  assert.equal(pruneRms(p2, "2026-12-31").rules.length, 1);                                  // the 30 Dec suggestion is past by 31 Dec
  assert.equal(readPricing({ rules: [], meals: [], rms: { maxChangePct: 20 } }).rms?.maxChangePct, 20);
}

// 6. reading saved settings is forgiving
{
  const r = readRms({ maxChangePct: 500, events: [{ id: "x" }, { id: "e", name: "n", from: "2027-01-01", to: "2027-01-02", liftPct: 5 }], comps: [{ day: "2027-01-01", rate: 0 }, { id: "c", day: "2027-01-01", name: "n", rate: 2000 }] });
  assert.equal(r.maxChangePct, 60); assert.equal(r.events.length, 1); assert.equal(r.comps.length, 1);
  assert.deepEqual(readRms(null).limits, {});
}
console.log("rms: ok");
