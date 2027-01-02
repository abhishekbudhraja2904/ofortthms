// Stage 1.7: offline mode.
//
// How it works, in plain words:
//  * While the internet is up, every call goes straight to the server (Supabase), and this PC keeps a
//    fresh copy of the hotel's working data (rooms, bookings, in-house guests and their bills).
//  * When the internet is down, calls are answered from that copy, which follows the same rules as the
//    database (MemoryDataApi). Every change is also written to a queue on this PC.
//  * When the internet is back, the queue is sent to the server one step at a time, in order. Every step
//    carries a client_ref, so sending it twice never makes it twice. Anything the server refuses (for
//    example, another PC booked the same room) is put on a "needs attention" list and is never lost.
//  * A bill printed offline is a PROVISIONAL bill. The real GST invoice is numbered by the server when
//    the PC reconnects, so invoice numbers stay in sequence. The list of provisional-to-real numbers is kept.
import type { MySlip, PayData, PayProfile, PaySettings, Slip } from "../domain/payroll.ts";
import type { Hiring, Review, Stage } from "../domain/hiring.ts";
import type { Attendance, AttStatus, EmpStatus, HrData, HrSettings, LeaveKind, NewEmployee } from "../domain/hr.ts";
import type { GuestMark, GuestNote, GuestProfile, NoteKind, PrepTask, Team } from "../domain/guestProfile.ts";
import type { PushRules, PushSubscriptionInput } from "../domain/types.ts";
import type { ChannexBookingsStatus, ChannexRunResult, ChannexSyncRow, ChannexConnectResult, ChannexTestResult, AmcAdmin, ServiceTeamForm, TtlockAccountStatus, TtlockTestResult, PhoneLockRow, HotelTtlock, HotelTtAccount, PhoneKeyRow, StayCardRow, PhoneKeyResult, StaffKeyBatch, StaffKeyInput, StaffKeyStep, TtlockSendResult, TtlockCardResult, AdvanceInfo, AdvanceTarget, GroupBilling, GroupInfo, GroupBrief, Hall, HallInput, BanquetEvent, BanquetEventDetail, BanquetEventInput, BanquetLine, BanquetStatus } from "../domain/types.ts";
import type { Pricing } from "../domain/pricing.ts";
import type { ServiceState } from "../domain/service.ts";
import type { ReportData } from "../domain/report.ts";
import type {
  BoardRoom, CheckInInput, Day, FolioInfo, FreeRoom, Hotel, HkTask, HkStaff, CreditNote, NewCreditNote, InvoiceListRow, NewCard, NewCharge, NewPayment, NewReservation, NewGroupBooking, GroupRoomInput, NewRooms,
  ReservationFilter, ReservationRow, RoomType, StayInfo, DayClose, ExportData, NewDayClose,
  StaffCard, NewStaffCard, StaffCardStatus, GuestIdType, GuestIdInfo, GuestIdInput, GuestIdStatusRow, IdSettings,
  StaffRole, HotelPatch, StaffMember, NewStaff, GuestSummary, GuestFlags, Ticket, NewTicket, TicketStatus, LostItem, NewLostItem, GuestVisit, SubscriptionInfo, PaymentMode, HotelFeatures, Feature, MenuItem, MenuItemInput, RestaurantTable, RestaurantTableInput, RestaurantOffer, RestaurantOfferInput, DiscountInput, KitchenLine, KotResult, StockItem, StockItemInput, DishStock, StockReason, RestaurantReport, RestaurantBill, RestaurantBillDetail, NewRestaurantBill, RestaurantLine, PlatformHotel, SubscriptionPatch, NewOwnerLogin, NewSubPayment, SubPaymentSummary,
  ApprovalRow, CashExpected, CashHandover, OwnerToday, OwnerFlag,
} from "../domain/types.ts";
import { DataError, isNetworkError } from "./api.ts";
import type { DataApi, ExportSet, ExportPage } from "./api.ts";
import { MemoryDataApi } from "./memory.ts";
import type { MemoryState } from "./memory.ts";

// ───── storage on this PC ─────
export interface KV { get(key: string): string | null; set(key: string, value: string): void; remove(key: string): void }

export class MemoryKV implements KV {
  private m = new Map<string, string>();
  get(k: string) { return this.m.get(k) ?? null; }
  set(k: string, v: string) { this.m.set(k, v); }
  remove(k: string) { this.m.delete(k); }
}

