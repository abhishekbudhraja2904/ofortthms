// Guest profile: what the hotel remembers about a returning guest, and what it suggests for the next stay.
// Pure functions, so the demo and the real database behave the same and the rules can be tested.
import type { Day, GuestVisit } from "./types.ts";
import { addDays } from "./availability.ts";

export type Diet = "" | "veg" | "nonveg" | "jain" | "vegan" | "egg";
export type FloorPref = "" | "high" | "low" | "ground";
export interface GuestPrefs {
  diet?: Diet; allergies?: string; food?: string;
  floor?: FloorPref; quiet?: boolean; room?: string; bed?: string;
  pillows?: string; temperature?: string; wake?: string; lateCheckout?: boolean; other?: string;
}
export interface Occasion { label: string; /** Month and day, "03-14". */ date: string }
export interface GuestProfile { prefs: GuestPrefs; occasions: Occasion[]; companions: string; vip: boolean; updated_at?: string | null }
export type NoteKind = "feedback" | "praise" | "issue" | "request" | "note" | "prep";
export type Team = "housekeeping" | "restaurant" | "front_desk";
export interface GuestNote { id: string; kind: NoteKind; team: Team | null; body: string; done: boolean; resolution: string | null; created_at: string; by: string | null; reservation_id: string | null; done_at: string | null }
export interface GuestMark { visits: number; vip: boolean; open_issues: number; has_profile: boolean; notes: number }
export interface PrepTask { id: string; body: string; team: Team; guest: string; guest_id: string; room: string; check_in: Day | null; check_out: Day | null; created_at: string }
export interface Tip { tone: "good" | "watch" | "act"; title: string; detail: string }

export const KIND_LABEL: Record<NoteKind, string> = { feedback: "Feedback", praise: "Praise", issue: "Problem", request: "Request", note: "Note", prep: "To prepare" };
export const TEAM_LABEL: Record<Team, string> = { housekeeping: "Housekeeping", restaurant: "Restaurant and kitchen", front_desk: "Front desk" };
export const DIET_LABEL: Record<string, string> = { veg: "Vegetarian", nonveg: "Eats non-veg", jain: "Jain", vegan: "Vegan", egg: "Eggetarian" };
const FLOOR_LABEL: Record<string, string> = { high: "a high floor", low: "a low floor", ground: "the ground floor" };

export const emptyProfile = (): GuestProfile => ({ prefs: {}, occasions: [], companions: "", vip: false });

const str = (v: unknown, max = 300) => (typeof v === "string" ? v.trim().slice(0, max) : "");
export function readProfile(raw: unknown): GuestProfile {
  const r = (raw ?? {}) as Partial<GuestProfile> & { prefs?: Record<string, unknown> };
  const p = (r.prefs && typeof r.prefs === "object" && !Array.isArray(r.prefs) ? r.prefs : {}) as Record<string, unknown>;
  const prefs: GuestPrefs = {};
  if (["veg", "nonveg", "jain", "vegan", "egg"].includes(p.diet as string)) prefs.diet = p.diet as Diet;
  for (const k of ["allergies", "food", "room", "bed", "pillows", "temperature", "wake", "other"] as const) { const v = str(p[k]); if (v) prefs[k] = v; }
  if (["high", "low", "ground"].includes(p.floor as string)) prefs.floor = p.floor as FloorPref;
  if (p.quiet === true) prefs.quiet = true;
  if (p.lateCheckout === true) prefs.lateCheckout = true;
  const occasions = (Array.isArray(r.occasions) ? r.occasions : []).filter((o) => o && typeof o.label === "string" && /^\d{2}-\d{2}$/.test(String(o.date))).map((o) => ({ label: str(o.label, 60), date: String(o.date) })).filter((o) => o.label);
  return { prefs, occasions, companions: str(r.companions, 500), vip: r.vip === true, ...(r.updated_at ? { updated_at: r.updated_at } : {}) };
}
export const readNotes = (raw: unknown): GuestNote[] => (Array.isArray(raw) ? raw : []).filter((n) => n && typeof n.id === "string" && typeof n.body === "string");

