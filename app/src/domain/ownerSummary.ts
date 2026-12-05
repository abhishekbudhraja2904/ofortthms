// The owner's day in a few lines, for sharing on WhatsApp.
import type { OwnerToday } from "./types.ts";
import { inr } from "./availability.ts";

export interface DayFacts { hotelName: string; occupied: number; rooms: number; arrivals: number; departures: number }

const niceDay = (d: string) => new Date(d + "T12:00:00").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });

/** extra: the owner page's "needs you" and "keep an eye on" rows, added when the owner ticks the option. */
export function ownerSummaryText(facts: DayFacts, t: OwnerToday, extra?: { title: string; value?: string; detail?: string }[]): string {
  const m = t.money;
  const total = m.cash + m.upi + m.card + m.other;
  const lines = [
    `${facts.hotelName}: ${niceDay(t.day)}`,
    `Rooms in use: ${facts.occupied} of ${facts.rooms}. Arriving: ${facts.arrivals}. Leaving: ${facts.departures}.`,
    `Collected: ${inr(total)} (cash ${inr(m.cash)}, UPI ${inr(m.upi)}, card ${inr(m.card)}${m.other ? `, other ${inr(m.other)}` : ""}).`,
  ];
  if (m.refunds > 0) lines.push(`Refunds given: ${inr(m.refunds)}.`);
  if (t.pending_approvals > 0) lines.push(`Waiting for your approval: ${t.pending_approvals}.`);
  const watch = t.flags.filter((f) => f.at.slice(0, 10) >= t.day || f.kind === "cash_difference").slice(0, 5);
  if (watch.length) { lines.push("To look at:"); for (const f of watch) lines.push(`- ${f.text}${f.who ? " (" + f.who + ")" : ""}`); }
  if (extra && extra.length) { lines.push("Needs attention:"); for (const a of extra) lines.push(`- ${a.title}${a.value ? ": " + a.value : ""}${a.detail ? " (" + a.detail + ")" : ""}`); }
  return lines.join("\n");
}

export const whatsappLink = (text: string) => "https://wa.me/?text=" + encodeURIComponent(text);