export const browserKV: KV = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => localStorage.setItem(k, v),
  remove: (k) => { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

// ───── what the screens can show ─────
export type NetState = "online" | "offline" | "syncing";

/** Something that was done offline and that the server refused, or that depends on a refused step. */
export interface Problem {
  id: string;
  kind: "refused" | "not_sent";
  /** What was done, e.g. "Booking for R. Mehta, room 204, 5 Dec to 7 Dec". */
  title: string;
  /** Why the server said no, in plain words. */
  why: string;
  /** What the manager should do about it. */
  advice: string;
  /** When it was done on this PC. */
  at: string;
}

/** A provisional bill given to a guest offline, and the official GST invoice number it became. */
export interface SyncedInvoice { provisional: string; official: string; guest: string; room: string }

export interface OfflineStatus {
  state: NetState;
  pending: number;
  problems: Problem[];
  invoices: SyncedInvoice[];
  lastSyncAt: string | null;
  /** False until this PC has copied the hotel's data once. Offline before that, nothing can be shown. */
  hasCopy: boolean;
}

export interface OfflineControl {
  status(): OfflineStatus;
  subscribe(fn: () => void): () => void;
  syncNow(): Promise<void>;
  dismissProblem(id: string): void;
  dismissInvoices(): void;
  /** On sign-out: remove the saved copy of the hotel from this PC. Refused (false) while changes are still waiting. */
  forgetThisPc(): boolean;
}

// ───── the queue ─────
type QueuedName =
  | "setRoomOutOfOrder" | "createReservation" | "assignRoom" | "cancelReservation" | "checkIn" | "rekeyStay" | "recordCard"
  | "addCharge" | "voidCharge" | "recordPayment" | "issueInvoice" | "checkOut" | "changeCheckout" | "hkStart" | "hkFinish";

interface Op {
  id: string;
  method: QueuedName;
  args: any[];
  label: string;
  at: string;
  /** The stay this step belongs to (local or real id). A refused step holds back the later steps of the same stay. */
  stayId?: string;
  /** Room, for cleaning tasks made offline whose server id is not known yet. */
  roomId?: string;
  /** Local ids this step made. Later steps that use them cannot be sent if this one is refused. */
  produces: string[];
  localResult?: string;
  localFolio?: string;
  provisionalNo?: string;
  guest?: string;
  room?: string;
}

interface Persisted { v: 1; tag: string; opSeq: number; queue: Op[]; problems: Problem[]; invoices: SyncedInvoice[]; lastSyncAt: string | null; idMap: Array<[string, string]> }

export interface OfflineOptions {
  /** The real back end. */
  server: DataApi;
  /** Copies the hotel's data from the server. */
  fetchSnapshot: () => Promise<MemoryState>;
  /** True if the server can be reached at all. */
  ping: () => Promise<boolean>;
  store: KV;
  /** Prefix for the keys in the store. */
  storeKey?: string;
  /** Today in India, for the offline copy. */
  today?: () => Day;
  now?: () => Date;
  /** A call that takes longer than this is treated as "no internet". Default 12 s. */
  timeoutMs?: number;
  /** Turn off the background timers and browser events (tests). */
  timers?: boolean;
}

const isLocalId = (v: unknown): v is string => typeof v === "string" && v.startsWith("local:");
const newRef = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const rupees = (n: number) => "₹" + n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const niceWhen = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

export class OfflineApi implements DataApi, OfflineControl {
  private server: DataApi;
  private replica: MemoryDataApi;
  private o: OfflineOptions;
  private key: string;
  private state: NetState = "online";
  private queue: Op[] = [];
  private problems: Problem[] = [];
  private invoices: SyncedInvoice[] = [];
  private lastSyncAt: string | null = null;
  private idMap = new Map<string, string>();
  private tag: string;
  private opSeq = 0;
  private hasCopy = false;
  private syncing = false;
  private chain: Promise<unknown> = Promise.resolve();
  private listeners = new Set<() => void>();
  private snap: OfflineStatus;
  private refreshTimer: any;
  private interval: any;
  private ticks = 0;

  constructor(o: OfflineOptions) {
    this.o = o;
    this.server = o.server;
    this.key = o.storeKey ?? "ofortt.offline.";
    const saved = this.load<Persisted>("state");
    this.tag = saved?.tag ?? Math.random().toString(36).slice(2, 6);
    this.replica = new MemoryDataApi({ today: o.today, provisionalInvoices: true, idPrefix: `local:${this.tag}:` });
    if (saved) {
      this.queue = saved.queue ?? []; this.problems = saved.problems ?? []; this.invoices = saved.invoices ?? [];
      this.lastSyncAt = saved.lastSyncAt ?? null; this.opSeq = saved.opSeq ?? 0; this.idMap = new Map(saved.idMap ?? []);
    }
    const rep = this.load<MemoryState>("replica");
    if (rep) { this.replica.importState(rep); this.hasCopy = this.replica.hasHotel(); }
    // work left over from a session that ended offline: assume offline until a sync proves otherwise
    if (this.queue.length) this.state = "offline";
    this.snap = this.makeStatus();
  }

  // ───── status for the screens ─────
  status(): OfflineStatus { return this.snap; }
  subscribe(fn: () => void) { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  private makeStatus(): OfflineStatus {
    return { state: this.state, pending: this.queue.length, problems: [...this.problems], invoices: [...this.invoices], lastSyncAt: this.lastSyncAt, hasCopy: this.hasCopy };
  }
  private emit() { this.snap = this.makeStatus(); this.listeners.forEach((f) => f()); }
  private setState(s: NetState) { if (this.state !== s) { this.state = s; this.emit(); } }
  private goOffline() { this.setState("offline"); }
  dismissProblem(id: string) { this.problems = this.problems.filter((p) => p.id !== id); this.persist(); this.emit(); }
  dismissInvoices() { this.invoices = []; this.persist(); this.emit(); }

  forgetThisPc(): boolean {
    if (this.queue.length) return false;
    this.o.store.remove(this.key + "state"); this.o.store.remove(this.key + "replica");
    this.hasCopy = false; this.problems = []; this.invoices = []; this.idMap.clear();
    this.replica.importState(new MemoryDataApi().exportState());
    this.emit();
    return true;
  }

  // ───── storage ─────
  private load<T>(name: string): T | null {
    try { const raw = this.o.store.get(this.key + name); return raw ? (JSON.parse(raw) as T) : null; } catch { return null; }
  }
  private persist() {
    const p: Persisted = { v: 1, tag: this.tag, opSeq: this.opSeq, queue: this.queue, problems: this.problems, invoices: this.invoices, lastSyncAt: this.lastSyncAt, idMap: [...this.idMap] };
    try { this.o.store.set(this.key + "state", JSON.stringify(p)); }
    catch { throw new DataError("UNKNOWN", "This computer could not save the change (its storage is full or blocked). Do not close this window, and tell your developer."); }
  }
  private persistReplica() {
    try { this.o.store.set(this.key + "replica", JSON.stringify(this.replica.exportState())); } catch { /* the queue is what matters; the copy is rebuilt from the server */ }
  }

  // ───── starting, timers ─────
  /** Call once when the app opens. */
  async start(): Promise<void> {
    if (this.queue.length) await this.syncNow();
    else { try { await this.refreshSnapshot(); } catch (e) { if (isNetworkError(e)) this.goOffline(); } }
    if (this.o.timers === false || typeof window === "undefined") return;
    window.addEventListener("online", () => { void this.syncNow(); });
    window.addEventListener("offline", () => this.goOffline());
    this.interval = setInterval(() => {
      this.ticks++;
      if (this.state === "offline") void this.syncNow();
      else if (this.state === "online" && this.ticks % 4 === 0) void this.refreshSnapshot().catch((e) => { if (isNetworkError(e)) this.goOffline(); });
    }, 15000);
  }

  stop() { clearInterval(this.interval); clearTimeout(this.refreshTimer); }

  private scheduleRefresh() {
    if (this.o.timers === false) return;
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => { void this.refreshSnapshot().catch((e) => { if (isNetworkError(e)) this.goOffline(); }); }, 1500);
  }

  // ───── plumbing ─────
  private timed<T>(p: Promise<T>): Promise<T> {
    const ms = this.o.timeoutMs ?? 12000;
    return new Promise<T>((resolve, reject) => {
      const t = setTimeout(() => reject(new DataError("OFFLINE", "The server did not answer.")), ms);
      p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
    });
  }
  private lock<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn);
    this.chain = run.catch(() => undefined);
    return run;
  }
  private useReplica() { return this.state !== "online" || this.queue.length > 0; }
  private needCopy() {
    if (!this.replica.hasHotel()) throw new DataError("OFFLINE", "There is no internet, and this computer has not saved the hotel's data yet. Connect to the internet once, then offline mode will work.");
  }
  private nowIso() { return (this.o.now ?? (() => new Date()))().toISOString(); }

  /** Copies the hotel's data from the server into the offline copy. Skipped while changes are waiting to be sent. */
  async refreshSnapshot(): Promise<boolean> {
    if (this.queue.length || this.state === "offline") return false;
    const snap = await this.timed(this.o.fetchSnapshot());
    return this.lock(async () => {
      if (this.queue.length) return false;
      this.replica.importState(snap);
      this.hasCopy = this.replica.hasHotel();
      this.persistReplica();
      this.emit();
      return true;
    });
  }

  private async read<T>(name: string, args: any[]): Promise<T> {
    if (!this.useReplica()) {
      try { return await this.timed((this.server as any)[name](...args)); }
      catch (e) { if (!isNetworkError(e)) throw e; this.goOffline(); }
    }
    this.needCopy();
    return (this.replica as any)[name](...args);
  }

  /** Runs a change: on the server if it can be reached and nothing is waiting, otherwise on the offline copy and the queue. */
  private write<T>(name: QueuedName, args: any[]): Promise<T> {
    return this.lock(async () => {
      if (!this.useReplica()) {
        try {
          const r = await this.timed((this.server as any)[name](...args));
          this.scheduleRefresh();
          return r as T;
        } catch (e) { if (!isNetworkError(e)) throw e; this.goOffline(); }
      }
      this.needCopy();
      const a = this.prepare(name, args);
      const result = await (this.replica as any)[name](...a);
      const op = this.describe(name, a, result);
      this.queue.push(op);
      this.persist();
      this.persistReplica();
      this.emit();
      return result as T;
    });
  }

  /**
   * For the platform owner's Channex buttons. Channex can be slow, so these wait much longer than a normal screen, and a slow
   * answer is NOT taken to mean the internet is gone (that would switch the whole app to offline mode).
   */
  private slowServerCall<T>(name: string, what: string, args: any[]): Promise<T> {
    return this.lock(async () => {
      if (this.useReplica()) throw new DataError("OFFLINE", `${what} needs the internet. Try again when you are online.`);
      const ms = (this.o.timeoutMs ?? 12000) * 5;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const slow = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new DataError("UNKNOWN", `${what} is taking longer than expected. It may still finish. Wait a minute and look at the status below.`)), ms); });
      try { return (await Promise.race([(this.server as any)[name](...args), slow])) as T; }
      catch (e) { if (isNetworkError(e)) { this.goOffline(); throw new DataError("OFFLINE", `${what} needs the internet. Try again when you are online.`); } throw e; }
      finally { clearTimeout(timer); }
    });
  }

  private needsInternet<T>(name: string, what: string, args: any[]): Promise<T> {
    return this.lock(async () => {
      if (this.useReplica()) throw new DataError("OFFLINE", `${what} needs the internet. Try again when you are online.`);
      try { const r = await this.timed((this.server as any)[name](...args)); this.scheduleRefresh(); return r as T; }
      catch (e) { if (isNetworkError(e)) { this.goOffline(); throw new DataError("OFFLINE", `${what} needs the internet. Try again when you are online.`); } throw e; }
    });
  }

  // ───── the offline step: make it safe to send later ─────
  private prepare(name: QueuedName, args: any[]): any[] {
    const a = JSON.parse(JSON.stringify(args));
    const at = this.nowIso();
    if (name === "createReservation") a[0] = { ...a[0], client_ref: a[0].client_ref ?? newRef() };
    if (name === "checkIn" || name === "addCharge" || name === "recordPayment") a[0] = { ...a[0], client_ref: a[0].client_ref ?? newRef(), at };
    return a;
  }

  private describe(name: QueuedName, a: any[], result: any): Op {
    const r = this.replica;
    const op: Op = { id: `${this.tag}-${++this.opSeq}`, method: name, args: a, label: name, at: this.nowIso(), produces: [] };
    const who = (d: { guest?: string; room?: string }) => `${d.guest ?? "guest"}, room ${d.room ?? "?"}`;
    switch (name) {
      case "createReservation": {
        const p = a[0] as NewReservation;
        const room = p.room_id ? r.describe("room", p.room_id).room : undefined;
        op.label = `Booking for ${p.guest?.name ?? "a guest"}${room ? ", room " + room : ""}, ${p.check_in} to ${p.check_out}`;
        op.produces = [result]; op.localResult = result;
        break;
      }
      case "assignRoom": { const d = r.describe("reservation", a[0]); op.label = `Room ${a[1] ? r.describe("room", a[1]).room : "(none)"} for ${d.guest ?? "a booking"}`; break; }
      case "cancelReservation": { const d = r.describe("reservation", a[0]); op.label = `Cancel the booking of ${d.guest ?? "a guest"}`; break; }
      case "checkIn": {
        const d = r.describe("stay", result);
        a[0] = { ...a[0], dai: d.dai };   // the key is written with this dai, so the server must record the same one
        op.label = `Check-in: ${who(d)}`; op.stayId = result; op.guest = d.guest; op.room = d.room;
        op.localResult = result; op.localFolio = d.folioId; op.produces = [result, d.folioId!].filter(Boolean) as string[];
        break;
      }
      case "rekeyStay": { const d = r.describe("stay", a[0]); a[1] = result; op.label = `Lost key: new key code for ${who(d)}`; op.stayId = a[0]; break; }
      case "recordCard": { const p = a[0] as NewCard; const d = r.describe("stay", p.stay_id); op.label = `Key card for ${who(d)}`; op.stayId = p.stay_id; break; }
      case "addCharge": {
        const p = a[0] as NewCharge; const d = r.describe("folio", p.folio_id);
        op.label = `Charge ${rupees(p.amount)} (${p.description}) for ${who(d)}`; op.stayId = d.stayId; op.produces = [result]; op.localResult = result;
        break;
      }
      case "voidCharge": { const d = r.describe("charge", a[0]); op.label = `Void a charge for ${who(d)}: ${a[1]}`; op.stayId = d.stayId; break; }
      case "recordPayment": {
        const p = a[0] as NewPayment; const d = r.describe("folio", p.folio_id);
        op.label = `${p.kind === "refund" ? "Refund" : "Payment"} ${rupees(p.amount)} by ${p.mode} for ${who(d)}`; op.stayId = d.stayId; op.produces = [result]; op.localResult = result;
        break;
      }
      case "issueInvoice": {
        const d = r.describe("folio", a[0]);
        op.label = `GST invoice for ${who(d)} (guest was given provisional bill ${result})`; op.stayId = d.stayId; op.provisionalNo = result; op.guest = d.guest; op.room = d.room;
        break;
      }
      case "checkOut": { const d = r.describe("stay", a[0]); op.label = `Check-out: ${who(d)}`; op.stayId = a[0]; break; }
      case "changeCheckout": { const d = r.describe("stay", a[0]); op.label = `Change check-out to ${a[1]} for ${who(d)}`; op.stayId = a[0]; break; }
      case "hkStart": case "hkFinish": { const d = r.describe("task", a[0]); op.label = `Room ${d.room}: cleaning ${name === "hkStart" ? "started" : "finished"}`; op.roomId = d.roomId; break; }
      case "setRoomOutOfOrder": { const d = r.describe("room", a[0]); op.label = `Room ${d.room}: ${a[1] ? "marked out of order" : "back in service"}`; break; }
    }
    return op;
  }

  // ───── sending the queue ─────
  private map(local: string | undefined, real: unknown) {
    if (isLocalId(local) && typeof real === "string") this.idMap.set(local, real);
  }
  private resolve<T>(v: T): T {
    if (typeof v === "string") return (this.idMap.get(v) ?? v) as unknown as T;
    if (Array.isArray(v)) return v.map((x) => this.resolve(x)) as unknown as T;
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v as any).map(([k, x]) => [k, this.resolve(x)])) as T;
    return v;
  }
  private mentions(v: unknown, ids: Set<string>): boolean {
    if (typeof v === "string") return ids.has(v);
    if (Array.isArray(v)) return v.some((x) => this.mentions(x, ids));
    if (v && typeof v === "object") return Object.values(v as any).some((x) => this.mentions(x, ids));
    return false;
  }

  private async replay(op: Op): Promise<void> {
    const s = this.server;
    const a = this.resolve(op.args);
    switch (op.method) {
      case "checkIn": {
        const id = await s.checkIn(a[0]);
        this.map(op.localResult, id);
        const f = await s.getFolio(id);            // also posts the room tariff, as the first look at a bill always does
        this.map(op.localFolio, f.folio_id);
        return;
      }
      case "issueInvoice": {
        const f = await s.getFolio(this.resolve(op.stayId!));   // makes sure the room tariff is on the server's bill
        const official = f.invoice && !f.invoice.provisional ? f.invoice.invoice_no : await s.issueInvoice(a[0], a[1]);
        this.invoices.push({ provisional: op.provisionalNo ?? "", official, guest: op.guest ?? "", room: op.room ?? "" });
        return;
      }
      case "checkOut": {
        try { await s.checkOut(a[0]); } catch (e) { if (!/already checked out/i.test((e as Error).message)) throw e; }
        return;
      }
      case "voidCharge": {
        try { await s.voidCharge(a[0], a[1]); } catch (e) { if (!/already voided/i.test((e as Error).message)) throw e; }
        return;
      }
      case "hkStart": case "hkFinish": {
        let id: string = a[0];
        if (isLocalId(id)) {
          // the task was made here when the guest checked out; on the server it has its own id: find it by room
          const open = (await s.listHousekeeping()).find((t) => t.room_id === op.roomId && t.status !== "done");
          if (!open) return;   // nothing to clean on the server (the check-out was refused, or someone else finished it)
          id = open.id;
        }
        await (s as any)[op.method](id);
        return;
      }
      case "createReservation": { this.map(op.localResult, await s.createReservation(a[0])); return; }
      case "addCharge": { this.map(op.localResult, await s.addCharge(a[0])); return; }
      case "recordPayment": { this.map(op.localResult, await s.recordPayment(a[0])); return; }
      case "recordCard": { await s.recordCard(a[0]); return; }
      case "rekeyStay": { await s.rekeyStay(a[0], a[1]); return; }
      default: await (s as any)[op.method](...a);
    }
  }

  private advice(code: string): string {
    if (code === "ROOM_TAKEN") return "Book this guest again in a room that is free (Reservations).";
    if (code === "NOT_ALLOWED") return "Your sign-in is not allowed to do this. Ask the hotel owner or manager.";
    return "Look at the guest's current state on the live system, and enter this again if it is still needed.";
  }

  /** Sends everything waiting, in order. Safe to call any time; does nothing if already running. */
  async syncNow(): Promise<void> {
    if (this.syncing) return;
    if (!this.queue.length && this.state === "online") return;
    this.syncing = true;
    try {
      let up = false;
      try { up = await this.timed(this.o.ping()); } catch { up = false; }
      if (!up) { this.goOffline(); return; }
      this.setState("syncing");
      const badStays = new Set<string>(), badIds = new Set<string>();
      for (;;) {
        while (this.queue.length) {
          const op = this.queue[0];
          const held = (op.stayId && badStays.has(op.stayId)) || this.mentions(op.args, badIds);
          if (held) {
            this.queue.shift();
            this.problems.push({ id: `p-${op.id}`, kind: "not_sent", title: op.label, at: op.at,
              why: "An earlier step for the same guest or booking was refused, so this step was not sent.",
              advice: "Fix the step marked above first, then enter this again if it is still needed." });
            op.produces.forEach((x) => badIds.add(x));
            this.persist(); this.emit();
            continue;
          }
          try {
            await this.timed(this.replay(op));
          } catch (e) {
            if (isNetworkError(e)) { this.goOffline(); return; }   // keep the step; try again when the internet is back
            const code = e instanceof DataError ? e.code : "UNKNOWN";
            this.queue.shift();
            this.problems.push({ id: `p-${op.id}`, kind: "refused", title: op.label, at: op.at, why: (e as Error).message || "The server refused it.", advice: this.advice(code) });
            if (op.stayId) badStays.add(op.stayId);
            op.produces.forEach((x) => badIds.add(x));
            this.persist(); this.emit();
            continue;
          }
          this.queue.shift();
          this.persist(); this.emit();
        }
        // everything is sent: take a fresh copy of the hotel's data (skipped, and looped again, if something new was queued meanwhile)
        let refreshed = false;
        try { refreshed = await this.refreshWhileSyncing(); } catch (e) { if (isNetworkError(e)) { this.goOffline(); return; } throw e; }
        if (refreshed || !this.queue.length) break;
      }
      this.idMap.clear();
      this.lastSyncAt = this.nowIso();
      this.persist();
      this.setState("online");
      this.emit();
    } finally {
      this.syncing = false;
    }
  }

  private async refreshWhileSyncing(): Promise<boolean> {
    const snap = await this.timed(this.o.fetchSnapshot());
    return this.lock(async () => {
      if (this.queue.length) return false;
      this.replica.importState(snap);
      this.hasCopy = this.replica.hasHotel();
      this.persistReplica();
      return true;
    });
  }

  // ───── DataApi: reads ─────
  getHotel(): Promise<Hotel | null> { return this.read("getHotel", []); }
  listRoomTypes(): Promise<RoomType[]> { return this.read("listRoomTypes", []); }
  listRoomBoard(): Promise<BoardRoom[]> { return this.read("listRoomBoard", []); }
  listReservations(f?: ReservationFilter): Promise<ReservationRow[]> { return this.read("listReservations", [f]); }
  availableRooms(typeId: string, ci: Day, co: Day): Promise<FreeRoom[]> { return this.read("availableRooms", [typeId, ci, co]); }
  getStay(stayId: string): Promise<StayInfo> { return this.read("getStay", [stayId]); }
  getFolio(stayId: string): Promise<FolioInfo> { return this.read("getFolio", [stayId]); }
  stayBalances(stayIds: string[]): Promise<[string, number][]> { return this.read("stayBalances", [stayIds]); }
  listHousekeeping(): Promise<HkTask[]> { return this.read("listHousekeeping", []); }
  getReport(from: Day, to: Day): Promise<ReportData> { return this.read("getReport", [from, to]); }

  // ───── DataApi: changes that work offline ─────
  setRoomOutOfOrder(roomId: string, outOfOrder: boolean): Promise<void> { return this.write("setRoomOutOfOrder", [roomId, outOfOrder]); }
  createReservation(input: NewReservation): Promise<string> { return this.write("createReservation", [input]); }
  assignRoom(reservationId: string, roomId: string | null): Promise<void> { return this.write("assignRoom", [reservationId, roomId]); }
  cancelReservation(reservationId: string, reason?: string): Promise<void> { return this.write("cancelReservation", [reservationId, reason]); }
  changeBookingDates(id: string, checkIn: Day, checkOut: Day): Promise<void> { return this.needsInternet("changeBookingDates", "Changing booking dates", [id, checkIn, checkOut]) as Promise<void>; }
  createGroupBooking(input: NewGroupBooking): Promise<string> { return this.needsInternet("createGroupBooking", "Booking a group", [input]) as Promise<string>; }
  listGroups(): Promise<GroupBrief[]> { return this.needsInternet("listGroups", "Group bookings", []) as Promise<GroupBrief[]>; }
  refundBanquet(eventId: string, pay: { mode: PaymentMode; amount: number; reference?: string; client_ref?: string }): Promise<void> { return this.needsInternet("refundBanquet", "Banquet refunds", [eventId, pay]); }
  keepBanquetMoney(eventId: string, amount: number, note?: string): Promise<void> { return this.needsInternet("keepBanquetMoney", "Keeping banquet money", [eventId, amount, note]); }
  getGroup(groupId: string): Promise<GroupInfo> { return this.needsInternet("getGroup", "Group details", [groupId]) as Promise<GroupInfo>; }
  setGroupBilling(groupId: string, billing: GroupBilling, leadReservationId?: string | null): Promise<void> { return this.needsInternet("setGroupBilling", "Group billing", [groupId, billing, leadReservationId]) as Promise<void>; }
  takeAdvance(target: AdvanceTarget, pay: { mode: PaymentMode; amount: number; reference?: string; client_ref?: string }): Promise<string> { return this.needsInternet("takeAdvance", "Advances", [target, pay]) as Promise<string>; }
  getAdvances(target: AdvanceTarget): Promise<AdvanceInfo> { return this.needsInternet("getAdvances", "Advances", [target]) as Promise<AdvanceInfo>; }
  heldAdvances(): Promise<Record<string, number>> { return this.needsInternet("heldAdvances", "Advances", []) as Promise<Record<string, number>>; }
  settleAdvance(target: AdvanceTarget, amount: number, how: { keep: true; note?: string } | { keep: false; mode: PaymentMode; reference?: string }): Promise<void> { return this.needsInternet("settleAdvance", "Advances", [target, amount, how]) as Promise<void>; }
  applyAdvances(stayId: string): Promise<number> { return this.needsInternet("applyAdvances", "Advances", [stayId]) as Promise<number>; }
  applyGroupAdvance(groupId: string, stayId: string, amount: number): Promise<void> { return this.needsInternet("applyGroupAdvance", "Advances", [groupId, stayId, amount]) as Promise<void>; }
  linkEventGroup(eventId: string, groupId: string | null): Promise<void> { return this.needsInternet("linkEventGroup", "Banquet bookings", [eventId, groupId]) as Promise<void>; }
  addGroupRoom(groupId: string, room: GroupRoomInput): Promise<string> { return this.needsInternet("addGroupRoom", "Adding a room to a group", [groupId, room]) as Promise<string>; }
  changeGroupDates(groupId: string, ids: string[], checkIn: Day, checkOut: Day): Promise<number> { return this.needsInternet("changeGroupDates", "Changing group dates", [groupId, ids, checkIn, checkOut]) as Promise<number>; }
  cancelGroupRooms(groupId: string, ids: string[], reason?: string): Promise<number> { return this.needsInternet("cancelGroupRooms", "Cancelling group rooms", [groupId, ids, reason]) as Promise<number>; }
  checkIn(input: CheckInInput): Promise<string> { return this.write("checkIn", [input]); }
  rekeyStay(stayId: string, dai?: number): Promise<number> { return this.write("rekeyStay", dai === undefined ? [stayId] : [stayId, dai]); }
  recordCard(card: NewCard): Promise<string> { return this.write("recordCard", [card]); }
  voidCard(cardRowId: string, reason: string): Promise<void> { return this.needsInternet("voidCard", "Closing the record of an erased card", [cardRowId, reason]); }
  addCharge(input: NewCharge): Promise<string> { return this.write("addCharge", [input]); }
  voidCharge(chargeId: string, reason: string): Promise<void> { return this.needsInternet("voidCharge", "Voiding a charge", [chargeId, reason]); }
  recordPayment(input: NewPayment): Promise<string> { return input.kind === "refund" ? this.needsInternet("recordPayment", "Giving a refund", [input]) : this.write("recordPayment", [input]); }
  issueInvoice(folioId: string, opts?: { series?: string; customerGstin?: string; customerName?: string }): Promise<string> { return this.write("issueInvoice", [folioId, opts]); }
  checkOut(stayId: string): Promise<void> { return this.write("checkOut", [stayId]); }
  changeCheckout(stayId: string, newCheckOut: Day): Promise<void> { return this.write("changeCheckout", [stayId, newCheckOut]); }
  hkStart(taskId: string): Promise<void> { return this.write("hkStart", [taskId]); }
  listInvoices(limit?: number): Promise<InvoiceListRow[]> { return this.needsInternet("listInvoices", "The invoice list", [limit]); }
  listCreditNotes(folioId: string): Promise<CreditNote[]> { return this.needsInternet("listCreditNotes", "Credit notes", [folioId]); }
  issueCreditNote(input: NewCreditNote): Promise<string> { return this.needsInternet("issueCreditNote", "Issuing a credit note", [input]); }
  listHousekeepers(): Promise<HkStaff[]> { return this.needsInternet("listHousekeepers", "The staff list", []); }
  hkAssign(taskId: string, userId: string | null): Promise<void> { return this.needsInternet("hkAssign", "Giving a task to someone", [taskId, userId]); }
  hkFinish(taskId: string): Promise<void> { return this.write("hkFinish", [taskId]); }

  // ───── DataApi: setup work that needs the internet ─────
  createHotelFromSetup(payload: Record<string, unknown>): Promise<string> { return this.needsInternet("createHotelFromSetup", "Setting up the hotel", [payload]); }
  setRoomLockNo(roomId: string, lockNo: string | null): Promise<void> { return this.needsInternet("setRoomLockNo", "Changing a lock number", [roomId, lockNo]); }
  addRooms(input: NewRooms): Promise<string[]> { return this.needsInternet("addRooms", "Adding rooms", [input]); }
  removeRoom(roomId: string): Promise<void> { return this.needsInternet("removeRoom", "Removing a room", [roomId]); }
  setRoomType(roomId: string, typeId: string): Promise<void> { return this.needsInternet("setRoomType", "Changing a room's type", [roomId, typeId]); }
  listDayCloses(limit?: number): Promise<DayClose[]> { return this.needsInternet("listDayCloses", "Day close", [limit]); }
  closeDay(input: NewDayClose): Promise<DayClose> { return this.needsInternet("closeDay", "Closing a day", [input]); }
  reopenDay(day: Day, reason: string): Promise<void> { return this.needsInternet("reopenDay", "Reopening a day", [day, reason]); }
  getGuestProfile(guestId: string): Promise<{ profile: GuestProfile; notes: GuestNote[] }> { return this.needsInternet("getGuestProfile", "Guest profiles", [guestId]) as Promise<{ profile: GuestProfile; notes: GuestNote[] }>; }
  saveGuestProfile(guestId: string, profile: GuestProfile): Promise<void> { return this.needsInternet("saveGuestProfile", "Saving a guest profile", [guestId, profile]) as Promise<void>; }
  addGuestNote(guestId: string, note: { kind: NoteKind; body: string; reservation_id?: string | null; team?: Team | null }): Promise<string> { return this.needsInternet("addGuestNote", "Saving a guest note", [guestId, note]) as Promise<string>; }
  setGuestNoteDone(noteId: string, done: boolean, resolution?: string): Promise<void> { return this.needsInternet("setGuestNoteDone", "Updating a guest note", [noteId, done, resolution]) as Promise<void>; }
  guestMarks(guestIds: string[]): Promise<Record<string, GuestMark>> { return this.needsInternet("guestMarks", "Guest profiles", [guestIds]) as Promise<Record<string, GuestMark>>; }
  listPrepTasks(team?: Team): Promise<PrepTask[]> { return this.needsInternet("listPrepTasks", "Guest preparation tasks", [team]) as Promise<PrepTask[]>; }
  getHr(from: string, to: string): Promise<HrData> { return this.needsInternet("getHr", "People and HR", [from, to]) as Promise<HrData>; }
  saveEmployee(e: NewEmployee): Promise<string> { return this.needsInternet("saveEmployee", "Saving an employee", [e]) as Promise<string>; }
  setEmployeeStatus(id: string, status: EmpStatus, leftOn?: string): Promise<void> { return this.needsInternet("setEmployeeStatus", "Changing an employee's status", [id, status, leftOn]) as Promise<void>; }
  saveShift(s: { id?: string; name: string; starts: string; ends: string; department?: string | null }): Promise<string> { return this.needsInternet("saveShift", "Saving a shift", [s]) as Promise<string>; }
  deleteShift(id: string): Promise<void> { return this.needsInternet("deleteShift", "Deleting a shift", [id]) as Promise<void>; }
  setRoster(cells: { employee_id: string; day: string; shift_id: string | null; off: boolean }[]): Promise<number> { return this.needsInternet("setRoster", "Saving the roster", [cells]) as Promise<number>; }
  hrClock(action: "in" | "out"): Promise<void> { return this.needsInternet("hrClock", "Clocking in", [action]) as Promise<void>; }
  markAttendance(employeeId: string, day: string, status: AttStatus | "clear", clockIn?: string, clockOut?: string, note?: string): Promise<void> { return this.needsInternet("markAttendance", "Marking attendance", [employeeId, day, status, clockIn, clockOut, note]) as Promise<void>; }
  requestLeave(r: { employee_id?: string | null; kind: LeaveKind; from: string; to: string; half: boolean; reason?: string }): Promise<string> { return this.needsInternet("requestLeave", "Asking for leave", [r]) as Promise<string>; }
  decideLeave(id: string, approve: boolean, note?: string): Promise<void> { return this.needsInternet("decideLeave", "Deciding on leave", [id, approve, note]) as Promise<void>; }
  cancelLeave(id: string): Promise<void> { return this.needsInternet("cancelLeave", "Cancelling leave", [id]) as Promise<void>; }
  saveHrSettings(s: HrSettings): Promise<void> { return this.needsInternet("saveHrSettings", "Saving HR settings", [s]) as Promise<void>; }
  getPayroll(month: string): Promise<PayData> { return this.needsInternet("getPayroll", "Payroll", [month]) as Promise<PayData>; }
  savePayProfile(employeeId: string, p: PayProfile): Promise<void> { return this.needsInternet("savePayProfile", "Saving pay details", [employeeId, p]) as Promise<void>; }
  savePaySettings(s: PaySettings): Promise<void> { return this.needsInternet("savePaySettings", "Saving pay settings", [s]) as Promise<void>; }
  addAdvance(employeeId: string, amount: number, monthly: number, note?: string): Promise<string> { return this.needsInternet("addAdvance", "Recording an advance", [employeeId, amount, monthly, note]) as Promise<string>; }
  closeAdvance(id: string): Promise<void> { return this.needsInternet("closeAdvance", "Closing an advance", [id]) as Promise<void>; }
  finalizePayrun(month: string, slips: Slip[]): Promise<void> { return this.needsInternet("finalizePayrun", "Finalising payroll", [month, slips]) as Promise<void>; }
  markPayrunPaid(month: string, on: string): Promise<void> { return this.needsInternet("markPayrunPaid", "Marking payroll paid", [month, on]) as Promise<void>; }
  reopenPayrun(month: string): Promise<void> { return this.needsInternet("reopenPayrun", "Reopening payroll", [month]) as Promise<void>; }
  getMyPayslips(): Promise<MySlip[]> { return this.needsInternet("getMyPayslips", "Pay slips", []) as Promise<MySlip[]>; }
  getReviews(month: string): Promise<Review[]> { return this.needsInternet("getReviews", "Reviews", [month]) as Promise<Review[]>; }
  saveReview(employeeId: string, month: string, ratings: Review["ratings"], note?: string): Promise<void> { return this.needsInternet("saveReview", "Saving a review", [employeeId, month, ratings, note]) as Promise<void>; }
  getWifi(): Promise<WifiData> { return this.needsInternet("getWifi", "Guest wifi", []) as Promise<WifiData>; }
  saveWifiSettings(s: Parameters<DataApi["saveWifiSettings"]>[0]): Promise<void> { return this.needsInternet("saveWifiSettings", "Guest wifi settings", [s]) as Promise<void>; }
  newWifiKey(): Promise<string> { return this.needsInternet("newWifiKey", "Making a wifi key", []) as Promise<string>; }
  addWifiVoucher(v: Parameters<DataApi["addWifiVoucher"]>[0]): Promise<{ id: string; username: string; secret: string }> { return this.needsInternet("addWifiVoucher", "Making a wifi voucher", [v]) as Promise<{ id: string; username: string; secret: string }>; }
  revokeWifiVoucher(id: string): Promise<void> { return this.needsInternet("revokeWifiVoucher", "Cancelling a wifi voucher", [id]) as Promise<void>; }
  testWifiLogin(user: string, secret: string): Promise<{ ok: boolean; message: string }> { return this.needsInternet("testWifiLogin", "Testing the wifi login", [user, secret]) as Promise<{ ok: boolean; message: string }>; }
  getHiring(): Promise<Hiring> { return this.needsInternet("getHiring", "Hiring", []) as Promise<Hiring>; }
  saveOpening(o: Parameters<DataApi["saveOpening"]>[0]): Promise<string> { return this.needsInternet("saveOpening", "Saving a job opening", [o]) as Promise<string>; }
  deleteOpening(id: string): Promise<void> { return this.needsInternet("deleteOpening", "Deleting a job opening", [id]) as Promise<void>; }
  saveCandidate(c: Parameters<DataApi["saveCandidate"]>[0]): Promise<string> { return this.needsInternet("saveCandidate", "Saving a candidate", [c]) as Promise<string>; }
  setCandidateStage(id: string, stage: Stage): Promise<void> { return this.needsInternet("setCandidateStage", "Moving a candidate", [id, stage]) as Promise<void>; }
  deleteCandidate(id: string): Promise<void> { return this.needsInternet("deleteCandidate", "Deleting a candidate", [id]) as Promise<void>; }
  getExport(from: Day, to: Day): Promise<ExportData> { return this.needsInternet("getExport", "Downloading CSV files", [from, to]); }
  listStaffCards(): Promise<StaffCard[]> { return this.needsInternet("listStaffCards", "The staff card register", []); }
  addStaffCard(input: NewStaffCard): Promise<string> { return this.needsInternet("addStaffCard", "Adding a staff card", [input]); }
  updateStaffCard(id: string, patch: Partial<NewStaffCard>): Promise<void> { return this.needsInternet("updateStaffCard", "Changing a staff card", [id, patch]); }
  setStaffCardStatus(id: string, status: StaffCardStatus, note?: string): Promise<void> { return this.needsInternet("setStaffCardStatus", "Changing a staff card's status", [id, status, note]); }
  markBlockCardMade(id: string): Promise<void> { return this.needsInternet("markBlockCardMade", "Recording a blocking card", [id]); }
  setBlockedDoors(id: string, doors: string[]): Promise<void> { return this.needsInternet("setBlockedDoors", "Recording the doors", [id, doors]); }
  getGuestId(guestId: string): Promise<GuestIdInfo> { return this.needsInternet("getGuestId", "Guest ID details", [guestId]); }
  saveGuestId(guestId: string, input: GuestIdInput): Promise<void> { return this.needsInternet("saveGuestId", "Saving a guest's ID", [guestId, input]); }
  listGuestIdStatus(): Promise<GuestIdStatusRow[]> { return this.needsInternet("listGuestIdStatus", "Guest IDs", []); }
  getIdSettings(): Promise<IdSettings> { return this.needsInternet("getIdSettings", "ID settings", []); }
  getMyRole(): Promise<StaffRole | null> { return this.read("getMyRole", []); }
  updateHotel(patch: HotelPatch): Promise<void> { return this.needsInternet("updateHotel", "Changing the hotel details", [patch]); }
  moveCharge(chargeId: string, toStayId: string | null): Promise<void> { return this.needsInternet("moveCharge", "Moving a charge to another bill", [chargeId, toStayId]); }
  setPayTo(stayId: string, toStayId: string | null): Promise<void> { return this.needsInternet("setPayTo", "Sending a bill to another room", [stayId, toStayId]); }
  closeMovedBill(stayId: string): Promise<void> { return this.needsInternet("closeMovedBill", "Closing the bill", [stayId]); }
  setGuestFlags(guestId: string, flags: GuestFlags): Promise<void> { return this.needsInternet("setGuestFlags", "Changing guest notes", [guestId, flags]); }
  adminGetAmc(hotelId: string): Promise<AmcAdmin> { return this.needsInternet("adminGetAmc", "The AMC switch", [hotelId]) as Promise<AmcAdmin>; }
  adminSetAmcCode(hotelId: string, code: string): Promise<void> { return this.needsInternet("adminSetAmcCode", "The AMC code", [hotelId, code]); }
  adminSetTeam(hotelId: string, team: ServiceTeamForm): Promise<void> { return this.needsInternet("adminSetTeam", "The hotel's executives", [hotelId, team]); }
  adminSetPendingTeam(ownerUserId: string, team: ServiceTeamForm): Promise<void> { return this.needsInternet("adminSetPendingTeam", "The hotel's executives", [ownerUserId, team]); }
  adminSetAmc(hotelId: string, live: boolean, until: string | null): Promise<void> { return this.needsInternet("adminSetAmc", "The AMC switch", [hotelId, live, until]); }
  listFormC(): Promise<import("../domain/types.ts").FormCRow[]> { return this.needsInternet("listFormC", "Form C", []) as Promise<import("../domain/types.ts").FormCRow[]>; }
  saveFormC(guestId: string, data: import("../domain/types.ts").FormCData): Promise<void> { return this.needsInternet("saveFormC", "Saving Form C details", [guestId, data]); }
  getSitesOverview(): Promise<import("../domain/types.ts").SitesOverview> { return this.needsInternet("getSitesOverview", "The booking sites screen", []) as Promise<import("../domain/types.ts").SitesOverview>; }
  getSiteMoney(from: Day, to: Day): Promise<import("../domain/types.ts").SiteMoneyRow[]> { return this.needsInternet("getSiteMoney", "The booking sites money", [from, to]) as Promise<import("../domain/types.ts").SiteMoneyRow[]>; }
  listSitePayouts(): Promise<import("../domain/types.ts").SitePayout[]> { return this.needsInternet("listSitePayouts", "Payments from booking sites", []) as Promise<import("../domain/types.ts").SitePayout[]>; }
  addSitePayout(source: string, amount: number, paidOn: Day, note?: string): Promise<void> { return this.needsInternet("addSitePayout", "Saving a payment from a booking site", [source, amount, paidOn, note]) as Promise<void>; }
  deleteSitePayout(id: string): Promise<void> { return this.needsInternet("deleteSitePayout", "Deleting a payment", [id]) as Promise<void>; }
  setRoomTypeAdults(typeId: string, adults: number): Promise<void> { return this.needsInternet("setRoomTypeAdults", "Changing adults per room", [typeId, adults]) as Promise<void>; }
  getBookingEngine(): Promise<import("../domain/types.ts").BookingEngineSettings> { return this.needsInternet("getBookingEngine", "Online booking settings", []) as Promise<import("../domain/types.ts").BookingEngineSettings>; }
  saveBookingEngine(p: Omit<import("../domain/types.ts").BookingEngineSettings, "slug">): Promise<import("../domain/types.ts").BookingEngineSettings> { return this.needsInternet("saveBookingEngine", "Saving online booking settings", [p]) as Promise<import("../domain/types.ts").BookingEngineSettings>; }
  getPublicSlug(): Promise<string> { return this.needsInternet("getPublicSlug", "The booking link", []) as Promise<string>; }
  listBookingRequests(): Promise<import("../domain/types.ts").BookingRequest[]> { return this.needsInternet("listBookingRequests", "Booking requests", []) as Promise<import("../domain/types.ts").BookingRequest[]>; }
  setBookingRequestStatus(id: string, status: import("../domain/types.ts").BookingRequestStatus): Promise<void> { return this.needsInternet("setBookingRequestStatus", "Updating a booking request", [id, status]); }
  getCheckinLink(reservationId: string): Promise<import("../domain/types.ts").CheckinLink> { return this.needsInternet("getCheckinLink", "The check-in link", [reservationId]) as Promise<import("../domain/types.ts").CheckinLink>; }
  getServiceState(): Promise<ServiceState> { return this.needsInternet("getServiceState", "The Service tab", []) as Promise<ServiceState>; }
  saveServiceState(state: ServiceState): Promise<void> { return this.needsInternet("saveServiceState", "Saving in the Service tab", [state]); }
  listTickets(): Promise<Ticket[]> { return this.needsInternet("listTickets", "Maintenance tickets", []) as Promise<Ticket[]>; }
  createTicket(t: NewTicket): Promise<string> { return this.needsInternet("createTicket", "Reporting a problem", [t]) as Promise<string>; }
  updateTicket(id: string, patch: { status: TicketStatus; done_note?: string }): Promise<void> { return this.needsInternet("updateTicket", "Updating a ticket", [id, patch]); }
  listLostFound(): Promise<LostItem[]> { return this.needsInternet("listLostFound", "Lost and found", []) as Promise<LostItem[]>; }
  addLostItem(i: NewLostItem): Promise<string> { return this.needsInternet("addLostItem", "Logging a found item", [i]) as Promise<string>; }
  closeLostItem(id: string, status: "returned" | "discarded", returnedTo?: string): Promise<void> { return this.needsInternet("closeLostItem", "Closing a found item", [id, status, returnedTo]); }
  setPricing(p: Pricing): Promise<void> { return this.needsInternet("setPricing", "Changing the rates", [p]); }
  setApprovalsRequired(on: boolean): Promise<void> { return this.needsInternet("setApprovalsRequired", "Changing the approval rule", [on]); }
  listApprovals(): Promise<ApprovalRow[]> { return this.needsInternet("listApprovals", "Approval requests", []); }
  decideApproval(id: string, approve: boolean, note?: string): Promise<"approved" | "rejected" | "failed"> { return this.needsInternet("decideApproval", "Deciding a request", [id, approve, note]); }
  cashExpected(): Promise<CashExpected> { return this.needsInternet("cashExpected", "The cash count", []); }
  recordCashHandover(counted: number, note?: string): Promise<CashHandover> { return this.needsInternet("recordCashHandover", "Recording a cash handover", [counted, note]); }
  listCashHandovers(days?: number): Promise<CashHandover[]> { return this.needsInternet("listCashHandovers", "Cash handovers", [days]); }
  getOwnerToday(day?: Day): Promise<OwnerToday> { return this.needsInternet("getOwnerToday", "The owner's page", [day]); }
  setManagersSetLocks(allow: boolean): Promise<void> { return this.needsInternet("setManagersSetLocks", "Changing who may enter lock numbers", [allow]); }
  removeStaff(userId: string): Promise<void> { return this.needsInternet("removeStaff", "Removing staff", [userId]); }
  listStaff(): Promise<StaffMember[]> { return this.needsInternet("listStaff", "The staff list", []); }
  addStaff(input: NewStaff): Promise<void> { return this.needsInternet("addStaff", "Adding staff", [input]); }
  updateStaff(userId: string, patch: { name: string; role: StaffRole; active: boolean }): Promise<void> { return this.needsInternet("updateStaff", "Changing staff", [userId, patch]); }
  listMenu(): Promise<MenuItem[]> { return this.needsInternet("listMenu", "The restaurant", []); }
  saveMenuItem(item: MenuItemInput): Promise<string> { return this.needsInternet("saveMenuItem", "The restaurant menu", [item]); }
  deleteMenuItem(id: string): Promise<void> { return this.needsInternet("deleteMenuItem", "The restaurant menu", [id]); }
  listRestaurantBills(filter?: { open?: boolean; since?: string }): Promise<RestaurantBill[]> { return this.needsInternet("listRestaurantBills", "The restaurant", [filter]); }
  getRestaurantBill(id: string): Promise<RestaurantBillDetail> { return this.needsInternet("getRestaurantBill", "The restaurant", [id]); }
  openRestaurantBill(input: NewRestaurantBill): Promise<string> { return this.needsInternet("openRestaurantBill", "The restaurant", [input]); }
  addRestaurantItems(billId: string, lines: RestaurantLine[]): Promise<void> { return this.needsInternet("addRestaurantItems", "The restaurant", [billId, lines]); }
  removeRestaurantItem(chargeId: string, reason: string): Promise<void> { return this.needsInternet("removeRestaurantItem", "The restaurant", [chargeId, reason]); }
  payRestaurantBill(billId: string, pay: { mode: PaymentMode; amount: number; reference?: string; client_ref?: string }, invoice?: { customerName?: string; customerGstin?: string }): Promise<string | null> { return this.needsInternet("payRestaurantBill", "The restaurant", [billId, pay, invoice]); }
  restaurantToRoom(billId: string, stayId: string): Promise<void> { return this.needsInternet("restaurantToRoom", "The restaurant", [billId, stayId]); }
  closeEmptyRestaurantBill(billId: string): Promise<void> { return this.needsInternet("closeEmptyRestaurantBill", "The restaurant", [billId]); }
  listRestaurantTables(): Promise<RestaurantTable[]> { return this.needsInternet("listRestaurantTables", "The restaurant", []); }
  saveRestaurantTable(t: RestaurantTableInput): Promise<string> { return this.needsInternet("saveRestaurantTable", "The restaurant", [t]); }
  deleteRestaurantTable(id: string): Promise<void> { return this.needsInternet("deleteRestaurantTable", "The restaurant", [id]); }
  listRestaurantOffers(): Promise<RestaurantOffer[]> { return this.needsInternet("listRestaurantOffers", "The restaurant", []); }
  saveRestaurantOffer(o: RestaurantOfferInput): Promise<string> { return this.needsInternet("saveRestaurantOffer", "The restaurant", [o]); }
  deleteRestaurantOffer(id: string): Promise<void> { return this.needsInternet("deleteRestaurantOffer", "The restaurant", [id]); }
  sendToKitchen(billId: string, lines: KitchenLine[], note?: string, clientRef?: string): Promise<KotResult> { return this.needsInternet("sendToKitchen", "The restaurant", [billId, lines, note, clientRef]); }
  applyRestaurantDiscount(billId: string, d: DiscountInput): Promise<void> { return this.needsInternet("applyRestaurantDiscount", "The restaurant", [billId, d]); }
  removeRestaurantDiscount(billId: string): Promise<void> { return this.needsInternet("removeRestaurantDiscount", "The restaurant", [billId]); }
  splitRestaurantBill(billId: string, chargeIds: string[], label?: string): Promise<string> { return this.needsInternet("splitRestaurantBill", "The restaurant", [billId, chargeIds, label]); }
  mergeRestaurantBills(fromId: string, intoId: string): Promise<void> { return this.needsInternet("mergeRestaurantBills", "The restaurant", [fromId, intoId]); }
  listStock(): Promise<StockItem[]> { return this.needsInternet("listStock", "Restaurant stock", []); }
  saveStockItem(i: StockItemInput): Promise<string> { return this.needsInternet("saveStockItem", "Restaurant stock", [i]); }
  deleteStockItem(id: string): Promise<void> { return this.needsInternet("deleteStockItem", "Restaurant stock", [id]); }
  changeStock(id: string, amount: number, reason: StockReason, note?: string): Promise<number> { return this.needsInternet("changeStock", "Restaurant stock", [id, amount, reason, note]); }
  listDishStock(): Promise<DishStock[]> { return this.needsInternet("listDishStock", "Restaurant stock", []); }
  setDishStock(menuItemId: string, links: { stock_item_id: string; qty: number }[]): Promise<void> { return this.needsInternet("setDishStock", "Restaurant stock", [menuItemId, links]); }
  restaurantReport(from: string, to: string): Promise<RestaurantReport> { return this.needsInternet("restaurantReport", "The restaurant report", [from, to]); }
  listHalls(): Promise<Hall[]> { return this.needsInternet("listHalls", "Banquet bookings", []); }
  saveHall(h: HallInput): Promise<string> { return this.needsInternet("saveHall", "Banquet bookings", [h]); }
  deleteHall(id: string): Promise<void> { return this.needsInternet("deleteHall", "Banquet bookings", [id]); }
  listBanquetEvents(filter?: { from?: Day; to?: Day }): Promise<BanquetEvent[]> { return this.needsInternet("listBanquetEvents", "Banquet bookings", [filter]); }
  getBanquetEvent(id: string): Promise<BanquetEventDetail> { return this.needsInternet("getBanquetEvent", "Banquet bookings", [id]); }
  saveBanquetEvent(input: BanquetEventInput): Promise<string> { return this.needsInternet("saveBanquetEvent", "Banquet bookings", [input]); }
  setBanquetStatus(id: string, status: BanquetStatus): Promise<void> { return this.needsInternet("setBanquetStatus", "Banquet bookings", [id, status]); }
  addBanquetItem(eventId: string, line: BanquetLine): Promise<void> { return this.needsInternet("addBanquetItem", "Banquet bookings", [eventId, line]); }
  removeBanquetItem(chargeId: string, reason: string): Promise<void> { return this.needsInternet("removeBanquetItem", "Banquet bookings", [chargeId, reason]); }
  payBanquet(eventId: string, pay: { mode: PaymentMode; amount: number; reference?: string; client_ref?: string }): Promise<void> { return this.needsInternet("payBanquet", "Banquet bookings", [eventId, pay]); }
  finalBanquetBill(eventId: string, invoice?: { customerName?: string; customerGstin?: string }): Promise<string> { return this.needsInternet("finalBanquetBill", "Banquet bookings", [eventId, invoice]); }
  exportRows(set: ExportSet, offset: number, limit: number): Promise<ExportPage> { return this.needsInternet("exportRows", "Downloading the hotel data", [set, offset, limit]); }
  noteExport(): Promise<void> { return this.needsInternet("noteExport", "Downloading the hotel data", []); }
  exportStatus(): Promise<string | null> { return this.needsInternet("exportStatus", "The backup reminder", []); }
  getUiEffects(): Promise<Record<string, boolean>> { return this.needsInternet("getUiEffects", "The look-and-feel setting", []); }
  pushDeviceSave(sub: PushSubscriptionInput): Promise<void> { return this.needsInternet("pushDeviceSave", "Turning notifications on", [sub]); }
  pushDeviceRemove(endpoint: string): Promise<void> { return this.needsInternet("pushDeviceRemove", "Turning notifications off", [endpoint]); }
  pushDeviceKnown(endpoint: string): Promise<boolean> { return this.needsInternet("pushDeviceKnown", "Notifications", [endpoint]); }
  pushTest(): Promise<void> { return this.needsInternet("pushTest", "The test notification", []); }
  getPushRules(): Promise<PushRules> { return this.needsInternet("getPushRules", "The notification settings", []); }
  savePushRules(rules: Partial<PushRules>): Promise<PushRules> { return this.needsInternet("savePushRules", "The notification settings", [rules]); }
  adminSetUiEffect(key: string, on: boolean): Promise<Record<string, boolean>> { return this.needsInternet("adminSetUiEffect", "Changing a setting", [key, on]); }
  myFeatures(): Promise<HotelFeatures | null> { return this.needsInternet("myFeatures", "The plan details", []); }
  deleteHotel(hotelId: string, typedName: string): Promise<void> { return this.needsInternet("deleteHotel", "Deleting a hotel", [hotelId, typedName]); }
  adminSetFeatures(hotelId: string, plan: string, features: Feature[]): Promise<void> { return this.needsInternet("adminSetFeatures", "Changing features", [hotelId, plan, features]); }
  getSubscription(): Promise<SubscriptionInfo | null> { return this.needsInternet("getSubscription", "The subscription status", []); }
  isPlatformAdmin(): Promise<boolean> { return this.needsInternet("isPlatformAdmin", "The platform check", []); }
  channexConnectHotel(hotelId: string): Promise<ChannexConnectResult> { return this.slowServerCall("channexConnectHotel", "Connecting to Channex", [hotelId]); }
  channexSyncStatus(): Promise<ChannexSyncRow[]> { return this.needsInternet("channexSyncStatus", "The Channex status", []); }
  channexBookingsStatus(): Promise<ChannexBookingsStatus> { return this.needsInternet("channexBookingsStatus", "The booking status", { last_poll_at: null, last_error: null, last_error_at: null, received: 0, recent: [] }); }
  backupInfo(): Promise<import("../domain/types.ts").BackupInfo> { return this.needsInternet("backupInfo", "The backup status", []); }
  backupPart(p: { list?: boolean; table?: string; after?: string | null }): Promise<import("../domain/types.ts").BackupPart> { return this.needsInternet("backupPart", "The backup", [p]); }
  backupRunNow(): Promise<{ ok: boolean; message: string }> { return this.slowServerCall("backupRunNow", "Starting the backup", []); }
  channexRunNow(): Promise<ChannexRunResult> { return this.slowServerCall("channexRunNow", "Sending to Channex", []); }
  channexTest(): Promise<ChannexTestResult> { return this.slowServerCall("channexTest", "The Channex test", []); }
  ttlockTestCard(input: { action: "add" | "remove"; cardNumber?: string; hours?: number; lockId?: number; cardId?: number }): Promise<TtlockCardResult> { return this.slowServerCall("ttlockTestCard", "Adding the test card", [input]); }
  ttlockSendTestKey(receiver: string, hours: number, lockId?: number): Promise<TtlockSendResult> { return this.slowServerCall("ttlockSendTestKey", "Sending the phone key", [receiver, hours, lockId]); }
  lockReport(days: number, lockId?: number): Promise<import("../domain/lockReport.ts").LockReportRaw> { return this.needsInternet("lockReport", "Lock report", [days, lockId]) as Promise<import("../domain/lockReport.ts").LockReportRaw>; }
  listStayCards(stayId: string): Promise<StayCardRow[]> { return this.needsInternet("listStayCards", "Room cards", [stayId]); }
  issueStayCard(stayId: string, cardNumber: string): Promise<PhoneKeyResult> { return this.slowServerCall("issueStayCard", "Adding the card", [stayId, cardNumber]); }
  removeStayCards(stayId: string): Promise<PhoneKeyResult> { return this.slowServerCall("removeStayCards", "Removing the cards", [stayId]); }
  listPhoneLocks(): Promise<PhoneLockRow[]> { return this.needsInternet("listPhoneLocks", "Phone keys", []); }
  setPhoneLock(roomId: string, lockId: number | null): Promise<void> { return this.needsInternet("setPhoneLock", "Phone keys", [roomId, lockId]); }
  ttlockAccountStatus(): Promise<TtlockAccountStatus> { return this.slowServerCall("ttlockAccountStatus", "Phone keys", []); }
  ttlockAccountConnect(username: string, password: string): Promise<PhoneKeyResult> { return this.needsInternet("ttlockAccountConnect", "Connecting your TTLock account", [username, password]); }
  ttlockAccountDisconnect(): Promise<PhoneKeyResult> { return this.needsInternet("ttlockAccountDisconnect", "Disconnecting your TTLock account", []); }
  phoneAccountLocks(): Promise<TtlockTestResult> { return this.slowServerCall("phoneAccountLocks", "Phone keys", []); }
  listPhoneKeys(stayId: string): Promise<PhoneKeyRow[]> { return this.needsInternet("listPhoneKeys", "Phone keys", [stayId]); }
  issuePhoneKey(stayId: string, receiver: string): Promise<PhoneKeyResult> { return this.needsInternet("issuePhoneKey", "Sending a phone key", [stayId, receiver]); }
  removePhoneKeys(stayId: string): Promise<PhoneKeyResult> { return this.needsInternet("removePhoneKeys", "Removing phone keys", [stayId]); }
  listStaffPhoneKeys(): Promise<StaffKeyBatch[]> { return this.needsInternet("listStaffPhoneKeys", "Phone keys", []); }
  issueStaffPhoneKeys(input: StaffKeyInput): Promise<StaffKeyStep> { return this.needsInternet("issueStaffPhoneKeys", "Sending staff keys", [input]); }
  removeStaffPhoneKeys(batch: string): Promise<StaffKeyStep> { return this.needsInternet("removeStaffPhoneKeys", "Removing staff keys", [batch]); }
  adminListTtlocks(): Promise<HotelTtlock[]> { return this.needsInternet("adminListTtlocks", "Phone keys", []); }
  adminAssignTtlock(hotelId: string, lockId: number, label: string | null): Promise<void> { return this.needsInternet("adminAssignTtlock", "Phone keys", [hotelId, lockId, label]); }
  adminTtAccounts(): Promise<HotelTtAccount[]> { return this.needsInternet("adminTtAccounts", "Phone keys", []); }
  adminRemoveTtAccount(hotelId: string): Promise<void> { return this.needsInternet("adminRemoveTtAccount", "Phone keys", [hotelId]); }
  adminUnassignTtlock(lockId: number): Promise<void> { return this.needsInternet("adminUnassignTtlock", "Phone keys", [lockId]); }
  ttlockTest(): Promise<TtlockTestResult> { return this.slowServerCall("ttlockTest", "The TTLock test", []); }
  adminListHotels(): Promise<PlatformHotel[]> { return this.needsInternet("adminListHotels", "The list of hotels", []); }
  adminCreateHotel(ownerUserId: string, hotel: { name: string; city: string; phone: string; gstin: string }, ownerName: string): Promise<string> { return this.needsInternet("adminCreateHotel", "Adding a hotel", [ownerUserId, hotel, ownerName]) as Promise<string>; }
  saveHmsStep(step: "rates" | "tax" | "invoice", payload: Record<string, unknown>): Promise<string[]> { return this.needsInternet("saveHmsStep", "Saving the hotel details", [step, payload]) as Promise<string[]>; }
  completeHotelSetup(payload: Record<string, unknown>): Promise<string> { return this.needsInternet("completeHotelSetup", "Setting up the hotel", [payload]) as Promise<string>; }
  adminReleaseLogin(userId: string): Promise<string> { return this.needsInternet("adminReleaseLogin", "Removing staff", [userId]); }
  adminFindLogin(email: string): Promise<{ id: string; hotel: string | null } | null> { return this.needsInternet("adminFindLogin", "Adding a hotel", [email]); }
  adminCreateOwnerLogin(input: NewOwnerLogin): Promise<string | null> { return this.needsInternet("adminCreateOwnerLogin", "Adding a hotel", [input]) as Promise<string | null>; }
  adminRecordPayment(hotelId: string, input: NewSubPayment): Promise<Day> { return this.needsInternet("adminRecordPayment", "Recording a payment", [hotelId, input]); }
  adminPaymentSummary(): Promise<SubPaymentSummary> { return this.needsInternet("adminPaymentSummary", "The money earned", []); }
  adminDeletePayment(id: string): Promise<void> { return this.needsInternet("adminDeletePayment", "Removing a payment", [id]); }
  adminSaveSubscription(hotelId: string, patch: SubscriptionPatch): Promise<void> { return this.needsInternet("adminSaveSubscription", "Changing a subscription", [hotelId, patch]); }
  resetPassword(userId: string, newPassword: string): Promise<void> { return this.needsInternet("resetPassword", "Resetting a password", [userId, newPassword]); }
  mustChangePassword(): Promise<boolean> { return this.needsInternet("mustChangePassword", "The password check", []); }
  changeMyPassword(newPassword: string): Promise<void> { return this.needsInternet("changeMyPassword", "Changing your password", [newPassword]); }
  listGuests(query?: string, page?: { limit?: number; offset?: number }): Promise<GuestSummary[]> { return this.read("listGuests", [query, page]); }
  getGuestHistory(guestId: string): Promise<GuestVisit[]> { return this.read("getGuestHistory", [guestId]); }
  setIdRetentionDays(days: number): Promise<void> { return this.needsInternet("setIdRetentionDays", "Changing how long IDs are kept", [days]); }
  purgeExpiredIds(): Promise<number> { return this.needsInternet("purgeExpiredIds", "Clearing expired IDs", []); }
}