/** Short lines for the returning-guest card. */
export function prefLines(p: GuestProfile): string[] {
  const x = p.prefs, out: string[] = [];
  if (x.diet) out.push(DIET_LABEL[x.diet]);
  if (x.allergies) out.push("Allergic to " + x.allergies);
  if (x.food) out.push(x.food);
  const room: string[] = [];
  if (x.floor) room.push(FLOOR_LABEL[x.floor]);
  if (x.quiet) room.push("a quiet room");
  if (x.room) room.push("room " + x.room);
  if (room.length) out.push("Likes " + room.join(", "));
  if (x.bed) out.push("Bed: " + x.bed);
  if (x.pillows) out.push("Pillows: " + x.pillows);
  if (x.temperature) out.push("Room temperature: " + x.temperature);
  if (x.wake) out.push("Wake-up: " + x.wake);
  if (x.lateCheckout) out.push("Usually asks for late check-out");
  if (x.other) out.push(x.other);
  return out;
}

/** What each team should get ready, taken from the preferences. */
export function prepSuggestions(p: GuestProfile): { team: Team; text: string }[] {
  const x = p.prefs, out: { team: Team; text: string }[] = [];
  const kitchen = [x.diet ? DIET_LABEL[x.diet] : "", x.allergies ? "allergic to " + x.allergies : "", x.food ?? ""].filter(Boolean).join(", ");
  if (kitchen) out.push({ team: "restaurant", text: "Guest preference: " + kitchen });
  if (x.pillows) out.push({ team: "housekeeping", text: "Pillows: " + x.pillows });
  if (x.bed) out.push({ team: "housekeeping", text: "Bed: " + x.bed });
  if (x.temperature) out.push({ team: "housekeeping", text: "Set the room to " + x.temperature + " before arrival" });
  const room = [x.floor ? FLOOR_LABEL[x.floor] : "", x.quiet ? "a quiet room" : "", x.room ? "room " + x.room : ""].filter(Boolean).join(", ");
  if (room) out.push({ team: "front_desk", text: "Allot " + room + " if free" });
  if (x.wake) out.push({ team: "front_desk", text: "Wake-up call at " + x.wake });
  if (x.lateCheckout) out.push({ team: "front_desk", text: "Guest usually asks for late check-out; plan for it" });
  return out;
}

/** Occasions that fall on a night of the stay, or on the check-out day. */
export function occasionsInStay(p: GuestProfile, checkIn: Day, checkOut: Day): { label: string; day: Day }[] {
  const out: { label: string; day: Day }[] = [];
  for (let d = checkIn; d <= checkOut; d = addDays(d, 1)) for (const o of p.occasions) if (d.slice(5) === o.date) out.push({ label: o.label, day: d });
  return out;
}

export interface Stats { stays: number; nights: number; spend: number; avgSpend: number; lastVisit: Day | null; lastNights: number; favouriteRoom: string | null }
const dayDiff = (a: Day, b: Day) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
export function stayStats(visits: GuestVisit[]): Stats {
  const done = visits.filter((v) => v.status === "checked_out" || v.status === "checked_in");
  const rooms = new Map<string, number>();
  let nights = 0, spend = 0;
  for (const v of done) { nights += Math.max(0, dayDiff(v.check_in, v.check_out)); spend += v.total ?? 0; if (v.room_number) rooms.set(v.room_number, (rooms.get(v.room_number) ?? 0) + 1); }
  const past = done.filter((v) => v.status === "checked_out").sort((a, b) => b.check_in.localeCompare(a.check_in));
  const fav = [...rooms].sort((a, b) => b[1] - a[1])[0];
  return { stays: done.length, nights, spend: Math.round(spend * 100) / 100, avgSpend: done.length ? Math.round(spend / done.length) : 0, lastVisit: past[0]?.check_out ?? null, lastNights: past[0] ? Math.max(0, dayDiff(past[0].check_in, past[0].check_out)) : 0, favouriteRoom: fav && (rooms.size === 1 ? done.length >= 2 : fav[1] >= 2) ? fav[0] : null };
}

