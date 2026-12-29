// Lock report: turns what the lock system and our database say into rows a front desk can read.
// Event codes are the ones TTLock documents for lockRecord/list; anything else is shown as "Other event (code N)".

export interface RawRecord { lockId: number; type: number; ok: boolean; who: string; number: string; at: number }
export interface RawLockRow { lock_id: number; room: string; battery: number | null; seen: boolean }
export interface IssuedCard { id: string; room: string; lock_id: number; card_number: string; guest: string; created_at: string; ends_at: string; status: "active" | "removed"; removed_at: string | null }
export interface IssuedPhone { id: string; room: string; lock_id: number; receiver: string; guest: string; created_at: string; ends_at: string; status: "active" | "removed"; removed_at: string | null }
export interface LockReportRaw {
  ok: boolean; message: string; days: number;
  locks: RawLockRow[]; records: RawRecord[]; cut?: number[]; failed_locks?: number;
  base: { locks: { lock_id: number; room: string; floor?: number }[]; cards: IssuedCard[]; phone_keys: IssuedPhone[] };
}

export type EventKind = "open" | "lock" | "alert" | "info";
export type Method = "App or phone key" | "Card" | "Keypad code" | "Fingerprint" | "Wristband" | "Mechanical key" | "Gateway" | "From inside" | "Remote" | "Other";
export interface EventInfo { label: string; kind: EventKind; method: Method }

const EVENTS: Record<number, EventInfo> = {
  1: { label: "Opened with the app or a phone key", kind: "open", method: "App or phone key" },
  3: { label: "Opened through the gateway", kind: "open", method: "Gateway" },
  4: { label: "Opened with a keypad code", kind: "open", method: "Keypad code" },
  7: { label: "Opened with a card", kind: "open", method: "Card" },
  8: { label: "Opened with a fingerprint", kind: "open", method: "Fingerprint" },
  9: { label: "Opened with a wristband", kind: "open", method: "Wristband" },
  10: { label: "Opened with the mechanical key", kind: "open", method: "Mechanical key" },
  11: { label: "Locked with the app", kind: "lock", method: "App or phone key" },
  12: { label: "Opened through the gateway", kind: "open", method: "Gateway" },
  29: { label: "Unexpected unlock", kind: "alert", method: "Other" },
  30: { label: "Door closed", kind: "info", method: "Other" },
  31: { label: "Door opened", kind: "info", method: "Other" },
  32: { label: "Opened from inside", kind: "open", method: "From inside" },
  33: { label: "Locked with a fingerprint", kind: "lock", method: "Fingerprint" },
  34: { label: "Locked with a keypad code", kind: "lock", method: "Keypad code" },
  35: { label: "Locked with a card", kind: "lock", method: "Card" },
  36: { label: "Locked with the mechanical key", kind: "lock", method: "Mechanical key" },
  37: { label: "Remote control", kind: "info", method: "Remote" },
  44: { label: "Tamper alert", kind: "alert", method: "Other" },
  45: { label: "Locked itself", kind: "lock", method: "Other" },
  46: { label: "Opened with the unlock key", kind: "open", method: "Other" },
  47: { label: "Locked with the lock key", kind: "lock", method: "Other" },
  48: { label: "Wrong keypad code tried several times", kind: "alert", method: "Keypad code" },
};
export function describeEvent(type: number): EventInfo {
  return EVENTS[type] ?? { label: `Other event (code ${type})`, kind: "info", method: "Other" };
}

/** The same IC card written the other way round (its four bytes reversed): the lock's history and the encoder can show it either way. */
export function reverseCard(n: string): string | null {
  if (!/^[0-9]{1,10}$/.test(n)) return null;
  const v = Number(n); if (!Number.isInteger(v) || v < 0 || v > 0xffffffff) return null;
  return String(((v & 0xff) * 0x1000000) + (((v >>> 8) & 0xff) << 16) + (((v >>> 16) & 0xff) << 8) + (v >>> 24 & 0xff) >>> 0);
}
export function sameCard(a: string, b: string): boolean {
  if (!a || !b) return false;
  return a === b || reverseCard(a) === b || a === reverseCard(b);
}

