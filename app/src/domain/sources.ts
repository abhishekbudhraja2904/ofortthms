// Where a booking came from. "online" is kept for bookings saved before the sites were listed.
import type { ReservationRow, ReservationSource } from "./types.ts";

export const SOURCES: Array<{ id: ReservationSource; label: string; site: boolean }> = [
  { id: "walk_in", label: "Walk-in", site: false },
  { id: "phone", label: "Phone", site: false },
  { id: "website", label: "Hotel website", site: false },
  { id: "travel_agent", label: "Travel agent", site: false },
  { id: "booking_com", label: "Booking.com", site: true },
  { id: "makemytrip", label: "MakeMyTrip", site: true },
  { id: "goibibo", label: "Goibibo", site: true },
  { id: "agoda", label: "Agoda", site: true },
  { id: "expedia", label: "Expedia", site: true },
  { id: "airbnb", label: "Airbnb", site: true },
  { id: "online", label: "Online (older)", site: true },
  { id: "other", label: "Other", site: false },
];

/** The ones shown when making a new booking ("Online (older)" is not offered any more). */
export const PICKABLE = SOURCES.filter((s) => s.id !== "online");

export const sourceLabel = (id: string) => SOURCES.find((s) => s.id === id)?.label ?? id;
export const isSite = (id: string) => !!SOURCES.find((s) => s.id === id)?.site;

export interface SourceTotal { source: ReservationSource; label: string; bookings: number; nights: number; value: number; share: number }

/** Bookings by source. Cancelled and no-show bookings are left out; value is nights x rate before tax. */
export function totalsBySource(rows: ReservationRow[]): SourceTotal[] {
  const live = rows.filter((r) => r.status !== "cancelled" && r.status !== "no_show");
  const map = new Map<string, SourceTotal>();
  for (const r of live) {
    const t = map.get(r.source) ?? { source: r.source, label: sourceLabel(r.source), bookings: 0, nights: 0, value: 0, share: 0 };
    t.bookings += 1; t.nights += r.nights; t.value += r.nights * r.nightly_rate;
    map.set(r.source, t);
  }
  const all = [...map.values()];
  const total = all.reduce((s, x) => s + x.value, 0);
  for (const t of all) { t.value = Math.round(t.value * 100) / 100; t.share = total > 0 ? Math.round((t.value / total) * 100) : 0; }
  return all.sort((a, b) => b.value - a.value || b.bookings - a.bookings);
}