export function markBadges(m: GuestMark | undefined): { text: string; tone: "good" | "watch" | "act" }[] {
  if (!m) return [];
  const out: { text: string; tone: "good" | "watch" | "act" }[] = [];
  if (m.vip) out.push({ text: "VIP", tone: "good" });
  if (m.visits >= 1) out.push({ text: m.visits === 1 ? "Stayed before" : `Returning · ${m.visits} stays`, tone: "good" });
  if (m.open_issues > 0) out.push({ text: m.open_issues === 1 ? "1 open issue" : `${m.open_issues} open issues`, tone: "act" });
  return out;
}

const OLD = 365;
/** Plain suggestions for the coming stay. checkIn and checkOut are the booking's dates. */
export function suggestForStay(i: { profile: GuestProfile; notes: GuestNote[]; visits: GuestVisit[]; checkIn: Day; checkOut: Day; today: Day }): Tip[] {
  const tips: Tip[] = [];
  const st = stayStats(i.visits.filter((v) => !(v.check_in === i.checkIn && v.check_out === i.checkOut && v.status !== "checked_out")));
  const real = i.notes.filter((n) => n.kind !== "prep");
  for (const n of real.filter((n) => (n.kind === "issue" || n.kind === "request") && !n.done))
    tips.push({ tone: "act", title: (n.kind === "issue" ? "Unresolved from before: " : "Earlier request: ") + n.body, detail: "Check it has been put right before the guest arrives, and tell them it was taken care of." });
  for (const n of real.filter((n) => n.kind === "feedback" && !n.done).slice(0, 2))
    tips.push({ tone: "watch", title: "Feedback last time: " + n.body, detail: "Make sure this is handled well this stay." });
  for (const n of real.filter((n) => n.kind === "praise").slice(0, 2))
    tips.push({ tone: "good", title: "They enjoyed: " + n.body, detail: "Offer it again." });
  for (const o of occasionsInStay(i.profile, i.checkIn, i.checkOut))
    tips.push({ tone: "act", title: `${o.label} falls during the stay`, detail: "Arrange a wish, a cake or flowers in the room. Mention it in the guest's welcome." });
  const prep = prepSuggestions(i.profile).filter((s) => s.team === "restaurant");
  if (prep.length) tips.push({ tone: "watch", title: "Tell the kitchen about their food preferences", detail: prep[0].text.replace("Guest preference: ", "") + "." });
  if (st.favouriteRoom) tips.push({ tone: "good", title: `Usually stays in room ${st.favouriteRoom}`, detail: "Offer it if it is free." });
  if (i.profile.vip) tips.push({ tone: "act", title: "VIP guest", detail: "Greet them by name at the door and have the room checked by the manager before arrival." });
  else if (st.stays >= 5) tips.push({ tone: "act", title: `Loyal guest: ${st.stays} stays`, detail: "Offer a free room upgrade if one is open, and a welcome drink. Thank them for coming back." });
  else if (st.stays >= 3) tips.push({ tone: "good", title: `Third visit or more: ${st.stays} stays`, detail: "A welcome drink or a small thank-you goes a long way." });
  else if (st.stays === 2) tips.push({ tone: "good", title: "Second stay", detail: "Welcome them back by name." });
  if (st.lastVisit && dayDiff(st.lastVisit, i.checkIn) > OLD) tips.push({ tone: "good", title: "First visit in over a year", detail: "Say it is good to see them again and ask how things have changed for them." });
  if (st.stays >= 2 && prefLines(i.profile).length === 0 && !i.profile.companions) tips.push({ tone: "watch", title: "Returning guest, but nothing saved yet", detail: "Ask about food and room preferences at check-in and save them so the next stay is better." });
  if (i.profile.companions) tips.push({ tone: "good", title: "Travels with: " + i.profile.companions, detail: "Ask whether they are coming this time and arrange the room for them." });
  return tips;
}
