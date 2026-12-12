// Pure helpers for Form C and the public booking and check-in links. No screens, so they can be tested directly.
import type { FormCData, FormCRow, GuestIdType } from "./types.ts";

export type PublicRoute = { kind: "book"; key: string } | { kind: "checkin"; key: string };
/** #/book/<link name> or #/checkin/<token>. Anything else is the normal app. */
export function parsePublicRoute(hash: string): PublicRoute | null {
  const m = /^#\/(book|checkin)\/([a-zA-Z0-9-]{3,80})\/?$/.exec(hash);
  return m ? { kind: m[1] as "book" | "checkin", key: m[2] } : null;
}

/** Fields that must be filled for the report. */
export const FORM_C_NEEDED: Array<keyof FormCData> = ["dob", "passport_expiry", "visa_no", "visa_expiry", "arrival_date", "arrived_from", "purpose"];
export const formCMissing = (d: FormCData | null | undefined) => FORM_C_NEEDED.filter((k) => !d?.[k]?.trim());

/** Hours left to file, counted from check-in (24 hours). Negative once late. */
export function hoursLeft(checkedInAt: string, now: number = Date.now()): number {
  return Math.floor((new Date(checkedInAt).getTime() + 24 * 3600 * 1000 - now) / 3600000);
}

const ID_LABEL: Record<GuestIdType, string> = { aadhaar: "Aadhaar", passport: "Passport", driving_licence: "Driving licence", voter_id: "Voter ID", other: "Other ID" };

/** The summary the front desk copies and types into the FRRO portal. */
export function formCText(r: FormCRow, d: FormCData): string {
  const lines: Array<[string, string | null | undefined]> = [
    ["Name", r.guest_name], ["Nationality", r.nationality], [r.id_type ? ID_LABEL[r.id_type] + " number" : "ID number", r.id_number], ["Date of birth", d.dob], ["Occupation", d.profession],
    ["Address in home country", d.home_address], ["Passport issued at", d.passport_issue_place], ["Passport issue date", d.passport_issue_date], ["Passport expiry", d.passport_expiry],
    ["Visa number", d.visa_no], ["Visa type", d.visa_type], ["Visa issued at", d.visa_issue_place], ["Visa issue date", d.visa_issue_date], ["Visa expiry", d.visa_expiry],
    ["Arrived from", d.arrived_from], ["Date of arrival in India", d.arrival_date], ["Port of arrival", d.arrival_port], ["Purpose of visit", d.purpose], ["Next destination", d.next_destination],
    ["Room", r.room], ["Checked in", new Date(r.checked_in_at).toLocaleString("en-IN")],
  ];
  return lines.filter(([, v]) => v && String(v).trim()).map(([k, v]) => `${k}: ${v}`).join("\n");
}
