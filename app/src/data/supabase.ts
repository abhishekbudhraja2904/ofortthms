import { emptyServiceState, type ServiceState } from "../domain/service.ts";
// The real back end: a thin layer over the views and functions in supabase/migrations.
// Takes a supabase-js client (v2) so this file does not need the package itself.
// NOT TESTED AGAINST A LIVE SUPABASE PROJECT. The database side (0001 to 0004) is tested; see docs/stage-1-2.md.
import { readNotes, readProfile, type PrepTask } from "../domain/guestProfile.ts";
import { readHr } from "../domain/hr.ts";
import { readMySlips, readPay } from "../domain/payroll.ts";
import { readWifi } from "../domain/wifi.ts";
import { readHiring, readReviews } from "../domain/hiring.ts";
import type { PushRules, PushSubscriptionInput } from "../domain/types.ts";
import type { ChannexBookingsStatus, ChannexRunResult, BackupInfo, BackupPart, ChannexSyncRow, ChannexConnectResult, ChannexTestResult, AmcAdmin, ServiceTeamForm, TtlockAccountStatus, TtlockTestResult, PhoneLockRow, HotelTtlock, HotelTtAccount, PhoneKeyRow, StayCardRow, PhoneKeyResult, StaffKeyBatch, StaffKeyInput, StaffKeyStep, TtlockSendResult, TtlockCardResult, AdvanceRow, GroupBilling } from "../domain/types.ts";
import type { AuthApi, DataApi } from "./api.ts";
import { DataError, isNetworkError, checkHotelPatch } from "./api.ts";
import { roomNumber } from "../domain/setup.ts";
import { addDays, todayIn } from "../domain/availability.ts";
import { buildReport, istDay } from "../domain/report.ts";
import type { Pricing } from "../domain/pricing.ts";
import { readPricing } from "../domain/pricing.ts";
import type { ReportData } from "../domain/report.ts";
import type {
  ApprovalRow, CashExpected, CashHandover, BoardRoom, CardRow, CheckInInput, ChargeRow, Day, FolioInfo, FreeRoom, InvoiceRow, NewCard, NewCharge, NewPayment, PaymentRow, StayInfo, Hotel, NewReservation, ReservationFilter, ReservationRow, RoomType, HkTask, HkStaff, CreditNote, NewCreditNote, InvoiceListRow, NewRooms, DayClose, ExportData, NewDayClose,
  StaffCard, NewStaffCard, StaffCardStatus, GuestIdType, GuestIdInfo, GuestIdInput, GuestIdStatusRow, IdSettings,
 StaffRole, HotelPatch, StaffMember, NewStaff, GuestSummary, GuestFlags, Ticket, NewTicket, TicketStatus, LostItem, NewLostItem, GuestVisit, SubscriptionInfo, PlatformHotel, SubscriptionPatch, NewOwnerLogin, NewSubPayment, SubPaymentSummary,
} from "../domain/types.ts";

/** What to tell someone whose sign-in failed. Says the real cause where we can tell it. */
export function signInMessage(error: any): string {
  const msg = String(error?.message ?? "");
  const status = Number(error?.status ?? 0);
  if (/invalid login credentials/i.test(msg)) return "Wrong email or password.";
  if (/email not confirmed/i.test(msg)) return "This email is not confirmed yet. Open the confirmation email from Supabase and click its link, then try again.";
  if (/invalid api key|apikey/i.test(msg) || status === 401) return "The app is not connected to Supabase properly (invalid API key). Tell your developer; the sign-in details may be right.";
  if (/failed to fetch|networkerror|load failed/i.test(msg)) return "Cannot reach the server. Check your internet connection and try again.";
  if (status === 429 || /rate limit|too many/i.test(msg)) return "Too many tries. Wait a minute and try again.";
  if (/banned|disabled/i.test(msg)) return "This account has been switched off. Ask the hotel owner.";
  return msg ? "Could not sign in: " + msg : "Could not sign in. Try again.";
}

function fail(error: any): never {
  if (isNetworkError(error)) throw new DataError("OFFLINE", "No internet connection.");
  const msg: string = error?.message ?? "Something went wrong.";
  if (error?.code === "23P01") throw new DataError("ROOM_TAKEN", "That room is already booked for those nights.");
  if (/row-level security|permission denied|not allowed/i.test(msg)) throw new DataError("NOT_ALLOWED", "You are not allowed to do that.");
  if (error?.code === "23505") {
    if (/lock_no/.test(msg)) throw new DataError("INVALID", "Another room already has that lock number.");
    throw new DataError("ROOM_TAKEN", "That room already has a guest in house.");
  }
  if (/id_type is required|id_number is required/i.test(msg)) throw new DataError("INVALID", msg);
  if (/only the owner/i.test(msg)) throw new DataError("NOT_ALLOWED", msg);
  if (/NEEDS_APPROVAL/.test(msg)) throw new DataError("APPROVAL_SENT", "This needs the owner's approval.");
  if (/already decided|request not found|read-only/i.test(msg)) throw new DataError("INVALID", msg);
  if (/platform owner only/i.test(msg)) throw new DataError("NOT_ALLOWED", "Only the platform owner can do that.");
  if (/zero or more|months must be/i.test(msg)) throw new DataError("INVALID", msg);
  if (/unknown status|hotel not found/i.test(msg)) throw new DataError("INVALID", msg);
  if (/NO_LOGIN/.test(msg)) throw new DataError("INVALID", "No login exists for that email yet.");
  if (/another hotel/i.test(msg)) throw new DataError("INVALID", "That login already belongs to another hotel.");
  if (/at least one active owner/i.test(msg)) throw new DataError("INVALID", "The hotel must keep at least one active owner.");
  if (/cannot remove yourself/i.test(msg)) throw new DataError("INVALID", "You cannot remove yourself.");
  if (/person not found|unknown role/i.test(msg)) throw new DataError("INVALID", msg);
  if (/already closed|is not closed|not been started|has not started|not started|reason is required|counted_cash|business_date/i.test(msg)) throw new DataError("INVALID", msg);
  if (/already invoiced|balance due|settle and invoice/i.test(msg)) throw new DataError("INVALID", msg);
  if (/not found|no longer open|checked out/i.test(msg)) throw new DataError("NOT_FOUND", msg);
  if (error?.code === "23503") throw new DataError("INVALID", "This room has bookings or stays on record, so it cannot be removed. Mark it out of order instead.");
  if (error?.code === "23514" || /required|check constraint|must be/i.test(msg)) throw new DataError("INVALID", msg);
  throw new DataError("UNKNOWN", msg);
}

async function run<T>(q: PromiseLike<{ data: T; error: any }>): Promise<T> {
  let res: { data: T; error: any };
  try { res = await q; } catch (e) { if (e instanceof DataError) throw e; fail(e); }
  if (res.error) fail(res.error);
  return res.data;
}

const rupees = (n: number) => "₹" + n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const num = (v: any) => (v === null || v === undefined ? 0 : Number(v));
const bqrow = (r: any) => ({ id: r.id, hall_id: r.hall_id, hall: r.hall, folio_id: r.folio_id, event_date: r.event_date, slot: r.slot,
  start_time: String(r.start_time).slice(0, 5), end_time: String(r.end_time).slice(0, 5), name: r.name, event_type: r.event_type ?? null,
  customer_name: r.customer_name, phone: r.phone ?? null, guests: r.guests ?? null, status: r.status, notes: r.notes ?? null, bill_status: r.bill_status,
  taxable: Number(r.taxable), tax: Number(r.tax), total: Number(r.total), paid: Number(r.paid), balance: Number(r.balance), invoice_no: r.invoice_no ?? null, group_id: r.group_id ?? null, kept_amount: Number(r.kept_amount ?? 0) });
const rbill = (r: any) => ({ id: r.id, order_type: r.order_type, label: r.label ?? "", for_stay: r.for_stay ?? null, room: r.room ?? null, status: r.status, created_at: r.created_at,
  taxable: Number(r.taxable), tax: Number(r.tax), total: Number(r.total), paid: Number(r.paid), balance: Number(r.balance), invoice_no: r.invoice_no ?? null, table_id: r.table_id ?? null });

/**
 * `makeLoginClient` gives a separate, throwaway Supabase client used only to create a new staff login, so the
 * owner stays signed in as themselves while it runs.
 */
