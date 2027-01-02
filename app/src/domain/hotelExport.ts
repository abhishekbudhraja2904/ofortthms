// "Download all my data": reads every set a page at a time and puts them in one Excel file, one sheet per set.
import { buildXlsx } from "./xlsx.ts";
import type { XSheet } from "./xlsx.ts";

export const EXPORT_SETS = [
  { key: "guests", label: "Guests" }, { key: "bookings", label: "Bookings" }, { key: "charges", label: "Bill charges" },
  { key: "payments", label: "Payments" }, { key: "invoices", label: "GST invoices" }, { key: "rooms", label: "Rooms" },
] as const;
export type ExportSetKey = (typeof EXPORT_SETS)[number]["key"];

export interface ExportReader { exportRows(set: ExportSetKey, offset: number, limit: number): Promise<{ columns: string[]; rows: Array<Array<string | number | null>>; done: boolean }> }
export const PAGE = 2000;

/** Reads every page of every set and returns the Excel file. `progress` is told which set is being read and how many rows so far. */
export async function buildHotelWorkbook(api: ExportReader, progress?: (label: string, rows: number) => void): Promise<{ bytes: Uint8Array; counts: Record<string, number> }> {
  const sheets: XSheet[] = [], counts: Record<string, number> = {};
  for (const s of EXPORT_SETS) {
    let columns: string[] = [], rows: Array<Array<string | number | null>> = [];
    for (let offset = 0; ; offset += PAGE) {
      const page = await api.exportRows(s.key, offset, PAGE);
      columns = page.columns; rows = rows.concat(page.rows);
      progress?.(s.label, rows.length);
      if (page.done || page.rows.length === 0) break;
    }
    counts[s.key] = rows.length;
    sheets.push({ name: s.label, columns, rows });
  }
  return { bytes: buildXlsx(sheets), counts };
}

/** The weekly reminder: due when there has never been a download, or the last one is 7 days old or more. */
export function exportDue(last: string | null, now: number = Date.now()): boolean {
  if (!last) return true;
  const t = Date.parse(last);
  return !Number.isFinite(t) || now - t >= 7 * 86400000;
}

export const exportFileName = (hotel: string, day: string) => `${hotel.replace(/[^\p{L}\p{N} _.-]/gu, "").trim().replace(/\s+/g, " ") || "Hotel"} data ${day}.xlsx`;
