// Small pure helpers for the restaurant screens (table map, kitchen ticket, stock, report periods). No screens in here, so they can be tested.
import type { RestaurantBill, RestaurantTable, StockItem } from "./types.ts";
import { addDays } from "./availability.ts";

export function minutesSince(iso: string, now: number = Date.now()): number { return Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000)); }
export function agoText(min: number): string {
  if (min < 1) return "just now";
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export interface TableTile { id: string; name: string; seats: number | null; bill: RestaurantBill | null }
/** Tables in use, each with its open bill (if any). */
export function tableTiles(tables: RestaurantTable[], open: RestaurantBill[]): TableTile[] {
  return tables.filter((t) => t.active).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name, "en", { numeric: true }))
    .map((t) => ({ id: t.id, name: t.name, seats: t.seats, bill: open.find((b) => b.table_id === t.id) ?? null }));
}
/** Open bills that are not on a table: parcels, room orders and bills with a typed name. */
export const otherBills = (open: RestaurantBill[]): RestaurantBill[] => open.filter((b) => !b.table_id);

export type StockState = "out" | "low" | "ok";
export function stockState(i: Pick<StockItem, "on_hand" | "low_at">): StockState {
  if (i.on_hand <= 0) return "out";
  return i.low_at > 0 && i.on_hand <= i.low_at ? "low" : "ok";
}
export const fmtQty = (n: number): string => (Math.round(n * 1000) / 1000).toLocaleString("en-IN", { maximumFractionDigits: 3 });

export function kotText(hotel: string, label: string, no: number, lines: { name: string; qty: number }[], note?: string | null, when: Date = new Date()): string {
  const t = when.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
  return [`${hotel} · KITCHEN ORDER #${no}`, `${label} · ${t}`, ...lines.map((l) => `${l.qty} x ${l.name}`), ...(note ? [`Note: ${note}`] : [])].join("\n");
}

export type Period = "today" | "yesterday" | "week" | "month";
export function periodDates(p: Period, today: string): { from: string; to: string } {
  if (p === "today") return { from: today, to: today };
  if (p === "yesterday") { const y = addDays(today, -1); return { from: y, to: y }; }
  if (p === "week") return { from: addDays(today, -6), to: today };
  return { from: today.slice(0, 8) + "01", to: today };
}