export function createSupabaseApi(sb: any, makeLoginClient?: () => any): DataApi {
  /** This person's own row at their hotel (never someone else's). */
  /** Asks our server piece to do something at TTLock, as the signed-in person. */
  async function workerStep(path: string, payload: unknown): Promise<StaffKeyStep> {
    const b = await workerRaw(path, payload);
    return { ok: b.ok, message: String(b.message ?? ""), sent: typeof b.sent === "number" ? b.sent : undefined, total: typeof b.total === "number" ? b.total : undefined, next_offset: typeof b.next_offset === "number" ? b.next_offset : null, removed: typeof b.removed === "number" ? b.removed : undefined, remaining: typeof b.remaining === "number" ? b.remaining : undefined };
  }
  async function workerPost(path: string, payload: unknown): Promise<PhoneKeyResult> {
    const body = await workerRaw(path, payload);
    return { ok: body.ok, message: String(body.message ?? ""), removed: typeof body.removed === "number" ? body.removed : undefined, failed: typeof body.failed === "number" ? body.failed : undefined };
  }
  async function workerRaw(path: string, payload: unknown): Promise<any> {
    let token = "";
    try { token = (await sb.auth.getSession())?.data?.session?.access_token ?? ""; } catch { /* handled below */ }
    if (!token) throw new DataError("NOT_ALLOWED", "Please sign in again.");
    let r: Response;
    try { r = await fetch(path, { method: "POST", headers: { authorization: "Bearer " + token, apikey: sb.supabaseKey ?? "", "content-type": "application/json" }, body: JSON.stringify(payload) }); }
    catch { throw new DataError("OFFLINE", "No internet connection."); }
    let body: any = null;
    try { body = await r.json(); } catch { /* handled below */ }
    if (!body || typeof body.ok !== "boolean") throw new DataError("UNKNOWN", "The server piece did not answer. It may not be deployed yet.");
    return body;
  }
  async function mine(): Promise<{ hotel_id: string; role: StaffRole } | null> {
    let uid: string | undefined;
    try { uid = (await sb.auth.getSession())?.data?.session?.user?.id; } catch { /* handled below */ }
    if (!uid) return null;
    const rows = await run<any[]>(sb.from("hotel_members").select("hotel_id,role").eq("user_id", uid).limit(1));
    return rows.length ? { hotel_id: rows[0].hotel_id, role: rows[0].role } : null;
  }
  /** A person who may not do this on their own: send it to the owner, then tell them so. */
  async function askOwner(kind: string, payload: unknown, summary: string): Promise<never> {
    await run(sb.rpc("request_approval", { p_kind: kind, p_payload: payload, p_summary: summary }));
    throw new DataError("APPROVAL_SENT", "Sent to the owner for approval. It will be carried out when he approves it.");
  }
  return {
    async getHotel(): Promise<Hotel | null> {
      const m = await mine();
      if (!m) return null;
      const h = await run<any>(sb.from("hotels").select("id,name,setup_done,hms_steps,tax_rules,invoice_prefix,city,address,phone,gstin,managers_set_locks,approvals_required,pricing,checkin_time,checkout_time,overdue_grace_min").eq("id", m.hotel_id).single());
      return { id: h.id, name: h.name, setup_done: h.setup_done !== false, hms_steps: Array.isArray(h.hms_steps) ? h.hms_steps.map(String) : undefined, invoice_prefix: h.invoice_prefix ?? undefined, tax: h.tax_rules?.room_slab ? { thr: num(h.tax_rules.room_slab.threshold_per_night), low: num(h.tax_rules.room_slab.rate_up_to), high: num(h.tax_rules.room_slab.rate_above), other: num(h.tax_rules.other_services) } : undefined, city: h.city, address: h.address ?? null, phone: h.phone ?? null, gstin: h.gstin ?? null, managers_set_locks: !!h.managers_set_locks, approvals_required: h.approvals_required !== false, pricing: readPricing(h.pricing),
        checkin_time: String(h.checkin_time).slice(0, 5), checkout_time: String(h.checkout_time).slice(0, 5), overdue_grace_min: typeof h.overdue_grace_min === "number" ? h.overdue_grace_min : 30 };
    },
    async getMyRole() { return (await mine())?.role ?? null; },
    async updateHotel(patch) {
      const m = await mine();
      if (!m || m.role !== "owner") throw new DataError("NOT_ALLOWED", "Only the owner can change the hotel details.");
      const row = checkHotelPatch(patch);
      await run(sb.from("hotels").update(row).eq("id", m.hotel_id));
    },
    async setManagersSetLocks(allow) {
      const m = await mine();
      if (!m || m.role !== "owner") throw new DataError("NOT_ALLOWED", "Only the owner can change this.");
      await run(sb.from("hotels").update({ managers_set_locks: allow }).eq("id", m.hotel_id));
    },
    async removeStaff(userId) { await run(sb.rpc("remove_hotel_member", { p_user: userId })); },
    async listStaff(): Promise<StaffMember[]> {
      const rows = await run<any[]>(sb.from("hotel_members").select("user_id,display_name,email,role,active"));
      return rows.map((r) => ({ user_id: r.user_id, name: r.display_name, email: r.email ?? null, role: r.role, active: r.active !== false }))
        .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));
    },
    async addStaff(input) {
      const email = input.email.trim().toLowerCase();
      if (!/^\S+@\S+\.\S+$/.test(email)) throw new DataError("INVALID", "Enter a proper email address.");
      if (input.password.length < 8) throw new DataError("INVALID", "The password must be at least 8 characters.");
      if (!input.name.trim()) throw new DataError("INVALID", "Enter the person's name.");
      const m = await mine();
      if (!m || m.role !== "owner") throw new DataError("NOT_ALLOWED", "Only the owner can add staff.");
      if (!makeLoginClient) throw new DataError("INVALID", "Creating logins is not available here.");
      const { error } = await makeLoginClient().auth.signUp({ email, password: input.password, options: { data: { must_change_password: true } } });
      // "already registered" is fine: the login exists, we only need to give it a job here.
      if (error && !/already|registered|exists/i.test(String(error.message))) {
        if (isNetworkError(error)) throw new DataError("OFFLINE", "No internet connection.");
        throw new DataError("INVALID", "Could not create the login: " + error.message);
      }
      await run(sb.rpc("add_hotel_member", { p_email: email, p_name: input.name.trim(), p_role: input.role }));
    },
    async updateStaff(userId, patch) {
      await run(sb.rpc("update_hotel_member", { p_user: userId, p_name: patch.name, p_role: patch.role, p_active: patch.active }));
    },
    async getSubscription() {
      const r = await run<any>(sb.rpc("my_subscription"));
      return r ? { state: r.state, days_left: r.days_left ?? null, valid_until: r.valid_until ?? null, message: r.message ?? null, grace_days: Number(r.grace_days ?? 14), stopped: !!r.stopped } : null;
    },
    async pushDeviceSave(d) { await run<any>(sb.rpc("push_device_save", { p_endpoint: d.endpoint, p_p256dh: d.p256dh, p_auth: d.auth })); },
    async pushDeviceRemove(endpoint) { await run<any>(sb.rpc("push_device_remove", { p_endpoint: endpoint })); },
    async pushDeviceKnown(endpoint) { return (await run<any>(sb.rpc("push_device_known", { p_endpoint: endpoint }))) === true; },
    async pushTest() { await run<any>(sb.rpc("push_test")); },
    async getPushRules() { return (await run<any>(sb.rpc("push_rules_get"))) as PushRules; },
    async savePushRules(rules) { return (await run<any>(sb.rpc("push_rules_save", { p: rules }))) as PushRules; },
    async getUiEffects() { const r = await run<any>(sb.rpc("ui_effects")); return r && typeof r === "object" ? (r as Record<string, boolean>) : {}; },
    async adminSetUiEffect(key, on) { const r = await run<any>(sb.rpc("admin_set_ui_effect", { p_key: key, p_on: on })); return r && typeof r === "object" ? (r as Record<string, boolean>) : {}; },
    async myFeatures() {
      const r = await run<any>(sb.rpc("my_features"));
      return r ? { plan_code: r.plan_code ?? null, features: Array.isArray(r.features) ? r.features : [] } : null;
    },
    async adminGetAmc(hotelId) { const r = await run<any>(sb.rpc("service_get_admin", { p_hotel: hotelId })); return { live: !!r?.live, until: r?.until ?? null, code: r?.code ?? null, team: { sales_name: r?.sales_name ?? "", sales_phone: r?.sales_phone ?? "", service_name: r?.service_name ?? "", service_phone: r?.service_phone ?? "" } }; },
    async adminSetAmcCode(hotelId, code) { await run(sb.rpc("service_set_amc_code", { p_hotel: hotelId, p_code: code })); },
    async adminSetTeam(hotelId, t) { await run(sb.rpc("service_set_team", { p_hotel: hotelId, p_sales_name: t.sales_name, p_sales_phone: t.sales_phone, p_service_name: t.service_name, p_service_phone: t.service_phone })); },
    async adminSetPendingTeam(userId, t) { await run(sb.rpc("service_set_pending_team", { p_user: userId, p_sales_name: t.sales_name, p_sales_phone: t.sales_phone, p_service_name: t.service_name, p_service_phone: t.service_phone })); },
    async adminSetAmc(hotelId, live, until) { await run(sb.rpc("service_set_amc", { p_hotel: hotelId, p_live: live, p_until: until })); },
    async deleteHotel(hotelId, typedName) { await run(sb.rpc("platform_delete_hotel", { p_hotel: hotelId, p_name: typedName })); },
    async adminSetFeatures(hotelId, plan, features) { await run(sb.rpc("admin_set_features", { p_hotel: hotelId, p_plan: plan, p_features: features })); },
    async isPlatformAdmin() { return !!(await run<boolean>(sb.rpc("am_platform_admin"))); },
    async channexConnectHotel(hotelId: string): Promise<ChannexConnectResult> {
      const data = await run<any>(sb.rpc("channex_hotel_data", { p_hotel: hotelId }));
      let token = "";
      try { token = (await sb.auth.getSession())?.data?.session?.access_token ?? ""; } catch { /* handled below */ }
      if (!token) throw new DataError("NOT_ALLOWED", "Please sign in again.");
      let r: Response;
      try {
        r = await fetch("/api/channex/sync-hotel", { method: "POST", headers: { authorization: "Bearer " + token, apikey: sb.supabaseKey ?? "", "content-type": "application/json" }, body: JSON.stringify(data) });
      } catch { throw new DataError("OFFLINE", "No internet connection."); }
      let body: any = null;
      try { body = await r.json(); } catch { /* handled below */ }
      if (!body || typeof body.ok !== "boolean") throw new DataError("UNKNOWN", "The server piece did not answer. It may not be deployed yet.");
      // Save whatever was created, even when only part of it worked, so a second try never makes duplicates.
      const made = Array.isArray(body.room_types) ? body.room_types : [];
      if (body.property_id || made.length) {
        await run(sb.rpc("channex_link", { p_hotel: hotelId, p_property: body.property_id ?? null, p_types: made }));
      }
      return { ok: body.ok, message: String(body.message ?? "") };
    },
    async channexSyncStatus(): Promise<ChannexSyncRow[]> {
      const rows = await run<any[]>(sb.rpc("channex_sync_status"));
      return (rows ?? []).map((r) => ({ hotel_id: r.hotel_id, name: r.name, last_ok_at: r.last_ok_at ?? null, last_error: r.last_error ?? null, last_error_at: r.last_error_at ?? null, pending: !!r.pending }));
    },
    async channexBookingsStatus(): Promise<ChannexBookingsStatus> {
      const r = await run<any>(sb.rpc("channex_bookings_status"));
      return {
        last_poll_at: r?.last_poll_at ?? null, last_error: r?.last_error ?? null, last_error_at: r?.last_error_at ?? null,
        received: Number(r?.received ?? 0),
        recent: (Array.isArray(r?.recent) ? r.recent : []).map((x: any) => ({ at: x.at, hotel: x.hotel ?? null, site: x.site ?? null, code: x.code ?? null, status: x.status ?? null, result: String(x.result ?? "") })),
      };
    },
    async backupInfo(): Promise<BackupInfo> {
      const b = await workerRaw("/api/backup/status", {});
      const cur = b.current;
      return {
        configured: !!b.configured, downloadReady: !!b.downloadReady, message: String(b.message ?? ""), encrypted: !!b.encrypted, running: !!b.running,
        progress: cur && !cur.finishedAt ? { run: String(cur.run), done: Number(cur.idx ?? 0), total: Array.isArray(cur.tables) ? cur.tables.length : 0, error: cur.error ?? null } : null,
        runs: (Array.isArray(b.runs) ? b.runs : []).map((r: any) => ({ run: String(r.run), finishedAt: r.finishedAt ?? null, files: Number(r.files ?? 0), bytes: Number(r.bytes ?? 0), encrypted: !!r.encrypted })),
      };
    },
    async backupPart(p: { list?: boolean; table?: string; after?: string | null }): Promise<BackupPart> {
      const b = await workerRaw("/api/backup/part", p);
      if (!b.ok) throw new DataError("UNKNOWN", String(b.message ?? "The backup step failed."));
      return b as BackupPart;
    },
    async backupRunNow() { const b = await workerRaw("/api/backup/run", {}); return { ok: !!b.ok, message: String(b.message ?? "") }; },
    async channexRunNow(): Promise<ChannexRunResult> {
      let token = "";
      try { token = (await sb.auth.getSession())?.data?.session?.access_token ?? ""; } catch { /* handled below */ }
      if (!token) throw new DataError("NOT_ALLOWED", "Please sign in again.");
      let r: Response;
      try {
        r = await fetch("/api/channex/run-now", { method: "POST", headers: { authorization: "Bearer " + token, apikey: sb.supabaseKey ?? "" } });
      } catch { throw new DataError("OFFLINE", "No internet connection."); }
      let body: any = null;
      try { body = await r.json(); } catch { /* handled below */ }
      if (!body || typeof body.ok !== "boolean") throw new DataError("UNKNOWN", "The server piece did not answer. It may not be deployed yet.");
      return { ok: body.ok, message: String(body.message ?? ""), hotels: Number(body.hotels ?? 0), failed: Number(body.failed ?? 0) };
    },
    async channexTest(): Promise<ChannexTestResult> {
      let token = "";
      try { token = (await sb.auth.getSession())?.data?.session?.access_token ?? ""; } catch { /* handled below */ }
      if (!token) throw new DataError("NOT_ALLOWED", "Please sign in again.");
      let r: Response;
      try {
        r = await fetch("/api/channex/test", { method: "POST", headers: { authorization: "Bearer " + token, apikey: sb.supabaseKey ?? "" } });
      } catch { throw new DataError("OFFLINE", "No internet connection."); }
      let body: any = null;
      try { body = await r.json(); } catch { /* handled below */ }
      if (!body || typeof body.ok !== "boolean") throw new DataError("UNKNOWN", "The server piece did not answer. It may not be deployed yet.");
      return { ok: body.ok, message: String(body.message ?? ""), properties: Array.isArray(body.properties) ? body.properties.map(String) : undefined };
    },
    async ttlockSendTestKey(receiver: string, hours: number, lockId?: number): Promise<TtlockSendResult> {
      let token = "";
      try { token = (await sb.auth.getSession())?.data?.session?.access_token ?? ""; } catch { /* handled below */ }
      if (!token) throw new DataError("NOT_ALLOWED", "Please sign in again.");
      let r: Response;
      try {
        r = await fetch("/api/ttlock/send-test-key", { method: "POST", headers: { authorization: "Bearer " + token, apikey: sb.supabaseKey ?? "", "content-type": "application/json" }, body: JSON.stringify({ receiver, hours, lockId }) });
      } catch { throw new DataError("OFFLINE", "No internet connection."); }
      let body: any = null;
      try { body = await r.json(); } catch { /* handled below */ }
      if (!body || typeof body.ok !== "boolean") throw new DataError("UNKNOWN", "The server piece did not answer. It may not be deployed yet.");
      return { ok: body.ok, message: String(body.message ?? "") };
    },
    async ttlockTestCard(input): Promise<TtlockCardResult> {
      let token = "";
      try { token = (await sb.auth.getSession())?.data?.session?.access_token ?? ""; } catch { /* handled below */ }
      if (!token) throw new DataError("NOT_ALLOWED", "Please sign in again.");
      let r: Response;
      try {
        r = await fetch("/api/ttlock/test-card", { method: "POST", headers: { authorization: "Bearer " + token, apikey: sb.supabaseKey ?? "", "content-type": "application/json" }, body: JSON.stringify(input) });
      } catch { throw new DataError("OFFLINE", "No internet connection."); }
      let body: any = null;
      try { body = await r.json(); } catch { /* handled below */ }
      if (!body || typeof body.ok !== "boolean") throw new DataError("UNKNOWN", "The server piece did not answer. It may not be deployed yet.");
      return { ok: body.ok, message: String(body.message ?? ""), cardId: body.cardId != null ? Number(body.cardId) : undefined, lockId: body.lockId != null ? Number(body.lockId) : undefined, locks: Array.isArray(body.locks) ? body.locks.map((x: any) => ({ id: Number(x.id), name: String(x.name ?? x.id) })) : undefined };
    },
    async listPhoneLocks() {
      const rows = await run<any[]>(sb.from("phone_locks").select("room_id,ttlock_lock_id"));
      return rows.map((r) => ({ room_id: r.room_id as string, ttlock_lock_id: Number(r.ttlock_lock_id) }));
    },
    async setPhoneLock(roomId, lockId) {
      try {
        if (lockId == null) { await run(sb.from("phone_locks").delete().eq("room_id", roomId)); return; }
        const m = await mine(); if (!m) throw new DataError("NOT_FOUND", "no hotel");
        await run(sb.from("phone_locks").upsert({ hotel_id: m.hotel_id, room_id: roomId, ttlock_lock_id: lockId }, { onConflict: "hotel_id,room_id" }));
      } catch (e) {
        if (/duplicate key/.test((e as Error).message)) throw new DataError("INVALID", "That lock is already on another room.");
        if (/foreign key/.test((e as Error).message)) throw new DataError("INVALID", "That lock has not been given to your hotel.");
        throw e;
      }
    },
    async ttlockAccountStatus(): Promise<TtlockAccountStatus> {
      const r = await run<any>(sb.rpc("ttlock_account_status"));
      return { connected: !!r?.connected, username: r?.username ?? null };
    },
    async ttlockAccountConnect(username, password) { return workerPost("/api/ttlock/account-connect", { username, password }); },
    async ttlockAccountDisconnect() { return workerPost("/api/ttlock/account-remove", {}); },
    async phoneAccountLocks(): Promise<TtlockTestResult> {
      let token = "";
      try { token = (await sb.auth.getSession())?.data?.session?.access_token ?? ""; } catch { /* handled below */ }
      if (!token) throw new DataError("NOT_ALLOWED", "Please sign in again.");
      let r: Response;
      try { r = await fetch("/api/ttlock/locks", { method: "POST", headers: { authorization: "Bearer " + token, apikey: sb.supabaseKey ?? "" } }); }
      catch { throw new DataError("OFFLINE", "No internet connection."); }
      let body: any = null;
      try { body = await r.json(); } catch { /* handled below */ }
      if (!body || typeof body.ok !== "boolean") throw new DataError("UNKNOWN", "The server piece did not answer. It may not be deployed yet.");
      if (!r.ok) throw new DataError("NOT_ALLOWED", String(body.message ?? "Not allowed."));
      return { ok: body.ok, message: String(body.message ?? ""), locks: Array.isArray(body.locks) ? body.locks.map((x: any) => ({ id: Number(x.id), name: String(x.name), battery: typeof x.battery === "number" ? x.battery : null })) : undefined };
    },
    async listPhoneKeys(stayId) {
      const rows = await run<any[]>(sb.from("phone_keys").select("id,receiver,ends_at,status,created_at").eq("stay_id", stayId).order("created_at", { ascending: false }));
      return rows.map((r) => ({ id: r.id, receiver: r.receiver, ends_at: r.ends_at, status: r.status === "removed" ? "removed" as const : "active" as const, created_at: r.created_at }));
    },
    async issuePhoneKey(stayId, receiver) { return workerPost("/api/ttlock/issue", { stay_id: stayId, receiver }); },
    async removePhoneKeys(stayId) { return workerPost("/api/ttlock/remove", { stay_id: stayId }); },
    async lockReport(days, lockId) {
      const b = await workerRaw("/api/ttlock/lock-report", { days, lock_id: lockId });
      const base = b.base ?? {};
      return { ok: b.ok, message: String(b.message ?? ""), days: Number(b.days) || days,
        locks: Array.isArray(b.locks) ? b.locks : [], records: Array.isArray(b.records) ? b.records : [], cut: Array.isArray(b.cut) ? b.cut : [], failed_locks: Number(b.failed_locks) || 0,
        base: { locks: Array.isArray(base.locks) ? base.locks : [], cards: Array.isArray(base.cards) ? base.cards : [], phone_keys: Array.isArray(base.phone_keys) ? base.phone_keys : [] } };
    },
    async listStayCards(stayId) {
      const rows = await run<any[]>(sb.from("stay_cards").select("id,card_number,ends_at,status,created_at").eq("stay_id", stayId).order("created_at", { ascending: false }));
      return rows.map((r) => ({ id: r.id, card_number: String(r.card_number), ends_at: r.ends_at, status: r.status === "removed" ? "removed" as const : "active" as const, created_at: r.created_at }));
    },
    async issueStayCard(stayId, cardNumber) { return workerPost("/api/ttlock/card-issue", { stay_id: stayId, card_number: cardNumber }); },
    async removeStayCards(stayId) { return workerPost("/api/ttlock/card-remove", { stay_id: stayId }); },
    async listStaffPhoneKeys() {
      const rows = await run<any[]>(sb.from("staff_phone_keys").select("batch_id,kind,holder,receiver,floors,deadbolt,ends_at,created_at").eq("status", "active").order("created_at", { ascending: false }));
      const by = new Map<string, StaffKeyBatch>();
      for (const r of rows) {
        const b = by.get(r.batch_id);
        if (b) b.locks++;
        else by.set(r.batch_id, { batch_id: r.batch_id, kind: r.kind === "master" ? "master" : "housekeeping", holder: r.holder, receiver: r.receiver, floors: Array.isArray(r.floors) ? r.floors.map(Number) : null, locks: 1, ends_at: r.ends_at, deadbolt: !!r.deadbolt });
      }
      return [...by.values()];
    },
    async issueStaffPhoneKeys(input) { return workerStep("/api/ttlock/staff-issue", input); },
    async removeStaffPhoneKeys(batch) { return workerStep("/api/ttlock/staff-remove", { batch }); },
    async adminListTtlocks() {
      const rows = await run<any[]>(sb.rpc("admin_list_ttlocks"));
      return rows.map((r) => ({ hotel_id: r.hotel_id, hotel: r.hotel, ttlock_lock_id: Number(r.ttlock_lock_id), label: r.label ?? null, room: r.room ?? null }));
    },
    async adminAssignTtlock(hotelId, lockId, label) { await run(sb.rpc("admin_assign_ttlock", { p_hotel: hotelId, p_lock: lockId, p_label: label })); },
    async adminTtAccounts() {
      const rows = await run<any[]>(sb.rpc("admin_ttlock_accounts"));
      return rows.map((r) => ({ hotel_id: r.hotel_id, hotel: r.hotel, username: r.username, locks: Number(r.locks) }));
    },
    async adminRemoveTtAccount(hotelId) { await run(sb.rpc("admin_remove_ttlock_account", { p_hotel: hotelId })); },
    async adminUnassignTtlock(lockId) { await run(sb.rpc("admin_unassign_ttlock", { p_lock: lockId })); },
    async ttlockTest(): Promise<TtlockTestResult> {
      let token = "";
      try { token = (await sb.auth.getSession())?.data?.session?.access_token ?? ""; } catch { /* handled below */ }
      if (!token) throw new DataError("NOT_ALLOWED", "Please sign in again.");
      let r: Response;
      try {
        r = await fetch("/api/ttlock/test", { method: "POST", headers: { authorization: "Bearer " + token, apikey: sb.supabaseKey ?? "" } });
      } catch { throw new DataError("OFFLINE", "No internet connection."); }
      let body: any = null;
      try { body = await r.json(); } catch { /* handled below */ }
      if (!body || typeof body.ok !== "boolean") throw new DataError("UNKNOWN", "The server piece did not answer. It may not be deployed yet.");
      return { ok: body.ok, message: String(body.message ?? ""), locks: Array.isArray(body.locks) ? body.locks.map((x: any) => ({ id: Number(x.id), name: String(x.name), battery: typeof x.battery === "number" ? x.battery : null })) : undefined };
    },
    async adminListHotels() {
      const rows = await run<any[]>(sb.rpc("admin_list_hotels"));
      return rows.map((r) => ({ ...r, rooms: Number(r.rooms), monthly: r.monthly === null ? null : Number(r.monthly), features: r.features ?? [] }));
    },
    async adminCreateHotel(ownerUserId, hotel, ownerName) {
      const name = hotel.name.trim();
      if (!name) throw new DataError("INVALID", "Enter the hotel name.");
      const gstin = hotel.gstin.trim().toUpperCase();
      if (gstin && !/^[0-9A-Z]{15}$/.test(gstin)) throw new DataError("INVALID", "A GSTIN has 15 letters and digits. Leave it blank if unsure.");
      return run<string>(sb.rpc("admin_create_hotel", { p_owner: ownerUserId, p: { name, city: hotel.city.trim(), phone: hotel.phone.trim(), gstin: gstin || null, owner_name: ownerName.trim() } }));
    },
    async saveHmsStep(step, payload) {
      return run<string[]>(sb.rpc("hms_details_save", { p_step: step, p: payload }));
    },
    async completeHotelSetup(payload) {
      return run<string>(sb.rpc("complete_hotel_setup", { p: payload }));
    },
    async adminReleaseLogin(userId) { return String(await run<string>(sb.rpc("admin_release_login", { p_user: userId }))); },
    async adminFindLogin(email) {
      const r = await run<any>(sb.rpc("admin_find_login", { p_email: email.trim() }));
      return r ? { id: String(r.id), hotel: r.hotel ?? null } : null;
    },
    async adminCreateOwnerLogin(input) {
      const email = input.email.trim().toLowerCase();
      if (!/^\S+@\S+\.\S+$/.test(email)) throw new DataError("INVALID", "Enter a proper email address.");
      if (input.password.length < 8) throw new DataError("INVALID", "The password must be at least 8 characters.");
      if (!input.name.trim()) throw new DataError("INVALID", "Enter the owner's name.");
      if (!(await run<boolean>(sb.rpc("am_platform_admin")))) throw new DataError("NOT_ALLOWED", "Only the platform owner can do that.");
      if (!makeLoginClient) throw new DataError("INVALID", "Creating logins is not available here.");
      const { data, error } = await makeLoginClient().auth.signUp({ email, password: input.password, options: { data: { must_change_password: true, display_name: input.name.trim() } } });
      if (error) {
        if (isNetworkError(error)) throw new DataError("OFFLINE", "No internet connection.");
        if (/already|registered|exists/i.test(String(error.message))) throw new DataError("INVALID", "That email already has a login.");
        throw new DataError("INVALID", "Could not create the login: " + error.message);
      }
      // With "Confirm email" on, Supabase answers success for an email that already exists but gives it no identities.
      if (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) throw new DataError("INVALID", "That email already has a login.");
      return data?.user?.id ?? null;
    },
    async adminRecordPayment(hotelId, input) {
      if (!(input.amount >= 0)) throw new DataError("INVALID", "Enter the amount received.");
      return String(await run<string>(sb.rpc("admin_record_payment", { p_hotel: hotelId, p_amount: input.amount, p_months: input.months, p_paid_on: input.paid_on ?? null, p_note: input.note ?? null })));
    },
    async adminPaymentSummary() {
      const r = await run<any>(sb.rpc("admin_payment_summary"));
      return { total: Number(r.total), fy_label: r.fy_label, fy_total: Number(r.fy_total), month_total: Number(r.month_total), payments: Number(r.payments), paying_hotels: Number(r.paying_hotels),
        recent: (r.recent ?? []).map((x: any) => ({ ...x, amount: Number(x.amount) })) };
    },
    async adminDeletePayment(id) { await run(sb.rpc("admin_delete_payment", { p_id: id })); },
    async adminSaveSubscription(hotelId, patch) { await run(sb.rpc("admin_save_subscription", { p_hotel: hotelId, p: patch })); },
    async resetPassword(userId, newPassword) {
      if (newPassword.length < 8) throw new DataError("INVALID", "The password must be at least 8 characters.");
      await run(sb.rpc("admin_reset_password", { p_user: userId, p_password: newPassword }));
    },
    async mustChangePassword() {
      let session: any = null;
      try { session = (await sb.auth.getSession())?.data?.session; } catch { /* no internet */ }
      return session?.user?.user_metadata?.must_change_password === true;
    },
    async changeMyPassword(newPassword) {
      if (newPassword.length < 8) throw new DataError("INVALID", "The password must be at least 8 characters.");
      const { error } = await sb.auth.updateUser({ password: newPassword, data: { must_change_password: false } });
      if (error) {
        if (isNetworkError(error)) throw new DataError("OFFLINE", "No internet connection.");
        throw new DataError("INVALID", /same/i.test(String(error.message)) ? "Choose a password different from the current one." : "Could not change the password: " + error.message);
      }
    },
    async listGuests(query, page) {
      const from = page?.offset ?? 0, size = page?.limit ?? 200;
      let q = sb.from("guests").select("id,name,phone,id_type,id_number,created_at,notes,do_not_book,do_not_book_reason").order("created_at", { ascending: false }).order("id").range(from, from + size - 1);
      const t = (query ?? "").trim().replace(/[%,()]/g, " ").trim();
      if (t) q = q.or(`name.ilike.%${t}%,phone.ilike.%${t}%`);
      const guests = await run<any[]>(q);
      if (!guests.length) return [];
      const res = await run<any[]>(sb.from("reservations").select("guest_id,check_in,status").in("guest_id", guests.map((g) => g.id)).neq("status", "cancelled"));
      const by = new Map<string, { n: number; last: Day | null }>();
      for (const r of res) {
        const e = by.get(r.guest_id) ?? { n: 0, last: null };
        if (r.status === "checked_in" || r.status === "checked_out") e.n++;
        if (!e.last || r.check_in > e.last) e.last = r.check_in;
        by.set(r.guest_id, e);
      }
      return guests.map((g) => ({ id: g.id, name: g.name, phone: g.phone ?? null, stays: by.get(g.id)?.n ?? 0, last_visit: by.get(g.id)?.last ?? null, id_on_file: !!(g.id_type && g.id_number), notes: g.notes ?? null, blocked: !!g.do_not_book, block_reason: g.do_not_book_reason ?? null }))
        .sort((a, b) => String(b.last_visit ?? "").localeCompare(String(a.last_visit ?? "")) || a.name.localeCompare(b.name));
    },
    async setGuestFlags(guestId, f) {
      await run(sb.rpc("set_guest_flags", { p_guest: guestId, p_notes: f.notes, p_block: f.blocked, p_reason: f.reason }));
    },
    // ───── the Service tab (one saved record per hotel; see migration 0036) ─────
    async getServiceState() {
      const m = await mine(); if (!m) throw new DataError("NOT_FOUND", "no hotel");
      const rows = await run<any[]>(sb.from("service_state").select("data,amc_live,amc_until,amc_code,sales_name,sales_phone,service_name,service_phone").eq("hotel_id", m.hotel_id).limit(1));
      // the AMC switch lives in its own columns that only OFORTT can write; it always wins over anything inside the data
      return { ...emptyServiceState(), ...(rows[0]?.data ?? {}), amc: { live: !!rows[0]?.amc_live, until: rows[0]?.amc_until ?? null, code: rows[0]?.amc_code ?? null },
        team: { sales: rows[0]?.sales_phone ? { name: rows[0]?.sales_name ?? "", phone: rows[0].sales_phone } : null, service: rows[0]?.service_phone ? { name: rows[0]?.service_name ?? "", phone: rows[0].service_phone } : null } } as ServiceState;
    },
    async saveServiceState(state) {
      const m = await mine(); if (!m) throw new DataError("NOT_FOUND", "no hotel");
      const data = { ...state, amc: undefined, team: undefined }, updated_at = new Date().toISOString();
      // update first, insert only if there is no row yet: staff may write "data" but not the hotel or the AMC columns, so an upsert would be refused
      const have = await run<any[]>(sb.from("service_state").select("hotel_id").eq("hotel_id", m.hotel_id).limit(1));
      if (have.length) await run(sb.from("service_state").update({ data, updated_at }).eq("hotel_id", m.hotel_id));
      else await run(sb.from("service_state").insert({ hotel_id: m.hotel_id, data, updated_at }));
    },
    async listTickets(): Promise<Ticket[]> {
      const rows = await run<any[]>(sb.from("maintenance_tickets").select("id,room_id,place,title,detail,priority,status,created_at,done_at,done_note,rooms(number)").order("created_at", { ascending: false }).limit(300));
      return rows.map((r) => ({ id: r.id, room_number: r.rooms?.number ?? null, place: r.place ?? null, title: r.title, detail: r.detail ?? null, priority: r.priority, status: r.status, created_at: r.created_at, done_at: r.done_at ?? null, done_note: r.done_note ?? null }))
        .sort((a, b) => Number(a.status === "done") - Number(b.status === "done") || b.created_at.localeCompare(a.created_at));
    },
    // ───── restaurant ─────
    async listMenu() {
      const rows = await run<any[]>(sb.from("menu_items").select("id,section,name,price,gst_rate,available,sort").order("section").order("sort").order("name"));
      return rows.map((r) => ({ ...r, price: Number(r.price), gst_rate: r.gst_rate === null ? null : Number(r.gst_rate) }));
    },
    async saveMenuItem(item) {
      if (!item.name.trim()) throw new DataError("INVALID", "Enter the dish name.");
      if (!(item.price >= 0)) throw new DataError("INVALID", "Enter a price.");
      const row = { section: item.section.trim() || "Other", name: item.name.trim(), price: item.price, gst_rate: item.gst_rate, available: item.available, sort: item.sort };
      if (item.id) { await run(sb.from("menu_items").update(row).eq("id", item.id)); return item.id; }
      const m = await mine(); if (!m) throw new DataError("NOT_FOUND", "no hotel");
      const r = await run<any>(sb.from("menu_items").insert({ hotel_id: m.hotel_id, ...row }).select("id").single());
      return r.id as string;
    },
    async deleteMenuItem(id) { await run(sb.from("menu_items").delete().eq("id", id)); },
    async listRestaurantBills(filter = {}) {
      let q = sb.from("restaurant_bills").select("*").order("created_at", { ascending: false });
      if (filter.open) q = q.eq("status", "open");
      if (filter.since) q = q.gte("created_at", filter.since);
      const rows = await run<any[]>(q.limit(300));
      return rows.map(rbill);
    },
    async getRestaurantBill(id) {
      const [b, ch, pay, invs] = await Promise.all([
        run<any>(sb.from("restaurant_bills").select("*").eq("id", id).single()),
        run<any[]>(sb.rpc("bill_charges", { p_folio: id })),
        run<any[]>(sb.from("payments").select("id,kind,mode,amount,reference,received_at").eq("folio_id", id).order("received_at")),
        run<any[]>(sb.from("invoices").select("invoice_no,issued_at,customer_name,customer_gstin,lines,taxable,cgst,sgst,total").eq("folio_id", id)),
      ]);
      return {
        ...rbill(b),
        charges: ch.map((c) => ({ id: c.id, category: c.category, description: c.description, amount: num(c.amount), gst_rate: num(c.gst_rate),
          tax: Math.round(num(c.amount) * num(c.gst_rate)) / 100, charge_date: c.charge_date, voided: !!c.voided_at, void_reason: c.void_reason })),
        payments: pay.map((p) => ({ ...p, amount: num(p.amount), reference: p.reference ?? null })),
        invoice: invs[0] ? { ...invs[0], customer_gstin: invs[0].customer_gstin ?? null, taxable: num(invs[0].taxable), cgst: num(invs[0].cgst), sgst: num(invs[0].sgst), total: num(invs[0].total) } : null,
      };
    },
    async openRestaurantBill(input) { return run<string>(sb.rpc("open_restaurant_bill", { p: input })); },
    async addRestaurantItems(billId, lines) {
      for (const l of lines) await run(sb.rpc("add_charge", { p: { folio_id: billId, category: "food", description: l.description, amount: l.amount, gst_rate: l.gst_rate, client_ref: l.client_ref } }));
    },
    async removeRestaurantItem(chargeId, reason) {
      try { await run(sb.rpc("void_charge", { p_charge: chargeId, p_reason: reason })); }
      catch (e) {
        if (/NEEDS_APPROVAL/.test((e as Error).message)) throw new DataError("NEEDS_APPROVAL", "Removing an item needs the owner's approval. Ask the owner, or ask them to remove it.");
        throw e;
      }
    },
    async payRestaurantBill(billId, pay, invoice) {
      await run(sb.rpc("record_payment", { p: { folio_id: billId, kind: "payment", mode: pay.mode, amount: pay.amount, reference: pay.reference || null, client_ref: pay.client_ref } }));
      const b = await run<any>(sb.from("restaurant_bills").select("balance").eq("id", billId).single());
      if (num(b.balance) > 0.009) return null;
      await run(sb.rpc("issue_invoice", { p_folio: billId, p_series: "RS", p_customer_gstin: invoice?.customerGstin?.trim() || null, p_customer_name: invoice?.customerName?.trim() || null }));
      const inv = await run<any[]>(sb.from("invoices").select("invoice_no").eq("folio_id", billId));
      return inv[0]?.invoice_no ?? null;
    },
    async restaurantToRoom(billId, stayId) { await run(sb.rpc("restaurant_to_room", { p_bill: billId, p_stay: stayId })); },
    async closeEmptyRestaurantBill(billId) { await run(sb.rpc("close_empty_restaurant_bill", { p_bill: billId })); },
    // ───── restaurant plus ─────
    async listRestaurantTables() {
      const rows = await run<any[]>(sb.from("restaurant_tables").select("id,name,seats,active,sort").order("sort").order("name"));
      return rows.map((r) => ({ id: r.id, name: r.name, seats: r.seats ?? null, active: !!r.active, sort: r.sort ?? 0 }));
    },
    async saveRestaurantTable(t) {
      const name = t.name.trim(); if (!name) throw new DataError("INVALID", "Enter the table's name.");
      const row = { name, seats: t.seats || null, active: t.active, sort: t.sort };
      try {
        if (t.id) { await run(sb.from("restaurant_tables").update(row).eq("id", t.id)); return t.id; }
        const m = await mine(); if (!m) throw new DataError("NOT_FOUND", "no hotel");
        const r = await run<any>(sb.from("restaurant_tables").insert({ ...row, hotel_id: m.hotel_id }).select("id").single());
        return r.id as string;
      } catch (e) { if (/duplicate key/.test((e as Error).message)) throw new DataError("INVALID", "There is already a table with that name."); throw e; }
    },
    async deleteRestaurantTable(id) {
      try { await run(sb.from("restaurant_tables").delete().eq("id", id)); }
      catch (e) { if (/foreign key|violates/.test((e as Error).message)) throw new DataError("INVALID", "This table has bills. Mark it not in use instead."); throw e; }
    },
    async listRestaurantOffers() {
      const rows = await run<any[]>(sb.from("restaurant_offers").select("id,code,kind,value,active").order("code"));
      return rows.map((r) => ({ id: r.id, code: r.code, kind: r.kind, value: Number(r.value), active: !!r.active }));
    },
    async saveRestaurantOffer(o) {
      const code = o.code.trim(); if (!code) throw new DataError("INVALID", "Enter a name for the offer.");
      if (!(o.value > 0)) throw new DataError("INVALID", "Enter the discount.");
      if (o.kind === "percent" && o.value >= 100) throw new DataError("INVALID", "A percentage offer must be less than 100.");
      const row = { code, kind: o.kind, value: o.value, active: o.active };
      try {
        if (o.id) { await run(sb.from("restaurant_offers").update(row).eq("id", o.id)); return o.id; }
        const m = await mine(); if (!m) throw new DataError("NOT_FOUND", "no hotel");
        const r = await run<any>(sb.from("restaurant_offers").insert({ ...row, hotel_id: m.hotel_id }).select("id").single());
        return r.id as string;
      } catch (e) { if (/duplicate key/.test((e as Error).message)) throw new DataError("INVALID", "There is already an offer with that name."); throw e; }
    },
    async deleteRestaurantOffer(id) { await run(sb.from("restaurant_offers").delete().eq("id", id)); },
    async sendToKitchen(billId, lines, note, clientRef) {
      const r = await run<any>(sb.rpc("send_to_kitchen", { p: { folio_id: billId, note: note ?? null, client_ref: clientRef ?? null,
        lines: lines.map((l) => ({ menu_item_id: l.menu_item_id ?? null, name: l.name, qty: l.qty, amount: l.amount, gst_rate: l.gst_rate, client_ref: l.client_ref ?? null })) } }));
      return { kot_id: r.kot_id, kot_no: Number(r.kot_no), day: r.day };
    },
    async applyRestaurantDiscount(billId, d) { await run(sb.rpc("apply_restaurant_discount", { p: { folio_id: billId, ...d } })); },
    async removeRestaurantDiscount(billId) { await run(sb.rpc("remove_restaurant_discount", { p_bill: billId })); },
    async splitRestaurantBill(billId, chargeIds, label) { return run<string>(sb.rpc("split_restaurant_bill", { p_bill: billId, p_charges: chargeIds, p_label: label ?? null })); },
    async mergeRestaurantBills(fromId, intoId) { await run(sb.rpc("merge_restaurant_bills", { p_from: fromId, p_into: intoId })); },
    async listStock() {
      const rows = await run<any[]>(sb.from("stock_items").select("id,name,unit,on_hand,low_at,active").order("name"));
      return rows.map((r) => ({ id: r.id, name: r.name, unit: r.unit, on_hand: Number(r.on_hand), low_at: Number(r.low_at), active: !!r.active }));
    },
    async saveStockItem(i) {
      const name = i.name.trim(); if (!name) throw new DataError("INVALID", "Enter the item's name.");
      const row = { name, unit: i.unit.trim() || "pcs", low_at: i.low_at || 0, active: i.active };
      try {
        if (i.id) { await run(sb.from("stock_items").update(row).eq("id", i.id)); return i.id; }
        const m = await mine(); if (!m) throw new DataError("NOT_FOUND", "no hotel");
        const r = await run<any>(sb.from("stock_items").insert({ ...row, hotel_id: m.hotel_id }).select("id").single());
        return r.id as string;
      } catch (e) { if (/duplicate key/.test((e as Error).message)) throw new DataError("INVALID", "There is already a stock item with that name."); throw e; }
    },
    async deleteStockItem(id) {
      try { await run(sb.from("stock_items").delete().eq("id", id)); }
      catch (e) { if (/foreign key|violates/.test((e as Error).message)) throw new DataError("INVALID", "This item has a history. Mark it not in use instead."); throw e; }
    },
    async changeStock(id, amount, reason, note) { return Number(await run<any>(sb.rpc("stock_change", { p_item: id, p_amount: amount, p_reason: reason, p_note: note ?? null }))); },
    async listDishStock() {
      const rows = await run<any[]>(sb.from("menu_stock").select("menu_item_id,stock_item_id,qty"));
      return rows.map((r) => ({ menu_item_id: r.menu_item_id, stock_item_id: r.stock_item_id, qty: Number(r.qty) }));
    },
    async setDishStock(menuItemId, links) {
      const m = await mine(); if (!m) throw new DataError("NOT_FOUND", "no hotel");
      await run(sb.from("menu_stock").delete().eq("menu_item_id", menuItemId));
      const rows = links.filter((l) => l.qty > 0).map((l) => ({ hotel_id: m.hotel_id, menu_item_id: menuItemId, stock_item_id: l.stock_item_id, qty: l.qty }));
      if (rows.length) await run(sb.from("menu_stock").insert(rows));
    },
    async restaurantReport(from, to) {
      const r = await run<any>(sb.rpc("restaurant_report", { p_from: from, p_to: to }));
      return {
        days: (r.days ?? []).map((d: any) => ({ day: d.day, bills: Number(d.bills), taxable: Number(d.taxable), tax: Number(d.tax), total: Number(d.total) })),
        modes: (r.modes ?? []).map((m: any) => ({ mode: m.mode, amount: Number(m.amount) })),
        top: (r.top ?? []).map((t: any) => ({ name: t.name, qty: Number(t.qty), amount: Number(t.amount) })),
        discounts: (r.discounts ?? []).map((d: any) => ({ at: d.at, bill: d.bill, description: d.description, amount: Number(d.amount), by: d.by ?? "" })),
      };
    },

    async listHalls() {
      const rows = await run<any[]>(sb.from("halls").select("id,name,capacity,active,sort").order("sort").order("name"));
      return rows.map((r) => ({ ...r, capacity: r.capacity ?? null }));
    },
    async saveHall(h) {
      const row = { name: h.name.trim(), capacity: h.capacity || null, active: h.active, sort: h.sort };
      if (!row.name) throw new DataError("INVALID", "Enter the hall's name.");
      if (h.id) { await run(sb.from("halls").update(row).eq("id", h.id)); return h.id; }
      const m = await mine(); if (!m) throw new DataError("NOT_FOUND", "no hotel");
      const r = await run<any>(sb.from("halls").insert({ ...row, hotel_id: m.hotel_id }).select("id").single());
      return r.id as string;
    },
    async deleteHall(id) {
      try { await run(sb.from("halls").delete().eq("id", id)); }
      catch (e) { if (/foreign key|violates/.test((e as Error).message)) throw new DataError("INVALID", "This hall has events. Mark it not in use instead."); throw e; }
    },
    async listBanquetEvents(filter = {}) {
      let q = sb.from("banquet_list").select("*").order("event_date").order("start_time");
      if (filter.from) q = q.gte("event_date", filter.from);
      if (filter.to) q = q.lte("event_date", filter.to);
      return (await run<any[]>(q.limit(500))).map(bqrow);
    },
    async getBanquetEvent(id) {
      const e = bqrow(await run<any>(sb.from("banquet_list").select("*").eq("id", id).single()));
      const [ch, pay, invs] = await Promise.all([
        run<any[]>(sb.rpc("bill_charges", { p_folio: e.folio_id })),
        run<any[]>(sb.from("payments").select("id,kind,mode,amount,reference,received_at").eq("folio_id", e.folio_id).order("received_at")),
        run<any[]>(sb.from("invoices").select("invoice_no,issued_at,customer_name,customer_gstin,lines,taxable,cgst,sgst,total").eq("folio_id", e.folio_id)),
      ]);
      return {
        ...e,
        charges: ch.map((c) => ({ id: c.id, category: c.category, description: c.description, amount: num(c.amount), gst_rate: num(c.gst_rate),
          tax: Math.round(num(c.amount) * num(c.gst_rate)) / 100, charge_date: c.charge_date, voided: !!c.voided_at, void_reason: c.void_reason })),
        payments: pay.map((p) => ({ ...p, amount: num(p.amount), reference: p.reference ?? null })),
        invoice: invs[0] ? { ...invs[0], customer_gstin: invs[0].customer_gstin ?? null, taxable: num(invs[0].taxable), cgst: num(invs[0].cgst), sgst: num(invs[0].sgst), total: num(invs[0].total) } : null,
      };
    },
    async saveBanquetEvent(input) { return run<string>(sb.rpc("save_banquet_event", { p: input })); },
    async setBanquetStatus(id, status) {
      try { await run(sb.rpc("set_banquet_status", { p_event: id, p_status: status })); }
      catch (e) { const m = (e as Error).message; if (/HALL_TAKEN/.test(m)) throw new DataError("INVALID", m.replace(/^.*HALL_TAKEN:\s*/, "").replace(/^the/, "The") + "."); throw e; }
    },
    async addBanquetItem(eventId, l) {
      const e = await run<any>(sb.from("banquet_events").select("folio_id").eq("id", eventId).single());
      await run(sb.rpc("add_charge", { p: { folio_id: e.folio_id, category: l.category ?? "service", description: l.description, amount: l.amount, gst_rate: l.gst_rate, client_ref: l.client_ref } }));
    },
    async removeBanquetItem(chargeId, reason) {
      try { await run(sb.rpc("void_charge", { p_charge: chargeId, p_reason: reason })); }
      catch (e) {
        if (/NEEDS_APPROVAL/.test((e as Error).message)) throw new DataError("NEEDS_APPROVAL", "Removing an item needs the owner's approval. Ask the owner, or ask them to remove it.");
        throw e;
      }
    },
    async payBanquet(eventId, pay) {
      const e = await run<any>(sb.from("banquet_events").select("folio_id").eq("id", eventId).single());
      await run(sb.rpc("record_payment", { p: { folio_id: e.folio_id, kind: "payment", mode: pay.mode, amount: pay.amount, reference: pay.reference || null, client_ref: pay.client_ref } }));
    },
    async finalBanquetBill(eventId, invoice) {
      const e = await run<any>(sb.from("banquet_events").select("folio_id").eq("id", eventId).single());
      await run(sb.rpc("issue_invoice", { p_folio: e.folio_id, p_series: "BQ", p_customer_gstin: invoice?.customerGstin?.trim() || null, p_customer_name: invoice?.customerName?.trim() || null }));
      const inv = await run<any[]>(sb.from("invoices").select("invoice_no").eq("folio_id", e.folio_id));
      return inv[0]?.invoice_no as string;
    },

    async createTicket(t: NewTicket) {
      const m = await mine(); if (!m) throw new DataError("NOT_FOUND", "no hotel");
      const r = await run<any>(sb.from("maintenance_tickets").insert({ hotel_id: m.hotel_id, room_id: t.room_id || null, place: t.place?.trim() || null, title: t.title.trim(), detail: t.detail?.trim() || null, priority: t.priority }).select("id").single());
      return r.id as string;
    },
    async updateTicket(id, patch) {
      await run(sb.from("maintenance_tickets").update({ status: patch.status, done_at: patch.status === "done" ? new Date().toISOString() : null, done_note: patch.status === "done" ? patch.done_note?.trim() || null : null }).eq("id", id));
    },
    async listLostFound(): Promise<LostItem[]> {
      const rows = await run<any[]>(sb.from("lost_found").select("id,item,found_where,found_on,status,returned_to,closed_on,notes").order("found_on", { ascending: false }).limit(300));
      return rows.map((r) => ({ id: r.id, item: r.item, found_where: r.found_where ?? null, found_on: r.found_on, status: r.status, returned_to: r.returned_to ?? null, closed_on: r.closed_on ?? null, notes: r.notes ?? null }))
        .sort((a, b) => Number(a.status !== "kept") - Number(b.status !== "kept"));
    },
    async addLostItem(i: NewLostItem) {
      const m = await mine(); if (!m) throw new DataError("NOT_FOUND", "no hotel");
      const r = await run<any>(sb.from("lost_found").insert({ hotel_id: m.hotel_id, item: i.item.trim(), found_where: i.found_where?.trim() || null, notes: i.notes?.trim() || null }).select("id").single());
      return r.id as string;
    },
    async closeLostItem(id, status, returnedTo) {
      if (status === "returned" && !returnedTo?.trim()) throw new DataError("INVALID", "say who it was given to");
      await run(sb.from("lost_found").update({ status, returned_to: status === "returned" ? returnedTo!.trim() : null, closed_on: todayIn() }).eq("id", id));
    },
    async getGuestProfile(guestId) {
      const r = await run<any>(sb.rpc("guest_profile_get", { p_guest: guestId }));
      return { profile: readProfile(r?.profile), notes: readNotes(r?.notes) };
    },
    async saveGuestProfile(guestId, profile) { await run(sb.rpc("guest_profile_save", { p_guest: guestId, p_profile: { prefs: profile.prefs, occasions: profile.occasions, companions: profile.companions, vip: profile.vip } })); },
    async addGuestNote(guestId, n) { return await run<string>(sb.rpc("guest_note_add", { p_guest: guestId, p_kind: n.kind, p_body: n.body, p_reservation: n.reservation_id ?? null, p_team: n.team ?? null })); },
    async setGuestNoteDone(noteId, done, resolution) { await run(sb.rpc("guest_note_done", { p_note: noteId, p_done: done, p_resolution: resolution ?? null })); },
    async guestMarks(ids) { return ids.length ? ((await run<any>(sb.rpc("guest_marks", { p_guests: ids }))) ?? {}) : {}; },
    async listPrepTasks(team) { return ((await run<any[]>(sb.rpc("guest_prep_tasks", { p_team: team ?? null }))) ?? []) as PrepTask[]; },
    async getHr(from, to) { return readHr(await run<any>(sb.rpc("hr_get", { p_from: from, p_to: to }))); },
    async saveEmployee(e) {
      return await run<string>(sb.rpc("hr_employee_save", { p: { id: e.id ?? null, name: e.name, phone: e.phone ?? "", email: e.email ?? "", address: e.address ?? "", emergency_name: e.emergency_name ?? "", emergency_phone: e.emergency_phone ?? "", title: e.title ?? "", department: e.department, employment: e.employment, joined_on: e.joined_on ?? "", user_id: e.user_id ?? "", docs: e.docs ?? [], notes: e.notes ?? "" } }));
    },
    async setEmployeeStatus(id, status, leftOn) { await run(sb.rpc("hr_employee_status", { p_id: id, p_status: status, p_left_on: leftOn ?? null })); },
    async saveShift(s) { return await run<string>(sb.rpc("hr_shift_save", { p: { id: s.id ?? null, name: s.name, starts: s.starts, ends: s.ends, department: s.department ?? "" } })); },
    async deleteShift(id) { await run(sb.rpc("hr_shift_delete", { p_id: id })); },
    async setRoster(cells) { return cells.length ? ((await run<number>(sb.rpc("hr_roster_set", { p: cells }))) ?? 0) : 0; },
    async hrClock(action) { await run(sb.rpc("hr_clock", { p_action: action })); },
    async markAttendance(employeeId, day, status, clockIn, clockOut, note) { await run(sb.rpc("hr_attendance_mark", { p_employee: employeeId, p_day: day, p_status: status, p_in: clockIn ?? null, p_out: clockOut ?? null, p_note: note ?? null })); },
    async requestLeave(r) { return await run<string>(sb.rpc("hr_leave_request", { p_employee: r.employee_id ?? null, p_kind: r.kind, p_from: r.from, p_to: r.to, p_half: r.half, p_reason: r.reason ?? null })); },
    async decideLeave(id, approve, note) { await run(sb.rpc("hr_leave_decide", { p_id: id, p_approve: approve, p_note: note ?? null })); },
    async cancelLeave(id) { await run(sb.rpc("hr_leave_cancel", { p_id: id })); },
    async getPayroll(month) { return readPay(await run<any>(sb.rpc("pay_get", { p_month: month }))); },
    async savePayProfile(id, p) { await run(sb.rpc("pay_profile_save", { p_employee: id, p })); },
    async savePaySettings(s) { await run(sb.rpc("pay_settings_save", { p: s })); },
    async addAdvance(id, amount, monthly, note) { return await run<string>(sb.rpc("pay_advance_add", { p_employee: id, p_amount: amount, p_monthly: monthly, p_note: note ?? null })); },
    async closeAdvance(id) { await run(sb.rpc("pay_advance_close", { p_id: id })); },
    async finalizePayrun(month, slips) { await run(sb.rpc("pay_run_finalize", { p_month: month, p_slips: slips })); },
    async markPayrunPaid(month, on) { await run(sb.rpc("pay_run_paid", { p_month: month, p_on: on })); },
    async reopenPayrun(month) { await run(sb.rpc("pay_run_reopen", { p_month: month })); },
    async getMyPayslips() { return readMySlips(await run<any>(sb.rpc("my_payslips"))); },
    async getReviews(month) { return readReviews(await run<any>(sb.rpc("review_get", { p_month: month }))); },
    async saveReview(id, month, ratings, note) { await run(sb.rpc("review_save", { p_employee: id, p_month: month, p_ratings: ratings, p_note: note ?? null })); },
    async getWifi() { return readWifi(await run<any>(sb.rpc("wifi_get"))); },
    async saveWifiSettings(s) { await run(sb.rpc("wifi_settings_save", { p: s })); },
    async newWifiKey() { return await run<string>(sb.rpc("wifi_new_key")); },
    async addWifiVoucher(v) { const r = await run<any>(sb.rpc("wifi_voucher_add", { p_label: v.label, p_hours: v.hours, p_username: v.username || null, p_secret: v.secret || null })); return { id: String(r.id), username: String(r.username), secret: String(r.secret) }; },
    async revokeWifiVoucher(id) { await run(sb.rpc("wifi_voucher_revoke", { p_id: id })); },
    async testWifiLogin(user, secret) {
      const d = readWifi(await run<any>(sb.rpc("wifi_get")));
      if (!d.settings.enabled || !d.settings.portal_code) return { ok: false, message: "Switch guest wifi on and save first." };
      let r: Response;
      try { r = await fetch("/api/wifi/portal", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: d.settings.portal_code, user, password: secret }) }); }
      catch { return { ok: false, message: "Could not reach the server. Try again." }; }
      let j: any = {}; try { j = await r.json(); } catch { /* no body */ }
      if (r.ok && j.ok) return { ok: true, message: `Works. ${j.kind === "voucher" ? "Voucher" : "Guest"} ${j.name ?? ""} would be let in.`.replace(/\s+/g, " ").trim() };
      return { ok: false, message: String(j.message ?? (r.status === 401 ? "No match. The room has no guest staying now, or the secret is wrong." : "The login check is not available yet.")) };
    },
    async getHiring() { return readHiring(await run<any>(sb.rpc("hiring_get"))); },
    async saveOpening(o) { return await run<string>(sb.rpc("hiring_opening_save", { p: o })); },
    async deleteOpening(id) { await run(sb.rpc("hiring_opening_delete", { p_id: id })); },
    async saveCandidate(c) { return await run<string>(sb.rpc("hiring_candidate_save", { p: c })); },
    async setCandidateStage(id, stage) { await run(sb.rpc("hiring_candidate_stage", { p_id: id, p_stage: stage })); },
    async deleteCandidate(id) { await run(sb.rpc("hiring_candidate_delete", { p_id: id })); },
    async saveHrSettings(s) { await run(sb.rpc("hr_settings_save", { p: { leave_allowance: s.leave_allowance, late_grace_min: s.late_grace_min } })); },
    async getGuestHistory(guestId) {
      const rows = await run<any[]>(sb.from("reservations").select("id,check_in,check_out,status,room_id,room_types(name),rooms(number)").eq("guest_id", guestId).order("check_in", { ascending: false }));
      const ids = rows.map((r) => r.id);
      const bills = new Map<string, { no: string; total: number }>();
      if (ids.length) {
        const stays = await run<any[]>(sb.from("stays").select("id,reservation_id").in("reservation_id", ids));
        if (stays.length) {
          const folios = await run<any[]>(sb.from("folios").select("id,stay_id").in("stay_id", stays.map((s) => s.id)));
          if (folios.length) {
            const invs = await run<any[]>(sb.from("invoices").select("folio_id,invoice_no,total").in("folio_id", folios.map((f) => f.id)));
            for (const i of invs) {
              const f = folios.find((x) => x.id === i.folio_id); const st = stays.find((x) => x.id === f?.stay_id);
              if (st) bills.set(st.reservation_id, { no: i.invoice_no, total: Number(i.total) });
            }
          }
        }
      }
      return rows.map((r) => ({ reservation_id: r.id, check_in: r.check_in, check_out: r.check_out, status: r.status,
        room_number: r.rooms?.number ?? null, type_name: r.room_types?.name ?? "", invoice_no: bills.get(r.id)?.no ?? null, total: bills.get(r.id)?.total ?? null }));
    },

    async createHotelFromSetup(payload) {
      return run<string>(sb.rpc("create_hotel_from_setup", { p: payload }));
    },

    async listRoomTypes(): Promise<RoomType[]> {
      const rows = await run<any[]>(sb.from("room_types").select("id,name,base_rate,max_adults").order("sort"));
      return rows.map((r) => ({ id: r.id, name: r.name, base_rate: num(r.base_rate), max_adults: r.max_adults == null ? 2 : Number(r.max_adults) }));
    },

    async listRoomBoard(): Promise<BoardRoom[]> {
      const rows = await run<any[]>(sb.from("room_board").select("room_id,number,floor,room_type_id,type_name,base_rate,status,guest_name,stay_id,expected_out_at,lock_no").order("number"));
      return rows.map((r) => ({ ...r, base_rate: num(r.base_rate) }));
    },

    async setRoomOutOfOrder(roomId, outOfOrder) {
      await run(sb.from("rooms").update({ out_of_order: outOfOrder }).eq("id", roomId));
    },

    async listReservations(f: ReservationFilter = {}): Promise<ReservationRow[]> {
      let q = sb.from("reservation_list").select("*").in("status", f.statuses ?? ["booked"]);
      if (f.arrivingOn) q = q.eq("check_in", f.arrivingOn);
      if (f.arrivingAfter) q = q.gt("check_in", f.arrivingAfter);
      if (f.arrivingFrom) q = q.gte("check_in", f.arrivingFrom);
      if (f.arrivingTo) q = q.lte("check_in", f.arrivingTo);
      if (f.groupId) q = q.eq("group_id", f.groupId);
      if (f.q?.trim()) {
        const s = f.q.trim().replace(/[%,()]/g, " ");
        q = q.or(`guest_name.ilike.%${s}%,guest_phone.ilike.%${s}%,room_number.ilike.%${s}%,group_name.ilike.%${s}%`);
      }
      q = q.order("check_in").order("guest_name").order("id");
      let rows: any[];
      if (f.limit) rows = await run<any[]>(q.range(f.offset ?? 0, (f.offset ?? 0) + f.limit - 1));
      else {
        // The server hands out at most 1000 rows a call. Read in chunks until a short one, so a long list is never cut off without a word.
        rows = [];
        for (let from = 0; ; from += 1000) {
          const part = await run<any[]>(q.range(from, from + 999));
          rows.push(...part);
          if (part.length < 1000) break;
        }
      }
      return rows.map((r) => ({ ...r, nights: num(r.nights), adults: num(r.adults), nightly_rate: num(r.nightly_rate), advance_expected: num(r.advance_expected) }));
    },

    async availableRooms(typeId: string, checkIn: Day, checkOut: Day): Promise<FreeRoom[]> {
      return run<FreeRoom[]>(sb.rpc("available_rooms", { p_type: typeId, p_in: checkIn, p_out: checkOut }));
    },

    async createReservation(input: NewReservation) {
      return run<string>(sb.rpc("create_reservation", { p: input }));
    },

    async assignRoom(reservationId, roomId) {
      await run(sb.rpc("assign_room", { p_res: reservationId, p_room: roomId }));
    },

    async cancelReservation(reservationId, reason) {
      await run(sb.rpc("cancel_reservation", { p_res: reservationId, p_reason: reason ?? null }));
    },
    async changeBookingDates(reservationId, checkIn, checkOut) {
      await run(sb.rpc("change_booking_dates", { p_res: reservationId, p_in: checkIn, p_out: checkOut }));
    },
    async createGroupBooking(input) {
      const { billing, ...rest } = input;
      const id = await run<string>(sb.rpc("create_group_booking", { p: rest }));
      if (billing === "lead") await run(sb.rpc("set_group_billing", { p_group: id, p_billing: "lead", p_lead_res: null }));
      return id;
    },
    async getGroup(groupId) {
      const g = await run<any>(sb.from("booking_groups").select("id,name,billing,lead_reservation_id").eq("id", groupId).single());
      return { id: g.id, name: g.name, billing: g.billing, lead_reservation_id: g.lead_reservation_id ?? null };
    },
    async setGroupBilling(groupId, billing, leadReservationId) { await run(sb.rpc("set_group_billing", { p_group: groupId, p_billing: billing, p_lead_res: leadReservationId ?? null })); },
    async takeAdvance(target, pay) {
      return run<string>(sb.rpc("take_advance", { p: { ...target, mode: pay.mode, amount: pay.amount, reference: pay.reference || null, client_ref: pay.client_ref } }));
    },
    async getAdvances(target) {
      const q = sb.from("advances").select("id,kind,mode,amount,reference,receipt_no,note,received_at").order("received_at");
      const rows = await run<any[]>("reservation_id" in target ? q.eq("reservation_id", target.reservation_id) : q.eq("group_id", target.group_id));
      const list: AdvanceRow[] = rows.map((r) => ({ ...r, amount: num(r.amount), mode: r.mode ?? null, reference: r.reference ?? null, receipt_no: r.receipt_no ?? null, note: r.note ?? null }));
      return { held: Math.round(list.reduce((a, r) => a + (r.kind === "advance" ? r.amount : -r.amount), 0) * 100) / 100, rows: list };
    },
    async heldAdvances() {
      const rows = await run<any[]>(sb.from("advance_held").select("reservation_id,group_id,held").gt("held", 0));
      const out: Record<string, number> = {};
      for (const r of rows) out[(r.reservation_id ? "r:" + r.reservation_id : "g:" + r.group_id)] = num(r.held);
      return out;
    },
    async settleAdvance(target, amount, how) {
      try {
        await run(sb.rpc("settle_advance", { p_res: "reservation_id" in target ? target.reservation_id : null, p_group: "group_id" in target ? target.group_id : null,
          p_amount: amount, p_keep: how.keep, p_mode: how.keep ? "cash" : how.mode, p_reference: how.keep ? null : how.reference ?? null, p_note: how.keep ? how.note ?? null : null }));
      } catch (e) {
        if (/NEEDS_APPROVAL/.test((e as Error).message)) throw new DataError("NEEDS_APPROVAL", "Giving back or keeping an advance needs the owner's approval. Ask the owner to do it.");
        throw e;
      }
    },
    async applyAdvances(stayId) { return num(await run<any>(sb.rpc("apply_advances_for_stay", { p_stay: stayId }))); },
    async applyGroupAdvance(groupId, stayId, amount) { await run(sb.rpc("apply_group_advance", { p_group: groupId, p_stay: stayId, p_amount: amount })); },
    async listGroups() {
      const [groups, res, linked] = await Promise.all([
        run<any[]>(sb.from("booking_groups").select("id,name,billing")),
        run<any[]>(sb.from("reservations").select("group_id,check_in,check_out,status").not("group_id", "is", null).neq("status", "cancelled")),
        run<any[]>(sb.from("banquet_events").select("group_id").not("group_id", "is", null)),
      ]);
      const taken = new Set(linked.map((x) => x.group_id));
      const today = new Date().toISOString().slice(0, 10);
      return groups.filter((g) => !taken.has(g.id)).map((g) => {
        const rs = res.filter((r) => r.group_id === g.id);
        return { id: g.id, name: g.name, billing: g.billing, rooms: rs.length, check_in: rs.map((r) => r.check_in).sort()[0] ?? "", check_out: rs.map((r) => r.check_out).sort().slice(-1)[0] ?? "" };
      }).filter((g) => g.rooms > 0 && g.check_out >= today).sort((a, b) => a.check_in.localeCompare(b.check_in));
    },
    async refundBanquet(eventId, pay) {
      const e = await run<any>(sb.from("banquet_events").select("folio_id").eq("id", eventId).single());
      const input = { folio_id: e.folio_id, kind: "refund", mode: pay.mode, amount: pay.amount, reference: pay.reference || null, client_ref: pay.client_ref };
      try { await run(sb.rpc("record_payment", { p: input })); }
      catch (err) {
        if (!(err instanceof DataError && err.code === "APPROVAL_SENT")) throw err;
        await askOwner("refund", input, `Refund ${rupees(pay.amount)} by ${pay.mode} for a cancelled banquet event`);
        throw err;
      }
    },
    async keepBanquetMoney(eventId, amount, note) {
      try { await run(sb.rpc("keep_banquet_money", { p_event: eventId, p_amount: amount, p_note: note ?? null })); }
      catch (e) {
        if (/NEEDS_APPROVAL/.test((e as Error).message)) throw new DataError("NEEDS_APPROVAL", "Keeping money needs the owner's approval. Ask the owner to do it.");
        throw e;
      }
    },
    async linkEventGroup(eventId, groupId) { await run(sb.rpc("link_event_group", { p_event: eventId, p_group: groupId })); },
    async addGroupRoom(groupId, room) { return run<string>(sb.rpc("add_group_room", { p_group: groupId, p: room })); },
    async changeGroupDates(groupId, ids, checkIn, checkOut) {
      return num(await run<any>(sb.rpc("change_group_dates", { p_group: groupId, p_res: ids, p_in: checkIn, p_out: checkOut })));
    },
    async cancelGroupRooms(groupId, ids, reason) {
      return num(await run<any>(sb.rpc("cancel_group_rooms", { p_group: groupId, p_res: ids, p_reason: reason ?? null })));
    },

    async checkIn(input: CheckInInput) {
      const stay = await run<string>(sb.rpc("check_in", { p: input }));
      // Money taken before arrival moves onto the bill. If this fails the check-in still stands; the checkout screen tries again.
      try { await run(sb.rpc("apply_advances_for_stay", { p_stay: stay })); } catch { /* retried at check-out */ }
      return stay;
    },

    async getStay(stayId: string): Promise<StayInfo> {
      const st = await run<any>(sb.from("stays").select("id,room_id,dai,checked_in_at,expected_out_at,rooms(number,lock_no),reservations(guests(name))").eq("id", stayId).single());
      const cards = await run<any[]>(sb.from("key_cards")
        .select("id,card_id,card_slot,dai,holder,valid_from,valid_until,status,lock_enforcement,cancel_reason,issued_at")
        .eq("stay_id", stayId).order("issued_at", { ascending: false }));
      return {
        stay_id: st.id, room_id: st.room_id, room_number: st.rooms.number, lock_no: st.rooms.lock_no, dai: num(st.dai),
        guest_name: st.reservations.guests.name, checked_in_at: st.checked_in_at, expected_out_at: st.expected_out_at,
        cards: cards.map((c): CardRow => ({ ...c, card_slot: c.card_slot ?? null, dai: num(c.dai) })),
      };
    },

    async rekeyStay(stayId: string, dai?: number) {
      return num(await run<number>(sb.rpc("rekey_stay", dai === undefined ? { p_stay: stayId } : { p_stay: stayId, p_dai: dai })));
    },

    async recordCard(card: NewCard) {
      return run<string>(sb.rpc("register_card", { p: card }));
    },

    async voidCard(cardRowId, reason) {
      await run(sb.from("key_cards").update({ status: "cancelled", cancelled_at: new Date().toISOString(), cancel_reason: reason.trim() || "Card erased" }).eq("id", cardRowId).eq("status", "active"));
    },

    async setRoomLockNo(roomId, lockNo) {
      await run(sb.from("rooms").update({ lock_no: lockNo }).eq("id", roomId));
    },

    async exportRows(set, offset, limit) {
      const r = await run<any>(sb.rpc("hotel_export_rows", { p_set: set, p_offset: offset, p_limit: limit }));
      return { columns: r.columns as string[], rows: r.rows as Array<Array<string | number | null>>, done: !!r.done };
    },
    async noteExport() { await run(sb.rpc("note_hotel_export")); },
    async exportStatus() { const r = await run<any>(sb.rpc("hotel_export_status")); return (r as string | null) ?? null; },
    async stayBalances(stayIds: string[]): Promise<[string, number][]> {
      if (!stayIds.length) return [];
      const rows = await run<any[]>(sb.rpc("stay_balances", { p_stays: stayIds }));
      return rows.map((r) => [r.r_stay as string, num(r.r_balance)] as [string, number]);
    },

    async getFolio(stayId: string): Promise<FolioInfo> {
      // The two first reads do not depend on each other, so they go out together; so do the three after them.
      const [st, sum0] = await Promise.all([
        run<any>(sb.from("stays").select("id,status,expected_out_at,rooms(number),reservations(check_in,check_out,guests(name))").eq("id", stayId).single()),
        run<any>(sb.from("folio_summary").select("*").eq("stay_id", stayId).single()),
      ]);
      let sum = sum0;
      if (st.status === "in_house" && sum.status === "open") {
        await run(sb.rpc("post_room_charges", { p_stay: stayId }));
        sum = await run<any>(sb.from("folio_summary").select("*").eq("stay_id", stayId).single());
      }
      const [ch, pay, invs] = await Promise.all([
        run<any[]>(sb.rpc("bill_charges", { p_folio: sum.folio_id })),
        run<any[]>(sb.from("payments").select("id,kind,mode,amount,reference,received_at").eq("folio_id", sum.folio_id).order("received_at")),
        run<any[]>(sb.from("invoices").select("invoice_no,issued_at,customer_name,customer_gstin,lines,taxable,cgst,sgst,total").eq("folio_id", sum.folio_id)),
      ]);
      const charges: ChargeRow[] = ch.map((c) => ({
        id: c.id, category: c.category, description: c.description, amount: num(c.amount), gst_rate: num(c.gst_rate),
        tax: Math.round(num(c.amount) * num(c.gst_rate)) / 100, charge_date: c.charge_date, voided: !!c.voided_at, void_reason: c.void_reason,
        from_room: c.from_room ?? null, billed_to_room: c.billed_to_room ?? null, billed_to_stay: c.billed_to_stay ?? null,
      }));
      const payTo = (await run<any[]>(sb.rpc("bill_pay_to", { p_folio: sum.folio_id })))[0];
      const payments: PaymentRow[] = pay.map((p) => ({ ...p, amount: num(p.amount), reference: p.reference ?? null }));
      const invoice: InvoiceRow | null = invs[0]
        ? { ...invs[0], customer_gstin: invs[0].customer_gstin ?? null, taxable: num(invs[0].taxable), cgst: num(invs[0].cgst), sgst: num(invs[0].sgst), total: num(invs[0].total) }
        : null;
      return {
        folio_id: sum.folio_id, stay_id: stayId, status: sum.status, stay_status: st.status, room_number: st.rooms.number,
        guest_name: st.reservations.guests.name, check_in: st.reservations.check_in, check_out: st.reservations.check_out,
        expected_out_at: st.expected_out_at, charges, payments,
        taxable: num(sum.taxable), tax: num(sum.tax), total: num(sum.total), paid: num(sum.paid), balance: num(sum.balance), invoice,
        pay_to: payTo ? { stay_id: payTo.stay_id, room: payTo.room } : null,
      };
    },

    async addCharge(input: NewCharge) {
      return run<string>(sb.rpc("add_charge", { p: input }));
    },

    async voidCharge(chargeId, reason) {
      try { await run(sb.rpc("void_charge", { p_charge: chargeId, p_reason: reason })); }
      catch (e) {
        if (!(e instanceof DataError && e.code === "APPROVAL_SENT")) throw e;
        const c = await run<any>(sb.from("folio_charges").select("description,amount").eq("id", chargeId).single());
        await askOwner("void_charge", { charge_id: chargeId, reason }, `Void charge: ${c.description}, ${rupees(num(c.amount))} before tax. Reason: ${reason}`);
      }
    },

    async recordPayment(input: NewPayment) {
      try { return await run<string>(sb.rpc("record_payment", { p: input })); }
      catch (e) {
        if (!(e instanceof DataError && e.code === "APPROVAL_SENT")) throw e;
        await askOwner("refund", input, `Refund ${rupees(input.amount)} by ${input.mode}${input.reference ? " (" + input.reference + ")" : ""}`);
        throw e;
      }
    },

    async issueInvoice(folioId, opts) {
      const id = await run<string>(sb.rpc("issue_invoice", { p_folio: folioId, p_series: opts?.series ?? "A", p_customer_gstin: opts?.customerGstin || null, p_customer_name: opts?.customerName?.trim() || null }));
      const inv = await run<any>(sb.from("invoices").select("invoice_no").eq("id", id).single());
      return inv.invoice_no as string;
    },

    // ───── Stage 1.5 ─────
    async listHousekeeping(): Promise<HkTask[]> {
      const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
      const [rows, people] = await Promise.all([
        run<any[]>(sb.from("housekeeping_tasks")
          .select("id,room_id,status,note,created_at,done_at,assigned_to,done_by,rooms(number,floor,room_types(name))")
          .or(`status.in.(todo,in_progress),and(status.eq.done,done_at.gte.${since})`)),
        run<any[]>(sb.from("hotel_members").select("user_id,display_name")),
      ]);
      const nameOf = (id?: string | null) => (id ? people.find((p) => p.user_id === id)?.display_name ?? null : null);
      return rows
        .map((r) => ({
          id: r.id, room_id: r.room_id, room_number: r.rooms?.number ?? "", floor: Number(r.rooms?.floor ?? 0),
          type_name: r.rooms?.room_types?.name ?? "", status: r.status, note: r.note, created_at: r.created_at, done_at: r.done_at,
          assigned_to: r.assigned_to ?? null, assigned_name: nameOf(r.assigned_to), done_by_name: nameOf(r.done_by),
        }))
        .sort((a, b) => a.room_number.localeCompare(b.room_number));
    },

    async hkStart(taskId) { await run(sb.rpc("hk_start", { p_task: taskId })); },
    async listInvoices(limit = 100): Promise<InvoiceListRow[]> {
      const rows = await run<any[]>(sb.from("invoices")
        .select("id,invoice_no,issued_at,customer_name,total,folio_id,folios(stay_id,kind,stays(rooms(number))),credit_notes(total)")
        .order("issued_at", { ascending: false }).limit(limit));
      return rows.map((r) => ({ restaurant: !r.folios?.stay_id, stay_id: r.folios?.stay_id ?? "", folio_id: r.folio_id, invoice_no: r.invoice_no, issued_at: r.issued_at, customer_name: r.customer_name,
        room: r.folios?.stays?.rooms?.number ?? (r.folios?.stay_id ? "" : r.folios?.kind === "banquet" ? "Banquet" : "Restaurant"), total: Number(r.total), credited: (r.credit_notes ?? []).reduce((a: number, c: any) => a + Number(c.total), 0) }));
    },
    async listCreditNotes(folioId: string): Promise<CreditNote[]> {
      const inv = await run<any[]>(sb.from("invoices").select("id,invoice_no").eq("folio_id", folioId));
      if (!inv.length) return [];
      const rows = await run<any[]>(sb.from("credit_notes")
        .select("id,note_no,issued_at,reason,lines,taxable,cgst,sgst,total").eq("invoice_id", inv[0].id).order("number"));
      return rows.map((r) => ({ id: r.id, note_no: r.note_no, invoice_no: inv[0].invoice_no, issued_at: r.issued_at, reason: r.reason,
        lines: r.lines ?? [], taxable: Number(r.taxable), cgst: Number(r.cgst), sgst: Number(r.sgst), total: Number(r.total) }));
    },
    async issueCreditNote(input: NewCreditNote): Promise<string> {
      try { return await run<string>(sb.rpc("issue_credit_note", { p: input })); }
      catch (e) {
        if (!(e instanceof DataError && e.code === "APPROVAL_SENT")) throw e;
        await askOwner("credit_note", input, `Credit note. Reason: ${input.reason}`);
        throw e;
      }
    },
    async moveCharge(chargeId, toStayId) { await run(sb.rpc("move_charge", { p_charge: chargeId, p_to_stay: toStayId })); },
    async setPayTo(stayId, toStayId) { await run(sb.rpc("set_pay_to", { p_stay: stayId, p_to_stay: toStayId })); },
    async closeMovedBill(stayId) { await run(sb.rpc("close_moved_bill", { p_stay: stayId })); },
    async setPricing(p) {
      const m = await mine();
      if (!m || m.role !== "owner") throw new DataError("NOT_ALLOWED", "Only the owner can change the rates.");
      await run(sb.from("hotels").update({ pricing: p }).eq("id", m.hotel_id));
    },
    async setApprovalsRequired(on) {
      const m = await mine();
      if (!m || m.role !== "owner") throw new DataError("NOT_ALLOWED", "Only the owner can change this.");
      await run(sb.from("hotels").update({ approvals_required: on }).eq("id", m.hotel_id));
    },
    async listApprovals(): Promise<ApprovalRow[]> { return await run<ApprovalRow[]>(sb.rpc("list_approvals")); },
    async decideApproval(id, approve, note) {
      return await run<"approved" | "rejected" | "failed">(sb.rpc("decide_approval", { p_id: id, p_approve: approve, p_note: note ?? null }));
    },
    async cashExpected(): Promise<CashExpected> {
      const r = await run<any>(sb.rpc("cash_expected"));
      return { since: r.since ?? null, expected: num(r.expected) };
    },
    async recordCashHandover(counted, note) {
      const r = await run<any>(sb.rpc("record_cash_handover", { p_counted: counted, p_note: note ?? null }));
      return { id: r.id, at: r.at, since: r.since, expected: num(r.expected), counted: num(r.counted), difference: num(r.difference), note: note ?? null };
    },
    async listCashHandovers(days = 14): Promise<CashHandover[]> {
      const rows = await run<any[]>(sb.rpc("list_cash_handovers", { p_days: days }));
      return rows.map((r) => ({ ...r, expected: num(r.expected), counted: num(r.counted), difference: num(r.difference) }));
    },
    async getOwnerToday(day) {
      const r = await run<any>(sb.rpc("owner_today", { p_day: day ?? null }));
      const m = r.money ?? {};
      return { day: r.day, pending_approvals: Number(r.pending_approvals ?? 0), flags: (r.flags ?? []).map((f: any) => ({ ...f, amount: num(f.amount) })),
        money: { cash: num(m.cash), upi: num(m.upi), card: num(m.card), other: num(m.other), refunds: num(m.refunds) } };
    },
    async listHousekeepers(): Promise<HkStaff[]> {
      const rows = await run<any[]>(sb.from("hotel_members").select("user_id,display_name,role,active"));
      const me = (await sb.auth.getUser().catch(() => null))?.data?.user?.id ?? null;
      return rows.filter((r) => r.role === "housekeeping" && r.active !== false).map((r) => ({ id: r.user_id, name: r.display_name, role: r.role, me: r.user_id === me }))
        .sort((a, b) => a.name.localeCompare(b.name));
    },
    async hkAssign(taskId, userId) { await run(sb.rpc("hk_assign", { p_task: taskId, p_user: userId })); },
    async hkFinish(taskId) { await run(sb.rpc("hk_finish", { p_task: taskId })); },

    async addRooms(input: NewRooms): Promise<string[]> {
      if (!Number.isInteger(input.floor) || input.floor < 0 || input.floor > 99) throw new DataError("INVALID", "floor must be between 0 and 99");
      if (!Number.isInteger(input.count) || input.count < 1 || input.count > 40) throw new DataError("INVALID", "add between 1 and 40 rooms at a time");
      const hotel = await this.getHotel();
      if (!hotel) throw new DataError("NOT_FOUND", "No hotel yet.");
      const existing = await run<any[]>(sb.from("rooms").select("number,floor"));
      const taken = new Set(existing.map((r) => String(r.number)));
      let i = Math.max(0, ...existing.filter((r) => Number(r.floor) === input.floor).map((r) => Number(String(r.number).slice(String(input.floor).length)) || 0));
      const rows: any[] = [];
      for (let k = 0; k < input.count; k++) {
        let num: string;
        do { i++; num = roomNumber(input.floor, i); } while (taken.has(num));
        taken.add(num);
        rows.push({ hotel_id: hotel.id, room_type_id: input.typeId, number: num, floor: input.floor });
      }
      await run(sb.from("rooms").insert(rows));
      return rows.map((r) => r.number);
    },

    async removeRoom(roomId) {
      const gone = await run<any[]>(sb.from("rooms").delete().eq("id", roomId).select("id"));
      if (!gone.length) throw new DataError("NOT_ALLOWED", "You are not allowed to remove rooms, or the room is already gone.");
    },

    async setRoomType(roomId, typeId) {
      await run(sb.from("rooms").update({ room_type_id: typeId }).eq("id", roomId));
    },

    // ───── Stage 1.6 ─────
    async getReport(from: Day, to: Day): Promise<ReportData> {
      if (from > to) throw new DataError("INVALID", "The start date is after the end date.");
      const today = todayIn();
      const start = `${from}T00:00:00+05:30`, end = `${addDays(to, 1)}T00:00:00+05:30`;
      const [board, arrivals, pays, charges, invs] = await Promise.all([
        this.listRoomBoard(),
        run<any[]>(sb.from("reservation_list").select("id").eq("status", "booked").eq("check_in", today)),
        run<any[]>(sb.from("money_events").select("kind,mode,amount,received_at").gte("received_at", start).lt("received_at", end)),
        run<any[]>(sb.from("folio_charges").select("category,amount,charge_date").gte("charge_date", from).lte("charge_date", to).is("voided_at", null)),
        run<any[]>(sb.from("invoices").select("invoice_no,customer_name,taxable,cgst,sgst,igst,total,issued_at").gte("issued_at", start).lt("issued_at", end)),
      ]);
      const stays = board.filter((r) => r.status === "in_house" && r.stay_id);
      const sums = stays.length
        ? await run<any[]>(sb.from("folio_summary").select("stay_id,balance").in("stay_id", stays.map((r) => r.stay_id)))
        : [];
      const dues = stays.map((r) => ({ room_number: r.number, guest_name: r.guest_name ?? "", balance: num(sums.find((x) => x.stay_id === r.stay_id)?.balance) }));
      return buildReport({
        from, to, board, arrivalsToday: arrivals.length,
        payments: pays.map((p) => ({ kind: p.kind, mode: p.mode, amount: num(p.amount), day: istDay(p.received_at) })),
        charges: charges.map((c) => ({ category: c.category, amount: num(c.amount), day: String(c.charge_date).slice(0, 10) })),
        invoices: invs.map((i) => ({ invoice_no: i.invoice_no, customer_name: i.customer_name, taxable: num(i.taxable), cgst: num(i.cgst), sgst: num(i.sgst), igst: num(i.igst), total: num(i.total), day: istDay(i.issued_at) })),
        dues,
      }, today);
    },

    // ───── Stage 1.8 ─────
    async listDayCloses(limit = 60): Promise<DayClose[]> {
      const rows = await run<any[]>(sb.from("day_closes").select("business_date,closed_at,summary").order("business_date", { ascending: false }).limit(limit));
      return rows.map((r) => ({ business_date: String(r.business_date).slice(0, 10), closed_at: r.closed_at, summary: r.summary }));
    },

    async closeDay(input: NewDayClose): Promise<DayClose> {
      const r = await run<any>(sb.rpc("close_day", { p: input }));
      return { business_date: String(r.business_date).slice(0, 10), closed_at: r.closed_at, summary: r.summary };
    },

    async reopenDay(day, reason) {
      await run(sb.rpc("reopen_day", { p_date: day, p_reason: reason }));
    },

    async getExport(from: Day, to: Day): Promise<ExportData> {
      if (from > to) throw new DataError("INVALID", "The start date is after the end date.");
      const [pays, invs, chg] = await Promise.all([
        run<any[]>(sb.from("export_payments").select("day,time,room,guest,kind,mode,amount,reference,staff").gte("day", from).lte("day", to).order("day").order("time")),
        run<any[]>(sb.from("export_invoices").select("day,invoice_no,room,guest,gstin,taxable,cgst,sgst,igst,total").gte("day", from).lte("day", to).order("invoice_no")),
        run<any[]>(sb.from("export_charges").select("day,room,guest,category,description,amount,gst_rate,tax").gte("day", from).lte("day", to).eq("voided", false).order("day").order("room")),
      ]);
      const d = (v: any) => String(v).slice(0, 10);
      return {
        payments: pays.map((p) => ({ ...p, day: d(p.day), amount: num(p.amount) })),
        invoices: invs.map((i) => ({ ...i, day: d(i.day), taxable: num(i.taxable), cgst: num(i.cgst), sgst: num(i.sgst), igst: num(i.igst), total: num(i.total) })),
        charges: chg.map((c) => ({ ...c, day: d(c.day), amount: num(c.amount), gst_rate: num(c.gst_rate), tax: num(c.tax) })),
      };
    },

    async checkOut(stayId) {
      await run(sb.rpc("check_out", { p_stay: stayId }));
    },

    async changeCheckout(stayId, newCheckOut) {
      await run(sb.rpc("change_stay_checkout", { p_stay: stayId, p_new_out: newCheckOut }));
    },

    // ───── Stage 1.9 ─────
    async listStaffCards() {
      const rows = await run<any[]>(sb.from("staff_cards").select("*").order("created_at"));
      return rows
        .map((r) => ({ ...r, hours_from: r.hours_from ? String(r.hours_from).slice(0, 5) : null, hours_to: r.hours_to ? String(r.hours_to).slice(0, 5) : null }))
        .sort((a, b) => (a.status === "active" ? 0 : 1) - (b.status === "active" ? 0 : 1) || String(a.holder).localeCompare(String(b.holder)));
    },
    async addStaffCard(input) {
      const m = await mine();
      if (!m) throw new DataError("NOT_ALLOWED", "You are not allowed to do that.");
      const row = await run<any>(sb.from("staff_cards").insert({ hotel_id: m.hotel_id, ...cardFields(input) }).select("id").single());
      return row.id as string;
    },
    async updateStaffCard(id, patch) {
      await run(sb.from("staff_cards").update(cardFields(patch)).eq("id", id));
    },
    async setStaffCardStatus(id, status, note) {
      await run(sb.from("staff_cards").update({ status, status_note: note?.trim() || null }).eq("id", id));
    },
    async markBlockCardMade(id) {
      await run(sb.from("staff_cards").update({ block_card_made_at: new Date().toISOString() }).eq("id", id));
    },
    async setBlockedDoors(id, doors) {
      await run(sb.from("staff_cards").update({ blocked_doors: [...new Set(doors)] }).eq("id", id));
    },
    async listFormC() {
      const rows = await run<any[]>(sb.from("form_c_list").select("stay_id,guest_id,guest_name,room,nationality,id_type,id_number,checked_in_at,in_house,form_c").order("checked_in_at", { ascending: false }));
      return rows;
    },
    async saveFormC(guestId, data) { await run(sb.rpc("save_form_c", { p_guest: guestId, p: data })); },
    async getPublicSlug() { return run<string>(sb.rpc("ensure_public_slug")); },
    async getSitesOverview() { return run<any>(sb.rpc("booking_sites_overview")); },
    async getSiteMoney(from, to) {
      const rows = await run<any[]>(sb.rpc("site_money", { p_from: from, p_to: to }));
      return (rows ?? []).map((r) => ({ ...r, bookings: Number(r.bookings ?? 0), cancelled: Number(r.cancelled ?? 0), site_collects: num(r.site_collects), hotel_collects: num(r.hotel_collects), total: num(r.total), commission_pct: num(r.commission_pct), commission: num(r.commission), owed_ever: num(r.owed_ever), paid_ever: num(r.paid_ever), outstanding: num(r.outstanding) }));
    },
    async listSitePayouts() { const rows = await run<any[]>(sb.rpc("site_payouts_list")); return (rows ?? []).map((r) => ({ ...r, amount: num(r.amount) })); },
    async addSitePayout(source, amount, paidOn, note) { await run(sb.rpc("site_payout_add", { p_source: source, p_amount: amount, p_paid_on: paidOn, p_note: note ?? null })); },
    async deleteSitePayout(id) { await run(sb.rpc("site_payout_delete", { p_id: id })); },
    async setRoomTypeAdults(typeId, adults) {
      const m = await mine();
      if (!m || (m.role !== "owner" && m.role !== "manager")) throw new DataError("NOT_ALLOWED", "Only the owner or manager can change this.");
      if (!(adults >= 1 && adults <= 10)) throw new DataError("INVALID", "Enter a number from 1 to 10.");
      await run(sb.from("room_types").update({ max_adults: Math.floor(adults) }).eq("id", typeId));
    },
    async getBookingEngine() { return run<any>(sb.rpc("booking_engine_get")); },
    async saveBookingEngine(p) { return run<any>(sb.rpc("booking_engine_save", { p })); },
    async listBookingRequests() {
      const rows = await run<any[]>(sb.from("booking_requests").select("id,name,phone,email,check_in,check_out,adults,room_type_id,note,status,created_at,room_types(name)").order("created_at", { ascending: false }).limit(200));
      return rows.map((r) => ({ ...r, adults: num(r.adults), type_name: r.room_types?.name ?? null, room_types: undefined }));
    },
    async setBookingRequestStatus(id, status) { await run(sb.from("booking_requests").update({ status }).eq("id", id)); },
    async getCheckinLink(reservationId) { return run<any>(sb.rpc("checkin_link", { p_res: reservationId })); },
    async getGuestId(guestId) {
      const g = await run<any>(sb.from("guests").select("id,name,id_type,id_number,is_foreign,nationality,retain_until").eq("id", guestId).single());
      return { guest_id: g.id, guest_name: g.name, id_type: g.id_type, id_number: g.id_number, is_foreign: !!g.is_foreign, nationality: g.nationality, retain_until: g.retain_until };
    },
    async saveGuestId(guestId, input) {
      await run(sb.rpc("save_guest_id", { p_guest: guestId, p: input }));
    },
    async listGuestIdStatus() {
      const rows = await run<any[]>(sb.from("guest_id_status").select("stay_id,guest_id,guest_name,room,has_id,id_type"));
      return rows.sort((a, b) => Number(a.has_id) - Number(b.has_id) || String(a.room).localeCompare(String(b.room), undefined, { numeric: true }));
    },
    async getIdSettings() {
      const m = await mine();
      if (!m) throw new DataError("NOT_ALLOWED", "You are not allowed to do that.");
      const h = await run<any>(sb.from("hotels").select("id_retention_days").eq("id", m.hotel_id).single());
      const expired = await run<number>(sb.rpc("expired_id_count"));
      return { retention_days: Number(h.id_retention_days), expired: Number(expired) };
    },
    async setIdRetentionDays(days) {
      if (!Number.isInteger(days) || days < 1 || days > 3650) throw new DataError("INVALID", "retention must be a whole number of days from 1 to 3650");
      const m = await mine();
      if (!m || m.role !== "owner") throw new DataError("NOT_ALLOWED", "Only the owner can change this.");
      await run(sb.from("hotels").update({ id_retention_days: days }).eq("id", m.hotel_id));
    },
    async purgeExpiredIds() {
      return Number(await run<number>(sb.rpc("purge_expired_ids")));
    },
  };
}

