// Reads the text of a booking email (Booking.com, MakeMyTrip ...) and picks out what a booking needs.
// It only guesses from labels in the text. The screen always shows the result for a person to check.
import type { Day, ReservationSource } from "./types.ts";

export interface PastedBooking {
  source?: ReservationSource;
  external_ref?: string;
  name?: string;
  phone?: string;
  check_in?: Day;
  check_out?: Day;
  adults?: number;
  rate?: number;
  /** The rate came from a total divided by the nights, so tax may be in it. */
  rate_from_total?: boolean;
  type_id?: string;
  /** true = the site collected the money, false = pay at the hotel, undefined = the text did not say. */
  paid_by_site?: boolean;
  paid_amount?: number;
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n: number) => String(n).padStart(2, "0");
const valid = (y: number, m: number, d: number) => y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31;

/** The first date inside a piece of text: 12 Dec 2026, Dec 12, 2026, 2026-12-12 or 12/12/2026 (day first). */
export function findDay(s: string): Day | undefined {
  let m = s.match(/\b(20\d\d)-(\d{1,2})-(\d{1,2})\b/);
  if (m && valid(+m[1], +m[2], +m[3])) return `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
  m = s.match(/\b(\d{1,2})(?:st|nd|rd|th)?[\s,-]+([A-Za-z]{3,9})\.?,?[\s,-]+(20\d\d)\b/);
  if (m && MONTHS[m[2].slice(0, m[2].toLowerCase().startsWith("sept") ? 4 : 3).toLowerCase()] && valid(+m[3], MONTHS[m[2].slice(0, 3).toLowerCase()], +m[1]))
    return `${m[3]}-${pad(MONTHS[m[2].slice(0, 3).toLowerCase()])}-${pad(+m[1])}`;
  m = s.match(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d\d)\b/);
  if (m && MONTHS[m[1].slice(0, 3).toLowerCase()] && valid(+m[3], MONTHS[m[1].slice(0, 3).toLowerCase()], +m[2]))
    return `${m[3]}-${pad(MONTHS[m[1].slice(0, 3).toLowerCase()])}-${pad(+m[2])}`;
  m = s.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](20\d\d)\b/);
  if (m && valid(+m[3], +m[2], +m[1])) return `${m[3]}-${pad(+m[2])}-${pad(+m[1])}`;
  return undefined;
}

const SITES: Array<[RegExp, ReservationSource]> = [
  [/booking\.com/i, "booking_com"], [/makemytrip|\bmmt\b/i, "makemytrip"], [/goibibo/i, "goibibo"],
  [/agoda/i, "agoda"], [/expedia/i, "expedia"], [/airbnb/i, "airbnb"],
];

const after = (text: string, labels: string, span = 60) => {
  const m = text.match(new RegExp(`(?:${labels})\\s*[:#\\-]?\\s*([^\\n]{1,${span}})`, "i"));
  return m ? m[1].trim() : undefined;
};

const amount = (s: string) => {
  const m = s.match(/(?:₹|INR|Rs\.?)\s*([\d,]+(?:\.\d+)?)|([\d,]+(?:\.\d+)?)\s*(?:INR|Rs\b)/i);
  if (!m) return undefined;
  const v = Number((m[1] ?? m[2]).replace(/,/g, ""));
  return v > 0 ? v : undefined;
};

export function readBookingText(text: string, types: Array<{ id: string; name: string }>): PastedBooking {
  const out: PastedBooking = {};
  const t = text.replace(/\r/g, "");

  for (const [re, id] of SITES) if (re.test(t)) { out.source = id; break; }

  const ref = t.match(/(?:booking|reservation|confirmation|itinerary)\s*(?:id|no\.?|number|code|reference|ref)\s*[:#\-]?\s*([A-Z0-9][A-Z0-9-]{4,})/i);
  if (ref) out.external_ref = ref[1];

  const inRaw = after(t, "check[\\s-]?in(?: date)?|arrival(?: date)?|arriving");
  const outRaw = after(t, "check[\\s-]?out(?: date)?|departure(?: date)?|departing");
  out.check_in = inRaw ? findDay(inRaw) : undefined;
  out.check_out = outRaw ? findDay(outRaw) : undefined;
  if (!out.check_in || !out.check_out) {
    const all: Day[] = [];
    for (const line of t.split("\n")) { const d = findDay(line); if (d && !all.includes(d)) all.push(d); }
    if (!out.check_in && all[0]) out.check_in = all[0];
    if (!out.check_out && all[1] && all[1] > (out.check_in ?? "")) out.check_out = all[1];
  }

  const nm = after(t, "guest name|lead guest|primary guest|booked by|customer name|name of guest|guest|name");
  if (nm) {
    const clean = nm.split(/\s{2,}|\b(?:mobile|phone|email|e-mail|contact|tel)\b/i)[0].replace(/[(<].*$/, "").replace(/\b(mr|mrs|ms|miss|dr)\.?\s+/i, "").replace(/[^A-Za-z .'-]/g, " ").replace(/\s+/g, " ").trim();
    if (clean.length >= 2 && !/^\d/.test(clean) && !/^(name|details|count|nights?|info|information)$/i.test(clean)) out.name = clean;
  }

  const ph = t.match(/(?:phone|mobile|contact|tel)[^\n\d+]{0,20}(\+?\d[\d\s-]{8,16}\d)/i);
  if (ph) out.phone = ph[1].replace(/[\s-]/g, "");

  const ad = t.match(/(\d{1,2})\s*adults?\b/i) ?? t.match(/(?:adults?|guests?|pax)\s*[:\-]\s*(\d{1,2})\b/i);
  if (ad) out.adults = Math.max(1, +ad[1]);

  const lower = t.toLowerCase();
  const lowerNames = types.map((x) => ({ id: x.id, n: x.name.toLowerCase() })).sort((a, b) => b.n.length - a.n.length);
  const hit = lowerNames.find((x) => x.n.length >= 3 && lower.includes(x.n));
  if (hit) out.type_id = hit.id;

  if (/pay(?:ment)?\s*(?:at|on)\s*(?:the\s*)?(?:hotel|property|arrival|check[\s-]?in)|pay\s*at\s*(?:the\s*)?(?:hotel|property)/i.test(t)) out.paid_by_site = false;
  else if (/prepaid|pre-paid|paid online|already paid|payment (?:has been )?(?:collected|received|made)|virtual (?:credit )?card|pay now|fully paid/i.test(t)) out.paid_by_site = true;

  const nightly = t.match(/[^\n]{0,40}(?:per night|\/night|nightly|avg\.? rate)[^\n]{0,40}/i);
  const nightlyAmt = nightly ? amount(nightly[0]) : undefined;
  const nights = out.check_in && out.check_out ? Math.round((Date.parse(out.check_out) - Date.parse(out.check_in)) / 86400000) : 0;
  const totalLine = t.match(/(?:grand total|total (?:price|amount|payable|cost)|amount (?:paid|payable)|total)[^\n]{0,60}/i);
  const totalAmt = totalLine ? amount(totalLine[0]) : undefined;
  if (nightlyAmt) out.rate = nightlyAmt;
  else if (totalAmt && nights > 0) { out.rate = Math.round((totalAmt / nights) * 100) / 100; out.rate_from_total = true; }
  if (out.paid_by_site && totalAmt) out.paid_amount = totalAmt;

  return out;
}

/** What was and was not found, in plain words, for the screen. */
export function whatWasFound(p: PastedBooking): { found: string[]; check: string[] } {
  const found: string[] = [], check: string[] = [];
  (p.name ? found : check).push("guest name");
  (p.check_in && p.check_out ? found : check).push("dates");
  (p.type_id ? found : check).push("room type");
  if (!p.rate) check.push("rate");
  else if (p.rate_from_total) check.push("rate (worked out from the total, so it may include tax)");
  else found.push("rate");
  if (p.external_ref) found.push("booking ID");
  if (p.source) found.push("site");
  return { found, check };
}
