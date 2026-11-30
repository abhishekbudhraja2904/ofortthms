// Date and availability rules. These mirror the database (0001 exclusion constraint,
// 0004 available_rooms) so the screens can warn early; the database stays the final judge.
import type { Day } from "./types.ts";

export function parseDay(d: Day): number {
  const [y, m, dd] = d.split("-").map(Number);
  return Date.UTC(y, m - 1, dd);
}

export function formatDay(ms: number): Day {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

export function addDays(d: Day, n: number): Day {
  return formatDay(parseDay(d) + n * 86400000);
}

export function nightsBetween(checkIn: Day, checkOut: Day): number {
  return Math.round((parseDay(checkOut) - parseDay(checkIn)) / 86400000);
}

/** Stays are half-open: the check-out day is free for the next arrival. */
export function overlaps(aIn: Day, aOut: Day, bIn: Day, bOut: Day): boolean {
  return aIn < bOut && bIn < aOut;
}

export interface Occupancy {
  room_id: string | null;
  status: string;
  check_in: Day;
  check_out: Day;
}

export function isActive(status: string): boolean {
  return status === "booked" || status === "checked_in";
}

export function roomIsFree(roomId: string, bookings: Occupancy[], checkIn: Day, checkOut: Day): boolean {
  return !bookings.some(
    (b) => b.room_id === roomId && isActive(b.status) && overlaps(b.check_in, b.check_out, checkIn, checkOut),
  );
}

/** Indian-style money for screens: 1,23,456 */
export function inr(n: number): string {
  return "₹" + Math.round(n).toLocaleString("en-IN");
}

/** Today's date at the hotel (India by default), as "YYYY-MM-DD". */
export function todayIn(tz = "Asia/Kolkata"): Day {
  return new Date().toLocaleDateString("en-CA", { timeZone: tz });
}
