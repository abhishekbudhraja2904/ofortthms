// HLS = Hotel Lock Software: a hotel with the "hls" tick uses only the lock software. Every other page is part of the HMS and shows a
// "buy the HMS" message instead. Hotels without the tick are full HMS hotels, as before. The menu stays visible so HLS hotels can see what the HMS has.

import type { Feature } from "./types.ts";

/** The pages an HLS hotel can use. Everything else is the HMS. */
export const HLS_PAGES = ["desk", "keys", "carddesk", "staffcards", "rooms", "hotelstaff", "service", "lockcare", "svcguides", "svcrooms", "svcyearly", "svcrefer", "phonekeys", "guide", "help", "platform"] as const;

export const isHls = (features: readonly Feature[] | null | undefined): boolean => !!features?.includes("hls");
export const hlsLocked = (page: string): boolean => !(HLS_PAGES as readonly string[]).includes(page);

/** What each locked page does in the HMS, in a line. Shown to an HLS hotel that taps it. */
export const HMS_BLURB: Record<string, string> = {
  today: "A daily owner summary: cash, rooms and what needs attention.",
  home: "The front desk home: arrivals, departures and quick actions.",
  desk: "The live room board: who is in which room, and its cleaning state.",
  tape: "The tape chart: every room's bookings on one calendar.",
  reservations: "Bookings, arrivals and online booking sites.",
  bookreq: "Booking requests from your own website and guests.",
  guests: "Guest records, repeat guests and a do-not-book list.",
  guestids: "Guest ID records, kept safely.",
  formc: "Form C for foreign guests.",
  housekeeping: "Room cleaning tasks for the housekeeping team.",
  maintenance: "Maintenance tickets for rooms.",
  lostfound: "A lost and found register.",
  restaurant: "Restaurant orders and bills, charged to the room.",
  banquet: "Banquet halls, events and their bills.",
  billing: "Room bills, charges and payments, with GST invoices.",
  invoices: "Every GST invoice, ready to print.",
  dayclose: "The end of day close and cash handover.",
  cashhand: "Cash handover between shifts.",
  approvals: "Approvals for discounts and refunds.",
  reports: "Sales, occupancy and tax reports.",
  rates: "Room rates, seasons and the items you sell.",
};

/** The room board in a lock-software hotel: only what the cards need. Cleaning is part of the HMS, so a room being cleaned counts as free. */
export type HlsRoomState = "free" | "booked" | "in_house" | "out_of_order";
export const hlsRoomState = (status: "ready" | "in_house" | "arriving" | "cleaning" | "out_of_order"): HlsRoomState =>
  status === "in_house" ? "in_house" : status === "arriving" ? "booked" : status === "out_of_order" ? "out_of_order" : "free";
export const HLS_ROOM_WORD: Record<HlsRoomState, string> = { free: "Free", booked: "Booked today", in_house: "In house", out_of_order: "Out of order" };

/** A short booking made from the rooms tab: who, and from which day to which day. A message, or "" when it is fine. */
export function checkHlsBooking(a: { name: string; arrive: string; leave: string; today: string }): string {
  if (!a.name.trim()) return "Enter the guest's name.";
  if (a.name.trim().length > 80) return "That name is too long.";
  if (!a.arrive || a.arrive < a.today) return "The guest cannot arrive before today.";
  if (!a.leave || a.leave <= a.arrive) return "Leaving day must be after the arrival day.";
  return "";
}

// ---- Modules. Every hotel has the lock software (HLS). The HMS and the add-ons are switched on top of it.
// Stored as before: the "hls" tick means "HMS is off", so hotels that exist today do not change.
export interface Modules { hms: boolean; restaurant: boolean; banquet: boolean; phoneKeys: boolean }
export const modulesOf = (features: readonly Feature[] | null | undefined): Modules => {
  const f = features ?? []; const hms = !f.includes("hls");
  return { hms, restaurant: hms && f.includes("restaurant"), banquet: hms && f.includes("banquet"), phoneKeys: f.includes("phone_keys") };
};
/** Back to what is stored. Restaurant and Banquet need the HMS, so they are dropped when it is off. */
export const featuresOf = (m: Modules): Feature[] => [...(m.hms ? [] : ["hls" as Feature]), ...(m.hms && m.restaurant ? ["restaurant" as Feature] : []), ...(m.hms && m.banquet ? ["banquet" as Feature] : []), ...(m.phoneKeys ? ["phone_keys" as Feature] : [])];
/** With Phone keys on, guests get phone keys and the regular key-card system is not used (staff cards stay). */
export const guestCardsOff = (features: readonly Feature[] | null | undefined): boolean => !!features?.includes("phone_keys");
/** The plan list a hotel sees: what is on and what is not in its plan. */
export const moduleRows = (features: readonly Feature[] | null | undefined): { key: string; label: string; on: boolean }[] => {
  const m = modulesOf(features);
  return [{ key: "hls", label: "HLS: key cards, rooms and service", on: true }, { key: "hms", label: "HMS: reservations, billing, reports", on: m.hms }, { key: "restaurant", label: "Restaurant", on: m.restaurant }, { key: "banquet", label: "Banquet", on: m.banquet }, { key: "phone_keys", label: "Phone keys (Bluetooth locks)", on: m.phoneKeys }];
};
