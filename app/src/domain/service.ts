// The Service tab: what the OFORTT customer app gives a hotel, built into the HMS so lock and software work as one ecosystem.
// Everything here is plain logic (no screens, no database) so it can be tested and shared by every data layer.

export type RequestStatus = "received" | "being_fixed" | "solved";

export type ServiceRequest = {
  id: string;
  product: string;           // "RFID hotel door lock", "Encoder and card software", ...
  rooms: string;             // "203" or "101, 102"; empty when it is not about a room
  title: string;             // "Card not opening the door"
  detail: string;
  status: RequestStatus;
  created_at: string;        // ISO time
  solved_at: string | null;
  video_sent: boolean;       // the hotel marked that the problem video went to OFORTT on WhatsApp
};

export type Referral = { id: string; name: string; phone: string; status: "sent" | "approved"; created_at: string };

export type TeamContact = { name: string; phone: string };

export type ServiceState = {
  amc: { live: boolean; until: string | null; code: string | null };   // set by OFORTT when it switches the AMC on; the code goes into every WhatsApp message to OFORTT
  team: { sales: TeamContact | null; service: TeamContact | null };  // the hotel's own OFORTT sales and service executives, set by OFORTT
  installed_on: string | null;                    // day the locks were installed (yyyy-mm-dd); the 8 and 3 month reminders count from it
  requests: ServiceRequest[];
  battery_rooms: { room: string; changed_at: string | null }[]; // changed_at = day the batteries were last changed
  checks_done: string[];                          // "<round>:keys", "<round>:bolts"
  cards: { qty: number; low_at: number };         // blank RFID cards in stock, and when to be warned
  room_notes: Record<string, { model: string; note: string }>;
  referrals: Referral[];
};

export const emptyServiceState = (): ServiceState => ({
  amc: { live: false, until: null, code: null }, team: { sales: null, service: null }, installed_on: null, requests: [], battery_rooms: [], checks_done: [],
  cards: { qty: 0, low_at: 50 }, room_notes: {}, referrals: [],
});

/** OFORTT's office number on WhatsApp. Problem videos and video calls go here. */
export const OFORTT_WHATSAPP = "919312435438";

export const PRODUCTS = ["RFID hotel door lock", "Encoder and card software", "Something else"] as const;
/** Common problems, so nobody types "lock not working". */
export const COMMON_PROBLEMS = ["Card not opening the door", "Lock is beeping or low battery", "Card will not write at the encoder", "Handle, bolt or latch problem", "Something else"] as const;

export const BATTERY_EVERY_MONTHS = 8;
export const CHECKS_EVERY_MONTHS = 3;

export const CHECK_ITEMS = [
  { kind: "keys", label: "Check the emergency keys", text: "Make sure the emergency key of every lock is in the key box and each one opens its lock." },
  { kind: "bolts", label: "Rotate and check the bolt knobs", text: "Turn each bolt knob and dead bolt a few times. It should move smoothly, with no sticking, looseness or play." },
] as const;

export const GUIDES: { id: string; kind: "fix" | "training"; title: string; body: string }[] = [
  { id: "g1", kind: "fix", title: "Card not opening the door", body: "1. Hold the card flat on the reader for 2 seconds.\n2. Try a second card to see if the card or the lock is the problem.\n3. If the lock beeps, change the batteries.\n4. Still stuck? Report a problem here." },
  { id: "g2", kind: "fix", title: "Lock is beeping", body: "A beeping lock usually means low battery. Change all four batteries together." },
  { id: "g3", kind: "training", title: "Issue a guest card", body: "1. Open Keys and cards.\n2. Check the guest in, then press Check in and make key.\n3. Place a blank card on the encoder and press Make key card." },
  { id: "g4", kind: "training", title: "A guest lost the key", body: "1. Open Keys and cards and find the guest under In house.\n2. Tap Keys, then mark the old key Lost.\n3. Make a new key card. The old card stops opening the door." },
];

