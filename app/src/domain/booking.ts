// Pure helpers for the booking engine (the guest's booking page). The database does the real work and the real pricing;
// these are for the demo copy, the screens and the tests.
import type { Day } from "./types.ts";
import { addDays, isActive, nightsBetween, overlaps } from "./availability.ts";

export const WEB_MAX_NIGHTS = 30;

/** Why these dates cannot be booked online, or null when they are fine. */
export function webDatesProblem(today: Day, checkIn: Day, checkOut: Day): string | null {
  if (!checkIn || !checkOut) return "Please choose your dates.";
  if (checkIn < today) return "Check-in cannot be in the past.";
  const n = nightsBetween(checkIn, checkOut);
  if (!(n > 0)) return "Check-out must be after check-in.";
  if (n > WEB_MAX_NIGHTS) return `Online booking is for up to ${WEB_MAX_NIGHTS} nights. Please call the hotel for a longer stay.`;
  return null;
}

/** Rooms of one type that are free for the whole stay: the lowest number free on any night. */
export function freeForStay(roomsInService: number, bookings: Array<{ status: string; check_in: Day; check_out: Day }>, checkIn: Day, checkOut: Day): number {
  let low = roomsInService;
  for (let d = checkIn; d < checkOut; d = addDays(d, 1)) {
    const used = bookings.filter((b) => isActive(b.status) && overlaps(b.check_in, b.check_out, d, addDays(d, 1))).length;
    low = Math.min(low, Math.max(0, roomsInService - used));
  }
  return low;
}

/** The small box a hotel pastes onto its own website. */
export function embedSnippet(url: string, height = 860): string {
  const safe = url.replace(/"/g, "");
  return `<iframe src="${safe}" title="Book a room" style="width:100%;max-width:520px;height:${height}px;border:0;border-radius:12px" loading="lazy"></iframe>`;
}
