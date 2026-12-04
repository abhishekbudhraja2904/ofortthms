// Reading a list of bookings from a CSV file (from Excel, or another system's export).
// Pure functions: the screen shows what was understood, and only then saves anything.
import type { Day, NewReservation, ReservationSource, RoomType } from "./types.ts";
import { SOURCES } from "./sources.ts";
import { nightsBetween } from "./availability.ts";

/** Splits CSV text into rows of cells. Handles quotes, commas and line breaks inside quotes, and Excel's byte-order mark. */
export function parseCsv(text: string): string[][] {
  const t = text.replace(/^﻿/, "");
  const delim = (t.split(/\r?\n/, 1)[0].match(/;/g)?.length ?? 0) > (t.split(/\r?\n/, 1)[0].match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = []; let row: string[] = []; let cur = ""; let q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === delim) { row.push(cur); cur = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && t[i + 1] === "\n") i++; row.push(cur); cur = ""; rows.push(row); row = []; }
    else cur += c;
  }
  if (cur !== "" || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

const HEADERS: Record<string, string[]> = {
  name: ["guest name", "guest", "name", "customer", "customer name"],
  phone: ["phone", "mobile", "contact", "phone number", "mobile number", "contact number"],
  check_in: ["check-in", "check in", "checkin", "arrival", "arrival date", "from", "check-in date"],
  check_out: ["check-out", "check out", "checkout", "departure", "departure date", "to", "check-out date"],
  type: ["room type", "type", "category", "room category"],
  rate: ["rate", "rate per night", "nightly rate", "price", "tariff", "amount per night"],
  adults: ["guests", "adults", "pax", "no of guests", "number of guests"],
  source: ["source", "booked through", "channel", "booking source"],
  ref: ["booking id", "booking ref", "reference", "confirmation", "confirmation number", "booking number"],
  notes: ["notes", "remarks", "comment", "comments", "note"],
  advance: ["advance", "advance paid", "advance expected", "deposit"],
};

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const pad = (n: number) => String(n).padStart(2, "0");
const validDay = (y: number, m: number, d: number): Day | null => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null;
};

/** 2026-12-08, 08/12/2026, 8-12-26, 8 Dec 2026. Day first for numbers with slashes, as in India. */
export function readDate(s: string, defaultYear: number): Day | null {
  const t = s.trim();
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return validDay(+m[1], +m[2], +m[3]);
  m = t.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/);
  if (m) return validDay(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1]);
  m = t.match(/^(\d{1,2})(?:st|nd|rd|th)?[\s\-]+([A-Za-z]{3,9})[\s\-,]*(\d{2,4})?$/);
  if (m) { const mi = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()); if (mi < 0) return null; return validDay(m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : defaultYear, mi + 1, +m[1]); }
  return null;
}

export interface ImportRow {
  line: number;
  booking: NewReservation | null;
  problems: string[];
  /** For the preview. */
  summary: { name: string; check_in: string; check_out: string; type: string; rate: number };
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const sourceId = (s: string): ReservationSource | null => {
  const t = norm(s); if (!t) return null;
  const hit = SOURCES.find((x) => norm(x.label) === t || x.id === t.replace(/[\s.]+/g, "_") || norm(x.label).replace(/\W/g, "") === t.replace(/\W/g, ""));
  return hit ? hit.id : "other";
};

export function readBookingsCsv(text: string, types: RoomType[], today: Day): { rows: ImportRow[]; missing: string[]; unknownColumns: string[] } {
  const grid = parseCsv(text);
  if (grid.length === 0) return { rows: [], missing: ["name", "check-in", "check-out"], unknownColumns: [] };
  const head = grid[0].map(norm);
  const col: Record<string, number> = {};
  for (const [k, names] of Object.entries(HEADERS)) { const i = head.findIndex((h) => names.includes(h)); if (i >= 0) col[k] = i; }
  const unknownColumns = grid[0].filter((_, i) => !Object.values(col).includes(i)).map((h) => h.trim()).filter(Boolean);
  const missing = [["name", "guest name"], ["check_in", "check-in"], ["check_out", "check-out"]].filter(([k]) => col[k] === undefined).map(([, l]) => l);
  if (missing.length) return { rows: [], missing, unknownColumns };
  const year = Number(today.slice(0, 4));
  const get = (r: string[], k: string) => (col[k] === undefined ? "" : (r[col[k]] ?? "").trim());
  const rows: ImportRow[] = grid.slice(1).map((r, idx) => {
    const problems: string[] = [];
    const name = get(r, "name");
    const ci = readDate(get(r, "check_in"), year), co = readDate(get(r, "check_out"), year);
    if (!name) problems.push("guest name is empty");
    if (!ci) problems.push(`check-in "${get(r, "check_in")}" is not a date`);
    if (!co) problems.push(`check-out "${get(r, "check_out")}" is not a date`);
    if (ci && co && nightsBetween(ci, co) <= 0) problems.push("check-out must be after check-in");
    const tname = get(r, "type");
    let type = tname ? types.find((t) => norm(t.name) === norm(tname)) : types.length === 1 ? types[0] : undefined;
    if (!type) problems.push(tname ? `room type "${tname}" is not one of: ${types.map((t) => t.name).join(", ")}` : "room type is missing");
    const rateText = get(r, "rate").replace(/[₹,\s]|rs\.?/gi, "");
    const rate = rateText ? Number(rateText) : type?.base_rate ?? 0;
    if (!(rate > 0) && (type || rateText)) problems.push(`rate "${get(r, "rate")}" is not a number`);
    const adults = get(r, "adults") ? Math.max(1, parseInt(get(r, "adults"), 10) || 1) : 1;
    const adv = get(r, "advance") ? Number(get(r, "advance").replace(/[₹,\s]/g, "")) : 0;
    const summary = { name, check_in: ci ?? get(r, "check_in"), check_out: co ?? get(r, "check_out"), type: type?.name ?? tname, rate };
    if (problems.length || !type || !ci || !co) return { line: idx + 2, booking: null, problems, summary };
    const src = sourceId(get(r, "source"));
    const booking: NewReservation = {
      guest: { name, phone: get(r, "phone") || undefined }, room_type_id: type.id, check_in: ci, check_out: co, adults,
      nightly_rate: rate, advance_expected: adv > 0 ? adv : 0, source: src ?? "other", notes: get(r, "notes") || undefined,
      external_ref: get(r, "ref") || undefined,
    };
    return { line: idx + 2, booking, problems, summary };
  });
  return { rows, missing: [], unknownColumns };
}

export const SAMPLE_CSV = "Guest name,Phone,Check-in,Check-out,Room type,Rate,Guests,Source,Booking ID,Advance,Notes\r\nRavi Sharma,9810000001,2026-12-20,2026-12-22,Standard,2500,2,Booking.com,BK12345,0,Late arrival\r\nMeera Joshi,9810000002,21/12/2026,23/12/2026,Deluxe,,1,Phone,,1000,\r\n";
