// Push notifications: what the choices are called, and whether this device can receive them. Pure, so it can be tested.
import type { PushEvent, PushRules, StaffRole } from "./types.ts";

export const PUSH_EVENTS: { key: PushEvent; label: string; hint: string }[] = [
  { key: "booking", label: "New booking or request", hint: "A guest books or sends a request on your booking link." },
  { key: "approval", label: "Approval needed", hint: "Staff ask for a refund, void or credit note to be approved." },
  { key: "housekeeping", label: "Room to clean", hint: "A cleaning task is added." },
  { key: "maintenance", label: "Maintenance ticket", hint: "A new ticket, shown as urgent when it is." },
  { key: "dayclose", label: "Day close not done", hint: "Yesterday was not closed. Told once, from 10 in the morning, only if you use day close." },
  { key: "balance", label: "Leaving today with money due", hint: "Guests due out today still owe money. Told once a day, from 11 in the morning, with what is posted on the bills." },
];
export const PUSH_JOBS: { key: StaffRole; label: string }[] = [
  { key: "owner", label: "Owner" }, { key: "manager", label: "Manager" }, { key: "front_desk", label: "Front desk" },
  { key: "housekeeping", label: "Housekeeping" }, { key: "accountant", label: "Accountant" },
];

export type PushState = "unsupported" | "ios-install" | "blocked" | "off" | "on";
export interface PushEnv { hasSw: boolean; hasPush: boolean; hasNotification: boolean; isIos: boolean; standalone: boolean; permission: "default" | "granted" | "denied"; subscribed: boolean }

/** What to tell the person about this device. iPhones only allow notifications once the app is on the Home Screen. */
export function pushState(e: PushEnv): PushState {
  if (e.isIos && !e.standalone) return "ios-install";
  if (!e.hasSw || !e.hasPush || !e.hasNotification) return "unsupported";
  if (e.permission === "denied") return "blocked";
  return e.subscribed && e.permission === "granted" ? "on" : "off";
}

/** The key the browser needs is sent as web-safe text; the browser wants bytes. */
export function keyToBytes(b64u: string): Uint8Array {
  const t = b64u.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (b64u.length % 4)) % 4);
  const bin = atob(t);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Switches one job on or off for one event. Returns a new set of rules. */
export function toggleJob(rules: PushRules, ev: PushEvent, job: StaffRole, on: boolean): PushRules {
  const cur = rules[ev] ?? [];
  const next = on ? (cur.includes(job) ? cur : [...cur, job]) : cur.filter((j) => j !== job);
  return { ...rules, [ev]: PUSH_JOBS.map((j) => j.key).filter((k) => next.includes(k)) };
}

/** Pages a tapped notification may open. Anything else opens the app as it is. */
const GO_PAGES = ["bookreq", "reservations", "approvals", "housekeeping", "maintenance", "dayclose", "billing"] as const;
export const goPage = (q: string | null): (typeof GO_PAGES)[number] | null => (GO_PAGES as readonly string[]).includes(q ?? "") ? (q as (typeof GO_PAGES)[number]) : null;