/** Only the fields the register stores; empty text becomes null. */
function cardFields(c: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const k of ["holder", "card_type", "label", "card_id", "floor", "valid_until", "hours_from", "hours_to", "public_doors", "deadbolt", "memo"]) {
    if (!(k in c)) continue;
    const v = c[k];
    out[k] = typeof v === "string" ? (v.trim() === "" ? (k === "holder" ? "" : null) : v.trim()) : v ?? (k === "public_doors" || k === "deadbolt" ? false : null);
  }
  return out;
}

/** The email of the session Supabase keeps in browser storage. Used only to open the app without internet:
 *  an expired sign-in cannot be renewed offline, but the hotel's saved data on this PC is still its own. */
export function rememberedEmail(storage: { length: number; key(i: number): string | null; getItem(k: string): string | null }): string | null {
  try {
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (!k || !/^sb-.+-auth-token$/.test(k)) continue;
      const v = JSON.parse(storage.getItem(k) ?? "null");
      const email = v?.user?.email ?? v?.currentSession?.user?.email;
      if (typeof email === "string" && email) return email;
    }
  } catch { /* unreadable: treat as not signed in */ }
  return null;
}

export function createSupabaseAuth(sb: any, storage?: Storage): AuthApi {
  return {
    async currentUser() {
      let session: any = null;
      try { session = (await sb.auth.getSession())?.data?.session; } catch { /* no internet */ }
      if (session?.user) return { email: session.user.email ?? "" };
      const offline = typeof navigator !== "undefined" && navigator.onLine === false;
      const remembered = storage && offline ? rememberedEmail(storage) : null;
      return remembered ? { email: remembered } : null;
    },
    async signIn(email, password) {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw new DataError("NOT_ALLOWED", signInMessage(error));
    },
    async signOut() { await sb.auth.signOut(); },
  };
}

