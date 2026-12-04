// The owner's day in a few lines, for sharing on WhatsApp.
import type { OwnerToday } from "./types.ts";
import { inr } from "./availability.ts";

export interface DayFacts { hotelName: string; occupied: number; rooms: number; arrivals: number; departures: number }

export function ownerSummaryText(facts: DayFacts, t: OwnerToday): string {
  const m = t.money;
  const total = m.cash + m.upi + m.card + m.other;
  const lines = [
    `${facts.hotelName}: ${t.day}`,
    `Rooms in use: ${facts.occupied} of ${facts.rooms}. Arriving: ${facts.arrivals}. Leaving: ${facts.departures}.`,
    `Collected: ${inr(total)} (cash ${inr(m.cash)}, UPI ${inr(m.upi)}, card ${inr(m.card)}${m.other ? `, other ${inr(m.other)}` : ""}).`,
  ];
  if (m.refunds > 0) lines.push(`Refunds given: ${inr(m.refunds)}.`);
  if (t.pending_approvals > 0) lines.push(`Waiting for your approval: ${t.pending_approvals}.`);
  const watch = t.flags.filter((f) => f.at.slice(0, 10) >= t.day || f.kind === "cash_difference").slice(0, 5);
  if (watch.length) { lines.push("To look at:"); for (const f of watch) lines.push(`- ${f.text}${f.who ? " (" + f.who + ")" : ""}`); }
  return lines.join("\n");
}

export const whatsappLink = (text: string) => "https://wa.me/?text=" + encodeURIComponent(text);
