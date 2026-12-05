// W7: what the owner should look at first. Pure rules, so they can be tested without a database.
import type { ApprovalRow, BoardRoom, Day, DayClose, GuestIdStatusRow, HkTask, OwnerFlag, Ticket } from "./types.ts";
import { addDays, inr } from "./availability.ts";

export type AlertGo = "approvals" | "dayclose" | "cashhand" | "billing" | "home" | "reservations" | "maintenance" | "guestids" | "housekeeping";
export interface Alert { key: string; title: string; detail?: string; value?: string; go: AlertGo; tone: "red" | "amber" }

export interface AlertInput {
  today: Day;
  now: number;
  graceMin: number;
  flags: OwnerFlag[];
  approvals: ApprovalRow[] | null;
  dayCloses: DayClose[] | null;
  board: BoardRoom[];
  /** Balance per in-house stay, where known. Positive means the guest owes the hotel. */
  balances: Record<string, number>;
  tickets: Ticket[];
  ids: GuestIdStatusRow[];
  hk: HkTask[];
}

const istDay = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

export function ownerAlerts(x: AlertInput): { needs: Alert[]; watch: Alert[] } {
  const needs: Alert[] = [];
  const watch: Alert[] = [];
  const yesterday = addDays(x.today, -1);

  const pending = (x.approvals ?? []).filter((a) => a.status === "pending");
  if (pending.length) needs.push({ key: "appr", title: `${plural(pending.length, "approval")} waiting`, detail: pending.slice(0, 2).map((a) => a.summary).join(" · ") + (pending.length > 2 ? " …" : ""), go: "approvals", tone: "red" });

  // Cash short at a handover or day close today or yesterday.
  for (const f of x.flags) {
    if (f.kind !== "cash_difference" || f.amount >= 0 || istDay(f.at) < yesterday) continue;
    needs.push({ key: "cash" + f.at, title: `Cash short by ${inr(Math.abs(f.amount))}`, detail: `${f.who ?? "Someone"} · ${istDay(f.at) === x.today ? "today" : "yesterday"}`, value: "-" + inr(Math.abs(f.amount)), go: "cashhand", tone: "red" });
  }

  // Yesterday not closed, only for hotels that use day close.
  if (x.dayCloses && x.dayCloses.length > 0 && !x.dayCloses.some((d) => d.business_date === yesterday)) {
    needs.push({ key: "close", title: "Yesterday's day close not done", go: "dayclose", tone: "red" });
  }

  const inHouse = x.board.filter((r) => r.status === "in_house" && r.stay_id);
  // Guests usually pay at check-out, so only those leaving today (or late) with money due are shown.
  const owing = inHouse.filter((r) => (x.balances[r.stay_id!] ?? 0) > 0 && r.expected_out_at && istDay(r.expected_out_at) <= x.today);
  if (owing.length) watch.push({ key: "owe", title: "Leaving today with money due", value: `${owing.length} · ${inr(owing.reduce((a, r) => a + x.balances[r.stay_id!], 0))}`, go: "billing", tone: "amber" });

  const late = inHouse.filter((r) => r.expected_out_at && new Date(r.expected_out_at).getTime() + x.graceMin * 60_000 < x.now);
  if (late.length) watch.push({ key: "late", title: "Late to check out", value: late.length === 1 ? `1 · room ${late[0].number}` : String(late.length), go: "home", tone: "amber" });

  const cheap = x.flags.filter((f) => f.kind === "below_rate");
  if (cheap.length) watch.push({ key: "cheap", title: "Low-priced bookings", value: `${cheap.length} this week`, go: "reservations", tone: "amber" });

  const urgent = x.tickets.filter((t) => t.status !== "done" && t.priority === "urgent");
  if (urgent.length) watch.push({ key: "fix", title: "Urgent repairs open", value: urgent.length === 1 ? `1 · ${urgent[0].title}${urgent[0].room_number ? " in " + urgent[0].room_number : ""}` : String(urgent.length), go: "maintenance", tone: "amber" });

  const noId = x.ids.filter((g) => !g.has_id);
  if (noId.length) watch.push({ key: "ids", title: "IDs not collected", value: plural(noId.length, "guest"), go: "guestids", tone: "amber" });

  const dirty = x.hk.filter((t) => t.status !== "done" && x.now - new Date(t.created_at).getTime() > 2 * 3600_000);
  if (dirty.length) watch.push({ key: "dirty", title: "Rooms dirty over 2 hours", value: dirty.length === 1 ? `room ${dirty[0].room_number}` : String(dirty.length), go: "housekeeping", tone: "amber" });

  return { needs, watch };
}
