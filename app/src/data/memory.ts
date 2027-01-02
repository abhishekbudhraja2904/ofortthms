// In-browser stand-in for the database. Follows the same rules (no double booking, half-open
// stays, guest matching by phone and name, status priority on the board) so screens can be
// built and demonstrated without a server. The real rules live in supabase/migrations.
import { addDays, isActive, nightsBetween, roomIsFree, todayIn } from "../domain/availability.ts";
type OrderTypeM = import("../domain/types.ts").OrderType;
import { readProfile, type GuestMark, type GuestNote, type GuestProfile, type NoteKind, type PrepTask, type Team } from "../domain/guestProfile.ts";
import type { PushRules, PushSubscriptionInput } from "../domain/types.ts";
import type { ChannexBookingsStatus, ChannexRunResult, BackupPart, ChannexSyncRow, ChannexConnectResult, ChannexTestResult, AmcAdmin, ServiceTeamForm, TtlockAccountStatus, TtlockTestResult, PhoneLockRow, HotelTtlock, HotelTtAccount, PhoneKeyRow, StayCardRow, PhoneKeyResult, StaffKeyBatch, StaffKeyInput, StaffKeyStep, TtlockSendResult, TtlockCardResult, AdvanceInfo, AdvanceRow, AdvanceTarget, GroupBilling, GroupInfo, GroupBrief } from "../domain/types.ts";
import type { RestaurantTable, RestaurantTableInput, RestaurantOffer, RestaurantOfferInput, DiscountInput, KitchenLine, KotResult, StockItem, StockItemInput, DishStock, StockReason, RestaurantReport } from "../domain/types.ts";
import type { Hall, HallInput, BanquetEvent, BanquetEventDetail, BanquetEventInput, BanquetLine, BanquetSlot, BanquetStatus } from "../domain/types.ts";
import type {
  BoardRoom, BoardStatus, CardRow, ChargeRow, CheckInInput, Day, FolioInfo, FreeRoom, InvoiceRow, NewCharge, NewPayment, PaymentRow, Hotel, NewCard, NewReservation, NewGroupBooking, GroupRoomInput, StayInfo, ReservationFilter, ReservationRow,
  ReservationSource, ReservationStatus, RoomType, HkTask, HkStaff, HkStatus, CreditNote, NewCreditNote, InvoiceListRow, NewRooms, DayClose, NewDayClose, ExportData,
  StaffCard, NewStaffCard, StaffCardStatus, FormCData, FormCRow, BookingRequest, BookingRequestStatus, CheckinLink, PublicApi, PublicHotel, PublicBookRequest, PreCheckinInfo, PreCheckinInput, GuestIdType, GuestIdInfo, GuestIdInput, GuestIdStatusRow, IdSettings,
 StaffRole, HotelPatch, StaffMember, NewStaff, GuestSummary, GuestFlags, Ticket, NewTicket, TicketStatus, LostItem, NewLostItem, GuestVisit, SubscriptionInfo, PaymentMode, HotelFeatures, Feature, MenuItem, MenuItemInput, RestaurantBill, RestaurantBillDetail, NewRestaurantBill, RestaurantLine, PlatformHotel, SubscriptionPatch, NewOwnerLogin, NewSubPayment, SubPaymentSummary,
  ApprovalRow, CashExpected, CashHandover, OwnerToday, OwnerFlag,
} from "../domain/types.ts";
import { roomNumber } from "../domain/setup.ts";
import { buildReport, istDay } from "../domain/report.ts";
import { emptyServiceState, addMonths, type ServiceState } from "../domain/service.ts";
import type { Pricing } from "../domain/pricing.ts";
import { quote as webQuote, readPricing, stayProblem } from "../domain/pricing.ts";
import { freeForStay, webDatesProblem } from "../domain/booking.ts";
import type { BookingEngineSettings, PublicRoomOffer, PublicBookInput, PublicBookResult, SitesOverview, SiteMoneyRow, SitePayout } from "../domain/types.ts";
import type { ReportData } from "../domain/report.ts";
import type { Attendance, AttStatus, Employee, EmpStatus, HrData, HrSettings, Leave, LeaveKind, NewEmployee, RosterDay, Shift } from "../domain/hr.ts";
import { eachDay, leaveDays, readHr } from "../domain/hr.ts";
import { DEFAULT_WIFI, checkLogin, stayCode, surnameOf, wifiNorm, type WifiAttempt, type WifiData, type WifiSettings, type WifiVoucher } from "../domain/wifi.ts";
import { DEFAULT_PAY_SETTINGS, blankProfile, readMySlips, type Advance, type MySlip, type PayData, type PayProfile, type PayRun, type PaySettings, type Slip } from "../domain/payroll.ts";
import { STAGES, type Candidate, type Hiring, type Opening, type Review, type Stage } from "../domain/hiring.ts";
import { DataError, checkHotelPatch } from "./api.ts";
import type { DataApi, ExportSet, ExportPage } from "./api.ts";

export interface RoomRec { id: string; number: string; floor: number; typeId: string; outOfOrder: boolean; dirty: boolean; lockNo: string | null; lastDai: number | null }
export interface StayRec { id: string; resId: string; roomId: string; dai: number; checkedInAt: string; expectedOutAt: string; clientRef: string | null; open: boolean }
export interface ChargeRec extends ChargeRow { clientRef: string | null; /** Bill this charge is billed on (folio id); empty = its own. */ billTo?: string | null }
export interface PayRec extends PaymentRow { clientRef: string | null }
export interface FolioRec { id: string; stayId: string; status: "open" | "closed"; charges: ChargeRec[]; payments: PayRec[]; invoice: InvoiceRow | null; payTo?: string | null }
export interface CardRec extends CardRow { stayId: string; clientRef: string }
export interface GuestRec {
  id: string; name: string; phone: string | null;
  notes?: string | null; blocked?: boolean; blockReason?: string | null;
  idType?: GuestIdType | null; idNumber?: string | null; isForeign?: boolean; nationality?: string | null; retainUntil?: Day | null;
  formC?: FormCData | null;
}
export interface ResRec {
  id: string; guestId: string; typeId: string; roomId: string | null; status: ReservationStatus;
  source: ReservationSource; externalRef?: string | null; checkIn: Day; checkOut: Day; adults: number; rate: number; advance: number;
  notes: string | null; seq: number; groupId?: string | null;
  checkinToken?: string; preCheckin?: { at: string; arrival_time: string | null } | null;
}

export interface HkRec { id: string; roomId: string; status: HkStatus; note: string | null; createdAt: string; doneAt: string | null; assignedTo?: string | null; doneBy?: string | null }

/** Everything the in-browser data holds, as plain data. Used to keep an offline copy of the hotel. */
export interface MemoryState {
  v: 1;
  hotel: Hotel | null; types: RoomType[]; rooms: RoomRec[]; guests: GuestRec[]; res: ResRec[]; stays: StayRec[];
  cards: CardRec[]; folios: FolioRec[]; hk: HkRec[]; tax: { thr: number; low: number; high: number; other: number };
  prefix: string; invoiceCounters: Array<[string, number]>; seq: number; n: number; provCounter: number;
  closes?: DayClose[];
  staffCards?: StaffCard[]; idRetentionDays?: number; staff?: HkStaff[]; creditNotes?: Array<CreditNote & { folioId: string }>;
  profiles?: Array<[string, GuestProfile]>; gnotes?: Array<GuestNote & { guestId: string }>;
}

export interface MemoryOptions {
  today?: () => Day;
  /** Bills closed here are provisional (PROV-0001), not GST invoices. For the offline copy of a hotel. */
  provisionalInvoices?: boolean;
  /** Put in front of every id made here, so ids made on this PC are never mistaken for the server's. */
  idPrefix?: string;
  /** After setup, fill the hotel with sample guests so the board looks lived in. */
  seedDemoData?: boolean;
}

const SAMPLE_NAMES = [
  "R. Mehta", "P. Nair", "A. Verma", "T. Rao", "K. Singh", "D. Shah", "L. Gupta", "H. Khan", "J. Das",
  "S. Kapoor", "M. Bose", "N. Iyer", "V. Menon", "A. Joshi", "S. Reddy", "B. Sharma",
];

export class MemoryDataApi implements DataApi, PublicApi {
  private today: () => Day;
  private seed: boolean;
  private hotel: Hotel | null = null;
  private types: RoomType[] = [];
  private rooms: RoomRec[] = [];
  private guests: GuestRec[] = [];
  private res: ResRec[] = [];
  private stays: StayRec[] = [];
  private cards: CardRec[] = [];
  private folios: FolioRec[] = [];
  private hk: HkRec[] = [];
  private prov: boolean;
  private idp: string;
  private provCounter = 0;
  private closes: DayClose[] = [];
  private staffCards: StaffCard[] = [];
  private staff: HkStaff[] = [];
  private creditNotes: Array<CreditNote & { folioId: string }> = [];
  private idRetentionDays = 180;
  private tax = { thr: 7500, low: 5, high: 18, other: 18 };
  private prefix = "INV";
  private invoiceCounters = new Map<string, number>();
  private seq = 0;
  private n = 0;

  constructor(opts: MemoryOptions = {}) {
    this.today = opts.today ?? (() => todayIn());
    this.seed = !!opts.seedDemoData;
    this.prov = !!opts.provisionalInvoices;
    this.idp = opts.idPrefix ?? "";
  }

  private id(prefix: string): string { return this.idp + prefix + "-" + ++this.n; }

  exportState(): MemoryState {
    return JSON.parse(JSON.stringify({
      v: 1, hotel: this.hotel, types: this.types, rooms: this.rooms, guests: this.guests, res: this.res, stays: this.stays,
      cards: this.cards, folios: this.folios, hk: this.hk, tax: this.tax, prefix: this.prefix,
      invoiceCounters: [...this.invoiceCounters.entries()], seq: this.seq, n: this.n, provCounter: this.provCounter, closes: this.closes,
      staffCards: this.staffCards, idRetentionDays: this.idRetentionDays, staff: this.staff, creditNotes: this.creditNotes,
      profiles: [...this.profiles.entries()], gnotes: this.gnotes,
    }));
  }

  /** Replaces everything here with the given copy. */
  importState(st: MemoryState) {
    const c: MemoryState = JSON.parse(JSON.stringify(st));
    this.hotel = c.hotel; this.types = c.types; this.rooms = c.rooms; this.guests = c.guests; this.res = c.res; this.stays = c.stays;
    this.cards = c.cards; this.folios = c.folios; this.hk = c.hk; this.tax = c.tax; this.prefix = c.prefix;
    this.invoiceCounters = new Map(c.invoiceCounters); this.seq = c.seq; this.n = c.n; this.provCounter = c.provCounter ?? 0; this.closes = c.closes ?? [];
    this.staffCards = c.staffCards ?? []; this.idRetentionDays = c.idRetentionDays ?? 180; this.staff = c.staff ?? []; this.creditNotes = c.creditNotes ?? [];
    this.profiles = new Map(c.profiles ?? []); this.gnotes = c.gnotes ?? [];
  }

  hasHotel(): boolean { return !!this.hotel; }

  /** Plain facts about a record, for labels and for finding it again on the server. Never throws. */
  describe(kind: "stay" | "folio" | "reservation" | "room" | "task" | "charge", id: string): { guest?: string; room?: string; roomId?: string; stayId?: string; dai?: number; folioId?: string } {
    const guestOf = (resId: string) => this.guests.find((g) => g.id === this.res.find((r) => r.id === resId)?.guestId)?.name;
    const roomNo = (roomId?: string | null) => this.rooms.find((r) => r.id === roomId)?.number;
    if (kind === "room") return { room: roomNo(id), roomId: id };
    if (kind === "reservation") { const r = this.res.find((x) => x.id === id); return { guest: r ? guestOf(r.id) : undefined, room: roomNo(r?.roomId), roomId: r?.roomId ?? undefined }; }
    if (kind === "stay") {
      const st = this.stays.find((x) => x.id === id);
      return { guest: st ? guestOf(st.resId) : undefined, room: roomNo(st?.roomId), roomId: st?.roomId, stayId: id, dai: st?.dai, folioId: this.folios.find((f) => f.stayId === id)?.id };
    }
    if (kind === "folio") { const f = this.folios.find((x) => x.id === id); return f ? { ...this.describe("stay", f.stayId), folioId: id } : {}; }
    if (kind === "charge") { const f = this.folios.find((x) => x.charges.some((c) => c.id === id)); return f ? { ...this.describe("stay", f.stayId), folioId: f.id } : {}; }
    const t = this.hk.find((x) => x.id === id);
    return { room: roomNo(t?.roomId), roomId: t?.roomId };
  }

  async getHotel() { return this.hotel; }

  async createHotelFromSetup(p: Record<string, any>): Promise<string> {
    if (this.hotel) throw new DataError("INVALID", "The hotel is already set up.");
    const name = String(p.hotel?.name ?? "").trim();
    if (!name) throw new DataError("INVALID", "hotel name is required");
    if (!p.types?.length) throw new DataError("INVALID", "add at least one room type");
    if (!p.rooms?.length) throw new DataError("INVALID", "add at least one room");
    const types: RoomType[] = p.types.map((t: any) => ({ id: this.id("type"), name: t.name, base_rate: Number(t.rate) }));
    const rooms: RoomRec[] = p.rooms.map((r: any) => {
      const t = types.find((x) => x.name === r.type);
      if (!t) throw new DataError("INVALID", `room ${r.number} uses unknown type ${r.type}`);
      return { id: this.id("room"), number: r.number, floor: Number(r.floor), typeId: t.id, outOfOrder: false, dirty: false, lockNo: null, lastDai: null };
    });
    if (new Set(rooms.map((r) => r.number)).size !== rooms.length) throw new DataError("INVALID", "two rooms share a number");
    this.types = types;
    this.rooms = rooms;
    if (p.tax) this.tax = { thr: Number(p.tax.thr), low: Number(p.tax.low), high: Number(p.tax.high), other: Number(p.tax.other) };
    this.prefix = String(p.invoice_prefix || "INV");
    this.hotel = {
      id: this.id("hotel"), name, city: p.hotel.city ?? null,
      checkin_time: p.hotel.checkin ?? "14:00", checkout_time: p.hotel.checkout ?? "12:00",
    };
    this.staff = [{ id: this.id("staff"), name: String(p.owner_name || "Owner"), role: "owner" }];
    if (this.seed) { this.seedDemo(); this.seedHr(); this.seedPay(); this.seedWifi(); }
    return this.hotel.id;
  }

  private demoReturning = false;
  private seedDemo() {
    const today = this.today();
    const pat: BoardStatus[] = ["ready", "in_house", "arriving", "in_house", "cleaning", "in_house", "arriving", "ready", "out_of_order", "in_house"];
    let k = 0, names = 0;
    const sorted = [...this.rooms].sort((a, b) => a.number.localeCompare(b.number));
    // lock numbers like the vendor's (building, floor, room, 00); the last room is left blank on purpose
    sorted.slice(0, -1).forEach((r) => { r.lockNo = "01" + String(r.floor).padStart(2, "0") + r.number.slice(-2).padStart(2, "0") + "00"; });
    const status = sorted.map((_, i) => pat[(i * 3 + 1) % 10]);
    // make sure the demo always has a couple of arrivals
    for (let i = 0; i < status.length && status.filter((s) => s === "arriving").length < Math.min(2, status.length >> 1); i++)
      if (status[i] === "ready") status[i] = "arriving";
    sorted.forEach((room, i) => {
      const rate = this.types.find((t) => t.id === room.typeId)!.base_rate;
      const st = status[i];
      if (st === "out_of_order") room.outOfOrder = true;
      else if (st === "cleaning") { room.dirty = true; this.hk.push({ id: this.id("hk"), roomId: room.id, status: "todo", note: "Guest checked out", createdAt: new Date().toISOString(), doneAt: null }); }
      else if (st === "in_house" || st === "arriving") {
        const g = this.newGuest(SAMPLE_NAMES[names++ % SAMPLE_NAMES.length], "98" + String(10000000 + (names * 7919)).slice(0, 8));
        if (st === "in_house") {
          const leaving = k++ % 2 === 0;
          const res = this.addRes({ guestId: g.id, typeId: room.typeId, roomId: room.id, status: "checked_in", source: "walk_in",
            checkIn: addDays(today, -1), checkOut: leaving ? today : addDays(today, 2), rate, advance: 1000 });
          this.openStay(res, room, null);
        } else {
          const arr = this.addRes({ guestId: g.id, typeId: room.typeId, roomId: room.id, status: "booked", source: "phone",
            checkIn: today, checkOut: addDays(today, 2), rate, advance: 1000 });
          if (!this.demoReturning) {
            // one returning guest, so the guest profile has something to show
            this.demoReturning = true;
            this.addRes({ guestId: g.id, typeId: room.typeId, roomId: room.id, status: "checked_out", source: "phone", checkIn: addDays(today, -200), checkOut: addDays(today, -198), rate, advance: 0 });
            this.addRes({ guestId: g.id, typeId: room.typeId, roomId: room.id, status: "checked_out", source: "booking_com", checkIn: addDays(today, -90), checkOut: addDays(today, -87), rate, advance: 0 });
            const m = addDays(today, 1).slice(5);
            this.profiles.set(g.id, { prefs: { diet: "jain", floor: "high", quiet: true, pillows: "2 extra", wake: "6:30" }, occasions: [{ label: "Anniversary", date: m }], companions: "Wife, two children", vip: false, updated_at: new Date().toISOString() });
            const t = (daysAgo: number) => new Date(Date.now() - daysAgo * 86400000).toISOString();
            this.gnotes.push({ id: this.id("gn"), guestId: g.id, kind: "issue", team: null, body: "The AC in the room was noisy at night", done: false, resolution: null, created_at: t(87), by: "Front desk", reservation_id: arr.id, done_at: null },
              { id: this.id("gn"), guestId: g.id, kind: "praise", team: null, body: "Loved the Jain breakfast and the quick check-in", done: false, resolution: null, created_at: t(87), by: "Manager", reservation_id: null, done_at: null });
          }
        }
      }
    });
    // a few future bookings, some without a room yet
    const future: Array<[number, number, boolean, ReservationSource]> = [[3, 2, true, "online"], [5, 1, false, "phone"], [7, 3, false, "phone"]];
    future.forEach(([offset, nights, assign, source], i) => {
      const type = this.types[i % this.types.length];
      const g = this.newGuest(SAMPLE_NAMES[names++ % SAMPLE_NAMES.length], "97" + String(10000000 + names * 4421).slice(0, 8));
      const ci = addDays(today, offset), co = addDays(ci, nights);
      const free = this.rooms.filter((r) => r.typeId === type.id && !r.outOfOrder && roomIsFree(r.id, this.occupancy(), ci, co));
      this.addRes({ guestId: g.id, typeId: type.id, roomId: assign && free[0] ? free[0].id : null, status: "booked",
        source, checkIn: ci, checkOut: co, rate: type.base_rate, advance: 0 });
    });
  }

  /** Demo only: gives the sample hotel a long history, so lists and reports can be tried with a lot of entries.
   *  Past stays are finished and paid with an invoice; some future bookings and a few cancelled ones are added. Same result every time. */
  seedBusy(total = 800) {
    const today = this.today();
    let seedN = 12345;
    const rnd = (n: number) => { seedN = (seedN * 1103515245 + 12345) & 0x7fffffff; return seedN % n; };
    const first = ["Rahul", "Priya", "Amit", "Neha", "Vikram", "Anjali", "Suresh", "Pooja", "Karan", "Meera", "Sanjay", "Divya", "Rohit", "Kavita", "Arjun", "Isha", "Manish", "Sunita", "Deepak", "Ritu"];
    const last = ["Sharma", "Verma", "Gupta", "Singh", "Kumar", "Mehta", "Jain", "Agarwal", "Malhotra", "Kapoor", "Bansal", "Chopra", "Nair", "Rao", "Iyer"];
    const pool: GuestRec[] = [];
    for (let i = 0; i < Math.round(total * 0.6); i++) pool.push(this.newGuest(`${first[i % first.length]} ${last[(i * 7 + (i >> 3)) % last.length]}`, "98" + String(10000000 + ((i + 1) * 104729) % 89999999)));
    const rooms = [...this.rooms].sort((a, b) => a.number.localeCompare(b.number));
    const sources: ReservationSource[] = ["walk_in", "phone", "online", "website", "booking_com", "makemytrip"];
    const modes = ["cash", "upi", "card"] as const;
    const per = Math.floor(total / rooms.length), extra = total - per * rooms.length;
    const gst = (rate: number) => (rate <= this.tax.thr ? this.tax.low : this.tax.high);
    const fyOf = (d: Day) => { const y = Number(d.slice(0, 4)), m = Number(d.slice(5, 7)); return m >= 4 ? `${y}-${String((y + 1) % 100).padStart(2, "0")}` : `${y - 1}-${String(y % 100).padStart(2, "0")}`; };
    const counters = new Map<string, number>();
    const done: Array<{ res: ResRec; room: RoomRec }> = [];
    rooms.forEach((room, ri) => {
      const rate = this.types.find((t) => t.id === room.typeId)!.base_rate;
      const count = per + (ri < extra ? 1 : 0);
      const nFuture = Math.min(2, count), nCancel = count > 4 ? 1 : 0, nPast = count - nFuture - nCancel;
      // finished stays, working backwards from two days ago
      let end = addDays(today, -2 - (ri % 3));
      for (let i = 0; i < nPast; i++) {
        const nights = 1 + rnd(3), ci = addDays(end, -nights);
        const g = pool[rnd(pool.length)];
        const r = this.addRes({ guestId: g.id, typeId: room.typeId, roomId: room.id, status: "checked_out", source: sources[rnd(sources.length)], checkIn: ci, checkOut: end, rate, advance: 0, adults: 1 + rnd(2) });
        done.push({ res: r, room });
        end = addDays(ci, -(1 + rnd(4)));
      }
      // coming bookings, after the sample stays already in the hotel
      let start = addDays(today, 3 + (ri % 4));
      for (let i = 0; i < nFuture; i++) {
        const nights = 1 + rnd(3), g = pool[rnd(pool.length)];
        while (!roomIsFree(room.id, this.occupancy(), start, addDays(start, nights))) start = addDays(start, 1);
        this.addRes({ guestId: g.id, typeId: room.typeId, roomId: room.id, status: "booked", source: sources[rnd(sources.length)], checkIn: start, checkOut: addDays(start, nights), rate, advance: rnd(2) ? 1000 : 0 });
        start = addDays(start, nights + 1 + rnd(5));
      }
      for (let i = 0; i < nCancel; i++) {
        const g = pool[rnd(pool.length)], ci = addDays(today, -10 + rnd(30));
        this.addRes({ guestId: g.id, typeId: room.typeId, roomId: null, status: "cancelled", source: sources[rnd(sources.length)], checkIn: ci, checkOut: addDays(ci, 1 + rnd(2)), rate, advance: 0 });
      }
    });
    // stays, bills, payments and invoices for the finished bookings, oldest first so invoice numbers run in order
    done.sort((a, b) => a.res.checkOut.localeCompare(b.res.checkOut));
    for (const { res, room } of done) {
      const n = Math.max(1, nightsBetween(res.checkIn, res.checkOut));
      const stay: StayRec = { id: this.id("stay"), resId: res.id, roomId: room.id, dai: 0, checkedInAt: `${res.checkIn}T14:00:00+05:30`, expectedOutAt: `${res.checkOut}T12:00:00+05:30`, clientRef: null, open: false };
      this.stays.push(stay);
      const mk = (category: ChargeRec["category"], description: string, amount: number, rate: number): ChargeRec => ({
        id: this.id("chg"), category, description, amount, gst_rate: rate, tax: this.r2(amount * rate / 100), charge_date: res.checkIn, voided: false, void_reason: null, clientRef: null, billTo: null });
      const charges = [mk("room", `Room ${room.number} tariff × ${n} night${n > 1 ? "s" : ""}`, res.rate * n, gst(res.rate))];
      if (rnd(2)) charges.push(mk("food", "Dinner", 400 + rnd(7) * 150, this.tax.other));
      if (rnd(5) === 0) charges.push(mk("laundry", "Laundry", 250, this.tax.low));
      const taxable = charges.reduce((a, c) => a + c.amount, 0), tax = this.r2(charges.reduce((a, c) => a + c.amount * c.gst_rate / 100, 0));
      const fy = fyOf(res.checkOut), num = (counters.get(fy) ?? 0) + 1; counters.set(fy, num);
      const cg = this.r2(tax / 2);
      const guest = this.guests.find((g) => g.id === res.guestId)!;
      this.folios.push({ id: this.id("folio"), stayId: stay.id, status: "closed", charges,
        payments: [{ id: this.id("pay"), kind: "payment", mode: modes[rnd(3)], amount: this.r2(taxable + tax), reference: null, received_at: `${res.checkOut}T11:00:00+05:30`, clientRef: null }],
        invoice: { invoice_no: `${this.prefix}/${fy}/H${String(num).padStart(4, "0")}`, issued_at: `${res.checkOut}T11:00:00+05:30`, customer_name: guest.name, customer_gstin: null,
          lines: charges.map((c) => ({ description: c.description, category: c.category, amount: c.amount, gst_rate: c.gst_rate, tax: c.tax })), taxable, cgst: cg, sgst: this.r2(tax - cg), total: this.r2(taxable + tax) } });
    }
  }