/**
 * The public pages (booking request, self check-in). No sign-in: they call only four database functions that check
 * everything they are given. The message the function raises is meant for the guest, so it is passed on as it is.
 */
export function createSupabasePublicApi(sb: any): import("../domain/types.ts").PublicApi {
  const call = async <T>(fn: string, args: Record<string, unknown>): Promise<T> => {
    let res: { data: T; error: any };
    try { res = await sb.rpc(fn, args); } catch { throw new DataError("OFFLINE", "Could not reach the server. Please check your internet and try again."); }
    if (res.error) {
      const m = String(res.error.message ?? "");
      throw new DataError("INVALID", /^(Please|This link|Too many|Online booking|Sorry|We could not)/.test(m) ? m : "Something went wrong. Please try again, or call the hotel.");
    }
    return res.data;
  };
  return {
    publicHotel: async (slug) => (await call<any>("public_hotel", { p_slug: slug })) ?? null,
    submitBookRequest: async (slug, p) => { await call("public_book_request", { p_slug: slug, p }); },
    publicAvailability: async (slug, checkIn, checkOut, adults) => (await call<any>("public_availability", { p_slug: slug, p_in: checkIn, p_out: checkOut, p_adults: adults })) ?? [],
    publicBook: async (slug, p) => call<any>("public_book", { p_slug: slug, p }),
    preCheckinGet: async (token) => (await call<any>("precheckin_get", { p_token: token })) ?? null,
    preCheckinSave: async (token, p) => { await call("precheckin_save", { p_token: token, p }); },
  };
}
