// The tape chart: which booking sits on which room on which days. Pure, so it can be tested.
import type { BoardRoom, Day, ReservationRow } from "./types.ts";
import { addDays } from "./availability.ts";

export interface Bar {
  res: ReservationRow;
  /** Position inside the shown days, in days. A booking runs from the middle of its check-in day to the middle of its check-out day. */
  start: number;
  end: number;
  /** The booking began before, or ends after, the days shown. */
  cutLeft: boolean;
  cutRight: boolean;
}
export interface TapeRow { key: string; room: BoardRoom | null; typeId: string; typeName: string; lanes: Bar[][] }
export interface Tape { days: Day[]; rows: TapeRow[]; freePerDay: number[] }

export const dayList = (from: Day, n: number): Day[] => Array.from({ length: n }, (_, i) => addDays(from, i));
const index = (days: Day[], d: Day) => (d < days[0] ? -1 : d > days[days.length - 1] ? days.length : days.indexOf(d));

/** Put bars that overlap on different lines, so none hides another. */
function pack(bars: Bar[]): Bar[][] {
  const lanes: Bar[][] = [];
  for (const b of [...bars].sort((x, y) => x.start - y.start || x.end - y.end)) {
    const lane = lanes.find((l) => l[l.length - 1].end <= b.start);
    if (lane) lane.push(b); else lanes.push([b]);
  }
  return lanes.length ? lanes : [[]];
}

export function buildTape(days: Day[], rooms: BoardRoom[], reservations: ReservationRow[]): Tape {
  const n = days.length;
  const first = days[0], last = days[n - 1];
  const bars = new Map<string, Bar[]>();   // room id, or "type:<id>" for bookings with no room yet
  for (const r of reservations) {
    if (r.status !== "booked" && r.status !== "checked_in") continue;
    if (r.check_out <= first || r.check_in > last) continue;
    const a = index(days, r.check_in), b = index(days, r.check_out);
    const bar: Bar = { res: r, start: Math.max(a, 0) + (r.check_in < first ? 0 : 0.5), end: Math.min(b, n) + (r.check_out > last ? 0 : 0.5), cutLeft: r.check_in < first, cutRight: r.check_out > last };
    if (bar.end > n) bar.end = n;
    const key = r.room_id ?? `type:${r.room_type_id}`;
    bars.set(key, [...(bars.get(key) ?? []), bar]);
  }
  const sorted = [...rooms].sort((x, y) => x.type_name.localeCompare(y.type_name) || x.number.localeCompare(y.number, undefined, { numeric: true }));
  const rows: TapeRow[] = [];
  const types = [...new Map(sorted.map((r) => [r.room_type_id, r.type_name])).entries()];
  for (const [typeId, typeName] of types) {
    for (const room of sorted.filter((r) => r.room_type_id === typeId))
      rows.push({ key: room.room_id, room, typeId, typeName, lanes: pack(bars.get(room.room_id) ?? []) });
    const loose = bars.get(`type:${typeId}`);
    if (loose?.length) rows.push({ key: `type:${typeId}`, room: null, typeId, typeName, lanes: pack(loose) });
  }
  // Rooms free on each night: not out of order and nobody sleeping there that night.
  const usable = rooms.filter((r) => r.status !== "out_of_order").length;
  const freePerDay = days.map((d) => {
    let used = 0;
    for (const list of bars.values()) for (const b of list) if (b.res.check_in <= d && b.res.check_out > d) used += 1;
    return Math.max(usable - used, 0);
  });
  return { days, rows, freePerDay };
}