  private newGuest(name: string, phone: string | null): GuestRec {
    const g = { id: this.id("guest"), name, phone };
    this.guests.push(g);
    return g;
  }

  private addRes(r: { guestId: string; typeId: string; roomId: string | null; status: ReservationStatus; source: ReservationSource;
    checkIn: Day; checkOut: Day; rate: number; advance: number; adults?: number; notes?: string | null; externalRef?: string | null }): ResRec {
    const rec: ResRec = {
      id: this.id("res"), guestId: r.guestId, typeId: r.typeId, roomId: r.roomId, status: r.status, source: r.source, externalRef: r.externalRef ?? null,
      checkIn: r.checkIn, checkOut: r.checkOut, adults: r.adults ?? 1, rate: r.rate, advance: r.advance,
      notes: r.notes ?? null, seq: ++this.seq, checkinToken: Array.from({ length: 32 }, () => "0123456789abcdef"[Math.floor(Math.random() * 16)]).join(""), preCheckin: null,
    };
    this.res.push(rec);
    return rec;
  }

  private occupancy() {
    return this.res.map((r) => ({ room_id: r.roomId, status: r.status, check_in: r.checkIn, check_out: r.checkOut }));
  }

  private needHotel() { if (!this.hotel) throw new DataError("NOT_FOUND", "Finish the setup first."); }

  async listRoomTypes() { this.needHotel(); return [...this.types]; }

  async listRoomBoard(): Promise<BoardRoom[]> {
    this.needHotel();
    const today = this.today();
    return [...this.rooms].sort((a, b) => a.number.localeCompare(b.number)).map((room) => {
      const type = this.types.find((t) => t.id === room.typeId)!;
      const stayRec = this.stays.find((x) => x.roomId === room.id && x.open);
      const stay = stayRec ? this.res.find((r) => r.id === stayRec.resId) : undefined;
      const arrival = this.res.find((r) => r.roomId === room.id && r.status === "booked" && r.checkIn === today);
      // same priority as the room_board view in the database
      const status: BoardStatus = room.outOfOrder ? "out_of_order" : stay ? "in_house" : room.dirty ? "cleaning" : arrival ? "arriving" : "ready";
      const guestId = stay?.guestId;
      return {
        room_id: room.id, number: room.number, floor: room.floor, room_type_id: type.id, type_name: type.name,
        base_rate: type.base_rate, status, guest_name: guestId ? this.guests.find((g) => g.id === guestId)!.name : null,
        stay_id: stayRec?.id ?? null, expected_out_at: stayRec?.expectedOutAt ?? null, lock_no: room.lockNo,
      };
    });
  }

  async setRoomOutOfOrder(roomId: string, outOfOrder: boolean) {
    const room = this.rooms.find((r) => r.id === roomId);
    if (!room) throw new DataError("NOT_FOUND", "No such room.");
    room.outOfOrder = outOfOrder;
  }

  private toRow(r: ResRec): ReservationRow {
    const g = this.guests.find((x) => x.id === r.guestId)!;
    const t = this.types.find((x) => x.id === r.typeId)!;
    const room = r.roomId ? this.rooms.find((x) => x.id === r.roomId)! : null;
    return {
      id: r.id, status: r.status, source: r.source, external_ref: r.externalRef ?? null, check_in: r.checkIn, check_out: r.checkOut,
      nights: nightsBetween(r.checkIn, r.checkOut), adults: r.adults, nightly_rate: r.rate, advance_expected: r.advance,
      notes: r.notes, guest_id: g.id, guest_name: g.name, guest_phone: g.phone, room_type_id: t.id, type_name: t.name,
      room_id: room ? room.id : null, room_number: room ? room.number : null,
      group_id: r.groupId ?? null, group_name: r.groupId ? this.groups.find((x) => x.id === r.groupId)?.name ?? null : null,
    };
  }

  async listReservations(f: ReservationFilter = {}): Promise<ReservationRow[]> {
    this.needHotel();
    const statuses = f.statuses ?? ["booked"];
    const q = f.q?.trim().toLowerCase();
    return this.res
      .filter((r) => statuses.includes(r.status))
      .filter((r) => !f.arrivingOn || r.checkIn === f.arrivingOn)
      .filter((r) => !f.arrivingAfter || r.checkIn > f.arrivingAfter)
      .filter((r) => !f.arrivingFrom || r.checkIn >= f.arrivingFrom)
      .filter((r) => !f.arrivingTo || r.checkIn <= f.arrivingTo)
      .filter((r) => !f.groupId || r.groupId === f.groupId)
      .map((r) => this.toRow(r))
      .filter((r) => !q || r.guest_name.toLowerCase().includes(q) || (r.guest_phone ?? "").includes(q) || (r.room_number ?? "").includes(q) || (r.group_name ?? "").toLowerCase().includes(q))
      .sort((a, b) => a.check_in.localeCompare(b.check_in) || a.guest_name.localeCompare(b.guest_name) || a.id.localeCompare(b.id))
      .slice(f.offset ?? 0, f.limit ? (f.offset ?? 0) + f.limit : undefined);
  }

  async availableRooms(typeId: string, checkIn: Day, checkOut: Day): Promise<FreeRoom[]> {
    this.needHotel();
    const occ = this.occupancy();
    return this.rooms
      .filter((r) => r.typeId === typeId && !r.outOfOrder && roomIsFree(r.id, occ, checkIn, checkOut))
      .sort((a, b) => a.number.localeCompare(b.number))
      .map((r) => ({ room_id: r.id, number: r.number, floor: r.floor }));
  }

  async createReservation(p: NewReservation): Promise<string> {
    this.needHotel();
    const type = this.types.find((t) => t.id === p.room_type_id);
    if (!type) throw new DataError("NOT_FOUND", "room type not found");
    if (!(nightsBetween(p.check_in, p.check_out) > 0)) throw new DataError("INVALID", "check-out must be after check-in");
    let guest = p.guest_id ? this.guests.find((g) => g.id === p.guest_id) : undefined;
    if (!guest) {
      const name = (p.guest?.name ?? "").trim();
      if (!name) throw new DataError("INVALID", "guest name is required");
      const phone = (p.guest?.phone ?? "").trim() || null;
      guest = phone ? this.guests.find((g) => g.phone === phone && g.name.toLowerCase() === name.toLowerCase()) : undefined;
      if (!guest) guest = this.newGuest(name, phone);
    }
    const phoneKey = p.guest?.phone?.trim() || guest.phone;
    const banned = this.guests.find((g) => g.blocked && (g.id === guest!.id || (phoneKey && g.phone === phoneKey)));
    if (banned) throw new DataError("NOT_ALLOWED", `this guest is on the do-not-book list: ${banned.blockReason || "no reason given"}`);
    if (p.room_id) this.requireFree(p.room_id, p.check_in, p.check_out, null);
    const rec = this.addRes({
      guestId: guest.id, typeId: type.id, roomId: p.room_id ?? null, status: "booked", source: p.source ?? "phone",
      checkIn: p.check_in, checkOut: p.check_out, rate: p.nightly_rate, advance: p.advance_expected ?? 0,
      adults: p.adults, notes: p.notes?.trim() || null, externalRef: p.external_ref?.trim() || null,
    });
    return rec.id;
  }

  private requireFree(roomId: string, ci: Day, co: Day, exceptRes: string | null) {
    const room = this.rooms.find((r) => r.id === roomId);
    if (!room) throw new DataError("NOT_FOUND", "room not found");
    const occ = this.res.filter((r) => r.id !== exceptRes).map((r) => ({ room_id: r.roomId, status: r.status, check_in: r.checkIn, check_out: r.checkOut }));
    if (!roomIsFree(roomId, occ, ci, co)) throw new DataError("ROOM_TAKEN", `Room ${room.number} is already booked for those nights.`);
  }

  async assignRoom(reservationId: string, roomId: string | null) {
    const r = this.res.find((x) => x.id === reservationId);
    if (!r || r.status !== "booked") throw new DataError("NOT_FOUND", "booking not found, or it is no longer open");
    if (roomId) this.requireFree(roomId, r.checkIn, r.checkOut, r.id);
    r.roomId = roomId;
  }

  // ───── W5: group bookings (same rules as 0026_group_bookings.sql) ─────
  groups: { id: string; name: string; contactGuestId: string | null; ref: string | null; billing?: "each" | "lead"; leadRes?: string | null }[] = [];

  /** Runs fn; if it throws, every booking and stay goes back to how it was (all or nothing, like the SQL). */
  private allOrNothing<T>(fn: () => Promise<T>): Promise<T> {
    const snap = JSON.stringify({ res: this.res, groups: this.groups, guests: this.guests });
    const stays = this.stays.map((s) => ({ ...s }));
    return fn().catch((e) => {
      const o = JSON.parse(snap); this.res.splice(0, this.res.length, ...o.res); this.groups = o.groups; this.guests.splice(0, this.guests.length, ...o.guests);
      this.stays.splice(0, this.stays.length, ...stays);
      throw e;
    });
  }

  async createGroupBooking(p: NewGroupBooking): Promise<string> {
    this.needHotel();
    if (!p.rooms.length) throw new DataError("INVALID", "add at least one room to the group");
    if (!p.name.trim()) throw new DataError("INVALID", "the group needs a name");
    const again = p.client_ref ? this.groups.find((g) => g.ref === p.client_ref) : undefined;
    if (again) return again.id;
    return this.allOrNothing(async () => {
      const g = { id: crypto.randomUUID(), name: p.name.trim(), contactGuestId: null as string | null, ref: p.client_ref ?? null, billing: p.billing ?? "each", leadRes: null as string | null };
      this.groups.push(g);
      for (const [i, x] of p.rooms.entries()) {
        const id = await this.createReservation({
          guest_id: g.contactGuestId ?? undefined, guest: g.contactGuestId ? undefined : p.guest, room_type_id: x.room_type_id, room_id: x.room_id ?? undefined,
          check_in: p.check_in, check_out: p.check_out, nightly_rate: x.nightly_rate, adults: x.adults ?? 1,
          advance_expected: i === 0 ? p.advance_expected ?? 0 : 0, source: p.source ?? "phone", notes: i === 0 ? p.notes : undefined,
        } as NewReservation);
        const r = this.res.find((y) => y.id === id)!; r.groupId = g.id; g.contactGuestId = r.guestId;
      }
      return g.id;
    });
  }

  async addGroupRoom(groupId: string, x: GroupRoomInput): Promise<string> {
    const g = this.groups.find((y) => y.id === groupId);
    if (!g) throw new DataError("NOT_FOUND", "group not found");
    const mine = this.res.filter((r) => r.groupId === groupId && (r.status === "booked" || r.status === "checked_in"));
    if (!mine.length) throw new DataError("INVALID", "this group has no open rooms");
    const ci = mine.map((r) => r.checkIn).sort()[0], co = mine.map((r) => r.checkOut).sort().slice(-1)[0];
    const id = await this.createReservation({ guest_id: g.contactGuestId ?? undefined, room_type_id: x.room_type_id, room_id: x.room_id ?? undefined, check_in: ci, check_out: co, nightly_rate: x.nightly_rate, adults: x.adults ?? 1 } as NewReservation);
    this.res.find((r) => r.id === id)!.groupId = groupId;
    return id;
  }

  async changeBookingDates(reservationId: string, ci: Day, co: Day) {
    const r = this.res.find((x) => x.id === reservationId);
    if (!r || r.status !== "booked") throw new DataError("NOT_FOUND", "booking not found, or the guest has already arrived");
    if (co <= ci) throw new DataError("INVALID", "check-out must be after check-in");
    if (ci < this.today()) throw new DataError("INVALID", "check-in cannot be in the past");
    if (r.roomId) this.requireFree(r.roomId, ci, co, r.id);
    r.checkIn = ci; r.checkOut = co;
  }

  async changeGroupDates(groupId: string, ids: string[], ci: Day, co: Day): Promise<number> {
    if (!this.groups.some((g) => g.id === groupId)) throw new DataError("NOT_FOUND", "group not found");
    return this.allOrNothing(async () => {
      let n = 0;
      for (const r of this.res.filter((x) => x.groupId === groupId && ids.includes(x.id))) {
        if (r.status === "booked") { await this.changeBookingDates(r.id, ci, co); n++; }
        else if (r.status === "checked_in") { const st = this.stays.find((s) => s.resId === r.id && s.open); if (st) { await this.changeCheckout(st.id, co); n++; } }
      }
      if (!n) throw new DataError("INVALID", "none of the ticked rooms can be changed");
      return n;
    });
  }

  async cancelGroupRooms(groupId: string, ids: string[], reason?: string): Promise<number> {
    let n = 0;
    for (const r of this.res.filter((x) => x.groupId === groupId && ids.includes(x.id) && x.status === "booked")) { await this.cancelReservation(r.id, reason); n++; }
    if (!n) throw new DataError("INVALID", "none of the ticked rooms are open bookings");
    return n;
  }

  async cancelReservation(reservationId: string, reason?: string) {
    const r = this.res.find((x) => x.id === reservationId);
    if (!r || r.status !== "booked") throw new DataError("NOT_FOUND", "booking not found, or it is no longer open");
    r.status = "cancelled";
    const why = reason?.trim();
    r.notes = [r.notes, "Cancelled" + (why ? ": " + why : "")].filter(Boolean).join("\n");
  }

  // ───── Stage 1.3: check-in and key cards (same rules as 0005_checkin_keys.sql) ─────

  private bumpDai(room: RoomRec): number {
    room.lastDai = ((room.lastDai ?? 0) + 1) % 256;
    return room.lastDai;
  }

  private openStay(res: ResRec, room: RoomRec, ref: string | null, dai?: number, at?: string): StayRec {
    const out = `${res.checkOut}T${this.hotel?.checkout_time ?? "12:00"}:00+05:30`;
    if (dai !== undefined) room.lastDai = dai;
    const st: StayRec = { id: this.id("stay"), resId: res.id, roomId: room.id, dai: dai ?? this.bumpDai(room),
      checkedInAt: at ?? new Date().toISOString(), expectedOutAt: out, clientRef: ref, open: true };
    this.stays.push(st);
    this.folios.push({ id: this.id("folio"), stayId: st.id, status: "open", charges: [], payments: [], invoice: null });
    return st;
  }

  async checkIn(p: CheckInInput): Promise<string> {
    this.needHotel();
    if (p.dai !== undefined && !(Number.isInteger(p.dai) && p.dai >= 0 && p.dai <= 255)) throw new DataError("INVALID", "dai must be 0 to 255");
    const res = this.res.find((r) => r.id === p.reservation_id);
    if (!res) throw new DataError("NOT_FOUND", "booking not found");
    if (p.client_ref) { const same = this.stays.find((s) => s.clientRef === p.client_ref); if (same) return same.id; }
    if (res.status !== "booked") throw new DataError("INVALID", `booking is ${res.status}, not open for check-in`);
    if (res.checkIn > this.today()) throw new DataError("INVALID", `this booking starts on ${res.checkIn}, not today`);
    const roomId = p.room_id || res.roomId;
    if (!roomId) throw new DataError("INVALID", "choose a room before check-in");
    const room = this.rooms.find((r) => r.id === roomId);
    if (!room) throw new DataError("NOT_FOUND", "room not found");
    if (room.outOfOrder) throw new DataError("INVALID", `room ${room.number} is out of order`);
    if (room.dirty && !p.allow_dirty) throw new DataError("INVALID", `room ${room.number} is not clean yet`);
    if (this.stays.some((s) => s.open && s.roomId === room.id)) throw new DataError("ROOM_TAKEN", `Room ${room.number} already has a guest in house.`);
    if (room.id !== res.roomId) this.requireFree(room.id, res.checkIn, res.checkOut, res.id);
    const st = this.openStay(res, room, p.client_ref ?? null, p.dai, p.at);
    res.status = "checked_in"; res.roomId = room.id;
    await this.applyAdvances(st.id);
    return st.id;
  }

  async getStay(stayId: string): Promise<StayInfo> {
    const st = this.stays.find((s) => s.id === stayId);
    if (!st) throw new DataError("NOT_FOUND", "stay not found");
    const room = this.rooms.find((r) => r.id === st.roomId)!;
    const res = this.res.find((r) => r.id === st.resId)!;
    const g = this.guests.find((x) => x.id === res.guestId)!;
    const cards = this.cards.filter((c) => c.stayId === st.id).map(({ stayId: _s, clientRef: _c, ...row }) => row)
      .sort((a, b) => b.issued_at.localeCompare(a.issued_at));
    return { stay_id: st.id, room_id: room.id, room_number: room.number, lock_no: room.lockNo, dai: st.dai, guest_name: g.name,
      checked_in_at: st.checkedInAt, expected_out_at: st.expectedOutAt, cards };
  }

  async rekeyStay(stayId: string, dai?: number): Promise<number> {
    const st = this.stays.find((s) => s.id === stayId && s.open);
    if (!st) throw new DataError("NOT_FOUND", "stay not found, or the guest has checked out");
    if (dai !== undefined && !(Number.isInteger(dai) && dai >= 0 && dai <= 255)) throw new DataError("INVALID", "dai must be 0 to 255");
    const room = this.rooms.find((r) => r.id === st.roomId)!;
    if (dai !== undefined) room.lastDai = dai;
    st.dai = dai ?? this.bumpDai(room);
    return st.dai;
  }

  async recordCard(p: NewCard): Promise<string> {
    const same = this.cards.find((c) => c.clientRef === p.client_ref);
    if (same) return same.id;
    const st = this.stays.find((s) => s.id === p.stay_id && s.open);
    if (!st) throw new DataError("NOT_FOUND", "stay not found, or the guest has checked out");
    if (Date.parse(st.expectedOutAt) <= Date.now()) throw new DataError("INVALID", "the check-out time for this stay has passed, so a key would not open the door");
    if (p.dai !== st.dai) throw new DataError("INVALID", `dai ${p.dai} is not the stay's current dai`);
    if (!p.card_id) throw new DataError("INVALID", "card_id is required: verify the card first");
    if (p.card_slot != null && (p.card_slot < 0 || p.card_slot > 15)) throw new DataError("INVALID", "card slot must be 0 to 15");
    const res = this.res.find((r) => r.id === st.resId)!;
    const g = this.guests.find((x) => x.id === res.guestId)!;
    const card: CardRec = { id: this.id("card"), stayId: st.id, clientRef: p.client_ref, card_id: p.card_id, card_slot: p.card_slot ?? null,
      dai: p.dai, holder: g.name, valid_from: st.checkedInAt, valid_until: st.expectedOutAt, status: "active",
      lock_enforcement: "unconfirmed", cancel_reason: null, issued_at: new Date().toISOString() };
    for (const old of this.cards) {
      if (old.stayId === st.id && old.status === "active" && old.dai !== p.dai) {
        old.status = "cancelled"; old.cancel_reason = p.reason?.trim() || "Replaced by a newer key";
      }
    }
    this.cards.push(card);
    return card.id;
  }

  async voidCard(cardRowId: string, reason: string): Promise<void> {
    const c = this.cards.find((x) => x.id === cardRowId);
    if (c && c.status === "active") { c.status = "cancelled"; c.cancel_reason = reason.trim() || "Card erased"; }
  }

  async setRoomLockNo(roomId: string, lockNo: string | null) {
    const room = this.rooms.find((r) => r.id === roomId);
    if (!room) throw new DataError("NOT_FOUND", "No such room.");
    if (lockNo !== null && !/^\d{8}$/.test(lockNo)) throw new DataError("INVALID", "The lock number is 8 digits.");
    if (lockNo !== null && this.rooms.some((r) => r.id !== roomId && r.lockNo === lockNo)) throw new DataError("INVALID", "Another room already has that lock number.");
    room.lockNo = lockNo;
  }

  // ───── Stage 1.4: bill, payments, invoice, check-out (same rules as 0006_billing_checkout.sql) ─────

  private r2 = (n: number) => Math.round(n * 100) / 100;
  private lineTax = (c: { amount: number; gst_rate: number }) => this.r2((c.amount * c.gst_rate) / 100);

  private folioOf(stayId: string): FolioRec {
    const f = this.folios.find((x) => x.stayId === stayId);
    if (!f) throw new DataError("NOT_FOUND", "bill not found");
    return f;
  }
  private folioById(id: string): FolioRec {
    const f = this.folios.find((x) => x.id === id);
    if (!f) throw new DataError("NOT_FOUND", "bill not found");
    return f;
  }
  /** Every live charge billed on this bill, from this room or another. */
  private billedHere(f: FolioRec): ChargeRec[] {
    return this.folios.flatMap((x) => x.charges.filter((c) => !c.voided && (c.billTo ?? x.id) === f.id));
  }
  private roomOfFolio(f: FolioRec): string {
    const st = this.stays.find((s) => s.id === f.stayId)!;
    return this.rooms.find((r) => r.id === st.roomId)!.number;
  }
  private totals(f: FolioRec) {
    const live = this.billedHere(f);
    const taxable = this.r2(live.reduce((a, c) => a + c.amount, 0));
    const tax = this.r2(live.reduce((a, c) => a + this.lineTax(c), 0));
    const paid = this.r2(f.payments.reduce((a, p) => a + (p.kind === "payment" ? p.amount : -p.amount), 0));
    return { taxable, tax, total: this.r2(taxable + tax), paid, balance: this.r2(taxable + tax - paid) };
  }
  private expectedOut(res: ResRec, out: Day = res.checkOut) { return `${out}T${this.hotel?.checkout_time ?? "12:00"}:00+05:30`; }

  private postRoom(st: StayRec, f: FolioRec) {
    if (f.charges.some((c) => c.category === "room" && !c.voided)) return;
    const res = this.res.find((r) => r.id === st.resId)!;
    const room = this.rooms.find((r) => r.id === st.roomId)!;
    const n = Math.max(1, nightsBetween(res.checkIn, res.checkOut));
    f.charges.push({ id: this.id("chg"), category: "room", description: `Room ${room.number} tariff × ${n} night${n > 1 ? "s" : ""}`,
      amount: res.rate * n, gst_rate: res.rate <= this.tax.thr ? this.tax.low : this.tax.high, tax: 0, charge_date: this.today(),
      voided: false, void_reason: null, clientRef: null,
      billTo: f.payTo && this.folios.find((x) => x.id === f.payTo)?.status === "open" ? f.payTo : null });
  }