// ───────── dates (all as yyyy-mm-dd in India time; callers pass "today") ─────────
const parse = (d: string) => { const [y, m, dd] = d.split("-").map(Number); return new Date(Date.UTC(y, m - 1, dd)); };
const fmt = (d: Date) => d.toISOString().slice(0, 10);
export const addMonths = (d: string, n: number): string => {
  const x = parse(d); const day = x.getUTCDate(); x.setUTCDate(1); x.setUTCMonth(x.getUTCMonth() + n);
  const last = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate();
  x.setUTCDate(Math.min(day, last)); return fmt(x);
};
/** Whole months from a to b (b later). */
export const monthsBetween = (a: string, b: string): number => {
  const x = parse(a), y = parse(b);
  let m = (y.getUTCFullYear() - x.getUTCFullYear()) * 12 + y.getUTCMonth() - x.getUTCMonth();
  if (y.getUTCDate() < x.getUTCDate()) m--;
  return Math.max(0, m);
};
export const todayIST = (now = new Date()): string => new Date(now.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);

// ───────── lock batteries: every 8 months, each room ticked off ─────────
export type BatteryInfo = { active: boolean; round: number; round_start: string | null; next_due: string | null; total: number; done: number; due_now: boolean; rooms: { room: string; done: boolean; changed_at: string | null }[] };
export function batteryInfo(s: ServiceState, today: string): BatteryInfo {
  if (!s.installed_on) return { active: false, round: 0, round_start: null, next_due: null, total: s.battery_rooms.length, done: 0, due_now: false, rooms: s.battery_rooms.map((r) => ({ ...r, done: false })) };
  const round = Math.floor(monthsBetween(s.installed_on, today) / BATTERY_EVERY_MONTHS);
  const start = addMonths(s.installed_on, round * BATTERY_EVERY_MONTHS);
  const rooms = s.battery_rooms.map((r) => ({ room: r.room, changed_at: r.changed_at, done: !!r.changed_at && r.changed_at >= start }))
    .sort((a, b) => a.room.length - b.room.length || a.room.localeCompare(b.room, undefined, { numeric: true }));
  const done = rooms.filter((r) => r.done).length;
  return { active: true, round, round_start: start, next_due: addMonths(s.installed_on, (round + 1) * BATTERY_EVERY_MONTHS), total: rooms.length, done, due_now: round >= 1 && rooms.length > 0 && done < rooms.length, rooms };
}

// ───────── 3-monthly self checks ─────────
export type ChecksInfo = { active: boolean; round: number; next_due: string | null; due_now: boolean; items: { kind: string; label: string; text: string; done: boolean }[] };
export function checksInfo(s: ServiceState, today: string): ChecksInfo {
  if (!s.installed_on) return { active: false, round: 0, next_due: null, due_now: false, items: [] };
  const round = Math.floor(monthsBetween(s.installed_on, today) / CHECKS_EVERY_MONTHS);
  const items = CHECK_ITEMS.map((i) => ({ ...i, done: s.checks_done.includes(`${round}:${i.kind}`) }));
  return { active: true, round, next_due: addMonths(s.installed_on, (round + 1) * CHECKS_EVERY_MONTHS), due_now: round >= 1 && items.some((i) => !i.done), items };
}

export const cardsLow = (s: ServiceState) => s.cards.qty <= s.cards.low_at;
export const openRequests = (s: ServiceState) => s.requests.filter((r) => r.status !== "solved");

// ───────── lock health score (out of 100): batteries 40, checks 30, open problems 30 ─────────
export function healthScore(s: ServiceState, today: string) {
  const b = batteryInfo(s, today), c = checksInfo(s, today), open = openRequests(s).length;
  const bat = b.total === 0 ? 40 : Math.round(40 * b.done / b.total);
  const chk = !c.due_now ? 30 : Math.round(30 * c.items.filter((i) => i.done).length / Math.max(1, c.items.length));
  const prob = Math.max(0, 30 - 10 * open);
  return { score: bat + chk + prob, parts: [
    { label: "Battery changes", pts: bat, max: 40, note: b.total === 0 ? "Add your rooms" : `${b.done} of ${b.total} rooms done` },
    { label: "3-monthly checks", pts: chk, max: 30, note: c.due_now ? "Due now" : "On track" },
    { label: "Open problems", pts: prob, max: 30, note: open === 0 ? "Nothing waiting" : `${open} waiting` },
  ] };
}

