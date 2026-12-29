// Reviews (monthly ratings) and hiring (openings and candidates). Pure helpers.
import type { Employee } from "./hr.ts";
export const CRITERIA = ["punctuality", "quality", "attitude", "teamwork"] as const;
export type Criterion = (typeof CRITERIA)[number];
export const CRITERION_LABEL: Record<Criterion, string> = { punctuality: "Punctuality", quality: "Quality of work", attitude: "Attitude", teamwork: "Teamwork" };
export interface Review { employee_id: string; month: string; ratings: Partial<Record<Criterion, number>>; note: string | null; by: string | null }
export const STAGES = ["applied", "shortlisted", "interview", "offer", "joined", "rejected"] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_LABEL: Record<Stage, string> = { applied: "Applied", shortlisted: "Shortlisted", interview: "Interview", offer: "Offer made", joined: "Joined", rejected: "Not taken" };
export interface Opening { id: string; title: string; department: string; positions: number; status: "open" | "closed"; notes: string | null }
export interface Candidate { id: string; opening_id: string; name: string; phone: string | null; source: string | null; stage: Stage; interview_on: string | null; expected_pay: string | null; notes: string | null }
export interface Hiring { openings: Opening[]; candidates: Candidate[] }
export const readReviews = (raw: any): Review[] => (Array.isArray(raw) ? raw : []).map((r: any) => ({ employee_id: r.employee_id, month: String(r.month).slice(0, 10), ratings: r.ratings ?? {}, note: r.note ?? null, by: r.by ?? null }));
export const readHiring = (raw: any): Hiring => ({
  openings: (Array.isArray(raw?.openings) ? raw.openings : []).map((o: any): Opening => ({ id: o.id, title: o.title, department: o.department, positions: Number(o.positions) || 1, status: o.status === "closed" ? "closed" : "open", notes: o.notes ?? null })),
  candidates: (Array.isArray(raw?.candidates) ? raw.candidates : []).map((c: any): Candidate => ({ id: c.id, opening_id: c.opening_id, name: c.name, phone: c.phone ?? null, source: c.source ?? null, stage: (STAGES as readonly string[]).includes(c.stage) ? c.stage : "applied", interview_on: c.interview_on ? String(c.interview_on).slice(0, 10) : null, expected_pay: c.expected_pay ?? null, notes: c.notes ?? null })),
});
export const reviewAverage = (r: Review): number | null => { const v = CRITERIA.map((c) => r.ratings[c]).filter((x): x is number => typeof x === "number"); return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10 : null; };
/** Average of the months given, oldest first, for a small trend. */
export function reviewTrend(reviews: Review[], employeeId: string): { month: string; avg: number }[] {
  return reviews.filter((r) => r.employee_id === employeeId).map((r) => ({ month: r.month, avg: reviewAverage(r) })).filter((x): x is { month: string; avg: number } => x.avg !== null).sort((a, b) => a.month.localeCompare(b.month));
}
/** People with no review for the month, so the manager sees who is left. */
export const unreviewed = (emps: Employee[], reviews: Review[], month: string) => emps.filter((e) => e.status !== "left" && !reviews.some((r) => r.employee_id === e.id && r.month === month));
export function funnel(h: Hiring, openingId: string): Record<Stage, number> {
  const out = Object.fromEntries(STAGES.map((s) => [s, 0])) as Record<Stage, number>;
  for (const c of h.candidates) if (c.opening_id === openingId) out[c.stage]++;
  return out;
}
export const openingFilled = (h: Hiring, o: Opening) => h.candidates.filter((c) => c.opening_id === o.id && c.stage === "joined").length >= o.positions;