  private lastExport: string | null = null;
  async noteExport() { this.lastExport = new Date().toISOString(); }
  async exportStatus() { return this.lastExport; }
  /** Same sets and columns as the database function hotel_export_rows (migration 0067). */
  async exportRows(set: ExportSet, offset: number, limit: number): Promise<ExportPage> {
    this.needHotel();
    const lim = Math.min(Math.max(limit || 5000, 1), 5000), off = Math.max(offset || 0, 0);
    const guestOf = (resId: string) => this.guests.find((g) => g.id === this.res.find((r) => r.id === resId)?.guestId);
    const folioCtx = (f: FolioRec) => { const st = this.stays.find((x) => x.id === f.stayId); const room = st ? this.rooms.find((r) => r.id === st.roomId)?.number ?? null : null; return { room, guest: st ? guestOf(st.resId)?.name ?? null : null }; };
    const day = (iso: string) => iso.slice(0, 10);
    let columns: string[]; let all: Array<Array<string | number | null>>;
    if (set === "guests") {
      columns = ["Name", "Phone", "Nationality", "ID on file", "Notes", "Do not book", "Added on"];
      all = this.guests.map((g) => [g.name, g.phone, g.nationality ?? null, g.idType && g.idNumber ? "Yes" : "No", g.notes ?? null, g.blocked ? "Yes" : "", this.today()]);
    } else if (set === "bookings") {
      columns = ["Check-in", "Check-out", "Nights", "Guest", "Phone", "Room type", "Room", "Status", "Source", "Rate per night", "Advance expected", "Adults", "Notes", "Booked on"];
      all = [...this.res].sort((a, b) => a.checkIn.localeCompare(b.checkIn) || a.seq - b.seq).map((r) => { const x = this.toRow(r); return [x.check_in, x.check_out, x.nights, x.guest_name, x.guest_phone, x.type_name, x.room_number, x.status, x.source, x.nightly_rate, x.advance_expected, x.adults, x.notes, this.today()]; });
    } else if (set === "charges") {
      columns = ["Date", "Room", "Guest", "Category", "Description", "Amount before tax", "GST %", "GST amount", "Voided", "Void reason"];
      all = this.folios.flatMap((f) => { const c = folioCtx(f); return f.charges.map((ch) => [ch.charge_date, c.room, c.guest, ch.category, ch.description, ch.amount, ch.gst_rate, this.r2(ch.amount * ch.gst_rate / 100), ch.voided ? "Yes" : "", ch.void_reason]); })
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    } else if (set === "payments") {
      columns = ["Date", "Time", "Room", "Guest", "Type", "Mode", "Amount", "Reference"];
      all = this.folios.flatMap((f) => { const c = folioCtx(f); return f.payments.map((p) => [day(p.received_at), p.received_at.slice(11, 16), c.room, c.guest, p.kind === "refund" ? "Refund" : "Payment", p.mode, p.kind === "refund" ? -p.amount : p.amount, p.reference]); })
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])) || String(a[1]).localeCompare(String(b[1])));
    } else if (set === "invoices") {
      columns = ["Invoice no", "Date", "Customer", "Customer GSTIN", "Taxable value", "CGST", "SGST", "IGST", "Total"];
      all = this.folios.filter((f) => f.invoice).map((f) => f.invoice!).sort((a, b) => a.issued_at.localeCompare(b.issued_at))
        .map((i) => [i.invoice_no, day(i.issued_at), i.customer_name, i.customer_gstin, i.taxable, i.cgst, i.sgst, 0, i.total]);
    } else if (set === "rooms") {
      columns = ["Room", "Floor", "Type", "Listed rate", "Out of order"];
      all = [...this.rooms].sort((a, b) => a.number.localeCompare(b.number)).map((r) => { const t = this.types.find((x) => x.id === r.typeId)!; return [r.number, r.floor, t.name, t.base_rate, r.outOfOrder ? "Yes" : ""]; });
    } else throw new DataError("INVALID", "unknown data set: " + set);
    const rows = all.slice(off, off + lim);
    return { columns, rows, done: rows.length < lim };
  }

  async stayBalances(stayIds: string[]): Promise<[string, number][]> {
    const out: [string, number][] = [];
    for (const id of stayIds) if (this.stays.some((s) => s.id === id)) out.push([id, (await this.getFolio(id)).balance]);
    return out;
  }

  async getFolio(stayId: string): Promise<FolioInfo> {
    const st = this.stays.find((s) => s.id === stayId);
    if (!st) throw new DataError("NOT_FOUND", "stay not found");
    const f = this.folioOf(stayId);
    if (st.open && f.status === "open") this.postRoom(st, f);
    const res = this.res.find((r) => r.id === st.resId)!;
    const room = this.rooms.find((r) => r.id === st.roomId)!;
    const g = this.guests.find((x) => x.id === res.guestId)!;
    const t = this.totals(f);
    return {
      folio_id: f.id, stay_id: st.id, status: f.status, stay_status: st.open ? "in_house" : "checked_out", room_number: room.number,
      guest_name: g.name, check_in: res.checkIn, check_out: res.checkOut, expected_out_at: st.expectedOutAt,
      charges: [
        ...f.charges.map(({ clientRef: _c, billTo, ...c }) => {
          const dest = billTo && billTo !== f.id ? this.folios.find((x) => x.id === billTo) : undefined;
          return { ...c, tax: this.lineTax(c), billed_to_room: dest ? this.roomOfFolio(dest) : null, billed_to_stay: dest ? dest.stayId : null };
        }),
        ...this.folios.filter((x) => x.id !== f.id).flatMap((x) => x.charges.filter((c) => c.billTo === f.id)
          .map(({ clientRef: _c, billTo: _b, ...c }) => ({ ...c, tax: this.lineTax(c), from_room: this.roomOfFolio(x) }))),
      ],
      payments: f.payments.map(({ clientRef: _c, ...p }) => p),
      ...t, invoice: f.invoice,
      pay_to: f.payTo ? (() => { const d = this.folios.find((x) => x.id === f.payTo)!; return { stay_id: d.stayId, room: this.roomOfFolio(d) }; })() : null,
    };
  }

  async addCharge(p: NewCharge): Promise<string> {
    const f = this.folioById(p.folio_id);
    if (p.client_ref) { const same = f.charges.find((c) => c.clientRef === p.client_ref); if (same) return same.id; }
    if (f.status !== "open") throw new DataError("INVALID", "bill is already invoiced");
    if ((p.category as string) !== "room") this.assertOpen(p.at ? istDay(p.at) : this.today());
    if ((p.category as string) === "room") throw new DataError("INVALID", "the room tariff is posted by the system, not added by hand");
    if (!p.description?.trim()) throw new DataError("INVALID", "description is required");
    if (!(p.amount > 0)) throw new DataError("INVALID", "amount must be more than zero");
    const c: ChargeRec = { id: this.id("chg"), category: p.category ?? "other", description: p.description.trim(), amount: p.amount,
      gst_rate: p.gst_rate ?? this.tax.other, tax: 0, charge_date: p.at ? istDay(p.at) : this.today(), voided: false, void_reason: null, clientRef: p.client_ref ?? null };
    if (f.payTo && this.folios.find((x) => x.id === f.payTo)?.status === "open") c.billTo = f.payTo;
    f.charges.push(c);
    return c.id;
  }

  async moveCharge(chargeId: string, toStayId: string | null) {
    const own = this.folios.find((x) => x.charges.some((c) => c.id === chargeId));
    const c = own?.charges.find((x) => x.id === chargeId);
    if (!own || !c) throw new DataError("NOT_FOUND", "charge not found");
    if (c.voided) throw new DataError("INVALID", "charge is already voided");
    const cur = this.folioById(c.billTo ?? own.id);
    if (cur.status !== "open") throw new DataError("INVALID", "bill is already invoiced");
    if (toStayId === null) { c.billTo = null; return; }
    const dest = this.folioOf(toStayId);
    if (dest.status !== "open") throw new DataError("INVALID", "the other bill is already invoiced");
    c.billTo = dest.id === own.id ? null : dest.id;
  }

  async setPayTo(stayId: string, toStayId: string | null) {
    const f = this.folioOf(stayId);
    if (f.status !== "open") throw new DataError("INVALID", "bill is already invoiced");
    if (toStayId === null) {
      const was = f.payTo ? this.folios.find((x) => x.id === f.payTo) : undefined;
      if (was && was.status === "open") for (const c of f.charges) if (!c.voided && c.billTo === was.id) c.billTo = null;
      f.payTo = null;
      return;
    }
    const dest = this.folioOf(toStayId);
    if (dest.id === f.id) throw new DataError("INVALID", "a bill cannot be sent to itself");
    if (dest.status !== "open") throw new DataError("INVALID", "the other bill is already invoiced");
    if (dest.payTo) throw new DataError("INVALID", "that room sends its own bill elsewhere; choose the main bill");
    if (this.folios.some((x) => x.payTo === f.id)) throw new DataError("INVALID", "other rooms send their bills here, so this one cannot be sent away");
    const mine = this.stays.find((x) => x.id === stayId)!;
    if (mine.open) this.postRoom(mine, f);   // the room tariff must exist before it can move
    f.payTo = dest.id;
    for (const c of f.charges) {
      if (c.voided) continue;
      const cur = c.billTo ? this.folios.find((x) => x.id === c.billTo) : undefined;
      if (!cur || cur.status === "open") c.billTo = dest.id;
    }
  }

  async closeMovedBill(stayId: string) {
    const f = this.folioOf(stayId);
    if (f.status !== "open") throw new DataError("INVALID", "bill is already invoiced");
    const t = this.totals(f);
    if (t.total !== 0) throw new DataError("INVALID", "this bill still has charges of its own; invoice it instead");
    if (!f.charges.some((c) => !c.voided && c.billTo && c.billTo !== f.id)) throw new DataError("INVALID", "nothing was sent to another bill");
    if (t.paid !== 0) throw new DataError("INVALID", "this bill has payments on it; refund them or take payment on the main bill");
    f.status = "closed";
  }

  async voidCharge(chargeId: string, reason: string) {
    const f = this.folios.find((x) => x.charges.some((c) => c.id === chargeId));
    const c = f?.charges.find((x) => x.id === chargeId);
    if (!f || !c) throw new DataError("NOT_FOUND", "charge not found");
    if (f.status !== "open") throw new DataError("INVALID", "bill is already invoiced");
    if (c.voided) throw new DataError("INVALID", "charge is already voided");
    if (!reason?.trim()) throw new DataError("INVALID", "a reason is required to void a charge");
    c.voided = true; c.void_reason = reason.trim();
  }

  async recordPayment(p: NewPayment): Promise<string> {
    const f = this.folioById(p.folio_id);
    if (p.client_ref) { const same = f.payments.find((x) => x.clientRef === p.client_ref); if (same) return same.id; }
    if (!(p.amount > 0)) throw new DataError("INVALID", "amount must be more than zero");
    if (!["cash", "upi", "card", "other"].includes(p.mode)) throw new DataError("INVALID", "check constraint: unknown payment mode");
    const kind = p.kind ?? "payment";
    this.assertOpen(p.at ? istDay(p.at) : this.today());
    const t = this.totals(f);
    if (kind === "payment") {
      if (f.status !== "open") throw new DataError("INVALID", "bill is already invoiced");
    } else {
      const credited = this.creditNotes.filter((c) => c.folioId === f.id).reduce((a, c) => a + c.total, 0);
      const bill = Math.max(this.r2(t.total - credited), 0);
      if (p.amount > this.r2(t.paid - (f.status === "closed" ? bill : 0))) throw new DataError("INVALID", `refund is more than the bill allows (paid ${t.paid}, bill ${bill})`);
    }
    const rec: PayRec = { id: this.id("pay"), kind, mode: p.mode, amount: p.amount, reference: p.reference?.trim() || null,
      received_at: p.at ?? new Date().toISOString(), clientRef: p.client_ref ?? null };
    f.payments.push(rec);
    return rec.id;
  }

  async listInvoices(limit = 100): Promise<InvoiceListRow[]> {
    this.needHotel();
    const rows: InvoiceListRow[] = [];
    for (const f of this.folios) {
      if (!f.invoice || f.invoice.provisional) continue;
      const d = this.describe("stay", f.stayId);
      rows.push({ stay_id: f.stayId, folio_id: f.id, invoice_no: f.invoice.invoice_no, issued_at: f.invoice.issued_at, customer_name: f.invoice.customer_name, room: d.room ?? "",
        total: f.invoice.total, credited: this.r2(this.creditNotes.filter((c) => c.folioId === f.id).reduce((a, c) => a + c.total, 0)) });
    }
    return rows.sort((a, b) => b.issued_at.localeCompare(a.issued_at)).slice(0, limit);
  }

  async listCreditNotes(folioId: string): Promise<CreditNote[]> {
    this.folioById(folioId);
    return JSON.parse(JSON.stringify(this.creditNotes.filter((c) => c.folioId === folioId).map(({ folioId: _f, ...n }) => n)));
  }

  async issueCreditNote(input: NewCreditNote): Promise<string> {
    const f = this.folioById(input.folio_id);
    const inv = f.invoice;
    if (!inv) throw new DataError("INVALID", "there is no invoice for this bill");
    if (inv.provisional) throw new DataError("INVALID", "this is a provisional bill: a credit note needs the GST invoice");
    const reason = (input.reason ?? "").trim();
    if (!reason) throw new DataError("INVALID", "a reason is required for a credit note");
    this.assertOpen(this.today());
    const creditAll = !input.items || input.items.length === 0;
    const items = creditAll ? inv.lines.map((_, i) => ({ line: i, amount: undefined as number | undefined })) : input.items!;
    const prior = this.creditNotes.filter((c) => c.folioId === f.id);
    const seen = new Set<number>();
    const lines: CreditNote["lines"] = [];
    for (const it of items) {
      if (!Number.isInteger(it.line) || it.line < 0 || it.line >= inv.lines.length) throw new DataError("INVALID", "there is no such line on the invoice");
      if (seen.has(it.line)) throw new DataError("INVALID", "the same invoice line is listed twice");
      seen.add(it.line);
      const ln = inv.lines[it.line];
      const already = prior.flatMap((c) => c.lines).filter((l) => l.line === it.line).reduce((a, l) => a + l.amount, 0);
      const remaining = this.r2(ln.amount - already);
      let amt: number;
      if (it.amount === undefined || it.amount === null) {
        amt = remaining;
        if (amt <= 0) { if (creditAll) continue; throw new DataError("INVALID", "nothing is left to credit on that line"); }
      } else {
        amt = Number(it.amount);
        if (!(amt > 0)) throw new DataError("INVALID", "the amount to credit must be more than zero");
      }
      if (amt > remaining) throw new DataError("INVALID", `cannot credit more than what is left on the line (${remaining.toFixed(2)} left)`);
      lines.push({ line: it.line, description: ln.description, amount: amt, gst_rate: ln.gst_rate, tax: this.r2((amt * ln.gst_rate) / 100) });
    }
    if (lines.length === 0) throw new DataError("INVALID", "nothing left to credit on this invoice");
    const taxable = this.r2(lines.reduce((a, l) => a + l.amount, 0)), tax = this.r2(lines.reduce((a, l) => a + l.tax, 0));
    const cg = this.r2(tax / 2);
    const d = this.today(), y = Number(d.slice(0, 4)), m = Number(d.slice(5, 7));
    const fy = m >= 4 ? `${y}-${String((y + 1) % 100).padStart(2, "0")}` : `${y - 1}-${String(y % 100).padStart(2, "0")}`;
    const key = "CN|" + fy;
    const num = (this.invoiceCounters.get(key) ?? 0) + 1;
    this.invoiceCounters.set(key, num);
    const note_no = `${this.prefix}/${fy}/CN${String(num).padStart(4, "0")}`;
    this.creditNotes.push({ id: this.id("cn"), folioId: f.id, note_no, invoice_no: inv.invoice_no, issued_at: new Date().toISOString(), reason, lines,
      taxable, cgst: cg, sgst: this.r2(tax - cg), total: this.r2(taxable + tax) });
    return note_no;
  }

  async issueInvoice(folioId: string, opts: { series?: string; customerGstin?: string; customerName?: string } = {}): Promise<string> {
    const f = this.folioById(folioId);
    const series = opts.series ?? "A";
    if (!/^[A-Z0-9]{1,4}$/.test(series)) throw new DataError("INVALID", "series must be 1 to 4 capital letters or digits");
    if (f.status === "closed") throw new DataError("INVALID", "bill is already invoiced");
    const live = this.billedHere(f).map((c) => {
      const owner = this.folios.find((x) => x.charges.includes(c))!;
      return owner.id === f.id ? c : { ...c, description: `Room ${this.roomOfFolio(owner)}: ${c.description}` };
    });
    const t = this.totals(f);
    if (t.taxable === 0) throw new DataError("INVALID", "nothing to invoice");
    if (t.paid < t.total) throw new DataError("INVALID", `balance due: ${this.r2(t.total - t.paid)}`);
    this.assertOpen(this.today());
    const st = this.stays.find((s) => s.id === f.stayId)!;
    const g = this.guests.find((x) => x.id === this.res.find((r) => r.id === st.resId)!.guestId)!;
    const cg = this.r2(t.tax / 2);
    if (this.prov) {
      f.invoice = {
        invoice_no: "PROV-" + String(++this.provCounter).padStart(4, "0"), issued_at: new Date().toISOString(), provisional: true,
        customer_name: opts.customerName?.trim() || g.name, customer_gstin: opts.customerGstin?.trim() || null,
        lines: live.map((c) => ({ description: c.description, category: c.category, amount: c.amount, gst_rate: c.gst_rate, tax: this.lineTax(c) })),
        taxable: t.taxable, cgst: cg, sgst: this.r2(t.tax - cg), total: t.total,
      };
      f.status = "closed";
      return f.invoice.invoice_no;
    }
    const d = this.today(), y = Number(d.slice(0, 4)), m = Number(d.slice(5, 7));
    const fy = m >= 4 ? `${y}-${String((y + 1) % 100).padStart(2, "0")}` : `${y - 1}-${String(y % 100).padStart(2, "0")}`;
    const key = series + "|" + fy;
    const num = (this.invoiceCounters.get(key) ?? 0) + 1;
    this.invoiceCounters.set(key, num);
    f.invoice = {
      invoice_no: `${this.prefix}/${fy}/${series}${String(num).padStart(4, "0")}`, issued_at: new Date().toISOString(),
      customer_name: opts.customerName?.trim() || g.name, customer_gstin: opts.customerGstin?.trim() || null,
      lines: live.map((c) => ({ description: c.description, category: c.category, amount: c.amount, gst_rate: c.gst_rate, tax: this.lineTax(c) })),
      taxable: t.taxable, cgst: cg, sgst: this.r2(t.tax - cg), total: t.total,
    };
    f.status = "closed";
    return f.invoice.invoice_no;
  }

  async checkOut(stayId: string) {
    const st = this.stays.find((s) => s.id === stayId && s.open);
    if (!st) throw new DataError("NOT_FOUND", "stay not found, or the guest has already checked out");
    if (this.folioOf(stayId).status !== "closed") throw new DataError("INVALID", "settle and invoice the bill before check-out");
    st.open = false;
    const res = this.res.find((r) => r.id === st.resId)!;
    res.status = "checked_out";
    this.rooms.find((r) => r.id === st.roomId)!.dirty = true;
    this.hk.push({ id: this.id("hk"), roomId: st.roomId, status: "todo", note: "Guest checked out", createdAt: new Date().toISOString(), doneAt: null });
    for (const c of this.cards) if (c.stayId === st.id && c.status === "active") c.status = "expired";
    const g = this.guests.find((x) => x.id === res.guestId)!;
    if (g.idNumber) {
      const keep = addDays(this.today(), this.idRetentionDays);
      g.retainUntil = g.retainUntil && g.retainUntil > keep ? g.retainUntil : keep;
    }
  }

  async changeCheckout(stayId: string, newOut: Day) {
    const st = this.stays.find((s) => s.id === stayId && s.open);
    if (!st) throw new DataError("NOT_FOUND", "stay not found, or the guest has checked out");
    const res = this.res.find((r) => r.id === st.resId)!;
    const f = this.folioOf(stayId);
    if (f.status === "closed") throw new DataError("INVALID", "bill is already invoiced");
    if (newOut <= res.checkIn) throw new DataError("INVALID", "check-out must be after check-in");
    if (newOut < this.today()) throw new DataError("INVALID", "check-out cannot be in the past");
    this.requireFree(st.roomId, res.checkIn, newOut, res.id);
    res.checkOut = newOut;
    st.expectedOutAt = this.expectedOut(res, newOut);
    const had = f.charges.filter((c) => c.category === "room" && !c.voided);
    if (had.length) { for (const c of had) { c.voided = true; c.void_reason = "Stay dates changed"; } this.postRoom(st, f); }
  }

  private assertOpen(day: Day) {
    if (this.closes.some((c) => c.business_date === day))
      throw new DataError("INVALID", `day ${day} is already closed: no more payments, invoices or charges can be recorded for it`);
  }

  // ───── Stage 1.5 ─────
  async listHousekeeping(): Promise<HkTask[]> {
    this.needHotel();
    const cutoff = Date.now() - 24 * 3600 * 1000;
    return this.hk
      .filter((t) => t.status !== "done" || (t.doneAt && Date.parse(t.doneAt) >= cutoff))
      .map((t) => {
        const room = this.rooms.find((r) => r.id === t.roomId)!;
        const type = this.types.find((x) => x.id === room.typeId)!;
        const nm = (id?: string | null) => (id ? this.staff.find((s) => s.id === id)?.name ?? null : null);
        return { id: t.id, room_id: room.id, room_number: room.number, floor: room.floor, type_name: type.name, status: t.status, note: t.note, created_at: t.createdAt, done_at: t.doneAt,
          assigned_to: t.assignedTo ?? null, assigned_name: nm(t.assignedTo), done_by_name: nm(t.doneBy) };
      })
      .sort((a, b) => a.room_number.localeCompare(b.room_number));
  }

  async hkStart(taskId: string) {
    const t = this.hk.find((x) => x.id === taskId);
    if (!t) throw new DataError("NOT_FOUND", "task not found");
    if (t.status === "todo") t.status = "in_progress";
  }

  async listHousekeepers(): Promise<HkStaff[]> {
    this.needHotel();
    return JSON.parse(JSON.stringify(this.staff.filter((s) => s.role === "housekeeping" && s.active !== false)));
  }

  // Staff, hotel details and guest list (Level 1). The demo signs in as the owner.
  async getMyRole(): Promise<StaffRole | null> { return this.hotel ? "owner" : null; }

  async updateHotel(patch: HotelPatch) {
    this.needHotel();
    const r = checkHotelPatch(patch);
    this.hotel = { ...this.hotel!, name: r.name, city: r.city, address: r.address, phone: r.phone, gstin: r.gstin, checkin_time: r.checkin_time, checkout_time: r.checkout_time, ...(r.overdue_grace_min !== undefined ? { overdue_grace_min: r.overdue_grace_min } : {}) };
  }

  // ── owner protection (demo: one person, so nothing needs approval) ──
  private handovers: CashHandover[] = [];
  async setPricing(p: Pricing) { this.needHotel(); this.hotel = { ...this.hotel!, pricing: p }; }
  async setApprovalsRequired(on: boolean) { this.needHotel(); this.hotel = { ...this.hotel!, approvals_required: on }; }
  async listApprovals(): Promise<ApprovalRow[]> { return []; }
  async decideApproval(): Promise<"approved" | "rejected" | "failed"> { throw new DataError("NOT_FOUND", "request not found"); }
  private cashSince(): string { return this.handovers.length ? this.handovers[0].at : "1970-01-01T00:00:00.000Z"; }
  private cashTaken(since: string): number {
    return this.r2(this.folios.flatMap((f) => f.payments).filter((p) => p.mode === "cash" && p.received_at > since)
      .reduce((a, p) => a + (p.kind === "payment" ? p.amount : -p.amount), 0));
  }
  async cashExpected(): Promise<CashExpected> { const s = this.cashSince(); return { since: this.handovers.length ? s : null, expected: this.cashTaken(s) }; }
  async recordCashHandover(counted: number, note?: string): Promise<CashHandover> {
    if (!(counted >= 0)) throw new DataError("INVALID", "counted cash must be zero or more");
    const since = this.cashSince(); const expected = this.cashTaken(since);
    const h: CashHandover = { id: this.id("handover"), at: new Date().toISOString(), since, expected, counted, difference: this.r2(counted - expected), note: note?.trim() || null, name: "You" };
    this.handovers.unshift(h); return h;
  }
  async listCashHandovers(): Promise<CashHandover[]> { return [...this.handovers]; }
  async getOwnerToday(day?: Day): Promise<OwnerToday> {
    const d = day ?? this.today(); const sums = { cash: 0, upi: 0, card: 0, other: 0, refunds: 0 };
    for (const p of this.folios.flatMap((f) => f.payments)) {
      if (istDay(p.received_at) !== d || p.mode === "advance") continue;
      const v = p.kind === "payment" ? p.amount : -p.amount; sums[p.mode as "cash" | "upi" | "card" | "other"] += v;
      if (p.kind === "refund") sums.refunds += p.amount;
    }
    for (const a of this.advs) {
      if ((a.kind !== "advance" && a.kind !== "refund") || istDay(a.received_at) !== d) continue;
      sums[a.mode as "cash" | "upi" | "card" | "other"] += a.kind === "advance" ? a.amount : -a.amount;
      if (a.kind === "refund") sums.refunds += a.amount;
    }
    const flags: OwnerFlag[] = [];
    for (const f of this.folios) {
      for (const c of f.charges) if (c.voided) flags.push({ kind: "void", at: (c as any).created_at ?? new Date().toISOString(), amount: c.amount, text: `Charge voided: ${c.description} (${c.void_reason ?? "no reason"})`, who: null });
      for (const p of f.payments) if (p.kind === "refund") flags.push({ kind: "refund", at: p.received_at, amount: p.amount, text: `Refund given by ${p.mode}`, who: null });
    }
    for (const h of this.handovers) if (h.difference !== 0) flags.push({ kind: "cash_difference", at: h.at, amount: h.difference, text: `Cash handover ${h.difference < 0 ? "short" : "over"} (expected ${h.expected}, counted ${h.counted})`, who: "You" });
    flags.sort((a, b) => b.at.localeCompare(a.at));
    return { day: d, money: sums, pending_approvals: 0, flags };
  }
  async setManagersSetLocks(allow: boolean) { this.needHotel(); this.hotel = { ...this.hotel!, managers_set_locks: allow }; }

  async removeStaff(userId: string) {
    this.needHotel();
    const i = this.staff.findIndex((x) => x.id === userId);
    if (i < 0) throw new DataError("NOT_FOUND", "person not found");
    if (this.staff[i].role === "owner" && !this.staff.some((x, j) => j !== i && x.role === "owner" && x.active !== false)) throw new DataError("INVALID", "The hotel must keep at least one active owner.");
    if (i === 0) throw new DataError("INVALID", "You cannot remove yourself.");
    this.staff.splice(i, 1);
    for (const t of this.hk) if (t.assignedTo === userId && t.status !== "done") t.assignedTo = null;
  }

  async listStaff(): Promise<StaffMember[]> {
    this.needHotel();
    return this.staff.map((s) => ({ user_id: s.id, name: s.name, email: s.email ?? null, role: s.role as StaffRole, active: s.active !== false }))
      .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));
  }

  async addStaff(input: NewStaff) {
    this.needHotel();
    const email = input.email.trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(email)) throw new DataError("INVALID", "Enter a proper email address.");
    if (input.password.length < 8) throw new DataError("INVALID", "The password must be at least 8 characters.");
    if (!input.name.trim()) throw new DataError("INVALID", "Enter the person's name.");
    if (this.staff.some((s) => s.email === email)) throw new DataError("INVALID", "That login already belongs to this hotel.");
    this.staff.push({ id: this.id("staff"), name: input.name.trim(), role: input.role, email, active: true });
  }

  async updateStaff(userId: string, patch: { name: string; role: StaffRole; active: boolean }) {
    this.needHotel();
    const s = this.staff.find((x) => x.id === userId);
    if (!s) throw new DataError("NOT_FOUND", "person not found");
    if (!patch.name.trim()) throw new DataError("INVALID", "Enter the person's name.");
    const next = this.staff.map((x) => (x.id === userId ? { ...x, role: patch.role, active: patch.active } : x));
    if (!next.some((x) => x.role === "owner" && x.active !== false)) throw new DataError("INVALID", "The hotel must keep at least one active owner.");
    s.name = patch.name.trim(); s.role = patch.role; s.active = patch.active;
  }

  // ───── advances and group billing (demo) ─────
  private advs: Array<AdvanceRow & { resId: string | null; groupId: string | null; clientRef: string | null }> = [];
  private advKey(t: AdvanceTarget) { return "reservation_id" in t ? { resId: t.reservation_id, groupId: null } : { resId: null, groupId: t.group_id }; }
  private heldOf(resId: string | null, groupId: string | null) {
    return this.r2(this.advs.filter((a) => a.resId === resId && a.groupId === groupId).reduce((n, a) => n + (a.kind === "advance" ? a.amount : -a.amount), 0));
  }
  async getGroup(groupId: string): Promise<GroupInfo> {
    const g = this.groups.find((x) => x.id === groupId); if (!g) throw new DataError("NOT_FOUND", "group not found");
    return { id: g.id, name: g.name, billing: g.billing ?? "each", lead_reservation_id: g.leadRes ?? null };
  }
  async setGroupBilling(groupId: string, billing: GroupBilling, leadReservationId?: string | null) {
    const g = this.groups.find((x) => x.id === groupId); if (!g) throw new DataError("NOT_FOUND", "group not found");
    if (leadReservationId && !this.res.some((r) => r.id === leadReservationId && r.groupId === groupId)) throw new DataError("INVALID", "that booking is not in this group");
    g.billing = billing; g.leadRes = billing === "lead" ? leadReservationId ?? null : null;
    if (billing === "lead" && g.leadRes) {
      const lead = this.stays.find((s) => s.resId === g.leadRes && s.open);
      if (lead) for (const s of this.stays) if (s.open && s.id !== lead.id && this.res.find((r) => r.id === s.resId)?.groupId === groupId) await this.setPayTo(s.id, lead.id);
    }
  }
  async takeAdvance(target: AdvanceTarget, pay: { mode: PaymentMode; amount: number; reference?: string; client_ref?: string }): Promise<string> {
    this.needHotel();
    const k = this.advKey(target);
    if (k.resId) { const r = this.res.find((x) => x.id === k.resId); if (!r) throw new DataError("NOT_FOUND", "booking not found"); if (r.status !== "booked") throw new DataError("INVALID", `advances are taken before check-in; this booking is ${r.status}`); }
    else if (!this.res.some((r) => r.groupId === k.groupId && r.status === "booked")) throw new DataError("INVALID", "no open rooms in this group");
    if (pay.client_ref) { const same = this.advs.find((a) => a.clientRef === pay.client_ref); if (same) return same.receipt_no!; }
    if (!(pay.amount > 0)) throw new DataError("INVALID", "amount must be more than zero");
    const d = this.today(), y = Number(d.slice(0, 4)), m = Number(d.slice(5, 7));
    const fy = m >= 4 ? `${y}-${String((y + 1) % 100).padStart(2, "0")}` : `${y - 1}-${String(y % 100).padStart(2, "0")}`;
    const key = "ADV|" + fy; const n = (this.invoiceCounters.get(key) ?? 0) + 1; this.invoiceCounters.set(key, n);
    const rno = `${this.prefix}/${fy}/ADV${String(n).padStart(4, "0")}`;
    this.advs.push({ id: this.id("adv"), kind: "advance", mode: pay.mode, amount: pay.amount, reference: pay.reference?.trim() || null, receipt_no: rno, note: null, received_at: new Date().toISOString(), ...k, clientRef: pay.client_ref ?? null });
    return rno;
  }
  async getAdvances(target: AdvanceTarget): Promise<AdvanceInfo> {
    const k = this.advKey(target);
    const rows = this.advs.filter((a) => a.resId === k.resId && a.groupId === k.groupId).map(({ resId: _a, groupId: _b, clientRef: _c, ...r }) => r);
    return { held: this.heldOf(k.resId, k.groupId), rows: JSON.parse(JSON.stringify(rows)) };
  }
  async heldAdvances(): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const a of this.advs) { const key = a.resId ? "r:" + a.resId : "g:" + a.groupId; if (!(key in out)) { const h = this.heldOf(a.resId, a.groupId); if (h > 0) out[key] = h; } }
    return out;
  }
  async settleAdvance(target: AdvanceTarget, amount: number, how: { keep: true; note?: string } | { keep: false; mode: PaymentMode; reference?: string }) {
    const k = this.advKey(target);
    if (!(amount > 0)) throw new DataError("INVALID", "amount must be more than zero");
    const held = this.heldOf(k.resId, k.groupId);
    if (amount > held) throw new DataError("INVALID", `only ${held} is held`);
    this.advs.push({ id: this.id("adv"), kind: how.keep ? "kept" : "refund", mode: how.keep ? null : how.mode, amount, reference: how.keep ? null : how.reference ?? null, receipt_no: null,
      note: how.keep ? how.note ?? null : null, received_at: new Date().toISOString(), ...k, clientRef: null });
  }
  private moveAdv(resId: string | null, groupId: string | null, amount: number, f: FolioRec): number {
    if (!(amount > 0)) return 0;
    const refs = this.advs.filter((a) => a.kind === "advance" && a.resId === resId && a.groupId === groupId).map((a) => a.receipt_no).join(", ");
    f.payments.push({ id: this.id("pay"), kind: "payment", mode: "advance", amount, reference: "Advance " + refs, received_at: new Date().toISOString(), clientRef: null });
    this.advs.push({ id: this.id("adv"), kind: "applied", mode: null, amount, reference: null, receipt_no: null, note: null, received_at: new Date().toISOString(), resId, groupId, clientRef: null });
    return amount;
  }
  async applyAdvances(stayId: string): Promise<number> {
    const st = this.stays.find((s) => s.id === stayId); if (!st || !st.open) return 0;
    const res = this.res.find((r) => r.id === st.resId)!;
    const g = res.groupId ? this.groups.find((x) => x.id === res.groupId) : undefined;
    let f = this.folioOf(st.id);
    if (g && g.billing === "lead") {
      if (g.leadRes && g.leadRes !== res.id && !this.stays.some((s) => s.resId === g.leadRes && s.open)) g.leadRes = null;
      if (!g.leadRes) g.leadRes = res.id;
      if (g.leadRes !== res.id && !f.payTo) { const lead = this.stays.find((s) => s.resId === g.leadRes && s.open)!; await this.setPayTo(st.id, lead.id); }
    }
    this.postRoom(st, f);
    const target = f.payTo ? this.folioById(f.payTo) : f;
    if (target.status !== "open") return 0;
    let moved = this.moveAdv(res.id, null, this.heldOf(res.id, null), target);
    if (g && g.billing === "lead" && g.leadRes === res.id) moved += this.moveAdv(null, g.id, this.heldOf(null, g.id), target);
    return moved;
  }
  async applyGroupAdvance(groupId: string, stayId: string, amount: number) {
    const st = this.stays.find((s) => s.id === stayId && s.open);
    if (!st || this.res.find((r) => r.id === st.resId)?.groupId !== groupId) throw new DataError("INVALID", "that room is not checked in from this group");
    const f0 = this.folioOf(st.id); this.postRoom(st, f0);
    const f = f0.payTo ? this.folioById(f0.payTo) : f0;
    if (f.status !== "open") throw new DataError("INVALID", "that bill is already invoiced");
    const held = this.heldOf(null, groupId);
    if (!(amount > 0) || amount > held) throw new DataError("INVALID", `only ${held} is held`);
    this.moveAdv(null, groupId, amount, f);
  }
  async listGroups(): Promise<GroupBrief[]> {
    this.bqSeed();
    const taken = new Set(this.bqEvents.map((e) => e.group_id).filter(Boolean));
    return this.groups.filter((g) => !taken.has(g.id)).map((g) => {
      const rs = this.res.filter((r) => r.groupId === g.id && r.status !== "cancelled");
      return { id: g.id, name: g.name, billing: (g.billing ?? "each") as GroupBilling, rooms: rs.length, check_in: rs.map((r) => r.checkIn).sort()[0] ?? "", check_out: rs.map((r) => r.checkOut).sort().slice(-1)[0] ?? "" };
    }).filter((g) => g.rooms > 0 && g.check_out >= this.today());
  }
  async refundBanquet(eventId: string, pay: { mode: PaymentMode; amount: number; reference?: string; client_ref?: string }) {
    const e = this.bqOf(eventId);
    if (e.status !== "cancelled") throw new DataError("INVALID", "only a cancelled event is refunded here");
    if (!(pay.amount > 0)) throw new DataError("INVALID", "amount must be more than zero");
    if (pay.client_ref && e.payments.some((x) => x.clientRef === pay.client_ref)) return;
    const held = this.r2(this.bqRow(e).paid - ((e as any).kept_amount ?? 0));
    if (pay.amount > held + 0.009) throw new DataError("INVALID", `only ${held} is held for this event`);
    e.payments.push({ id: this.id("pay"), kind: "refund", mode: pay.mode, amount: pay.amount, reference: pay.reference?.trim() || null, received_at: new Date().toISOString(), clientRef: pay.client_ref ?? null } as any);
  }
  async keepBanquetMoney(eventId: string, amount: number, _note?: string) {
    const e = this.bqOf(eventId);
    if (e.status !== "cancelled") throw new DataError("INVALID", "only a cancelled event can keep the money");
    if (!(amount > 0)) throw new DataError("INVALID", "amount must be more than zero");
    const held = this.r2(this.bqRow(e).paid - ((e as any).kept_amount ?? 0));
    if (amount > held + 0.009) throw new DataError("INVALID", `only ${held} is held for this event`);
    (e as any).kept_amount = this.r2(((e as any).kept_amount ?? 0) + amount);
  }
  async linkEventGroup(eventId: string, groupId: string | null) {
    const e = this.bqOf(eventId);
    if (groupId && !this.groups.some((g) => g.id === groupId)) throw new DataError("NOT_FOUND", "group not found");
    e.group_id = groupId;
  }

  // ───── restaurant (demo) ─────
  private menu: MenuItem[] = [
    ["Starters", "Paneer tikka", 320], ["Starters", "Veg pakora", 180], ["Main course", "Dal makhani", 280], ["Main course", "Chicken curry", 380],
    ["Main course", "Shahi paneer", 300], ["Breads", "Butter naan", 60], ["Breads", "Tandoori roti", 30], ["Drinks", "Masala tea", 40], ["Drinks", "Fresh lime soda", 90],
  ].map(([section, name, price], i) => ({ id: "mi" + i, section: section as string, name: name as string, price: price as number, gst_rate: 5, available: true, sort: i }));
  private rbills: Array<{ id: string; order_type: OrderTypeM; label: string; for_stay: string | null; status: "open" | "closed"; created_at: string; charges: ChargeRec[]; payments: PayRec[]; invoice: InvoiceRow | null; clientRef: string | null; table_id: string | null }> = [];
  private rbillOf(id: string) { const b = this.rbills.find((x) => x.id === id); if (!b) throw new DataError("NOT_FOUND", "restaurant bill not found"); return b; }
  private rrow(b: MemoryDataApi["rbills"][number]): RestaurantBill {
    const live = b.charges.filter((c) => !c.voided);
    const taxable = this.r2(live.reduce((a, c) => a + c.amount, 0)), tax = this.r2(live.reduce((a, c) => a + this.lineTax(c), 0));
    const paid = this.r2(b.payments.reduce((a, x) => a + (x.kind === "payment" ? x.amount : -x.amount), 0));
    const room = b.for_stay ? this.describe("stay", b.for_stay).room ?? null : null;
    return { id: b.id, order_type: b.order_type, label: b.label, for_stay: b.for_stay, room, status: b.status, created_at: b.created_at,
      taxable, tax, total: this.r2(taxable + tax), paid, balance: this.r2(taxable + tax - paid), invoice_no: b.invoice?.invoice_no ?? null, table_id: b.table_id };
  }
  async listMenu(): Promise<MenuItem[]> { this.needHotel(); return JSON.parse(JSON.stringify(this.menu)); }
  async saveMenuItem(item: MenuItemInput): Promise<string> {
    if (!item.name.trim()) throw new DataError("INVALID", "Enter the dish name.");
    const row = { ...item, section: item.section.trim() || "Other", name: item.name.trim() };
    if (this.menu.some((m) => m.id !== item.id && m.section === row.section && m.name.toLowerCase() === row.name.toLowerCase())) throw new DataError("INVALID", "That dish is already on the menu.");
    if (item.id) { const m = this.menu.find((x) => x.id === item.id); if (!m) throw new DataError("NOT_FOUND", "dish not found"); Object.assign(m, row); return m.id; }
    const id = this.id("mi"); this.menu.push({ ...row, id } as MenuItem); return id;
  }
  async deleteMenuItem(id: string) { this.menu = this.menu.filter((m) => m.id !== id); }
  async listRestaurantBills(filter: { open?: boolean; since?: string } = {}): Promise<RestaurantBill[]> {
    return this.rbills.filter((b) => (!filter.open || b.status === "open") && (!filter.since || b.created_at >= filter.since)).map((b) => this.rrow(b)).sort((a, b) => b.created_at.localeCompare(a.created_at));
  }
  async getRestaurantBill(id: string): Promise<RestaurantBillDetail> {
    const b = this.rbillOf(id);
    return JSON.parse(JSON.stringify({ ...this.rrow(b), charges: b.charges.map(({ clientRef: _c, ...c }) => ({ ...c, tax: this.lineTax(c) })), payments: b.payments.map(({ clientRef: _c, ...x }) => x), invoice: b.invoice }));
  }
  async openRestaurantBill(input: NewRestaurantBill): Promise<string> {
    this.needHotel();
    if (input.client_ref) { const same = this.rbills.find((b) => b.clientRef === input.client_ref); if (same) return same.id; }
    let label = input.label?.trim() || "";
    if (input.order_type === "room") {
      const st = this.stays.find((x) => x.id === input.for_stay && x.open);
      if (!st) throw new DataError("INVALID", "that guest is not staying now");
      label = label || "Room " + (this.describe("stay", st.id).room ?? "");
    }
    let tableId: string | null = null;
    if (input.table_id) {
      if (input.order_type !== "dine_in") throw new DataError("INVALID", "only dine-in bills have a table");
      const tb = this.rtables.find((x) => x.id === input.table_id && x.active);
      if (!tb) throw new DataError("INVALID", "that table is not in use");
      if (this.rbills.some((b) => b.table_id === tb.id && b.status === "open")) throw new DataError("INVALID", "That table already has an open bill");
      tableId = tb.id; label = label || tb.name;
    }
    const id = this.id("rb");
    this.rbills.push({ id, order_type: input.order_type, label: label || (input.order_type === "parcel" ? "Parcel" : "Table"), for_stay: input.order_type === "room" ? input.for_stay ?? null : null,
      status: "open", created_at: new Date().toISOString(), charges: [], payments: [], invoice: null, clientRef: input.client_ref ?? null, table_id: tableId });
    return id;
  }
  async addRestaurantItems(billId: string, lines: RestaurantLine[]) {
    const b = this.rbillOf(billId);
    if (b.status !== "open") throw new DataError("INVALID", "bill is already invoiced");
    for (const l of lines) {
      if (l.client_ref && b.charges.some((c) => c.clientRef === l.client_ref)) continue;
      b.charges.push({ id: this.id("chg"), category: "food", description: l.description, amount: l.amount, gst_rate: l.gst_rate, tax: 0, charge_date: this.today(), voided: false, void_reason: null, clientRef: l.client_ref ?? null });
    }
  }
  async removeRestaurantItem(chargeId: string, reason: string) {
    const b = this.rbills.find((x) => x.charges.some((c) => c.id === chargeId));
    const c = b?.charges.find((x) => x.id === chargeId);
    if (!b || !c) throw new DataError("NOT_FOUND", "item not found");
    if (b.status !== "open") throw new DataError("INVALID", "bill is already invoiced");
    if (!reason.trim()) throw new DataError("INVALID", "a reason is required");
    c.voided = true; c.void_reason = reason.trim();
  }
  async payRestaurantBill(billId: string, pay: { mode: PaymentMode; amount: number; reference?: string; client_ref?: string }, invoice?: { customerName?: string; customerGstin?: string }): Promise<string | null> {
    const b = this.rbillOf(billId);
    if (b.status !== "open") throw new DataError("INVALID", "bill is already invoiced");
    if (!(pay.amount > 0)) throw new DataError("INVALID", "amount must be more than zero");
    if (!(pay.client_ref && b.payments.some((x) => x.clientRef === pay.client_ref)))
      b.payments.push({ id: this.id("pay"), kind: "payment", mode: pay.mode, amount: pay.amount, reference: pay.reference?.trim() || null, received_at: new Date().toISOString(), clientRef: pay.client_ref ?? null });
    const r = this.rrow(b);
    if (r.balance > 0.009) return null;
    if (r.taxable === 0) throw new DataError("INVALID", "nothing to invoice");
    const d = this.today(), y = Number(d.slice(0, 4)), m = Number(d.slice(5, 7));
    const fy = m >= 4 ? `${y}-${String((y + 1) % 100).padStart(2, "0")}` : `${y - 1}-${String(y % 100).padStart(2, "0")}`;
    const key = "RS|" + fy; const n = (this.invoiceCounters.get(key) ?? 0) + 1; this.invoiceCounters.set(key, n);
    const cg = this.r2(r.tax / 2);
    b.invoice = { invoice_no: `${this.prefix}/${fy}/RS${String(n).padStart(4, "0")}`, issued_at: new Date().toISOString(),
      customer_name: invoice?.customerName?.trim() || "Cash customer", customer_gstin: invoice?.customerGstin?.trim() || null,
      lines: b.charges.filter((c) => !c.voided).map((c) => ({ description: c.description, category: c.category, amount: c.amount, gst_rate: c.gst_rate, tax: this.lineTax(c) })),
      taxable: r.taxable, cgst: cg, sgst: this.r2(r.tax - cg), total: r.total };
    b.status = "closed";
    return b.invoice.invoice_no;
  }
  async restaurantToRoom(billId: string, stayId: string) {
    const b = this.rbillOf(billId);
    if (b.status !== "open") throw new DataError("INVALID", "this bill is already settled");
    if (b.payments.length) throw new DataError("INVALID", "money was already taken on this bill; settle it here instead");
    const f = this.folioOf(stayId);
    if (f.status !== "open") throw new DataError("INVALID", "that room's bill is already settled");
    const live = b.charges.filter((c) => !c.voided);
    if (!live.length) throw new DataError("INVALID", "nothing to move");
    for (const c of live) f.charges.push({ ...c, description: "Restaurant: " + c.description, billTo: f.payTo ?? null });
    b.charges = b.charges.filter((c) => c.voided);
    b.status = "closed"; b.for_stay = stayId;
  }
  async closeEmptyRestaurantBill(billId: string) {
    const b = this.rbillOf(billId);
    if (b.charges.some((c) => !c.voided)) throw new DataError("INVALID", "remove the items first");
    if (b.payments.length) throw new DataError("INVALID", "money was taken on this bill");
    b.status = "closed";
  }

  // ───── restaurant plus (demo copy of the 0039 rules) ─────
  private rtables: RestaurantTable[] = Array.from({ length: 8 }, (_, i) => ({ id: "rt" + i, name: "T" + (i + 1), seats: i < 4 ? 4 : i < 6 ? 2 : 6, active: true, sort: i }));
  private roffers: RestaurantOffer[] = [{ id: "ro1", code: "WELCOME10", kind: "percent", value: 10, active: true }, { id: "ro2", code: "Rs 100 off", kind: "flat", value: 100, active: true }];
  private stockItems: StockItem[] = [{ id: "st1", name: "Paneer", unit: "kg", on_hand: 8, low_at: 3, active: true }, { id: "st2", name: "Dal", unit: "kg", on_hand: 12, low_at: 4, active: true }, { id: "st3", name: "Tea leaves", unit: "kg", on_hand: 1.5, low_at: 2, active: true }];
  private dishStock: DishStock[] = [{ menu_item_id: "mi0", stock_item_id: "st1", qty: 0.15 }, { menu_item_id: "mi2", stock_item_id: "st2", qty: 0.12 }, { menu_item_id: "mi7", stock_item_id: "st3", qty: 0.01 }];
  private kots: Array<{ id: string; billId: string; no: number; day: string; clientRef: string | null; lines: { name: string; qty: number; amount: number; menu_item_id: string | null }[] }> = [];
  async listRestaurantTables(): Promise<RestaurantTable[]> { this.needHotel(); return JSON.parse(JSON.stringify(this.rtables)).sort((a: RestaurantTable, b: RestaurantTable) => a.sort - b.sort || a.name.localeCompare(b.name)); }
  async saveRestaurantTable(t: RestaurantTableInput): Promise<string> {
    const name = t.name.trim(); if (!name) throw new DataError("INVALID", "Enter the table's name.");
    if (this.rtables.some((x) => x.id !== t.id && x.name.toLowerCase() === name.toLowerCase())) throw new DataError("INVALID", "There is already a table with that name.");
    const row = { name, seats: t.seats || null, active: t.active, sort: t.sort };
    if (t.id) { const x = this.rtables.find((y) => y.id === t.id); if (!x) throw new DataError("NOT_FOUND", "table not found"); Object.assign(x, row); return x.id; }
    const id = this.id("rt"); this.rtables.push({ id, ...row }); return id;
  }
  async deleteRestaurantTable(id: string) {
    if (this.rbills.some((b) => b.table_id === id)) throw new DataError("INVALID", "This table has bills. Mark it not in use instead.");
    this.rtables = this.rtables.filter((x) => x.id !== id);
  }
  async listRestaurantOffers(): Promise<RestaurantOffer[]> { this.needHotel(); return JSON.parse(JSON.stringify(this.roffers)); }
  async saveRestaurantOffer(o: RestaurantOfferInput): Promise<string> {
    const code = o.code.trim(); if (!code) throw new DataError("INVALID", "Enter a name for the offer.");
    if (!(o.value > 0)) throw new DataError("INVALID", "Enter the discount.");
    if (o.kind === "percent" && o.value >= 100) throw new DataError("INVALID", "A percentage offer must be less than 100.");
    if (this.roffers.some((x) => x.id !== o.id && x.code.toLowerCase() === code.toLowerCase())) throw new DataError("INVALID", "There is already an offer with that name.");
    const row = { code, kind: o.kind, value: o.value, active: o.active };
    if (o.id) { const x = this.roffers.find((y) => y.id === o.id); if (!x) throw new DataError("NOT_FOUND", "offer not found"); Object.assign(x, row); return x.id; }
    const id = this.id("ro"); this.roffers.push({ id, ...row }); return id;
  }
  async deleteRestaurantOffer(id: string) { this.roffers = this.roffers.filter((x) => x.id !== id); }
  async sendToKitchen(billId: string, lines: KitchenLine[], note?: string, clientRef?: string): Promise<KotResult> {
    const b = this.rbillOf(billId);
    if (clientRef) { const same = this.kots.find((k) => k.clientRef === clientRef); if (same) return { kot_id: same.id, kot_no: same.no, day: same.day }; }
    if (b.status !== "open") throw new DataError("INVALID", "this bill is already settled");
    if (!lines.length) throw new DataError("INVALID", "add at least one dish");
    for (const l of lines) { if (!(l.qty > 0) || l.qty !== Math.trunc(l.qty)) throw new DataError("INVALID", "quantity must be a whole number"); if (!(l.amount > 0)) throw new DataError("INVALID", "amount must be more than zero"); }
    const day = this.today(); const no = this.kots.filter((k) => k.day === day).length + 1; const id = this.id("kot");
    const kl: { name: string; qty: number; amount: number; menu_item_id: string | null }[] = [];
    for (const l of lines) {
      if (!(l.client_ref && b.charges.some((c) => c.clientRef === l.client_ref)))
        b.charges.push({ id: this.id("chg"), category: "food", description: l.qty > 1 ? `${l.name} × ${l.qty}` : l.name, amount: l.amount, gst_rate: l.gst_rate, tax: 0, charge_date: day, voided: false, void_reason: null, clientRef: l.client_ref ?? null });
      kl.push({ name: l.name, qty: l.qty, amount: l.amount, menu_item_id: l.menu_item_id ?? null });
      if (l.menu_item_id) for (const ds of this.dishStock.filter((d) => d.menu_item_id === l.menu_item_id)) {
        const si = this.stockItems.find((x) => x.id === ds.stock_item_id); if (si) si.on_hand = Math.round((si.on_hand - ds.qty * l.qty) * 1000) / 1000;
      }
    }
    this.kots.push({ id, billId, no, day, clientRef: clientRef ?? null, lines: kl });
    void note;
    return { kot_id: id, kot_no: no, day };
  }
  private plainBill(billId: string) {
    const b = this.rbillOf(billId);
    if (b.status !== "open") throw new DataError("INVALID", "this bill is already settled");
    if (b.payments.length) throw new DataError("INVALID", "money was already taken on this bill");
    if (b.charges.some((c) => c.category === "discount" && !c.voided)) throw new DataError("INVALID", "remove the discount first");
    return b;
  }
  async applyRestaurantDiscount(billId: string, d: DiscountInput) {
    const b = this.plainBill(billId);
    let kind: "percent" | "flat", value: number, label: string;
    if ("offer_id" in d) {
      const o = this.roffers.find((x) => x.id === d.offer_id && x.active); if (!o) throw new DataError("INVALID", "that offer is not available");
      kind = o.kind; value = o.value; label = o.code;
    } else {
      kind = d.kind; value = d.value; label = d.reason.trim();
      if (label.length < 3) throw new DataError("INVALID", "write the reason for the discount");
    }
    if (!(value > 0)) throw new DataError("INVALID", "enter the discount");
    const live = b.charges.filter((c) => !c.voided && c.category !== "discount");
    const gross = this.r2(live.reduce((a, c) => a + c.amount, 0));
    if (gross <= 0) throw new DataError("INVALID", "add items before giving a discount");
    if (kind === "percent" && value >= 100) throw new DataError("INVALID", "a discount must be less than 100 per cent");
    const amount = kind === "percent" ? this.r2(gross * value / 100) : this.r2(value);
    if (amount <= 0 || amount >= gross) throw new DataError("INVALID", `the discount must be more than zero and less than the bill (${gross})`);
    const rates = [...new Set(live.map((c) => c.gst_rate))].sort((a, b2) => a - b2);
    let done = 0;
    rates.forEach((r, i) => {
      const sum = this.r2(live.filter((c) => c.gst_rate === r).reduce((a, c) => a + c.amount, 0));
      const part = i === rates.length - 1 ? this.r2(amount - done) : this.r2(sum * amount / gross);
      if (part > sum) throw new DataError("INVALID", "the discount is too large for this bill");
      done = this.r2(done + part);
      if (part > 0) b.charges.push({ id: this.id("chg"), category: "discount", description: `Discount: ${label}${kind === "percent" ? ` (${value}%)` : ""}`, amount: -part, gst_rate: r, tax: 0, charge_date: this.today(), voided: false, void_reason: null, clientRef: null });
    });
  }
  async removeRestaurantDiscount(billId: string) {
    const b = this.rbillOf(billId);
    if (b.status !== "open") throw new DataError("INVALID", "this bill is already settled");
    if (b.payments.length) throw new DataError("INVALID", "money was already taken on this bill");
    for (const c of b.charges) if (c.category === "discount" && !c.voided) { c.voided = true; c.void_reason = "Discount removed"; }
  }
  async splitRestaurantBill(billId: string, chargeIds: string[], label?: string): Promise<string> {
    const b = this.plainBill(billId);
    const live = b.charges.filter((c) => !c.voided);
    const moving = live.filter((c) => chargeIds.includes(c.id));
    if (!moving.length || moving.length !== chargeIds.length) throw new DataError("INVALID", "pick items on this bill to move");
    if (moving.length === live.length) throw new DataError("INVALID", "leave at least one item on this bill");
    const id = this.id("rb");
    this.rbills.push({ id, order_type: b.order_type, label: label?.trim() || b.label + " (split)", for_stay: b.for_stay, status: "open", created_at: new Date().toISOString(),
      charges: moving, payments: [], invoice: null, clientRef: null, table_id: null });
    b.charges = b.charges.filter((c) => !chargeIds.includes(c.id));
    return id;
  }
  async mergeRestaurantBills(fromId: string, intoId: string) {
    if (fromId === intoId) throw new DataError("INVALID", "pick two different bills");
    const a = this.plainBill(fromId), b = this.plainBill(intoId);
    b.charges.push(...a.charges); a.charges = []; a.status = "closed";
    for (const k of this.kots) if (k.billId === a.id) k.billId = b.id;
  }
  async listStock(): Promise<StockItem[]> { this.needHotel(); return JSON.parse(JSON.stringify(this.stockItems)).sort((a: StockItem, b: StockItem) => a.name.localeCompare(b.name)); }
  async saveStockItem(i: StockItemInput): Promise<string> {
    const name = i.name.trim(); if (!name) throw new DataError("INVALID", "Enter the item's name.");
    if (this.stockItems.some((x) => x.id !== i.id && x.name.toLowerCase() === name.toLowerCase())) throw new DataError("INVALID", "There is already a stock item with that name.");
    const row = { name, unit: i.unit.trim() || "pcs", low_at: i.low_at || 0, active: i.active };
    if (i.id) { const x = this.stockItems.find((y) => y.id === i.id); if (!x) throw new DataError("NOT_FOUND", "stock item not found"); Object.assign(x, row); return x.id; }
    const id = this.id("st"); this.stockItems.push({ id, on_hand: 0, ...row }); return id;
  }
  async deleteStockItem(id: string) { this.stockItems = this.stockItems.filter((x) => x.id !== id); this.dishStock = this.dishStock.filter((d) => d.stock_item_id !== id); }
  async changeStock(id: string, amount: number, reason: StockReason, _note?: string): Promise<number> {
    const s = this.stockItems.find((x) => x.id === id); if (!s) throw new DataError("NOT_FOUND", "stock item not found");
    if (!(amount >= 0) || (reason !== "count" && amount === 0)) throw new DataError("INVALID", "enter the amount");
    s.on_hand = Math.round((reason === "received" ? s.on_hand + amount : reason === "wasted" ? s.on_hand - amount : amount) * 1000) / 1000;
    return s.on_hand;
  }
  async listDishStock(): Promise<DishStock[]> { this.needHotel(); return JSON.parse(JSON.stringify(this.dishStock)); }
  async setDishStock(menuItemId: string, links: { stock_item_id: string; qty: number }[]) {
    this.dishStock = this.dishStock.filter((d) => d.menu_item_id !== menuItemId);
    for (const l of links) if (l.qty > 0) this.dishStock.push({ menu_item_id: menuItemId, stock_item_id: l.stock_item_id, qty: l.qty });
  }
  async restaurantReport(from: string, to: string): Promise<RestaurantReport> {
    if (to < from) throw new DataError("INVALID", "choose a shorter period");
    const inRange = (iso: string) => { const d = istDay(iso); return d >= from && d <= to; };
    const byDay = new Map<string, { bills: number; taxable: number; tax: number; total: number }>();
    for (const b of this.rbills) if (b.invoice && inRange(b.invoice.issued_at)) {
      const d = istDay(b.invoice.issued_at); const x = byDay.get(d) ?? { bills: 0, taxable: 0, tax: 0, total: 0 };
      x.bills += 1; x.taxable = this.r2(x.taxable + b.invoice.taxable); x.tax = this.r2(x.tax + b.invoice.cgst + b.invoice.sgst); x.total = this.r2(x.total + b.invoice.total); byDay.set(d, x);
    }
    const modes = new Map<PaymentMode, number>();
    for (const b of this.rbills) for (const p of b.payments) if (inRange(p.received_at)) modes.set(p.mode, this.r2((modes.get(p.mode) ?? 0) + (p.kind === "payment" ? p.amount : -p.amount)));
    const top = new Map<string, { qty: number; amount: number }>();
    for (const k of this.kots) if (k.day >= from && k.day <= to) for (const l of k.lines) { const x = top.get(l.name) ?? { qty: 0, amount: 0 }; x.qty += l.qty; x.amount = this.r2(x.amount + l.amount); top.set(l.name, x); }
    const discounts: RestaurantReport["discounts"] = [];
    for (const b of this.rbills) for (const c of b.charges) if (c.category === "discount" && !c.voided) discounts.push({ at: new Date().toISOString(), bill: b.label, description: c.description, amount: -c.amount, by: "Owner" });
    return {
      days: [...byDay].sort(([a], [b2]) => a.localeCompare(b2)).map(([day, x]) => ({ day, ...x })),
      modes: [...modes].map(([mode, amount]) => ({ mode, amount })).sort((a, b2) => b2.amount - a.amount),
      top: [...top].map(([name, x]) => ({ name, ...x })).sort((a, b2) => b2.qty - a.qty || a.name.localeCompare(b2.name)).slice(0, 10),
      discounts,
    };
  }

  // ───── banquet (demo) ─────
  private halls: Hall[] = [{ id: "hl1", name: "Crystal hall", capacity: 300, active: true, sort: 0 }, { id: "hl2", name: "Lawn", capacity: 500, active: true, sort: 1 }];
  private bqEvents: Array<Omit<BanquetEvent, "hall" | "bill_status" | "taxable" | "tax" | "total" | "paid" | "balance" | "invoice_no"> & { charges: ChargeRec[]; payments: PayRec[]; invoice: InvoiceRow | null; clientRef: string | null }> = [];
  private bqSeeded = false;
  private bqSeed() {
    if (this.bqSeeded) return; this.bqSeeded = true;
    const d = (n: number) => { const x = new Date(this.today() + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
    const mk = (n: number, hall: string, slot: BanquetSlot, start: string, end: string, name: string, cust: string, guests: number, status: BanquetStatus, plate: number, adv: number) => {
      const ev = { id: this.id("bq"), hall_id: hall, folio_id: this.id("bf"), event_date: d(n), slot, start_time: start, end_time: end, name, event_type: null, customer_name: cust, phone: "98111 11111",
        guests, status, notes: null, group_id: null as string | null, charges: [] as ChargeRec[], payments: [] as PayRec[], invoice: null, clientRef: null };
      ev.charges.push({ id: this.id("chg"), category: "food", description: `Veg plate × ${guests} @ ₹${plate}`, amount: guests * plate, gst_rate: 5, tax: 0, charge_date: this.today(), voided: false, void_reason: null, clientRef: null } as ChargeRec);
      if (adv) ev.payments.push({ id: this.id("pay"), kind: "payment", mode: "upi", amount: adv, reference: null, received_at: new Date().toISOString(), clientRef: null } as PayRec);
      this.bqEvents.push(ev);
    };
    mk(2, "hl1", "evening", "19:00", "23:30", "Kapoor birthday", "Anil Kapoor", 80, "confirmed", 900, 30000);
    mk(3, "hl1", "full_day", "10:00", "23:30", "Sharma wedding", "Ravi Sharma", 300, "confirmed", 1200, 100000);
    mk(5, "hl2", "morning", "10:00", "15:00", "Gupta engagement", "Neha Gupta", 150, "enquiry", 1000, 0);
  }
  private bqOf(id: string) { this.bqSeed(); const e = this.bqEvents.find((x) => x.id === id); if (!e) throw new DataError("NOT_FOUND", "event not found"); return e; }
  private bqRow(e: MemoryDataApi["bqEvents"][number]): BanquetEvent {
    const live = e.charges.filter((c) => !c.voided);
    const taxable = this.r2(live.reduce((a, c) => a + c.amount, 0)), tax = this.r2(live.reduce((a, c) => a + this.lineTax(c), 0));
    const paid = this.r2(e.payments.reduce((a, x) => a + (x.kind === "payment" ? x.amount : -x.amount), 0));
    const { charges: _c, payments: _p, invoice, clientRef: _r, ...rest } = e;
    return { ...rest, hall: this.halls.find((h) => h.id === e.hall_id)?.name ?? "", bill_status: invoice ? "closed" : "open",
      taxable, tax, total: this.r2(taxable + tax), paid, balance: this.r2(taxable + tax - paid), invoice_no: invoice?.invoice_no ?? null, kept_amount: (e as any).kept_amount ?? 0 };
  }
  async listHalls(): Promise<Hall[]> { this.needHotel(); return JSON.parse(JSON.stringify(this.halls)); }
  async saveHall(h: HallInput): Promise<string> {
    const name = h.name.trim(); if (!name) throw new DataError("INVALID", "Enter the hall's name.");
    if (this.halls.some((x) => x.id !== h.id && x.name.toLowerCase() === name.toLowerCase())) throw new DataError("INVALID", "A hall with that name already exists.");
    if (h.id) { const x = this.halls.find((y) => y.id === h.id); if (!x) throw new DataError("NOT_FOUND", "hall not found"); Object.assign(x, { ...h, name }); return x.id; }
    const id = this.id("hl"); this.halls.push({ ...h, name, id } as Hall); return id;
  }
  async deleteHall(id: string) {
    this.bqSeed();
    if (this.bqEvents.some((e) => e.hall_id === id)) throw new DataError("INVALID", "This hall has events. Mark it not in use instead.");
    this.halls = this.halls.filter((h) => h.id !== id);
  }
  async listBanquetEvents(filter: { from?: Day; to?: Day } = {}): Promise<BanquetEvent[]> {
    this.bqSeed();
    return this.bqEvents.filter((e) => (!filter.from || e.event_date >= filter.from) && (!filter.to || e.event_date <= filter.to)).map((e) => this.bqRow(e))
      .sort((a, b) => (a.event_date + a.start_time).localeCompare(b.event_date + b.start_time));
  }
  async getBanquetEvent(id: string): Promise<BanquetEventDetail> {
    const e = this.bqOf(id);
    return JSON.parse(JSON.stringify({ ...this.bqRow(e), charges: e.charges.map(({ clientRef: _c, ...c }) => ({ ...c, tax: this.lineTax(c) })), payments: e.payments.map(({ clientRef: _c, ...x }) => x), invoice: e.invoice }));
  }
  private bqClash(e: { id?: string; hall_id: string; event_date: Day; start_time: string; end_time: string }) {
    return this.bqEvents.find((o) => o.id !== e.id && o.status === "confirmed" && o.hall_id === e.hall_id && o.event_date === e.event_date && o.start_time < e.end_time && e.start_time < o.end_time);
  }
  async saveBanquetEvent(input: BanquetEventInput): Promise<string> {
    this.bqSeed(); this.needHotel();
    if (!this.halls.some((h) => h.id === input.hall_id)) throw new DataError("INVALID", "hall not found");
    if (!input.name.trim()) throw new DataError("INVALID", "Enter the event's name.");
    if (!input.customer_name.trim()) throw new DataError("INVALID", "Enter the customer's name.");
    if (!(input.end_time > input.start_time)) throw new DataError("INVALID", "The end time must be after the start time.");
    const fields = { hall_id: input.hall_id, event_date: input.event_date, slot: input.slot, start_time: input.start_time, end_time: input.end_time, name: input.name.trim(),
      event_type: input.event_type?.trim() || null, customer_name: input.customer_name.trim(), phone: input.phone?.trim() || null, guests: input.guests || null, notes: input.notes?.trim() || null };
    if (input.id) {
      const e = this.bqOf(input.id);
      if (e.status === "cancelled") throw new DataError("INVALID", "this event is cancelled");
      if (e.status === "confirmed") { const c = this.bqClash({ ...fields, id: e.id }); if (c) throw new DataError("INVALID", `The hall is already booked then for ${c.name}.`); }
      Object.assign(e, fields); return e.id;
    }
    if (input.client_ref) { const same = this.bqEvents.find((e) => e.clientRef === input.client_ref); if (same) return same.id; }
    const id = this.id("bq");
    this.bqEvents.push({ ...fields, id, folio_id: this.id("bf"), status: "enquiry", group_id: null, charges: [], payments: [], invoice: null, clientRef: input.client_ref ?? null });
    return id;
  }
  async setBanquetStatus(id: string, status: BanquetStatus) {
    const e = this.bqOf(id);
    if (status === "cancelled" && e.invoice) throw new DataError("INVALID", "the final bill is already made; issue a credit note instead");
    if (status === "confirmed") { const c = this.bqClash(e); if (c) throw new DataError("INVALID", `The hall is already booked then for ${c.name}.`); }
    e.status = status;
  }
  async addBanquetItem(eventId: string, l: BanquetLine) {
    const e = this.bqOf(eventId);
    if (e.invoice) throw new DataError("INVALID", "bill is already invoiced");
    if (!l.description.trim()) throw new DataError("INVALID", "description is required");
    if (!(l.amount > 0)) throw new DataError("INVALID", "amount must be more than zero");
    if (l.client_ref && e.charges.some((c) => c.clientRef === l.client_ref)) return;
    e.charges.push({ id: this.id("chg"), category: l.category ?? "service", description: l.description.trim(), amount: l.amount, gst_rate: l.gst_rate, tax: 0, charge_date: this.today(), voided: false, void_reason: null, clientRef: l.client_ref ?? null } as ChargeRec);
  }
  async removeBanquetItem(chargeId: string, reason: string) {
    this.bqSeed();
    const e = this.bqEvents.find((x) => x.charges.some((c) => c.id === chargeId));
    const c = e?.charges.find((x) => x.id === chargeId);
    if (!e || !c) throw new DataError("NOT_FOUND", "item not found");
    if (e.invoice) throw new DataError("INVALID", "bill is already invoiced");
    if (!reason.trim()) throw new DataError("INVALID", "a reason is required");
    c.voided = true; c.void_reason = reason.trim();
  }
  async payBanquet(eventId: string, pay: { mode: PaymentMode; amount: number; reference?: string; client_ref?: string }) {
    const e = this.bqOf(eventId);
    if (e.invoice) throw new DataError("INVALID", "bill is already invoiced");
    if (!(pay.amount > 0)) throw new DataError("INVALID", "amount must be more than zero");
    if (pay.client_ref && e.payments.some((x) => x.clientRef === pay.client_ref)) return;
    e.payments.push({ id: this.id("pay"), kind: "payment", mode: pay.mode, amount: pay.amount, reference: pay.reference?.trim() || null, received_at: new Date().toISOString(), clientRef: pay.client_ref ?? null } as PayRec);
  }
  async finalBanquetBill(eventId: string, invoice?: { customerName?: string; customerGstin?: string }): Promise<string> {
    const e = this.bqOf(eventId);
    if (e.invoice) throw new DataError("INVALID", "bill is already invoiced");
    const r = this.bqRow(e);
    if (r.taxable === 0) throw new DataError("INVALID", "nothing to invoice");
    if (r.balance > 0.009) throw new DataError("INVALID", `balance due: ${r.balance}`);
    const d = this.today(), y = Number(d.slice(0, 4)), m = Number(d.slice(5, 7));
    const fy = m >= 4 ? `${y}-${String((y + 1) % 100).padStart(2, "0")}` : `${y - 1}-${String(y % 100).padStart(2, "0")}`;
    const key = "BQ|" + fy; const n = (this.invoiceCounters.get(key) ?? 0) + 1; this.invoiceCounters.set(key, n);
    const cg = this.r2(r.tax / 2);
    e.invoice = { invoice_no: `${this.prefix}/${fy}/BQ${String(n).padStart(4, "0")}`, issued_at: new Date().toISOString(),
      customer_name: invoice?.customerName?.trim() || e.customer_name, customer_gstin: invoice?.customerGstin?.trim() || null,
      lines: e.charges.filter((c) => !c.voided).map((c) => ({ description: c.description, category: c.category, amount: c.amount, gst_rate: c.gst_rate, tax: this.lineTax(c) })),
      taxable: r.taxable, cgst: cg, sgst: this.r2(r.tax - cg), total: r.total };
    return e.invoice.invoice_no;
  }

  // The demo shows everything.
  private fx: Record<string, boolean> = {};
  async getUiEffects(): Promise<Record<string, boolean>> { return { ...this.fx }; }
  // Notifications need a real phone and a real server; the demo only remembers the settings.
  private pushRules: PushRules = { booking: ["owner", "manager", "front_desk"], approval: ["owner", "manager"], housekeeping: ["housekeeping", "manager"], maintenance: ["owner", "manager"], dayclose: ["owner", "manager"], balance: ["owner", "manager", "front_desk"] };
  private pushDevices = new Set<string>();
  async pushDeviceSave(sub: PushSubscriptionInput): Promise<void> { this.pushDevices.add(sub.endpoint); }
  async pushDeviceRemove(endpoint: string): Promise<void> { this.pushDevices.delete(endpoint); }
  async pushDeviceKnown(endpoint: string): Promise<boolean> { return this.pushDevices.has(endpoint); }
  async pushTest(): Promise<void> { /* nothing to send in the demo */ }
  async getPushRules(): Promise<PushRules> { return { ...this.pushRules }; }
  async savePushRules(rules: Partial<PushRules>): Promise<PushRules> { this.pushRules = { ...this.pushRules, ...rules }; return { ...this.pushRules }; }
  async adminSetUiEffect(key: string, on: boolean): Promise<Record<string, boolean>> { this.fx = { ...this.fx, [key]: on }; return { ...this.fx }; }
  /** Demo: the modules can be tried by adding ?modules=phone_keys,restaurant to the address (hls = HMS off). */
  async myFeatures(): Promise<HotelFeatures | null> {
    if (!this.hotel) return null;
    try { const q = typeof location !== "undefined" ? new URLSearchParams(location.search).get("modules") : null; if (q !== null) { const known = ["hls", "restaurant", "banquet", "phone_keys"]; return { plan_code: "Demo", features: q.split(",").filter((x) => known.includes(x)) as Feature[] }; } } catch { /* not set */ }
    return { plan_code: "Advanced", features: ["restaurant", "banquet"] };
  }
  async adminGetAmc(_h: string): Promise<AmcAdmin> { throw new DataError("NOT_ALLOWED", "Only the platform owner can do that."); }
  async adminSetAmcCode(_h: string, _c: string): Promise<void> { throw new DataError("NOT_ALLOWED", "Only the platform owner can do that."); }
  async adminSetTeam(_h: string, _t: ServiceTeamForm): Promise<void> { throw new DataError("NOT_ALLOWED", "Only the platform owner can do that."); }
  async adminSetPendingTeam(_u: string, _t: ServiceTeamForm): Promise<void> { throw new DataError("NOT_ALLOWED", "Only the platform owner can do that."); }
  async adminSetAmc(_h: string, _l: boolean, _u: string | null): Promise<void> { throw new DataError("NOT_ALLOWED", "Only the platform owner can do that."); }
  async adminSetFeatures(_h: string, _p: string, _f: Feature[]): Promise<void> { throw new DataError("NOT_ALLOWED", "Only the platform owner can do that."); }
  async deleteHotel(_h: string, _n: string): Promise<void> { throw new DataError("NOT_ALLOWED", "Only the platform owner can do that."); }
  async getSubscription(): Promise<SubscriptionInfo | null> { return { state: "ok", days_left: null, valid_until: null, message: null, grace_days: 14 }; }
  async isPlatformAdmin(): Promise<boolean> { return false; }
  async channexConnectHotel(_hotelId: string): Promise<ChannexConnectResult> { throw new DataError("NOT_ALLOWED", "Only the platform owner can do that."); }
  async channexSyncStatus(): Promise<ChannexSyncRow[]> { throw new DataError("NOT_ALLOWED", "Only the platform owner can do that."); }
  async channexBookingsStatus(): Promise<ChannexBookingsStatus> { throw new DataError("NOT_ALLOWED", "Only the platform owner can do that."); }
  async backupInfo() {
    return { configured: false, downloadReady: false, message: "The weekly backup is part of the live system. The demo has no backups.", encrypted: false, running: false, progress: null, runs: [] };
  }
  async backupPart(_p: { list?: boolean; table?: string; after?: string | null }): Promise<BackupPart> { throw new DataError("NOT_ALLOWED", "The demo has no backups."); }
  async backupRunNow(): Promise<{ ok: boolean; message: string }> { throw new DataError("NOT_ALLOWED", "Only the platform owner can do that."); }
  async channexRunNow(): Promise<ChannexRunResult> { throw new DataError("NOT_ALLOWED", "Only the platform owner can do that."); }
  async channexTest(): Promise<ChannexTestResult> { throw new DataError("NOT_ALLOWED", "Only the platform owner can do that."); }
  async ttlockSendTestKey(_receiver: string, _hours: number, _lockId?: number): Promise<TtlockSendResult> { throw new DataError("NOT_ALLOWED", "Only the platform owner can do that."); }
  async ttlockTestCard(_i: { action: "add" | "remove"; cardNumber?: string; hours?: number; lockId?: number; cardId?: number }): Promise<TtlockCardResult> { throw new DataError("NOT_ALLOWED", "Only the platform owner can do that."); }
  async listPhoneLocks(): Promise<PhoneLockRow[]> { return []; }
  async setPhoneLock(_roomId: string, _lockId: number | null): Promise<void> { throw new DataError("NOT_ALLOWED", "Phone keys are not part of the demo."); }
  async ttlockAccountStatus(): Promise<TtlockAccountStatus> { return { connected: false, username: null }; }
  async ttlockAccountConnect(_u: string, _p: string): Promise<PhoneKeyResult> { throw new DataError("NOT_ALLOWED", "Phone keys are not part of the demo."); }
  async ttlockAccountDisconnect(): Promise<PhoneKeyResult> { throw new DataError("NOT_ALLOWED", "Phone keys are not part of the demo."); }
  async phoneAccountLocks(): Promise<TtlockTestResult> { throw new DataError("NOT_ALLOWED", "Phone keys are not part of the demo."); }
  async listPhoneKeys(_stayId: string): Promise<PhoneKeyRow[]> { return []; }
  async issuePhoneKey(_stayId: string, _receiver: string): Promise<PhoneKeyResult> { throw new DataError("NOT_ALLOWED", "Phone keys are not part of the demo."); }
  async removePhoneKeys(_stayId: string): Promise<PhoneKeyResult> { return { ok: true, message: "No phone keys to remove.", removed: 0, failed: 0 }; }
  async lockReport(days: number, _lockId?: number): Promise<import("../domain/lockReport.ts").LockReportRaw> {
    // Demo only: made-up door history for a few rooms, so the screen can be shown. Nothing here talks to a lock.
    const rooms = [...this.rooms].sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true })).slice(0, 8);
    const now = Date.now(); const types = [7, 7, 7, 1, 7, 32, 7];
    const locks = rooms.map((r, i) => ({ lock_id: 9000 + i, room: r.number, battery: [86, 74, 62, 38, 91, 17, 55, 80][i] ?? 70, seen: true }));
    const records: import("../domain/lockReport.ts").RawRecord[] = [];
    locks.forEach((l, i) => { for (let k = 0; k < 6; k++) records.push({ lockId: l.lock_id, type: types[(i + k) % types.length], ok: !(i === 3 && k === 2) && !(i === 6 && k === 4), who: "", number: i % 2 ? "920966394" : "920441258", at: now - ((k * 5 + i) * 3600000 + i * 600000) % (days * 86400000) }); });
    records.push({ lockId: locks[5].lock_id, type: 44, ok: true, who: "", number: "", at: now - 7 * 3600000 });
    const iso = (ms: number) => new Date(ms).toISOString();
    return { ok: true, message: "", days, locks, records, cut: [], failed_locks: 0, base: {
      locks: locks.map((l) => ({ lock_id: l.lock_id, room: l.room })),
      cards: [{ id: "dc1", room: rooms[1].number, lock_id: locks[1].lock_id, card_number: "920966394", guest: "P. Nair", created_at: iso(now - 20 * 3600000), ends_at: iso(now + 30 * 3600000), status: "active", removed_at: null },
              { id: "dc2", room: rooms[0].number, lock_id: locks[0].lock_id, card_number: "920441258", guest: "R. Mehta", created_at: iso(now - 50 * 3600000), ends_at: iso(now + 5 * 3600000), status: "active", removed_at: null }],
      phone_keys: [{ id: "dk1", room: rooms[2].number, lock_id: locks[2].lock_id, receiver: "guest@example.com", guest: "T. Rao", created_at: iso(now - 30 * 3600000), ends_at: iso(now - 2 * 3600000), status: "removed", removed_at: iso(now - 2 * 3600000) }] } };
  }
  async listStayCards(_stayId: string): Promise<StayCardRow[]> { return []; }
  async issueStayCard(_stayId: string, _cardNumber: string): Promise<PhoneKeyResult> { throw new DataError("NOT_ALLOWED", "Room cards through TTLock are not part of the demo."); }
  async removeStayCards(_stayId: string): Promise<PhoneKeyResult> { return { ok: true, message: "No cards to remove.", removed: 0, failed: 0 }; }
  async listStaffPhoneKeys(): Promise<StaffKeyBatch[]> { return []; }
  async issueStaffPhoneKeys(_input: StaffKeyInput): Promise<StaffKeyStep> { throw new DataError("NOT_ALLOWED", "Phone keys are not part of the demo."); }
  async removeStaffPhoneKeys(_batch: string): Promise<StaffKeyStep> { throw new DataError("NOT_ALLOWED", "Phone keys are not part of the demo."); }
  async adminListTtlocks(): Promise<HotelTtlock[]> { throw new DataError("NOT_ALLOWED", "Only the platform owner can do that."); }
  async adminAssignTtlock(_h: string, _l: number, _label: string | null): Promise<void> { throw new DataError("NOT_ALLOWED", "Only the platform owner can do that."); }
  async adminTtAccounts(): Promise<HotelTtAccount[]> { throw new DataError("NOT_ALLOWED", "Only the platform owner can do that."); }
  async adminRemoveTtAccount(_h: string): Promise<void> { throw new DataError("NOT_ALLOWED", "Only the platform owner can do that."); }
  async adminUnassignTtlock(_l: number): Promise<void> { throw new DataError("NOT_ALLOWED", "Only the platform owner can do that."); }
  async ttlockTest(): Promise<TtlockTestResult> { throw new DataError("NOT_ALLOWED", "Only the platform owner can do that."); }
  async adminListHotels(): Promise<PlatformHotel[]> { throw new DataError("NOT_ALLOWED", "Only the platform owner can do that."); }
  async adminCreateHotel(_o: string, _h: { name: string; city: string; phone: string; gstin: string }, _n: string): Promise<string> { throw new DataError("NOT_ALLOWED", "Only the platform owner can do that."); }
  async saveHmsStep(_s: "rates" | "tax" | "invoice", _p: Record<string, unknown>): Promise<string[]> { throw new DataError("NOT_ALLOWED", "Not available in the demo."); }
  async completeHotelSetup(_p: Record<string, unknown>): Promise<string> { throw new DataError("NOT_ALLOWED", "Not available in the demo."); }
  async adminReleaseLogin(_u: string): Promise<string> { throw new DataError("NOT_ALLOWED", "Only the platform owner can do that."); }
  async adminFindLogin(_e: string): Promise<{ id: string; hotel: string | null } | null> { throw new DataError("NOT_ALLOWED", "Only the platform owner can do that."); }
  async adminCreateOwnerLogin(_input: NewOwnerLogin): Promise<string | null> { throw new DataError("NOT_ALLOWED", "Only the platform owner can do that."); }
  async adminRecordPayment(_h: string, _i: NewSubPayment): Promise<Day> { throw new DataError("NOT_ALLOWED", "Only the platform owner can do that."); }
  async adminPaymentSummary(): Promise<SubPaymentSummary> { throw new DataError("NOT_ALLOWED", "Only the platform owner can do that."); }
  async adminDeletePayment(_id: string): Promise<void> { throw new DataError("NOT_ALLOWED", "Only the platform owner can do that."); }
  async adminSaveSubscription(_hotelId: string, _patch: SubscriptionPatch): Promise<void> { throw new DataError("NOT_ALLOWED", "Only the platform owner can do that."); }

  async resetPassword(userId: string, newPassword: string): Promise<void> {
    if (newPassword.length < 8) throw new DataError("INVALID", "the password must be at least 8 characters");
    if (!this.staff.some((s) => s.id === userId)) throw new DataError("NOT_FOUND", "person not found");
  }
  async mustChangePassword(): Promise<boolean> { return false; }
  async changeMyPassword(newPassword: string): Promise<void> {
    if (newPassword.length < 8) throw new DataError("INVALID", "the password must be at least 8 characters");
  }

  async listGuests(query?: string, page?: { limit?: number; offset?: number }): Promise<GuestSummary[]> {
    this.needHotel();
    const q = (query ?? "").trim().toLowerCase();
    return this.guests
      .filter((g) => !q || g.name.toLowerCase().includes(q) || (g.phone ?? "").includes(q))
      .map((g) => {
        const rs = this.res.filter((r) => r.guestId === g.id && r.status !== "cancelled");
        const last = rs.reduce<Day | null>((m, r) => (!m || r.checkIn > m ? r.checkIn : m), null);
        return { id: g.id, name: g.name, phone: g.phone, stays: rs.filter((r) => r.status === "checked_in" || r.status === "checked_out").length, last_visit: last, id_on_file: !!(g.idType && g.idNumber), notes: g.notes ?? null, blocked: !!g.blocked, block_reason: g.blockReason ?? null };
      })
      .sort((a, b) => String(b.last_visit ?? "").localeCompare(String(a.last_visit ?? "")) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
      .slice(page?.offset ?? 0, (page?.offset ?? 0) + (page?.limit ?? 200));
  }

  async setGuestFlags(guestId: string, f: GuestFlags) {
    this.needHotel();
    const g = this.guests.find((x) => x.id === guestId);
    if (!g) throw new DataError("NOT_FOUND", "guest not found");
    if (f.blocked && !f.reason.trim()) throw new DataError("INVALID", "a reason is required to put a guest on the do-not-book list");
    g.notes = f.notes.trim() || null; g.blocked = f.blocked; g.blockReason = f.blocked ? f.reason.trim() : null;
  }

  private service: ServiceState | null = null;
  /** The Service tab record. With demo data it starts as a hotel installed 11 months ago, so the reminders and the free AMC show. */
  async getServiceState(): Promise<ServiceState> {
    this.needHotel();
    if (!this.service) {
      this.service = emptyServiceState();
      if (this.seed) {
        const today = this.today(); const installed = addMonths(today, -11);
        const rooms = [...this.rooms].map((r) => r.number).sort((a, b) => a.length - b.length || a.localeCompare(b));
        const day = (n: number) => { const d = new Date(today + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString(); };
        this.service = { ...emptyServiceState(),
          amc: { live: true, until: addMonths(installed, 13), code: "AMC-DEMO" }, installed_on: addMonths(installed, -0),
          battery_rooms: rooms.map((n, i) => ({ room: n, changed_at: i < Math.ceil(rooms.length * 0.4) ? day(-3).slice(0, 10) : null })),
          cards: { qty: 40, low_at: 50 },
          room_notes: { [rooms[Math.min(7, rooms.length - 1)] ?? "203"]: { model: "OFORTT RFID L-200", note: "Handle replaced in March" } },
          requests: [
            { id: "svc-1", product: "RFID hotel door lock", rooms: rooms[Math.min(7, rooms.length - 1)] ?? "203", title: "Card not opening the door", detail: "", status: "being_fixed", created_at: day(-2), solved_at: null, video_sent: true },
            { id: "svc-2", product: "RFID hotel door lock", rooms: rooms[4] ?? "105", title: "Lock is beeping or low battery", detail: "", status: "solved", created_at: day(-40), solved_at: day(-39), video_sent: false },
          ],
          referrals: [{ id: "ref-1", name: "Hotel Sunrise", phone: "9876543210", status: "approved", created_at: day(-30) }],
        };
      }
    }
    return JSON.parse(JSON.stringify(this.service));
  }
  async saveServiceState(state: ServiceState): Promise<void> { this.needHotel(); this.service = JSON.parse(JSON.stringify(state)); }
  private tickets: Array<Ticket & { roomId: string | null }> = [];
  private lost: LostItem[] = [];
  async listTickets(): Promise<Ticket[]> {
    this.needHotel();
    return this.tickets.map(({ roomId: _r, ...t }) => ({ ...t })).sort((a, b) => Number(a.status === "done") - Number(b.status === "done") || b.created_at.localeCompare(a.created_at));
  }
  async createTicket(t: NewTicket): Promise<string> {
    this.needHotel();
    if (!t.title?.trim()) throw new DataError("INVALID", "say what the problem is");
    const room = t.room_id ? this.rooms.find((r) => r.id === t.room_id) : undefined;
    const rec = { id: this.id("tkt"), roomId: room?.id ?? null, room_number: room?.number ?? null, place: t.place?.trim() || null, title: t.title.trim(), detail: t.detail?.trim() || null,
      priority: t.priority, status: "open" as TicketStatus, created_at: new Date().toISOString(), done_at: null, done_note: null };
    this.tickets.push(rec);
    return rec.id;
  }
  async updateTicket(id: string, patch: { status: TicketStatus; done_note?: string }) {
    const t = this.tickets.find((x) => x.id === id);
    if (!t) throw new DataError("NOT_FOUND", "ticket not found");
    t.status = patch.status; t.done_at = patch.status === "done" ? new Date().toISOString() : null; t.done_note = patch.status === "done" ? patch.done_note?.trim() || null : null;
  }
  async listLostFound(): Promise<LostItem[]> {
    this.needHotel();
    return [...this.lost].sort((a, b) => Number(a.status !== "kept") - Number(b.status !== "kept") || b.found_on.localeCompare(a.found_on));
  }
  async addLostItem(i: NewLostItem): Promise<string> {
    this.needHotel();
    if (!i.item?.trim()) throw new DataError("INVALID", "say what was found");
    const rec: LostItem = { id: this.id("lost"), item: i.item.trim(), found_where: i.found_where?.trim() || null, found_on: this.today(), status: "kept", returned_to: null, closed_on: null, notes: i.notes?.trim() || null };
    this.lost.push(rec);
    return rec.id;
  }
  async closeLostItem(id: string, status: "returned" | "discarded", returnedTo?: string) {
    const x = this.lost.find((l) => l.id === id);
    if (!x) throw new DataError("NOT_FOUND", "item not found");
    if (status === "returned" && !returnedTo?.trim()) throw new DataError("INVALID", "say who it was given to");
    x.status = status; x.returned_to = status === "returned" ? returnedTo!.trim() : null; x.closed_on = this.today();
  }

  private profiles = new Map<string, GuestProfile>();
  private gnotes: Array<GuestNote & { guestId: string }> = [];
  private needGuest(id: string) { this.needHotel(); if (!this.guests.some((g) => g.id === id)) throw new DataError("NOT_FOUND", "guest not found"); }
  async getGuestProfile(guestId: string) {
    this.needGuest(guestId);
    const notes = this.gnotes.filter((n) => n.guestId === guestId).sort((a, b) => b.created_at.localeCompare(a.created_at)).map(({ guestId: _g, ...n }) => n as GuestNote);
    return { profile: readProfile(this.profiles.get(guestId)), notes };
  }
  async saveGuestProfile(guestId: string, profile: GuestProfile) { this.needGuest(guestId); this.profiles.set(guestId, { ...readProfile(profile), updated_at: new Date().toISOString() }); }
  async addGuestNote(guestId: string, n: { kind: NoteKind; body: string; reservation_id?: string | null; team?: Team | null }) {
    this.needGuest(guestId);
    if (!n.body.trim()) throw new DataError("INVALID", "write something first");
    if (n.kind === "prep" && !n.team) throw new DataError("INVALID", "a preparation task needs a team");
    const id = this.id("gn");
    this.gnotes.push({ id, guestId, kind: n.kind, team: n.kind === "prep" ? n.team ?? null : null, body: n.body.trim(), done: false, resolution: null, created_at: new Date().toISOString(), by: "Front desk", reservation_id: n.reservation_id ?? null, done_at: null });
    return id;
  }
  async setGuestNoteDone(noteId: string, done: boolean, resolution?: string) {
    this.needHotel();
    const n = this.gnotes.find((x) => x.id === noteId);
    if (!n) throw new DataError("NOT_FOUND", "note not found");
    n.done = done; n.done_at = done ? new Date().toISOString() : null; n.resolution = done ? (resolution?.trim() || null) : null;
  }
  async guestMarks(ids: string[]) {
    this.needHotel();
    const out: Record<string, GuestMark> = {};
    for (const id of ids) {
      if (!this.guests.some((g) => g.id === id)) continue;
      const p = this.profiles.get(id), notes = this.gnotes.filter((n) => n.guestId === id);
      out[id] = { visits: this.res.filter((r) => r.guestId === id && (r.status === "checked_in" || r.status === "checked_out")).length, vip: !!p?.vip,
        open_issues: notes.filter((n) => (n.kind === "issue" || n.kind === "request") && !n.done).length,
        has_profile: !!p && (Object.keys(readProfile(p).prefs).length > 0 || p.occasions.length > 0 || !!p.companions), notes: notes.filter((n) => n.kind !== "prep").length };
    }
    return out;
  }
  async listPrepTasks(team?: Team): Promise<PrepTask[]> {
    this.needHotel();
    const today = this.today();
    const out: PrepTask[] = [];
    for (const n of this.gnotes) {
      if (n.kind !== "prep" || n.done || (team && n.team !== team)) continue;
      const r = this.res.find((x) => x.id === n.reservation_id);
      if (r && !((r.status === "booked" || r.status === "checked_in") && r.checkOut >= today)) continue;
      const st = r ? this.stays.find((x) => x.resId === r.id) : null;
      out.push({ id: n.id, body: n.body, team: n.team as Team, guest: this.guests.find((g) => g.id === n.guestId)?.name ?? "", guest_id: n.guestId,
        room: this.rooms.find((x) => x.id === (st?.roomId ?? r?.roomId))?.number ?? "", check_in: r?.checkIn ?? null, check_out: r?.checkOut ?? null, created_at: n.created_at });
    }
    return out.sort((a, b) => (a.check_in ?? "").localeCompare(b.check_in ?? "") || a.created_at.localeCompare(b.created_at));
  }

  // ---- People and HR (demo copy of SQL 0061) ----
  private hrEmps: Employee[] = [];
  private hrShifts: Shift[] = [];
  private hrRoster: RosterDay[] = [];
  private hrAtt: Attendance[] = [];
  private hrLeaves: Leave[] = [];
  private hrSet: HrSettings = { leave_allowance: { casual: 12, sick: 6, earned: 15 }, late_grace_min: 15 };
  private hrMe(): string | null { return this.hrEmps.find((e) => e.user_id === this.staff[0]?.id && e.status !== "left")?.id ?? null; }
  private hrIst(day: string, hhmm: string): string { const [h, m] = hhmm.split(":"); return new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10), +h, +m) - 330 * 60000).toISOString(); }
  private hrEmp(id: string): Employee { const e = this.hrEmps.find((x) => x.id === id); if (!e) throw new DataError("NOT_FOUND", "employee not found"); return e; }
  async getHr(from: string, to: string): Promise<HrData> {
    this.needHotel();
    if (to < from) throw new DataError("INVALID", "invalid dates");
    return readHr(JSON.parse(JSON.stringify({
      me: { role: "owner", employee_id: this.hrMe(), manage: true, today: this.today() }, settings: this.hrSet, shifts: this.hrShifts, employees: this.hrEmps,
      roster: this.hrRoster.filter((r) => r.day >= from && r.day <= to), attendance: this.hrAtt.filter((a) => a.day >= from && a.day <= to),
      leaves: this.hrLeaves.filter((l) => l.to_day >= (from < `${to.slice(0, 4)}-01-01` ? from : `${to.slice(0, 4)}-01-01`)),
    })));
  }
  async saveEmployee(e: NewEmployee): Promise<string> {
    this.needHotel();
    if (!e.name.trim()) throw new DataError("INVALID", "name is required");
    if (e.user_id && this.hrEmps.some((x) => x.user_id === e.user_id && x.id !== e.id)) throw new DataError("INVALID", "that login is already linked to someone else");
    const f = { name: e.name.trim(), phone: e.phone?.trim() || null, email: e.email?.trim() || null, address: e.address?.trim() || null, emergency_name: e.emergency_name?.trim() || null, emergency_phone: e.emergency_phone?.trim() || null, title: e.title?.trim() || null, department: e.department, employment: e.employment, joined_on: e.joined_on || null, user_id: e.user_id || null, docs: (e.docs ?? []).map((d) => ({ ...d })), notes: e.notes?.trim() || null };
    if (e.id) { Object.assign(this.hrEmp(e.id), f); return e.id; }
    let n = this.hrEmps.length + 1; while (this.hrEmps.some((x) => x.code === "E" + String(n).padStart(3, "0"))) n++;
    const id = this.id("emp"); this.hrEmps.push({ id, code: "E" + String(n).padStart(3, "0"), left_on: null, status: "active", ...f }); return id;
  }
  async setEmployeeStatus(id: string, status: EmpStatus, leftOn?: string) {
    const e = this.hrEmp(id); e.status = status; e.left_on = status === "left" ? leftOn ?? this.today() : null;
    if (status === "left") this.hrRoster = this.hrRoster.filter((r) => !(r.employee_id === id && r.day > this.today()));
  }
  async saveShift(s: { id?: string; name: string; starts: string; ends: string; department?: string | null }): Promise<string> {
    if (!s.name.trim()) throw new DataError("INVALID", "shift name is required");
    const row = { name: s.name.trim(), starts: s.starts, ends: s.ends, department: (s.department || null) as Shift["department"] };
    if (s.id) { const x = this.hrShifts.find((y) => y.id === s.id); if (!x) throw new DataError("NOT_FOUND", "shift not found"); Object.assign(x, row); return s.id; }
    const id = this.id("shift"); this.hrShifts.push({ id, ...row }); this.hrShifts.sort((a, b) => a.starts.localeCompare(b.starts)); return id;
  }
  async deleteShift(id: string) { this.hrShifts = this.hrShifts.filter((s) => s.id !== id); this.hrRoster = this.hrRoster.filter((r) => r.shift_id !== id); }
  async setRoster(cells: { employee_id: string; day: string; shift_id: string | null; off: boolean }[]): Promise<number> {
    for (const c of cells) {
      const e = this.hrEmp(c.employee_id); if (e.status === "left") throw new DataError("NOT_FOUND", "employee not found");
      if (c.shift_id && !this.hrShifts.some((s) => s.id === c.shift_id)) throw new DataError("NOT_FOUND", "shift not found");
      this.hrRoster = this.hrRoster.filter((r) => !(r.employee_id === c.employee_id && r.day === c.day));
      if (c.off || c.shift_id) this.hrRoster.push({ employee_id: c.employee_id, day: c.day, shift_id: c.off ? null : c.shift_id, off: c.off });
    }
    return cells.length;
  }
  async hrClock(action: "in" | "out") {
    const me = this.hrMe(); if (!me) throw new DataError("INVALID", "your login is not linked to an employee record");
    const day = this.today(), now = new Date().toISOString();
    const row = this.hrAtt.find((a) => a.employee_id === me && a.day === day);
    if (action === "in") {
      if (row?.clock_in && !row.clock_out) throw new DataError("INVALID", "already clocked in");
      if (row?.clock_out) throw new DataError("INVALID", "already clocked out for today");
      if (row) Object.assign(row, { status: "present", clock_in: now, source: "self" }); else this.hrAtt.push({ employee_id: me, day, status: "present", clock_in: now, clock_out: null, source: "self", note: null });
    } else {
      const open = this.hrAtt.filter((a) => a.employee_id === me && a.clock_in && !a.clock_out && Date.parse(a.clock_in) > Date.now() - 20 * 3600000).sort((a, b) => b.day.localeCompare(a.day))[0];
      if (!open) throw new DataError("INVALID", "you are not clocked in"); open.clock_out = now;
    }
  }
  async markAttendance(employeeId: string, day: string, status: AttStatus | "clear", clockIn?: string, clockOut?: string, note?: string) {
    this.hrEmp(employeeId);
    if (day > this.today()) throw new DataError("INVALID", "cannot mark a future day");
    this.hrAtt = this.hrAtt.filter((a) => !(a.employee_id === employeeId && a.day === day));
    if (status === "clear") return;
    let ci = status !== "absent" && clockIn ? this.hrIst(day, clockIn) : null, co = status !== "absent" && clockOut ? this.hrIst(day, clockOut) : null;
    if (ci && co && Date.parse(co) <= Date.parse(ci)) co = new Date(Date.parse(co) + 86400000).toISOString();
    this.hrAtt.push({ employee_id: employeeId, day, status, clock_in: ci, clock_out: co, source: "manager", note: note?.trim() || null });
  }
  async requestLeave(r: { employee_id?: string | null; kind: LeaveKind; from: string; to: string; half: boolean; reason?: string }): Promise<string> {
    const emp = r.employee_id || this.hrMe(); if (!emp) throw new DataError("INVALID", "your login is not linked to an employee record");
    this.hrEmp(emp);
    if (r.to < r.from) throw new DataError("INVALID", "invalid dates");
    if (r.half && r.from !== r.to) throw new DataError("INVALID", "a half day is one day");
    if (this.hrLeaves.some((l) => l.employee_id === emp && (l.status === "pending" || l.status === "approved") && l.from_day <= r.to && l.to_day >= r.from)) throw new DataError("INVALID", "there is already leave on those days");
    const off = new Set(this.hrRoster.filter((x) => x.employee_id === emp && x.off).map((x) => x.day));
    const days = leaveDays(r.from, r.to, r.half, off); if (days <= 0) throw new DataError("INVALID", "those days are all week-offs");
    const id = this.id("leave");
    this.hrLeaves.push({ id, employee_id: emp, kind: r.kind, from_day: r.from, to_day: r.to, half: r.half, days, reason: r.reason?.trim() || null, status: "pending", decision_note: null, created_at: new Date().toISOString() });
    return id;
  }
  async decideLeave(id: string, approve: boolean, note?: string) {
    const l = this.hrLeaves.find((x) => x.id === id);
    if (!l || l.status !== "pending") throw new DataError("INVALID", "that request is not waiting for a decision");
    l.status = approve ? "approved" : "rejected"; l.decision_note = note?.trim() || null;
  }
  async cancelLeave(id: string) {
    const l = this.hrLeaves.find((x) => x.id === id); if (!l) throw new DataError("NOT_FOUND", "leave not found");
    if (l.status !== "pending" && l.status !== "approved") throw new DataError("INVALID", "that leave is already closed");
    if (l.status === "approved" && l.from_day <= this.today()) throw new DataError("INVALID", "that leave has already started");
    l.status = "cancelled";
  }
  async saveHrSettings(s: HrSettings) { this.hrSet = { leave_allowance: { ...s.leave_allowance }, late_grace_min: s.late_grace_min }; }

  // ---- payroll, reviews and hiring (demo store) ----
  private payProfiles: PayProfile[] = [];
  private paySet: PaySettings = { ...DEFAULT_PAY_SETTINGS };
  private payAdv: Advance[] = [];
  private payRuns: { run: PayRun; slips: Slip[] }[] = [];
  private hrReviews: Review[] = [];
  private hireOpenings: Opening[] = [];
  private hireCands: Candidate[] = [];
  private pm(m: string) { return m.slice(0, 7) + "-01"; }
  async getPayroll(month: string): Promise<PayData> {
    this.needHotel(); const m = this.pm(month); const r = this.payRuns.find((x) => x.run.month === m);
    return JSON.parse(JSON.stringify({ settings: this.paySet, profiles: this.payProfiles, advances: this.payAdv, run: r?.run ?? null, slips: r?.slips ?? [] }));
  }
  async savePayProfile(employeeId: string, p: PayProfile) {
    this.hrEmp(employeeId);
    const np: PayProfile = { ...blankProfile(employeeId), ...p, employee_id: employeeId, bank_ifsc: p.bank_ifsc ? p.bank_ifsc.toUpperCase() : null };
    const i = this.payProfiles.findIndex((x) => x.employee_id === employeeId); if (i >= 0) this.payProfiles[i] = np; else this.payProfiles.push(np);
  }
  async savePaySettings(s: PaySettings) { this.paySet = { ...s }; }
  async addAdvance(employeeId: string, amount: number, monthly: number, note?: string) {
    this.hrEmp(employeeId); if (!(amount > 0) || !(monthly > 0)) throw new DataError("INVALID", "enter the amount and the monthly recovery");
    const id = this.id("adv"); this.payAdv.unshift({ id, employee_id: employeeId, amount, given_on: this.today(), monthly: Math.min(monthly, amount), recovered: 0, note: note?.trim() || null, closed: false }); return id;
  }
  async closeAdvance(id: string) { const a = this.payAdv.find((x) => x.id === id); if (a) a.closed = true; }
  async finalizePayrun(month: string, slips: Slip[]) {
    const m = this.pm(month);
    if (!slips.length) throw new DataError("INVALID", "no payslips to save");
    if (this.payRuns.some((x) => x.run.month === m)) throw new DataError("INVALID", "this month is already finalised");
    for (const x of slips) { this.hrEmp(x.employee_id); if (x.net < 0 || Math.abs(x.gross - x.deductions - x.net) > 1) throw new DataError("INVALID", "a payslip does not add up"); }
    for (const x of slips) for (const r of x.advance_recoveries) { const a = this.payAdv.find((y) => y.id === r.id); if (a) { a.recovered += r.amount; a.closed = a.recovered >= a.amount; } }
    this.payRuns.push({ run: { id: this.id("run"), month: m, status: "final", paid_on: null, totals: { gross: slips.reduce((n, x) => n + x.gross, 0), deductions: slips.reduce((n, x) => n + x.deductions, 0), net: slips.reduce((n, x) => n + x.net, 0), people: slips.length } }, slips: JSON.parse(JSON.stringify(slips)) });
  }
  async markPayrunPaid(month: string, on: string) {
    const r = this.payRuns.find((x) => x.run.month === this.pm(month) && x.run.status === "final"); if (!r) throw new DataError("INVALID", "nothing to mark as paid");
    r.run.status = "paid"; r.run.paid_on = on || this.today();
  }
  async reopenPayrun(month: string) {
    const i = this.payRuns.findIndex((x) => x.run.month === this.pm(month)); if (i < 0) throw new DataError("INVALID", "that month is not finalised");
    if (this.payRuns[i].run.status === "paid") throw new DataError("INVALID", "a paid month cannot be reopened");
    for (const x of this.payRuns[i].slips) for (const r of x.advance_recoveries) { const a = this.payAdv.find((y) => y.id === r.id); if (a) { a.recovered = Math.max(0, a.recovered - r.amount); a.closed = false; } }
    this.payRuns.splice(i, 1);
  }
  async getMyPayslips(): Promise<MySlip[]> {
    const me = this.hrMe(); if (!me) return [];
    return readMySlips(this.payRuns.slice().sort((a, b) => b.run.month.localeCompare(a.run.month)).flatMap((r) => r.slips.filter((s) => s.employee_id === me).map((s) => ({ month: r.run.month, status: r.run.status, paid_on: r.run.paid_on, data: s, net: s.net }))));
  }
  async getReviews(month: string): Promise<Review[]> {
    const to = this.pm(month), d = new Date(to + "T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() - 5); const from = d.toISOString().slice(0, 10);
    return JSON.parse(JSON.stringify(this.hrReviews.filter((r) => r.month >= from && r.month <= to)));
  }
  async saveReview(employeeId: string, month: string, ratings: Review["ratings"], note?: string) {
    this.hrEmp(employeeId);
    for (const [k, v] of Object.entries(ratings)) if (!["punctuality", "quality", "attitude", "teamwork"].includes(k) || !(typeof v === "number" && v >= 1 && v <= 5)) throw new DataError("INVALID", "ratings are 1 to 5");
    const m = this.pm(month); const r: Review = { employee_id: employeeId, month: m, ratings: { ...ratings }, note: note?.trim() || null, by: "You" };
    const i = this.hrReviews.findIndex((x) => x.employee_id === employeeId && x.month === m); if (i >= 0) this.hrReviews[i] = r; else this.hrReviews.push(r);
  }
  async getHiring(): Promise<Hiring> { return JSON.parse(JSON.stringify({ openings: this.hireOpenings, candidates: this.hireCands })); }
  async saveOpening(o: { id?: string; title: string; department: string; positions: number; status: "open" | "closed"; notes?: string | null }) {
    if (!o.title.trim()) throw new DataError("INVALID", "job title is required");
    const n: Opening = { id: o.id || this.id("open"), title: o.title.trim(), department: o.department || "other", positions: Math.max(1, o.positions || 1), status: o.status, notes: o.notes?.trim() || null };
    const i = this.hireOpenings.findIndex((x) => x.id === n.id); if (i >= 0) this.hireOpenings[i] = n; else this.hireOpenings.unshift(n); return n.id;
  }
  async deleteOpening(id: string) { this.hireOpenings = this.hireOpenings.filter((o) => o.id !== id); this.hireCands = this.hireCands.filter((c) => c.opening_id !== id); }
  async saveCandidate(c: { id?: string; opening_id: string; name: string; phone?: string | null; source?: string | null; stage?: Stage; interview_on?: string | null; expected_pay?: string | null; notes?: string | null }) {
    if (!c.name.trim()) throw new DataError("INVALID", "name is required");
    if (!this.hireOpenings.some((o) => o.id === c.opening_id)) throw new DataError("NOT_FOUND", "opening not found");
    const n: Candidate = { id: c.id || this.id("cand"), opening_id: c.opening_id, name: c.name.trim(), phone: c.phone?.trim() || null, source: c.source?.trim() || null, stage: c.stage ?? "applied", interview_on: c.interview_on || null, expected_pay: c.expected_pay?.trim() || null, notes: c.notes?.trim() || null };
    const i = this.hireCands.findIndex((x) => x.id === n.id); if (i >= 0) this.hireCands[i] = n; else this.hireCands.unshift(n); return n.id;
  }
  async setCandidateStage(id: string, stage: Stage) {
    if (!STAGES.includes(stage)) throw new DataError("INVALID", "invalid stage");
    const c = this.hireCands.find((x) => x.id === id); if (!c) throw new DataError("NOT_FOUND", "candidate not found"); c.stage = stage;
  }
  async deleteCandidate(id: string) { this.hireCands = this.hireCands.filter((c) => c.id !== id); }
  // ---- guest wifi (demo)
  private wifiSettings: WifiSettings = { ...DEFAULT_WIFI };
  private wifiVouchers: WifiVoucher[] = [];
  private wifiAttempts: WifiAttempt[] = [];
  private seedWifi() {
    this.wifiSettings = { ...DEFAULT_WIFI, enabled: true, welcome: "Welcome! Log in with your room number and surname.", portal_code: "demo1234ab", has_key: true };
    this.wifiVouchers.push({ id: this.id("wv"), label: "Wedding hall", username: "wedding1", secret: "party2026", expires_at: new Date(Date.now() + 30 * 3600e3).toISOString(), revoked: false, created_at: new Date().toISOString() });
  }
  private wifiData(): WifiData {
    const hh = this.hotel; const out = (hh?.checkout_time ?? "12:00").slice(0, 5);
    const guests = this.res.filter((r) => r.status === "checked_in" && r.roomId).map((r) => {
      const rm = this.rooms.find((x) => x.id === r.roomId)!; const g = this.guests.find((x) => x.id === r.guestId)!;
      const until = new Date(new Date(`${r.checkOut}T${out}:00`).getTime() + this.wifiSettings.grace_hours * 3600e3).toISOString();
      return { room: rm.number, guest: g.name, surname: surnameOf(g.name), code: stayCode(r.id), until, reservation_id: r.id };
    }).sort((a, b) => a.room.localeCompare(b.room, undefined, { numeric: true }));
    return JSON.parse(JSON.stringify({ settings: this.wifiSettings, guests, vouchers: this.wifiVouchers, attempts: this.wifiAttempts.slice().reverse().slice(0, 40) }));
  }
  async getWifi(): Promise<WifiData> { return this.wifiData(); }
  async saveWifiSettings(s: Pick<WifiSettings, "enabled" | "mode" | "max_devices" | "grace_hours" | "login_url" | "welcome">): Promise<void> {
    if (s.mode !== "surname" && s.mode !== "code") throw new DataError("INVALID", "invalid mode");
    if (s.login_url && !/^https?:\/\//i.test(s.login_url)) throw new DataError("INVALID", "the gateway login address must start with http:// or https://");
    this.wifiSettings = { ...this.wifiSettings, ...s, max_devices: Math.min(10, Math.max(1, Math.round(s.max_devices))), grace_hours: Math.min(24, Math.max(0, Math.round(s.grace_hours))), portal_code: this.wifiSettings.portal_code ?? "demo1234ab" };
  }
  async newWifiKey(): Promise<string> { this.wifiSettings = { ...this.wifiSettings, has_key: true }; return "wk_demo" + Math.random().toString(16).slice(2).padEnd(24, "0").slice(0, 24); }
  async addWifiVoucher(v: { label: string; hours: number; username?: string; secret?: string }): Promise<{ id: string; username: string; secret: string }> {
    if (!v.label.trim()) throw new DataError("INVALID", "give the voucher a name");
    if (!(v.hours >= 1 && v.hours <= 24 * 31)) throw new DataError("INVALID", "the voucher must last between 1 hour and 31 days");
    let u = wifiNorm(v.username ?? ""); if (!u) { do { u = "v" + String(10000 + Math.floor(Math.random() * 90000)); } while (this.wifiVouchers.some((x) => x.username === u)); }
    if (u.length < 2 || u.length > 40) throw new DataError("INVALID", "the voucher user name must be 2 to 40 letters or digits");
    if (this.wifiData().guests.some((g) => wifiNorm(g.room) === u)) throw new DataError("INVALID", "that name is a room number");
    const secret = (v.secret ?? "").trim() || Math.random().toString(16).slice(2, 8);
    if (wifiNorm(secret).length < 4) throw new DataError("INVALID", "the voucher secret needs at least 4 letters or digits");
    const old = this.wifiVouchers.find((x) => x.username === u); const rec: WifiVoucher = { id: old?.id ?? this.id("wv"), label: v.label.trim().slice(0, 80), username: u, secret, expires_at: new Date(Date.now() + v.hours * 3600e3).toISOString(), revoked: false, created_at: new Date().toISOString() };
    if (old) Object.assign(old, rec); else this.wifiVouchers.push(rec);
    return { id: rec.id, username: u, secret };
  }
  async revokeWifiVoucher(id: string): Promise<void> { const v = this.wifiVouchers.find((x) => x.id === id); if (!v) throw new DataError("NOT_FOUND", "voucher not found"); v.revoked = true; }
  async testWifiLogin(user: string, secret: string): Promise<{ ok: boolean; message: string }> {
    const u = wifiNorm(user); const cut = Date.now() - 15 * 60e3;
    const fails = this.wifiAttempts.filter((a) => !a.ok && a.who === u && new Date(a.at).getTime() > cut).length;
    const r = checkLogin(this.wifiData(), user, secret, new Date(), fails);
    if (u) this.wifiAttempts.push({ who: u, ok: r.ok, at: new Date().toISOString() });
    if (r.ok) return { ok: true, message: `Works. ${r.kind === "voucher" ? "Voucher" : "Guest"} ${r.name} would be let in.` };
    return { ok: false, message: r.reason === "locked" ? "Too many wrong tries. Locked for 15 minutes." : r.reason === "off" ? "Guest wifi login is not switched on." : "No match. The room has no guest staying now, or the secret is wrong." };
  }

  private seedPay() {
    const pay: Record<string, [string, number, number, number, boolean, boolean, boolean, boolean]> = { // type, basic, hra, other, pf, esi, pt, ot
      E001: ["monthly", 40000, 12000, 8000, true, false, true, false], E002: ["monthly", 24000, 7000, 4000, true, false, true, false], E003: ["monthly", 15000, 4000, 2000, true, true, false, true],
      E004: ["monthly", 14000, 3500, 1500, true, true, false, true], E005: ["daily", 520, 0, 0, false, true, false, true], E006: ["monthly", 12000, 3000, 1000, true, true, false, true],
      E007: ["monthly", 30000, 9000, 5000, true, false, true, false], E008: ["monthly", 13000, 3000, 1000, false, true, false, true], E009: ["monthly", 14000, 3000, 1000, true, true, false, true],
    };
    for (const e of this.hrEmps) { const p = pay[e.code]; if (!p) continue; this.payProfiles.push({ ...blankProfile(e.id), pay_type: p[0] as "monthly" | "daily", basic: p[1], hra: p[2], other: p[3], pf: p[4], esi: p[5], pt: p[6], ot_eligible: p[7], bank_holder: e.name, bank_account: "5010" + String(1000000 + this.payProfiles.length * 7919).slice(-7), bank_ifsc: "HDFC0001234" }); }
    const e5 = this.hrEmps.find((e) => e.code === "E005")!; this.payAdv.push({ id: this.id("adv"), employee_id: e5.id, amount: 6000, given_on: addDays(this.today(), -20), monthly: 1500, recovered: 0, note: "Medical", closed: false });
    const op = (title: string, department: string, positions: number) => { const id = this.id("open"); this.hireOpenings.push({ id, title, department, positions, status: "open", notes: null }); return id; };
    const o1 = op("Room attendant", "housekeeping", 2), o2 = op("Night receptionist", "front_desk", 1);
    const c = (opening_id: string, name: string, stage: Stage, source: string, phone: string, interview_on: string | null = null) => this.hireCands.push({ id: this.id("cand"), opening_id, name, phone, source, stage, interview_on, expected_pay: null, notes: null });
    c(o1, "Geeta Rani", "interview", "Walk-in", "9811200011", addDays(this.today(), 2)); c(o1, "Mohan Lal", "shortlisted", "Referral", "9811200012"); c(o1, "Sarita", "applied", "Job app", "9811200013"); c(o2, "Neha Arora", "offer", "Job app", "9811200014"); c(o2, "Vikas", "rejected", "Walk-in", "9811200015");
    const t = this.today(); for (const e of this.hrEmps.slice(0, 7)) this.hrReviews.push({ employee_id: e.id, month: this.pm(addDays(t.slice(0, 7) + "-01", -1)), ratings: { punctuality: 3 + (e.name.length % 3), quality: 4, attitude: 4 + (e.name.length % 2), teamwork: 4 }, note: null, by: "Meera Kapoor" });
  }
  /** Demo people: a small hotel team with two weeks of roster and attendance, one pending leave, and a few papers running out. */
  private seedHr() {
    const today = this.today();
    const sh = (name: string, starts: string, ends: string, department: Shift["department"] = null) => { const id = this.id("shift"); this.hrShifts.push({ id, name, starts, ends, department }); return id; };
    const morning = sh("Morning", "07:00", "15:00"), evening = sh("Evening", "15:00", "23:00"), night = sh("Night", "22:00", "06:00", "security");
    type P = [string, string, Employee["department"], Employee["employment"], string, number, "morning" | "evening" | "night", string?];
    const people: P[] = [
      ["Meera Kapoor", "General manager", "management", "permanent", "2024-04-01", 6, "morning", "me"], ["Rohit Sharma", "Front office manager", "front_desk", "permanent", "2024-08-12", 0, "morning"],
      ["Priya Nair", "Receptionist", "front_desk", "permanent", "2025-02-03", 2, "evening"], ["Sunita Devi", "Housekeeping supervisor", "housekeeping", "permanent", "2023-11-20", 3, "morning"],
      ["Kamla Bai", "Room attendant", "housekeeping", "daily_wage", "2026-06-15", 5, "morning"], ["Anil Kumar", "Room attendant", "housekeeping", "permanent", "2025-09-01", 1, "morning"],
      ["Imran Qureshi", "Head chef", "kitchen", "permanent", "2024-01-10", 2, "morning"], ["Deepak Singh", "Restaurant steward", "restaurant", "contract", "2026-03-01", 4, "evening"],
      ["Ramesh Yadav", "Security guard", "security", "permanent", "2023-07-05", 6, "night"],
    ];
    const near = addDays(today, 12), past = addDays(today, -20), far = addDays(today, 400);
    const docs = (i: number) => [{ kind: "id_proof" as const, on_file: i !== 4, expires_on: null }, { kind: "address_proof" as const, on_file: i % 2 === 0, expires_on: null },
      { kind: "police_verification" as const, on_file: i >= 3, expires_on: i === 8 ? near : i === 6 ? past : far }, { kind: "photo" as const, on_file: true, expires_on: null }, { kind: "contract" as const, on_file: i !== 7, expires_on: i === 7 ? addDays(today, 25) : null }];
    people.forEach((p, i) => { const id = this.id("emp"); this.hrEmps.push({ id, code: "E" + String(i + 1).padStart(3, "0"), name: p[0], phone: "98" + String(11000100 + i * 37).padStart(8, "0"), email: null, address: i % 3 === 0 ? "Delhi" : null, emergency_name: i % 2 ? "Family" : null, emergency_phone: i % 2 ? "9811199999" : null, title: p[1], department: p[2], employment: p[3], joined_on: p[4], left_on: null, status: i === 8 ? "active" : "active", user_id: p[7] === "me" ? this.staff[0]?.id ?? null : null, docs: docs(i), notes: null }); });
    const days = eachDay(addDays(today, -14), addDays(today, 7));
    const shiftOf = { morning, evening, night };
    this.hrEmps.forEach((e, i) => {
      const p = people[i];
      for (const d of days) {
        const dow = (new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10))).getUTCDay() + 6) % 7; // Monday = 0
        if (dow === p[5]) this.hrRoster.push({ employee_id: e.id, day: d, shift_id: null, off: true }); else this.hrRoster.push({ employee_id: e.id, day: d, shift_id: shiftOf[p[6]], off: false });
      }
    });
    const startOf = (sid: string) => this.hrShifts.find((s) => s.id === sid)!.starts;
    let k = 0;
    for (const r of this.hrRoster) {
      if (r.off || r.day >= today) continue; k++;
      const e = this.hrEmps.find((x) => x.id === r.employee_id)!; const st = startOf(r.shift_id!); const [h, m] = st.split(":").map(Number);
      const late = k % 11 === 0 ? 24 : k % 5 === 0 ? 6 : 0, extra = k % 9 === 0 ? 75 : 0;
      if (e.code === "E005" && k % 13 === 0) { this.hrAtt.push({ employee_id: e.id, day: r.day, status: "absent", clock_in: null, clock_out: null, source: "manager", note: "Did not come" }); continue; }
      if (e.code === "E006" && k % 17 === 0) { this.hrAtt.push({ employee_id: e.id, day: r.day, status: "half_day", clock_in: this.hrIst(r.day, st), clock_out: null, source: "manager", note: "Left at noon" }); continue; }
      const inMin = h * 60 + m + late, shiftLen = (this.hrShifts.find((s) => s.id === r.shift_id)!.ends > st ? 480 : 480) + extra;
      const t = (mm: number) => `${String(Math.floor((mm % 1440) / 60)).padStart(2, "0")}:${String(mm % 60).padStart(2, "0")}`;
      this.hrAtt.push({ employee_id: e.id, day: r.day, status: "present", clock_in: this.hrIst(r.day, t(inMin)), clock_out: new Date(Date.parse(this.hrIst(r.day, t(inMin))) + shiftLen * 60000).toISOString(), source: "self", note: null });
    }
    // today: the morning team is already in; the general manager (the demo user) can clock in herself
    const nowIso = new Date().toISOString();
    for (const e of this.hrEmps) {
      const r = this.hrRoster.find((x) => x.employee_id === e.id && x.day === today);
      if (r && !r.off && r.shift_id === morning && e.code !== "E001") this.hrAtt.push({ employee_id: e.id, day: today, status: "present", clock_in: this.hrIst(today, "07:" + String(2 + (this.hrAtt.length % 9)).padStart(2, "0")), clock_out: null, source: "self", note: null });
    }
    void nowIso;
    const L = (code: string, kind: LeaveKind, from: string, to: string, status: Leave["status"], reason: string, half = false) => { const e = this.hrEmps.find((x) => x.code === code)!; const off = new Set(this.hrRoster.filter((x) => x.employee_id === e.id && x.off).map((x) => x.day)); this.hrLeaves.push({ id: this.id("leave"), employee_id: e.id, kind, from_day: from, to_day: to, half, days: leaveDays(from, to, half, off), reason, status, decision_note: null, created_at: new Date().toISOString() }); };
    L("E003", "casual", addDays(today, 3), addDays(today, 4), "approved", "Cousin's wedding");
    L("E005", "sick", addDays(today, 1), addDays(today, 1), "pending", "Fever");
    L("E006", "earned", addDays(today, -9), addDays(today, -7), "approved", "Village visit");
    // someone on approved leave is not rostered on those days
    this.hrRoster = this.hrRoster.filter((r) => !this.hrLeaves.some((l) => l.status === "approved" && l.employee_id === r.employee_id && l.from_day <= r.day && r.day <= l.to_day) || r.day < today);
    this.hrAtt = this.hrAtt.filter((a) => !this.hrLeaves.some((l) => l.status === "approved" && l.employee_id === a.employee_id && l.from_day <= a.day && a.day <= l.to_day));
    L("E007", "casual", addDays(today, 6), addDays(today, 6), "pending", "Half day for bank work", true);
  }

  async getGuestHistory(guestId: string): Promise<GuestVisit[]> {
    this.needHotel();
    return this.res.filter((r) => r.guestId === guestId)
      .sort((a, b) => b.checkIn.localeCompare(a.checkIn))
      .map((r) => {
        const st = this.stays.find((x) => x.resId === r.id);
        const inv = st ? this.folios.find((f) => f.stayId === st.id)?.invoice ?? null : null;
        return { reservation_id: r.id, check_in: r.checkIn, check_out: r.checkOut, status: r.status,
          room_number: this.rooms.find((x) => x.id === (st?.roomId ?? r.roomId))?.number ?? null,
          type_name: this.types.find((t) => t.id === r.typeId)?.name ?? "", invoice_no: inv && !inv.provisional ? inv.invoice_no : null, total: inv ? inv.total : null };
      });
  }

  /** For tests and demos: a staff member who can be given cleaning work. */
  addStaffMember(name: string, role = "housekeeping"): string {
    const id = this.id("staff"); this.staff.push({ id, name, role }); return id;
  }

  async hkAssign(taskId: string, userId: string | null) {
    this.needHotel();
    const t = this.hk.find((x) => x.id === taskId);
    if (!t) throw new DataError("NOT_FOUND", "task not found");
    if (t.status === "done") throw new DataError("INVALID", "this room is already cleaned");
    if (userId !== null && !this.staff.some((s) => s.id === userId && s.role !== "accountant")) throw new DataError("INVALID", "that person cannot be given cleaning work");
    t.assignedTo = userId;
  }

  async hkFinish(taskId: string) {
    const t = this.hk.find((x) => x.id === taskId);
    if (!t) throw new DataError("NOT_FOUND", "task not found");
    if (t.status !== "done") { t.status = "done"; t.doneAt = new Date().toISOString(); t.doneBy = this.staff[0]?.id ?? null; /* in-browser copy: the person here is the owner */ }
    this.rooms.find((r) => r.id === t.roomId)!.dirty = false;
  }

  async addRooms(input: NewRooms): Promise<string[]> {
    this.needHotel();
    if (!Number.isInteger(input.floor) || input.floor < 0 || input.floor > 99) throw new DataError("INVALID", "floor must be between 0 and 99");
    if (!Number.isInteger(input.count) || input.count < 1 || input.count > 40) throw new DataError("INVALID", "add between 1 and 40 rooms at a time");
    if (!this.types.some((t) => t.id === input.typeId)) throw new DataError("INVALID", "pick a room type");
    const out: string[] = [];
    let i = Math.max(0, ...this.rooms.filter((r) => r.floor === input.floor).map((r) => Number(r.number.slice(String(input.floor).length)) || 0));
    for (let k = 0; k < input.count; k++) {
      let num: string;
      do { i++; num = roomNumber(input.floor, i); } while (this.rooms.some((r) => r.number === num));
      this.rooms.push({ id: this.id("room"), number: num, floor: input.floor, typeId: input.typeId, outOfOrder: false, dirty: false, lockNo: null, lastDai: null });
      out.push(num);
    }
    return out;
  }

  async removeRoom(roomId: string) {
    const room = this.rooms.find((r) => r.id === roomId);
    if (!room) throw new DataError("NOT_FOUND", "No such room.");
    if (this.res.some((r) => r.roomId === roomId) || this.stays.some((s) => s.roomId === roomId)) {
      throw new DataError("INVALID", `Room ${room.number} has bookings or stays on record, so it cannot be removed. Mark it out of order instead.`);
    }
    this.rooms = this.rooms.filter((r) => r.id !== roomId);
    this.hk = this.hk.filter((t) => t.roomId !== roomId);
  }

  async setRoomType(roomId: string, typeId: string) {
    const room = this.rooms.find((r) => r.id === roomId);
    if (!room) throw new DataError("NOT_FOUND", "No such room.");
    if (!this.types.some((t) => t.id === typeId)) throw new DataError("INVALID", "pick a room type");
    room.typeId = typeId;
  }

  // ───── Stage 1.6 ─────
  async getReport(from: Day, to: Day): Promise<ReportData> {
    this.needHotel();
    if (from > to) throw new DataError("INVALID", "The start date is after the end date.");
    const today = this.today();
    const board = await this.listRoomBoard();
    const dues: Array<{ room_number: string; guest_name: string; balance: number }> = [];
    for (const r of board.filter((x) => x.status === "in_house" && x.stay_id)) {
      const f = await this.getFolio(r.stay_id!);
      dues.push({ room_number: r.number, guest_name: r.guest_name ?? "", balance: f.balance });
    }
    return buildReport({
      from, to, board,
      arrivalsToday: this.res.filter((r) => r.status === "booked" && r.checkIn === today).length,
      payments: [...this.folios.flatMap((f) => f.payments.filter((p) => p.mode !== "advance").map((p) => ({ kind: p.kind, mode: p.mode as PaymentMode, amount: p.amount, day: istDay(p.received_at) }))),
        ...this.advs.filter((a) => a.kind === "advance" || a.kind === "refund").map((a) => ({ kind: (a.kind === "advance" ? "payment" : "refund") as "payment" | "refund", mode: a.mode as PaymentMode, amount: a.amount, day: istDay(a.received_at) }))],
      charges: this.folios.flatMap((f) => f.charges.filter((c) => !c.voided).map((c) => ({ category: c.category, amount: c.amount, day: c.charge_date }))),
      invoices: this.folios.flatMap((f) => (f.invoice ? [{ ...f.invoice, igst: 0, day: istDay(f.invoice.issued_at) }] : [])),
      dues,
    }, today);
  }

  // ───── Stage 1.8: day close and export (same rules as 0008_day_close.sql) ─────
  async listDayCloses(limit = 60): Promise<DayClose[]> {
    this.needHotel();
    return [...this.closes].sort((a, b) => b.business_date.localeCompare(a.business_date)).slice(0, limit);
  }

  async closeDay(input: NewDayClose): Promise<DayClose> {
    this.needHotel();
    const d = input.business_date;
    if (!d) throw new DataError("INVALID", "business_date is required");
    if (d > this.today()) throw new DataError("INVALID", "a day that has not started cannot be closed");
    if (this.closes.some((c) => c.business_date === d)) throw new DataError("INVALID", `day ${d} is already closed`);
    if (input.counted_cash === undefined || input.counted_cash === null || Number.isNaN(Number(input.counted_cash)))
      throw new DataError("INVALID", "counted_cash is required (enter 0 if no cash was handled)");
    if (Number(input.counted_cash) < 0) throw new DataError("INVALID", "counted_cash must be 0 or more");
    const opening = Number(input.opening_float ?? 0), petty = Number(input.petty_cash ?? 0);
    if (Number.isNaN(opening) || opening < 0) throw new DataError("INVALID", "opening_float must be 0 or more");
    if (Number.isNaN(petty) || petty < 0) throw new DataError("INVALID", "petty_cash must be 0 or more");
    const rep = await this.getReport(d, d);
    const expected = this.r2(opening - petty + (rep.collected.by_mode.find((m) => m.mode === "cash")?.amount ?? 0));
    const counted = Number(input.counted_cash);
    const close: DayClose = {
      business_date: d, closed_at: new Date().toISOString(),
      summary: {
        by_mode: rep.collected.by_mode, received: rep.collected.received, refunded: rep.collected.refunded, net: rep.collected.net,
        sales: rep.sales.by_category, sales_taxable: rep.sales.taxable,
        invoices: { count: rep.invoices.count, taxable: rep.invoices.taxable, cgst: rep.invoices.cgst, sgst: rep.invoices.sgst, igst: rep.invoices.igst, total: rep.invoices.total },
        opening_float: opening, petty_cash: petty,
        expected_cash: expected, counted_cash: counted, difference: this.r2(counted - expected), dues_at_close: rep.dues.total,
        note: input.note?.trim() || null,
      },
    };
    this.closes.push(close);
    return JSON.parse(JSON.stringify(close));
  }

  async reopenDay(day: Day, reason: string) {
    this.needHotel();
    if (!reason?.trim()) throw new DataError("INVALID", "a reason is required to reopen a day");
    if (!this.closes.some((c) => c.business_date === day)) throw new DataError("INVALID", `day ${day} is not closed`);
    this.closes = this.closes.filter((c) => c.business_date !== day);
  }

  async getExport(from: Day, to: Day): Promise<ExportData> {
    this.needHotel();
    if (from > to) throw new DataError("INVALID", "The start date is after the end date.");
    const ist = (iso: string) => new Date(Date.parse(iso) + 5.5 * 3600 * 1000).toISOString();
    const out: ExportData = { payments: [], invoices: [], charges: [] };
    for (const f of this.folios) {
      const d = this.describe("stay", f.stayId);
      const base = { room: d.room ?? "", guest: d.guest ?? "" };
      for (const p of f.payments.filter((x) => x.mode !== "advance")) {
        const day = istDay(p.received_at);
        if (day >= from && day <= to) out.payments.push({ day, time: ist(p.received_at).slice(11, 16), ...base, kind: p.kind, mode: p.mode, amount: p.amount, reference: p.reference ?? "", staff: "Front desk" });
      }
      for (const c of f.charges) {
        if (!c.voided && c.charge_date >= from && c.charge_date <= to)
          out.charges.push({ day: c.charge_date, ...base, category: c.category, description: c.description, amount: c.amount, gst_rate: c.gst_rate, tax: this.lineTax(c) });
      }
      if (f.invoice && !f.invoice.provisional) {
        const day = istDay(f.invoice.issued_at);
        if (day >= from && day <= to) out.invoices.push({ day, invoice_no: f.invoice.invoice_no, ...base, guest: f.invoice.customer_name, gstin: f.invoice.customer_gstin ?? "",
          taxable: f.invoice.taxable, cgst: f.invoice.cgst, sgst: f.invoice.sgst, igst: 0, total: f.invoice.total });
      }
    }
    out.payments.sort((a, b) => a.day.localeCompare(b.day) || a.time.localeCompare(b.time));
    out.invoices.sort((a, b) => a.invoice_no.localeCompare(b.invoice_no));
    out.charges.sort((a, b) => a.day.localeCompare(b.day) || a.room.localeCompare(b.room));
    return out;
  }

  // ───── Stage 1.9: staff card register and guest IDs (same rules as 0009_staff_cards_guest_ids.sql) ─────
  async listStaffCards(): Promise<StaffCard[]> {
    this.needHotel();
    return JSON.parse(JSON.stringify([...this.staffCards].sort((a, b) => (a.status === "active" ? 0 : 1) - (b.status === "active" ? 0 : 1) || a.holder.localeCompare(b.holder))));
  }

  private checkCard(c: Pick<StaffCard, "holder" | "card_type" | "card_id" | "floor" | "hours_from" | "hours_to">) {
    if (!c.holder.trim()) throw new DataError("INVALID", "the holder's name is required");
    if (!["master", "building", "floor", "group", "emergency", "housekeeping", "other"].includes(c.card_type)) throw new DataError("INVALID", "unknown card type");
    if (c.card_type === "floor" && (c.floor === null || c.floor === undefined)) throw new DataError("INVALID", "a floor card needs a floor");
    if (!!c.hours_from !== !!c.hours_to) throw new DataError("INVALID", "operating hours need both a start and an end");
    if (c.card_id && (c.card_id.trim().length < 4 || c.card_id.trim().length > 16)) throw new DataError("INVALID", "the card ID must be 4 to 16 characters");
  }

  async addStaffCard(input: NewStaffCard): Promise<string> {
    this.needHotel();
    const card: StaffCard = {
      id: this.id("sc"), holder: (input.holder ?? "").trim(), card_type: input.card_type, label: input.label?.trim() || null,
      card_id: input.card_id?.trim() || null, floor: input.floor ?? null, valid_until: input.valid_until || null,
      hours_from: input.hours_from || null, hours_to: input.hours_to || null, public_doors: !!input.public_doors, deadbolt: !!input.deadbolt,
      memo: input.memo?.trim() || null, status: "active", status_note: null, status_changed_at: new Date().toISOString(), block_card_made_at: null, blocked_doors: [], created_at: new Date().toISOString(),
    };
    this.checkCard(card);
    this.staffCards.push(card);
    return card.id;
  }

  async updateStaffCard(id: string, patch: Partial<NewStaffCard>): Promise<void> {
    this.needHotel();
    const c = this.staffCards.find((x) => x.id === id);
    if (!c) throw new DataError("NOT_FOUND", "card not found");
    const next: StaffCard = { ...c };
    for (const k of ["holder", "card_type", "floor", "valid_until", "hours_from", "hours_to", "public_doors", "deadbolt"] as const) if (k in patch) (next as any)[k] = (patch as any)[k] ?? (k === "public_doors" || k === "deadbolt" ? false : null);
    for (const k of ["label", "card_id", "memo"] as const) if (k in patch) next[k] = (patch[k] ?? "").toString().trim() || null;
    if ("holder" in patch) next.holder = (patch.holder ?? "").trim();
    next.hours_from = next.hours_from || null; next.hours_to = next.hours_to || null;
    this.checkCard(next);
    Object.assign(c, next);
  }

  async setStaffCardStatus(id: string, status: StaffCardStatus, note?: string): Promise<void> {
    this.needHotel();
    const c = this.staffCards.find((x) => x.id === id);
    if (!c) throw new DataError("NOT_FOUND", "card not found");
    if (!["active", "returned", "lost"].includes(status)) throw new DataError("INVALID", "unknown status");
    if (status !== c.status) c.status_changed_at = new Date().toISOString();
    c.status = status;
    c.status_note = note?.trim() || null;
  }

  async markBlockCardMade(id: string): Promise<void> {
    this.needHotel();
    const c = this.staffCards.find((x) => x.id === id);
    if (!c) throw new DataError("NOT_FOUND", "card not found");
    c.block_card_made_at = new Date().toISOString();
  }

  async setBlockedDoors(id: string, doors: string[]): Promise<void> {
    this.needHotel();
    const c = this.staffCards.find((x) => x.id === id);
    if (!c) throw new DataError("NOT_FOUND", "card not found");
    c.blocked_doors = [...new Set(doors)];
  }

  // ───────── Form C, booking request link, guest self check-in (demo copy of the 0037 rules) ─────────
  private publicSlug: string | null = null;
  private bookingRequests: BookingRequest[] = [];
  private cleanFormC(p?: FormCData | null): FormCData {
    const keys = ["dob", "passport_issue_place", "passport_issue_date", "passport_expiry", "visa_no", "visa_type", "visa_issue_place", "visa_issue_date", "visa_expiry", "arrived_from", "arrival_date", "arrival_port", "purpose", "next_destination", "home_address", "profession"];
    const out: Record<string, string> = {};
    for (const k of keys) { const v = (p as any)?.[k]; if (typeof v === "string" && v.trim()) out[k] = v.trim().slice(0, 200); }
    return out as FormCData;
  }
  async listFormC(): Promise<FormCRow[]> {
    this.needHotel();
    const out: FormCRow[] = [];
    for (const st of this.stays) {
      const res = this.res.find((r) => r.id === st.resId); const g = res && this.guests.find((x) => x.id === res.guestId);
      if (!g || !g.isForeign) continue;
      if (!st.open) continue;   // the demo keeps no check-out time; the live list also shows guests who left in the last 3 days
      const when = st.checkedInAt;
      out.push({ stay_id: st.id, guest_id: g.id, guest_name: g.name, room: this.rooms.find((r) => r.id === st.roomId)!.number, nationality: g.nationality ?? null,
        id_type: g.idType ?? null, id_number: g.idNumber ?? null, checked_in_at: when, in_house: st.open, form_c: g.formC ?? null });
    }
    return out.sort((a, b) => b.checked_in_at.localeCompare(a.checked_in_at));
  }
  async saveFormC(guestId: string, data: FormCData): Promise<void> {
    this.needHotel();
    const g = this.guests.find((x) => x.id === guestId);
    if (!g) throw new DataError("NOT_FOUND", "guest not found");
    g.formC = this.cleanFormC(data);
  }
  async getPublicSlug(): Promise<string> {
    this.needHotel();
    if (!this.publicSlug) this.publicSlug = (this.hotel!.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "hotel") + "-demo1";
    return this.publicSlug;
  }
  async listBookingRequests(): Promise<BookingRequest[]> { this.needHotel(); return [...this.bookingRequests].sort((a, b) => b.created_at.localeCompare(a.created_at)); }
  async setBookingRequestStatus(id: string, status: BookingRequestStatus): Promise<void> {
    const r = this.bookingRequests.find((x) => x.id === id);
    if (!r) throw new DataError("NOT_FOUND", "request not found");
    r.status = status;
  }
  async getCheckinLink(reservationId: string): Promise<CheckinLink> {
    this.needHotel();
    const r = this.res.find((x) => x.id === reservationId);
    if (!r?.checkinToken) throw new DataError("NOT_FOUND", "booking not found");
    return { token: r.checkinToken, done_at: r.preCheckin?.at ?? null, arrival_time: r.preCheckin?.arrival_time ?? null };
  }
  // the public side
  private engine: { enabled: boolean; confirm_mode: "instant" | "approve"; pay_mode: "hotel" | "online" | "both"; policy: string | null } = { enabled: false, confirm_mode: "approve", pay_mode: "hotel", policy: null };
  // Booking sites need the internet and Channex; the demo has none, so it shows an unconnected hotel.
  private sitePayouts: SitePayout[] = [];
  async getSitesOverview(): Promise<SitesOverview> {
    this.needHotel();
    return { linked: false, last_ok_at: null, last_error: null, pending: false, room_types: this.types.map((t) => ({ id: t.id, name: t.name, linked: false, rooms: this.rooms.filter((r) => r.typeId === t.id).length, max_adults: t.max_adults ?? 2 })), sites: [] };
  }
  async getSiteMoney(_from: Day, _to: Day): Promise<SiteMoneyRow[]> { this.needHotel(); return []; }
  async listSitePayouts(): Promise<SitePayout[]> { this.needHotel(); return [...this.sitePayouts]; }
  async addSitePayout(source: string, amount: number, paidOn: Day, note?: string): Promise<void> {
    this.needHotel();
    if (!(amount > 0)) throw new DataError("INVALID", "Enter the amount the site paid you.");
    throw new DataError("INVALID", "Choose a booking site that has sent you bookings.");
  }
  async deleteSitePayout(_id: string): Promise<void> { this.needHotel(); throw new DataError("INVALID", "Payment not found."); }
  async setRoomTypeAdults(typeId: string, adults: number): Promise<void> {
    this.needHotel();
    if (!(adults >= 1 && adults <= 10)) throw new DataError("INVALID", "Enter a number from 1 to 10.");
    const t = this.types.find((x) => x.id === typeId);
    if (t) t.max_adults = Math.floor(adults);
  }
  async getBookingEngine(): Promise<BookingEngineSettings> { this.needHotel(); return { ...this.engine, slug: await this.getPublicSlug() }; }
  async saveBookingEngine(p: Omit<BookingEngineSettings, "slug">): Promise<BookingEngineSettings> {
    this.needHotel();
    if (p.confirm_mode !== "instant" && p.confirm_mode !== "approve") throw new DataError("INVALID", "choose instant or approve");
    if (p.pay_mode !== "hotel") throw new DataError("INVALID", "Online payment needs a payment gateway, which is not connected yet. Choose pay at the hotel.");
    if (p.enabled && this.types.length === 0) throw new DataError("INVALID", "Add your room types first.");
    this.engine = { enabled: !!p.enabled, confirm_mode: p.confirm_mode, pay_mode: p.pay_mode, policy: p.policy?.trim().slice(0, 600) || null };
    return this.getBookingEngine();
  }
  async publicHotel(slug: string): Promise<PublicHotel | null> {
    if (!this.hotel || slug.trim().toLowerCase() !== this.publicSlug) return null;
    return { name: this.hotel.name, city: this.hotel.city ?? null, phone: this.hotel.phone ?? null, room_types: this.types.map((t) => ({ id: t.id, name: t.name })), engine: { ...this.engine } };
  }
  private webOpen(slug: string) {
    if (!this.hotel || slug.trim().toLowerCase() !== this.publicSlug) throw new DataError("INVALID", "This link is not valid.");
    if (!this.engine.enabled) throw new DataError("INVALID", "Online booking is not open for this hotel.");
  }
  private webOffer(t: RoomType, ci: Day, co: Day) {
    const pr = readPricing(this.hotel!.pricing);
    const q = webQuote(t.base_rate, ci, co, t.id, pr);
    const inService = this.rooms.filter((r) => r.typeId === t.id && !r.outOfOrder).length;
    const free = freeForStay(inService, this.res.filter((r) => r.typeId === t.id).map((r) => ({ status: r.status, check_in: r.checkIn, check_out: r.checkOut })), ci, co);
    const problem = stayProblem(ci, co, t.id, pr);
    return { id: t.id, name: t.name, free: problem ? 0 : free, nights: q.nights.length, total: q.total, avg: q.average, problem: problem || null };
  }
  async publicAvailability(slug: string, checkIn: Day, checkOut: Day, adults: number): Promise<PublicRoomOffer[]> {
    this.webOpen(slug);
    const bad = webDatesProblem(this.today(), checkIn, checkOut);
    if (bad) throw new DataError("INVALID", "Please choose valid dates (up to 30 nights).");
    if (!(adults >= 1 && adults <= 20)) throw new DataError("INVALID", "Please enter the number of guests.");
    return [...this.types].sort((a, b) => a.base_rate - b.base_rate || a.name.localeCompare(b.name)).map((t) => this.webOffer(t, checkIn, checkOut));
  }
  async publicBook(slug: string, p: PublicBookInput): Promise<PublicBookResult> {
    this.webOpen(slug);
    const name = (p.name ?? "").trim(), phone = (p.phone ?? "").trim();
    if (!name || name.length > 80) throw new DataError("INVALID", "Please enter your name.");
    if (!/^[0-9+ ()-]{6,20}$/.test(phone)) throw new DataError("INVALID", "Please enter a valid phone number.");
    if (webDatesProblem(this.today(), p.check_in, p.check_out)) throw new DataError("INVALID", "Please choose valid dates (up to 30 nights).");
    if (!(p.adults >= 1 && p.adults <= 20)) throw new DataError("INVALID", "Please enter the number of guests.");
    const type = this.types.find((t) => t.id === p.room_type_id);
    if (!type) throw new DataError("INVALID", "Please choose a room type.");
    if (this.guests.some((g) => g.blocked && g.phone === phone)) throw new DataError("INVALID", "We could not take this booking online. Please call the hotel.");
    const offer = this.webOffer(type, p.check_in, p.check_out);
    if (offer.problem) throw new DataError("INVALID", offer.problem);
    const note = p.note?.trim().slice(0, 500) || null;
    if (this.engine.confirm_mode === "approve") {
      this.bookingRequests.push({ id: this.id("breq"), name, phone, email: p.email?.trim() || null, check_in: p.check_in, check_out: p.check_out, adults: p.adults,
        room_type_id: type.id, type_name: type.name, note: [`Quoted ₹${offer.total} for ${offer.nights} night(s), pay at the hotel`, note].filter(Boolean).join(" · ").slice(0, 500), status: "new", created_at: new Date().toISOString() });
      return { status: "requested", total: offer.total, nights: offer.nights };
    }
    if (offer.free < 1) throw new DataError("INVALID", "Sorry, this room type is no longer free for these dates. Please choose other dates or a different room.");
    let guest = this.guests.find((g) => g.phone === phone && g.name.toLowerCase() === name.toLowerCase());
    if (!guest) guest = this.newGuest(name, phone);
    const code = "WEB-" + Math.random().toString(36).slice(2, 8).toUpperCase();
    this.addRes({ guestId: guest.id, typeId: type.id, roomId: null, status: "booked", source: "website", checkIn: p.check_in, checkOut: p.check_out, rate: offer.avg, advance: 0,
      adults: p.adults, notes: ["[Booked on the hotel website, pay at the hotel]", p.email?.trim(), note].filter(Boolean).join(" · ").slice(0, 500), externalRef: code });
    return { status: "confirmed", total: offer.total, nights: offer.nights, code };
  }
  async submitBookRequest(slug: string, p: PublicBookRequest): Promise<void> {
    if (!this.hotel || slug.trim().toLowerCase() !== this.publicSlug) throw new DataError("INVALID", "This link is not valid.");
    const name = (p.name ?? "").trim(), phone = (p.phone ?? "").trim();
    if (!name || name.length > 80) throw new DataError("INVALID", "Please enter your name.");
    if (!/^[0-9+ ()-]{6,20}$/.test(phone)) throw new DataError("INVALID", "Please enter a valid phone number.");
    const n = nightsBetween(p.check_in, p.check_out);
    if (!p.check_in || p.check_in < this.today() || !(n > 0) || n > 60) throw new DataError("INVALID", "Please choose valid dates (up to 60 nights).");
    if (!(p.adults >= 1 && p.adults <= 20)) throw new DataError("INVALID", "Please enter the number of guests.");
    const recent = this.bookingRequests.filter((r) => r.phone === phone && Date.now() - new Date(r.created_at).getTime() < 86400000).length;
    if (recent >= 5) throw new DataError("INVALID", "Too many requests. Please call the hotel.");
    const type = this.types.find((t) => t.id === p.room_type_id);
    this.bookingRequests.push({ id: this.id("breq"), name, phone, email: p.email?.trim() || null, check_in: p.check_in, check_out: p.check_out, adults: p.adults,
      room_type_id: type?.id ?? null, type_name: type?.name ?? null, note: p.note?.trim().slice(0, 500) || null, status: "new", created_at: new Date().toISOString() });
  }
  async preCheckinGet(token: string): Promise<PreCheckinInfo | null> {
    const r = this.res.find((x) => x.checkinToken === token.trim());
    if (!r || !this.hotel) return null;
    const g = this.guests.find((x) => x.id === r.guestId)!;
    return { hotel: this.hotel.name, guest: g.name.split(" ")[0], check_in: r.checkIn, check_out: r.checkOut, open: r.status === "booked", done_at: r.preCheckin?.at ?? null };
  }
  async preCheckinSave(token: string, p: PreCheckinInput): Promise<void> {
    const r = this.res.find((x) => x.checkinToken === token.trim());
    if (!r || r.status !== "booked") throw new DataError("INVALID", "This link is no longer open. Please speak to the front desk.");
    if (!["aadhaar", "passport", "driving_licence", "voter_id", "other"].includes(p.id_type)) throw new DataError("INVALID", "Please choose your ID type.");
    if (!p.id_number?.trim()) throw new DataError("INVALID", "Please enter your ID number.");
    const g = this.guests.find((x) => x.id === r.guestId)!;
    g.idType = p.id_type; g.idNumber = p.id_number.trim().slice(0, 40); g.isForeign = !!p.is_foreign; g.retainUntil = null;
    g.nationality = p.is_foreign ? p.nationality?.trim().slice(0, 60) || null : null;
    if (p.is_foreign) g.formC = this.cleanFormC(p.form_c);
    r.preCheckin = { at: new Date().toISOString(), arrival_time: p.arrival_time?.trim().slice(0, 20) || null };
  }

  async getGuestId(guestId: string): Promise<GuestIdInfo> {
    this.needHotel();
    const g = this.guests.find((x) => x.id === guestId);
    if (!g) throw new DataError("NOT_FOUND", "guest not found");
    return { guest_id: g.id, guest_name: g.name, id_type: g.idType ?? null, id_number: g.idNumber ?? null, is_foreign: !!g.isForeign, nationality: g.nationality ?? null, retain_until: g.retainUntil ?? null };
  }

  async saveGuestId(guestId: string, input: GuestIdInput): Promise<void> {
    this.needHotel();
    const g = this.guests.find((x) => x.id === guestId);
    if (!g) throw new DataError("NOT_FOUND", "guest not found");
    if (!["aadhaar", "passport", "driving_licence", "voter_id", "other"].includes(input.id_type)) throw new DataError("INVALID", "id_type is required");
    if (!input.id_number?.trim()) throw new DataError("INVALID", "id_number is required");
    g.idType = input.id_type; g.idNumber = input.id_number.trim(); g.isForeign = !!input.is_foreign; g.nationality = input.nationality?.trim() || null; g.retainUntil = null;
  }

  async listGuestIdStatus(): Promise<GuestIdStatusRow[]> {
    this.needHotel();
    const out: GuestIdStatusRow[] = [];
    for (const st of this.stays.filter((x) => x.open)) {
      const res = this.res.find((r) => r.id === st.resId)!;
      const g = this.guests.find((x) => x.id === res.guestId)!;
      out.push({ stay_id: st.id, guest_id: g.id, guest_name: g.name, room: this.rooms.find((r) => r.id === st.roomId)!.number, has_id: !!g.idNumber, id_type: g.idType ?? null });
    }
    return out.sort((a, b) => Number(a.has_id) - Number(b.has_id) || a.room.localeCompare(b.room, undefined, { numeric: true }));
  }

  async getIdSettings(): Promise<IdSettings> {
    this.needHotel();
    const today = this.today();
    return { retention_days: this.idRetentionDays, expired: this.guests.filter((g) => g.retainUntil && g.retainUntil < today).length };
  }

  async setIdRetentionDays(days: number): Promise<void> {
    this.needHotel();
    if (!Number.isInteger(days) || days < 1 || days > 3650) throw new DataError("INVALID", "retention must be a whole number of days from 1 to 3650");
    this.idRetentionDays = days;
  }

  async purgeExpiredIds(): Promise<number> {
    this.needHotel();
    const today = this.today();
    let n = 0;
    for (const g of this.guests) if (g.retainUntil && g.retainUntil < today) { g.idType = null; g.idNumber = null; g.retainUntil = null; n++; }
    return n;
  }
}

export { isActive };