export function yearlyReport(s: ServiceState, today: string) {
  const from = addMonths(today, -12);
  const inYear = s.requests.filter((r) => r.created_at.slice(0, 10) >= from);
  return {
    from, to: today, reported: inYear.length, fixed: inYear.filter((r) => r.status === "solved").length,
    batteries: s.battery_rooms.filter((r) => r.changed_at && r.changed_at >= from).length,
    rooms: s.battery_rooms.length, checks: s.checks_done.length, health: healthScore(s, today).score,
    referrals: s.referrals.length,
  };
}

/** The message that opens in WhatsApp when a problem is reported or a video is sent. */
export function whatsappLink(text: string, number = OFORTT_WHATSAPP) { return `https://wa.me/${number}?text=${encodeURIComponent(text)}`; }

/** True while the hotel is covered by AMC: switched on, and not past its end day (todayIST gives "today"). */
export function amcActive(s: Pick<ServiceState, "amc">, today: string): boolean { return !!s.amc.live && (!s.amc.until || s.amc.until >= today); }
/** The WhatsApp number for a kind of message: that hotel's own executive, or the OFORTT office when none is set. */
export function teamNumber(s: Pick<ServiceState, "team"> | null | undefined, who: "sales" | "service"): string { return s?.team?.[who]?.phone || OFORTT_WHATSAPP; }
/** How a message starts: "Hello Sunil" for the hotel's own executive, "Hello OFORTT" otherwise. */
export function teamHello(s: Pick<ServiceState, "team"> | null | undefined, who: "sales" | "service"): string { const n = s?.team?.[who]?.name?.trim(); return n ? `Hello ${n}` : "Hello OFORTT"; }
/** The line that tells OFORTT the sender is under AMC (the code is on the Platform page to check against). */
export function amcLine(s: Pick<ServiceState, "amc">, today: string): string {
  if (!s.amc.live || !s.amc.code) return "AMC: not active";
  return `AMC code: ${s.amc.code}${s.amc.until ? ` (covered till ${s.amc.until})` : ""}${amcActive(s, today) ? "" : " - EXPIRED"}`;
}
export function requestMessage(hotel: string, r: Pick<ServiceRequest, "product" | "rooms" | "title" | "detail">, hello = "Hello OFORTT", amc = ""): string {
  return [`${hello}, service request from ${hotel}.`, amc, `Problem: ${r.title}`, `Product: ${r.product}`, r.rooms ? `Rooms: ${r.rooms}` : "", r.detail ? `Details: ${r.detail}` : "", "I am sending a short video of the problem."].filter(Boolean).join("\n");
}

/** Checks a new problem report. Returns an error sentence, or null when fine. */
export function checkRequest(r: { title: string; product: string }): string | null {
  if (!r.title.trim()) return "Pick or type what is wrong.";
  if (!r.product.trim()) return "Pick the product.";
  return null;
}

/** Rooms typed as "101-105, 201, Reception" become a list. Ranges of up to 200 rooms are expanded. */
export function parseRooms(text: string): string[] {
  const out: string[] = [];
  for (const part of text.split(/[,\n]/).map((x) => x.trim()).filter(Boolean)) {
    const m = part.match(/^(\d+)\s*-\s*(\d+)$/);
    if (m && Number(m[2]) >= Number(m[1]) && Number(m[2]) - Number(m[1]) < 200) { for (let n = Number(m[1]); n <= Number(m[2]); n++) out.push(String(n)); }
    else out.push(part);
  }
  return [...new Set(out)];
}