export type BatteryState = "low" | "watch" | "ok" | "unknown";
export const BATTERY_LOW = 20, BATTERY_WATCH = 40;
export function batteryState(pct: number | null): BatteryState {
  if (pct === null || !Number.isFinite(pct)) return "unknown";
  return pct <= BATTERY_LOW ? "low" : pct <= BATTERY_WATCH ? "watch" : "ok";
}

export interface DoorRow { at: number; room: string; lockId: number; label: string; kind: EventKind; method: Method; ok: boolean; who: string; guest: string; cardEnding: string; flag: "failed" | "alert" | "" }
export interface BatteryRow { lockId: number; room: string; pct: number | null; state: BatteryState }
export interface IssuedRow { id: string; kind: "Card" | "Phone key"; room: string; guest: string; detail: string; created_at: string; ends_at: string; status: "active" | "removed"; removed_at: string | null }
export interface Report {
  door: DoorRow[]; alerts: DoorRow[]; batteries: BatteryRow[]; issued: IssuedRow[];
  totals: { opens: number; failed: number; alerts: number; low: number; watch: number; activeKeys: number };
  incomplete: boolean; unreachable: number;
}

const last4 = (s: string) => (s.length > 4 ? s.slice(-4) : s);

export function buildReport(raw: LockReportRaw): Report {
  const roomOf = new Map<number, string>(); for (const l of raw.base.locks) roomOf.set(Number(l.lock_id), l.room);
  const cards = raw.base.cards;
  const door: DoorRow[] = raw.records.map((r) => {
    const e = describeEvent(r.type);
    const card = e.method === "Card" && r.number ? cards.find((c) => c.lock_id === r.lockId && sameCard(r.number, c.card_number)) ?? cards.find((c) => sameCard(r.number, c.card_number)) : undefined;
    const flag: DoorRow["flag"] = e.kind === "alert" ? "alert" : !r.ok ? "failed" : "";
    return { at: r.at, room: roomOf.get(r.lockId) ?? "?", lockId: r.lockId, label: e.label, kind: e.kind, method: e.method, ok: r.ok, who: r.who, guest: card?.guest ?? "", cardEnding: e.method === "Card" && r.number ? last4(r.number) : "", flag };
  }).sort((a, b) => b.at - a.at);
  const alerts = door.filter((d) => d.flag !== "");
  const batteries: BatteryRow[] = raw.locks.map((l) => ({ lockId: l.lock_id, room: l.room, pct: l.battery, state: batteryState(l.battery) }))
    .sort((a, b) => ({ low: 0, watch: 1, unknown: 2, ok: 3 }[a.state] - { low: 0, watch: 1, unknown: 2, ok: 3 }[b.state]) || (a.pct ?? 101) - (b.pct ?? 101) || a.room.localeCompare(b.room, undefined, { numeric: true }));
  const issued: IssuedRow[] = [
    ...cards.map((c): IssuedRow => ({ id: c.id, kind: "Card", room: c.room, guest: c.guest, detail: "Card ending " + last4(c.card_number), created_at: c.created_at, ends_at: c.ends_at, status: c.status, removed_at: c.removed_at })),
    ...raw.base.phone_keys.map((k): IssuedRow => ({ id: k.id, kind: "Phone key", room: k.room, guest: k.guest, detail: "Sent to " + k.receiver, created_at: k.created_at, ends_at: k.ends_at, status: k.status, removed_at: k.removed_at })),
  ].sort((a, b) => b.created_at.localeCompare(a.created_at));
  return {
    door, alerts, batteries, issued,
    totals: {
      opens: door.filter((d) => d.kind === "open" && d.ok).length,
      failed: door.filter((d) => d.flag === "failed").length,
      alerts: door.filter((d) => d.flag === "alert").length,
      low: batteries.filter((b) => b.state === "low").length,
      watch: batteries.filter((b) => b.state === "watch").length,
      activeKeys: issued.filter((i) => i.status === "active").length,
    },
    incomplete: (raw.cut?.length ?? 0) > 0, unreachable: raw.failed_locks ?? 0,
  };
}

export function reportCsv(rows: (string | number)[][]): string {
  return rows.map((r) => r.map((c) => { const s = String(c); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(",")).join("\r\n");
}
