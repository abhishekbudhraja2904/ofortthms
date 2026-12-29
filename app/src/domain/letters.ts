// Printable letters for staff: offer, appointment, experience, relieving. Plain HTML that opens in a new window; the hotel fills in the blanks it wants to change.
import type { Employee } from "./hr.ts";
import { DEPT_LABEL } from "./hr.ts";
export type LetterKind = "offer" | "appointment" | "experience" | "relieving";
export const LETTER_LABEL: Record<LetterKind, string> = { offer: "Offer letter", appointment: "Appointment letter", experience: "Experience certificate", relieving: "Relieving letter" };
const e = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const dateIn = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
export interface LetterInput { kind: LetterKind; hotel: string; emp: Pick<Employee, "name" | "department" | "title" | "joined_on" | "left_on" | "employment">; today: string; salaryMonthly?: number | null; reportingTo?: string | null; probationMonths?: number; noticeDays?: number }
export function letterAvailable(kind: LetterKind, emp: Pick<Employee, "joined_on" | "left_on">): string | null {
  if (kind === "experience" || kind === "relieving") { if (!emp.left_on) return "This person has not left yet."; }
  if ((kind === "appointment" || kind === "offer") && !emp.joined_on) return "Set the joining date first.";
  return null;
}
export function letterBody(i: LetterInput): string[] {
  const role = i.emp.title || DEPT_LABEL[i.emp.department], n = i.emp.name, h = i.hotel;
  const pay = i.salaryMonthly ? ` a gross monthly salary of ₹${Math.round(i.salaryMonthly).toLocaleString("en-IN")}` : " the salary agreed with you";
  switch (i.kind) {
    case "offer": return [`Dear ${n},`, `We are pleased to offer you the position of ${role} at ${h}, with${pay}. Your expected date of joining is ${dateIn(i.emp.joined_on!)}.`, i.reportingTo ? `You will report to ${i.reportingTo}.` : "", `This offer depends on the documents you give us at joining. Please sign and return a copy to accept.`].filter(Boolean);
    case "appointment": return [`Dear ${n},`, `With reference to your discussions with us, you are appointed as ${role} at ${h} from ${dateIn(i.emp.joined_on!)}, on${pay}.`, `Your first ${i.probationMonths ?? 3} months are a probation period. Either side may end the employment with ${i.noticeDays ?? 30} days' notice, or pay in place of notice.`, `Your working hours, weekly off and leave follow the hotel's staff rules, as told to you at joining.`];
    case "experience": return [`To whom it may concern,`, `This is to certify that ${n} worked with ${h} as ${role} from ${dateIn(i.emp.joined_on!)} to ${dateIn(i.emp.left_on!)}.`, `During this time we found ${n} sincere and hard-working. We wish ${n} well.`];
    case "relieving": return [`Dear ${n},`, `This is to confirm that your resignation has been accepted and that you are relieved from your duties as ${role} at ${h} with effect from ${dateIn(i.emp.left_on!)}.`, `All dues have been settled and you have returned the hotel's property.`, `We thank you for your service and wish you well.`];
  }
}
export function letterHtml(i: LetterInput): string {
  const body = letterBody(i).map((p) => `<p>${e(p)}</p>`).join("");
  return `<!doctype html><meta charset=utf-8><title>${e(LETTER_LABEL[i.kind])} ${e(i.emp.name)}</title><style>body{font:15px/1.6 Georgia,serif;max-width:680px;margin:40px auto;color:#111}h1{font-size:20px;margin:0}.d{text-align:right;color:#444}.sig{margin-top:70px}</style>
<h1>${e(i.hotel)}</h1><div class=d>${e(dateIn(i.today))}</div><h2 style="font-size:16px;text-decoration:underline">${e(LETTER_LABEL[i.kind])}</h2>${body}<div class=sig>Authorised signatory<br>${e(i.hotel)}</div><script>onload=()=>setTimeout(()=>print(),300)</script>`;
}
