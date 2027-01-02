// Shapes shared by the screens and the data layer. Dates are plain "YYYY-MM-DD" strings.

export type Day = string;

export type BoardStatus = "ready" | "in_house" | "arriving" | "cleaning" | "out_of_order";

export interface Hotel {
  id: string;
  name: string;
  /** false until the owner has done the short first-login setup (rooms). Missing means already set up. */
  setup_done?: boolean;
  /** HMS details already filled in: "rates", "tax", "invoice". Missing means nothing is asked (the demo). */
  hms_steps?: string[];
  tax?: { thr: number; low: number; high: number; other: number };
  invoice_prefix?: string;
  city: string | null;
  address?: string | null;
  phone?: string | null;
  gstin?: string | null;
  /** The owner may let managers enter lock numbers. */
  managers_set_locks?: boolean;
  /** When true, only the owner can void a charge, refund or issue a credit note; others must ask. */
  approvals_required?: boolean;
  /** Seasons, weekend rates and meal plans (see domain/pricing.ts). */
  pricing?: import("./pricing.ts").Pricing;
  checkin_time: string; // "14:00"
  checkout_time: string;
  /** Minutes after check-out time before a stay shows as overdue on the reception home. Default 30. */
  overdue_grace_min?: number;
}

export type StaffRole = "owner" | "manager" | "front_desk" | "housekeeping" | "accountant";
export type PushEvent = "booking" | "approval" | "housekeeping" | "maintenance" | "dayclose" | "balance";
/** Which jobs are told about each kind of event. */
export type PushRules = Record<PushEvent, StaffRole[]>;
/** The three values a phone gives when it agrees to receive notifications. */
export interface PushSubscriptionInput { endpoint: string; p256dh: string; auth: string }

/** What the owner may change about the hotel. Empty text clears a field. */
export interface HotelPatch { name: string; city: string; address: string; phone: string; gstin: string; checkin_time: string; checkout_time: string; overdue_grace_min?: number }

export interface StaffMember { user_id: string; name: string; email: string | null; role: StaffRole; active: boolean }
export interface NewStaff { name: string; email: string; password: string; role: StaffRole }

export interface GuestSummary {
  id: string; name: string; phone: string | null; stays: number; last_visit: Day | null; id_on_file: boolean;
  /** The hotel's private notes about this guest. */
  notes?: string | null;
  /** On the do-not-book list; new bookings for this guest are refused. */
  blocked?: boolean;
  block_reason?: string | null;
}
export interface GuestFlags { notes: string; blocked: boolean; reason: string }

export type TicketPriority = "low" | "normal" | "urgent";
export type TicketStatus = "open" | "in_progress" | "done";
export interface Ticket {
  id: string; room_number: string | null; place: string | null; title: string; detail: string | null;
  priority: TicketPriority; status: TicketStatus; created_at: string; done_at: string | null; done_note: string | null;
}
export interface NewTicket { room_id?: string | null; place?: string; title: string; detail?: string; priority: TicketPriority }

export type LostStatus = "kept" | "returned" | "discarded";
export interface LostItem { id: string; item: string; found_where: string | null; found_on: Day; status: LostStatus; returned_to: string | null; closed_on: Day | null; notes: string | null }
export interface NewLostItem { item: string; found_where?: string; notes?: string }
export interface GuestVisit {
  reservation_id: string; check_in: Day; check_out: Day; status: ReservationStatus;
  room_number: string | null; type_name: string; invoice_no: string | null; total: number | null;
}

export interface RoomType {
  id: string;
  name: string;
  base_rate: number;
  /** Most adults one room of this type holds. Booking sites are told this. Default 2. */
  max_adults?: number;
}

export interface BoardRoom {
  room_id: string;
  number: string;
  floor: number;
  room_type_id: string;
  type_name: string;
  base_rate: number;
  status: BoardStatus;
  guest_name: string | null;
  stay_id: string | null;
  expected_out_at: string | null;
  /** 8-digit lock number from the lock maker's system; null until entered. */
  lock_no: string | null;
}

export type ReservationStatus = "booked" | "checked_in" | "checked_out" | "cancelled" | "no_show";
export type ReservationSource = "walk_in" | "phone" | "online" | "other" | "website" | "travel_agent" | "booking_com" | "makemytrip" | "goibibo" | "agoda" | "expedia" | "airbnb";

export interface ReservationRow {
  id: string;
  status: ReservationStatus;
  source: ReservationSource;
  /** The booking id the site gave (Booking.com etc.), if the staff typed it in. */
  external_ref?: string | null;
  check_in: Day;
  check_out: Day;
  nights: number;
  adults: number;
  nightly_rate: number;
  advance_expected: number;
  notes: string | null;
  guest_id: string;
  guest_name: string;
  guest_phone: string | null;
  room_type_id: string;
  type_name: string;
  room_id: string | null;
  room_number: string | null;
  /** Set when the booking is one room of a group (SQL 0026). */
  group_id?: string | null;
  group_name?: string | null;
}

/** One room line of a group booking. Each room keeps its own rate. */
export interface GroupRoomInput { room_type_id: string; room_id?: string | null; nightly_rate: number; adults?: number; client_ref?: string }
export interface NewGroupBooking {
  name: string; guest: { name: string; phone?: string }; check_in: Day; check_out: Day;
  source?: ReservationSource; notes?: string; advance_expected?: number; client_ref?: string; rooms: GroupRoomInput[];
  /** "lead": one room pays for all (the first room checked in unless chosen later). Default: each room pays for itself. */
  billing?: GroupBilling;
}

export interface FreeRoom {
  room_id: string;
  number: string;
  floor: number;
}

export interface NewReservation {
  guest_id?: string;
  guest?: { name: string; phone?: string };
  room_type_id: string;
  room_id?: string | null;
  check_in: Day;
  check_out: Day;
  adults?: number;
  nightly_rate: number;
  advance_expected?: number;
  source?: ReservationSource;
  external_ref?: string;
  notes?: string;
  client_ref?: string;
}

export interface ReservationFilter {
  /** Page size. Leave out to get every match (read in chunks, so nothing is cut off silently). */
  limit?: number;
  /** How many matches to skip (with limit): offset 50, limit 50 is the second page. */
  offset?: number;
  /** Statuses to include. Default: booked only. */
  statuses?: ReservationStatus[];
  /** Only bookings that arrive on this day. */
  arrivingOn?: Day;
  /** Only bookings that arrive after this day. */
  arrivingAfter?: Day;
  /** Only the rooms of this group. */
  groupId?: string;
  /** Only bookings that arrive from this day to that day, both included. */
  arrivingFrom?: Day;
  arrivingTo?: Day;
  /** Case-insensitive part of the guest name, phone or room number. */
  q?: string;
}

export interface CheckInInput {
  reservation_id: string;
  /** Needed when the booking has no room yet, or to move the guest to another room. */
  room_id?: string;
  /** Check in to a room housekeeping has not marked ready. */
  allow_dirty?: boolean;
  /** Same value twice = same stay (safe to retry). */
  client_ref?: string;
  /** Offline only: the dai the PC already wrote on a key, and when the guest really arrived. */
  dai?: number;
  at?: string;
}

export type CardStatus = "active" | "cancelled" | "expired";

export interface CardRow {
  id: string;
  /** Card ID the encoder read back, 8 characters. */
  card_id: string;
  card_slot: number | null;
  dai: number;
  holder: string;
  valid_from: string;
  valid_until: string;
  status: CardStatus;
  /** Always "unconfirmed" until the lock maker confirms how locks refuse old cards. */
  lock_enforcement: "unconfirmed" | "confirmed";
  cancel_reason: string | null;
  issued_at: string;
}

export interface StayInfo {
  stay_id: string;
  room_id: string;
  room_number: string;
  lock_no: string | null;
  dai: number;
  guest_name: string;
  checked_in_at: string;
  expected_out_at: string;
  cards: CardRow[];
}

export interface NewCard {
  stay_id: string;
  /** Same value twice = same card (safe to retry). */
  client_ref: string;
  card_id: string;
  card_slot?: number | null;
  /** Must be the stay's current dai. */
  dai: number;
  deadbolt?: boolean;
  public_doors?: boolean;
  /** Why older keys of the stay are being superseded, e.g. "Guest lost the key". */
  reason?: string;
}

// ───── Stage 1.4: bill, payments, invoice, check-out ─────

export type ChargeCategory = "room" | "food" | "laundry" | "minibar" | "service" | "other" | "discount";
export type PaymentMode = "cash" | "upi" | "card" | "other";

export interface ChargeRow {
  id: string;
  category: ChargeCategory;
  description: string;
  /** Before tax. */
  amount: number;
  gst_rate: number;
  tax: number;
  charge_date: Day;
  voided: boolean;
  void_reason: string | null;
  /** Set when this charge happened in another room and is billed here. */
  from_room?: string | null;
  /** Set when this room's charge is billed on another room's bill (that room's number and stay). */
  billed_to_room?: string | null;
  billed_to_stay?: string | null;
}

export interface PaymentRow {
  id: string;
  kind: "payment" | "refund";
  mode: PaymentMode | "advance";
  amount: number;
  reference: string | null;
  received_at: string;
}

export interface InvoiceRow {
  invoice_no: string;
  issued_at: string;
  customer_name: string;
  customer_gstin: string | null;
  lines: Array<{ description: string; category: string; amount: number; gst_rate: number; tax: number }>;
  taxable: number;
  cgst: number;
  sgst: number;
  total: number;
  /** True for a bill printed while offline: not a GST invoice. The real one is numbered when the PC reconnects. */
  provisional?: boolean;
}

/** One issued GST invoice, for finding a bill again after the guest has left. */
export interface InvoiceListRow { /** Set for restaurant bills (no room). */ restaurant?: boolean; stay_id: string; folio_id: string; invoice_no: string; issued_at: string; customer_name: string; room: string; total: number; credited: number }
export interface CreditNoteLine { line: number; description: string; amount: number; gst_rate: number; tax: number }
/** Reduces an issued GST invoice. Never edits it. Has its own numbers (CN series). */
export interface CreditNote {
  id: string;
  note_no: string;
  invoice_no: string;
  issued_at: string;
  reason: string;
  lines: CreditNoteLine[];
  taxable: number;
  cgst: number;
  sgst: number;
  total: number;
}
/** items: invoice line positions (from 0) with an optional amount before tax. No items = credit everything that is left. */
export interface NewCreditNote { folio_id: string; reason: string; items?: Array<{ line: number; amount?: number }> }

export interface FolioInfo {
  folio_id: string;
  stay_id: string;
  status: "open" | "closed";
  stay_status: "in_house" | "checked_out";
  room_number: string;
  guest_name: string;
  check_in: Day;
  check_out: Day;
  expected_out_at: string;
  charges: ChargeRow[];
  payments: PaymentRow[];
  taxable: number;
  tax: number;
  total: number;
  paid: number;
  balance: number;
  invoice: InvoiceRow | null;
  /** When this room's whole bill is sent to another room's bill. */
  pay_to?: { stay_id: string; room: string } | null;
}

export interface NewCharge {
  folio_id: string;
  category: Exclude<ChargeCategory, "room">;
  description: string;
  amount: number;
  /** Leave out to use the hotel's "other services" rate. */
  gst_rate?: number;
  client_ref?: string;
  /** Offline only: when it really happened. */
  at?: string;
}

export interface NewPayment {
  folio_id: string;
  kind?: "payment" | "refund";
  mode: PaymentMode;
  amount: number;
  reference?: string;
  client_ref?: string;
  /** Offline only: when the money was really taken. */
  at?: string;
}

// ───── Stage 1.5 ─────
export type HkStatus = "todo" | "in_progress" | "done";
export interface HkTask {
  id: string;
  room_id: string;
  room_number: string;
  floor: number;
  type_name: string;
  status: HkStatus;
  note: string | null;
  created_at: string;
  done_at: string | null;
  /** Staff member the task was given to (name), if any. */
  assigned_to: string | null;
  assigned_name: string | null;
  /** Name of who finished it, if known. */
  done_by_name: string | null;
}
/** A staff member who can be given cleaning work. */
export interface HkStaff { id: string; name: string; role: string; email?: string | null; active?: boolean; /** The signed-in person. */ me?: boolean }
export interface NewRooms { floor: number; count: number; typeId: string }

// ───── Stage 1.8: day close and export ─────
export interface DayCloseSummary {
  by_mode: Array<{ mode: PaymentMode; amount: number }>;
  received: number; refunded: number; net: number;
  sales: Array<{ category: string; taxable: number }>;
  sales_taxable: number;
  invoices: { count: number; taxable: number; cgst: number; sgst: number; igst: number; total: number };
  /** Cash in the drawer at the start of the day (older closes have none). */
  opening_float?: number;
  /** Cash paid out of the drawer for small expenses that day (older closes have none). */
  petty_cash?: number;
  /** Opening float + cash received - cash refunded - petty cash. */
  expected_cash: number;
  counted_cash: number;
  /** Counted minus expected. Negative = cash is short. */
  difference: number;
  /** What guests in house still owed when the day was closed. */
  dues_at_close: number;
  note: string | null;
}
export interface DayClose { business_date: Day; closed_at: string; summary: DayCloseSummary }
export interface NewDayClose { business_date: Day; counted_cash: number; opening_float?: number; petty_cash?: number; note?: string }

export interface ExportPayment { day: Day; time: string; room: string; guest: string; kind: "payment" | "refund"; mode: PaymentMode; amount: number; reference: string; /** Who took it. */ staff?: string }
export interface ExportInvoice { day: Day; invoice_no: string; room: string; guest: string; gstin: string; taxable: number; cgst: number; sgst: number; igst: number; total: number }
export interface ExportCharge { day: Day; room: string; guest: string; category: string; description: string; amount: number; gst_rate: number; tax: number }
export interface ExportData { payments: ExportPayment[]; invoices: ExportInvoice[]; charges: ExportCharge[] }

// ───── Stage 1.9: staff card register and guest IDs ─────
export type StaffCardType = "master" | "building" | "floor" | "group" | "emergency" | "housekeeping" | "other";
export type StaffCardStatus = "active" | "returned" | "lost";

/** A register entry only: it records who holds which card. It does not make cards or touch locks. */
export interface StaffCard {
  id: string;
  holder: string;
  card_type: StaffCardType;
  label: string | null;
  /** The ID the encoder reads from the card, if known. */
  card_id: string | null;
  floor: number | null;
  valid_until: Day | null;
  hours_from: string | null; // "08:00"
  hours_to: string | null;
  public_doors: boolean;
  deadbolt: boolean;
  memo: string | null;
  status: StaffCardStatus;
  status_note: string | null;
  status_changed_at: string | null;
  /** When a lost-card card that makes the locks forget this card was made. */
  block_card_made_at: string | null;
  /** Room numbers or door names where the lost-card card has been shown. */
  blocked_doors: string[];
  created_at: string;
}

export interface NewStaffCard {
  holder: string;
  card_type: StaffCardType;
  label?: string | null;
  card_id?: string | null;
  floor?: number | null;
  valid_until?: Day | null;
  hours_from?: string | null;
  hours_to?: string | null;
  public_doors?: boolean;
  deadbolt?: boolean;
  memo?: string | null;
}

export type GuestIdType = "aadhaar" | "passport" | "driving_licence" | "voter_id" | "other";

export interface GuestIdInput {
  id_type: GuestIdType;
  id_number: string;
  is_foreign?: boolean;
  nationality?: string | null;
}

export interface GuestIdInfo {
  guest_id: string;
  guest_name: string;
  id_type: GuestIdType | null;
  id_number: string | null;
  is_foreign: boolean;
  nationality: string | null;
  retain_until: Day | null;
}

/** A guest in house and whether their ID is on file. */
export interface GuestIdStatusRow {
  stay_id: string;
  guest_id: string;
  guest_name: string;
  room: string;
  has_id: boolean;
  id_type: GuestIdType | null;
}

export interface IdSettings {
  retention_days: number;
  /** Guests whose ID is past the retention date and waits to be cleared. */
  expired: number;
}

export type SubscriptionState = "ok" | "due_soon" | "overdue" | "read_only";
/** What a hotel is told about its own subscription. */
export interface SubscriptionInfo { state: SubscriptionState; days_left: number | null; valid_until: Day | null; message: string | null; grace_days: number; stopped?: boolean }
/** One row of the platform owner's list of hotels. */
export interface PlatformHotel {
  hotel_id: string; name: string; city: string | null; owner_user_id: string | null; owner_name: string | null; owner_email: string | null; rooms: number;
  plan_code: string | null; monthly: number | null; valid_until: Day | null; warn_days: number | null; grace_days: number | null;
  status: string | null; message: string | null; state: SubscriptionState; days_left: number | null;
  /** Extra features switched on by the platform owner. */
  features?: Feature[];
}
/** Extra parts of the HMS the platform owner switches on per hotel. */
export type Feature = "restaurant" | "banquet" | "phone_keys" | "hls";
export const FEATURES: { key: Feature; label: string }[] = [{ key: "hls", label: "HLS only: lock software, no HMS (billing, reservations, reports stay locked)" }, { key: "restaurant", label: "Restaurant" }, { key: "banquet", label: "Banquet" }, { key: "phone_keys", label: "Phone keys (Bluetooth locks)" }];
export interface HotelFeatures { plan_code: string | null; features: Feature[] }
export interface SubscriptionPatch { plan_code?: string; monthly?: number | null; valid_until?: Day | null; warn_days?: number; grace_days?: number; status?: "trial" | "active" | "suspended" | "cancelled"; message?: string | null }

export interface NewOwnerLogin { name: string; email: string; password: string }

export interface NewSubPayment { amount: number; months: number; paid_on?: Day | null; note?: string | null }
export interface SubPaymentSummary {
  total: number; fy_label: string; fy_total: number; month_total: number; payments: number; paying_hotels: number;
  recent: Array<{ id: string; hotel: string; amount: number; months: number; paid_on: Day; note: string | null }>;
}

// ───── Owner protection ─────
export type ApprovalKind = "void_charge" | "refund" | "credit_note";
export type ApprovalStatus = "pending" | "approved" | "rejected" | "failed";
export interface ApprovalRow {
  id: string; kind: ApprovalKind; summary: string; status: ApprovalStatus;
  requested_at: string; decided_at: string | null; decision_note: string | null; result: string | null;
  requested_by_name: string | null;
}
export interface CashExpected { since: string | null; expected: number }
export interface CashHandover { id: string; at: string; since: string; expected: number; counted: number; difference: number; note: string | null; name?: string | null }
export type FlagKind = "void" | "refund" | "credit_note" | "cash_difference" | "below_rate";
export interface OwnerFlag { kind: FlagKind; at: string; amount: number; text: string; who: string | null }
export interface OwnerToday {
  day: Day;
  money: { cash: number; upi: number; card: number; other: number; refunds: number };
  pending_approvals: number;
  flags: OwnerFlag[];
}

// ───── Restaurant (feature "restaurant") ─────
/** price is before GST. gst_rate is null until the hotel sets it; such a dish cannot be billed. */
export interface MenuItem { id: string; section: string; name: string; price: number; gst_rate: number | null; available: boolean; sort: number }
export type MenuItemInput = Omit<MenuItem, "id"> & { id?: string };
export type OrderType = "dine_in" | "parcel" | "room";
export interface RestaurantBill {
  id: string; order_type: OrderType; label: string; for_stay: string | null; room: string | null; status: "open" | "closed"; created_at: string;
  taxable: number; tax: number; total: number; paid: number; balance: number; invoice_no: string | null; table_id: string | null;
}
export interface RestaurantBillDetail extends RestaurantBill { charges: ChargeRow[]; payments: PaymentRow[]; invoice: InvoiceRow | null }
export interface NewRestaurantBill { order_type: OrderType; label?: string; for_stay?: string | null; table_id?: string | null; client_ref?: string }
export interface RestaurantLine { description: string; amount: number; gst_rate: number; client_ref?: string }

// restaurant plus: tables, kitchen tickets, offers and discounts, stock, sales report
export interface RestaurantTable { id: string; name: string; seats: number | null; active: boolean; sort: number }
export type RestaurantTableInput = Omit<RestaurantTable, "id"> & { id?: string };
export interface RestaurantOffer { id: string; code: string; kind: "percent" | "flat"; value: number; active: boolean }
export type RestaurantOfferInput = Omit<RestaurantOffer, "id"> & { id?: string };
export type DiscountInput = { offer_id: string } | { kind: "percent" | "flat"; value: number; reason: string };
export interface KitchenLine { menu_item_id?: string | null; name: string; qty: number; amount: number; gst_rate: number; client_ref?: string }
export interface KotResult { kot_id: string; kot_no: number; day: string }
export interface StockItem { id: string; name: string; unit: string; on_hand: number; low_at: number; active: boolean }
export type StockItemInput = Omit<StockItem, "id" | "on_hand"> & { id?: string };
export interface DishStock { menu_item_id: string; stock_item_id: string; qty: number }
export type StockReason = "received" | "wasted" | "count";
export interface RestaurantReport {
  days: { day: string; bills: number; taxable: number; tax: number; total: number }[];
  modes: { mode: PaymentMode; amount: number }[];
  top: { name: string; qty: number; amount: number }[];
  discounts: { at: string; bill: string; description: string; amount: number; by: string }[];
}

// ───── banquet ─────
export interface Hall { id: string; name: string; capacity: number | null; active: boolean; sort: number }
export type HallInput = Omit<Hall, "id"> & { id?: string };
export type BanquetSlot = "morning" | "evening" | "full_day";
export type BanquetStatus = "enquiry" | "confirmed" | "cancelled";
export const SLOTS: { value: BanquetSlot; label: string; start: string; end: string }[] = [
  { value: "morning", label: "Morning", start: "10:00", end: "15:00" },
  { value: "evening", label: "Evening", start: "19:00", end: "23:30" },
  { value: "full_day", label: "Full day", start: "10:00", end: "23:30" },
];
export interface BanquetEventInput {
  id?: string; hall_id: string; event_date: Day; slot: BanquetSlot; start_time: string; end_time: string;
  name: string; event_type?: string | null; customer_name: string; phone?: string | null; guests?: number | null; notes?: string | null; client_ref?: string;
}
export interface BanquetEvent extends Required<Omit<BanquetEventInput, "client_ref" | "id">> {
  id: string; hall: string; folio_id: string; status: BanquetStatus; bill_status: "open" | "closed"; group_id: string | null; kept_amount: number;
  taxable: number; tax: number; total: number; paid: number; balance: number; invoice_no: string | null;
}
export interface BanquetEventDetail extends BanquetEvent { charges: ChargeRow[]; payments: PaymentRow[]; invoice: InvoiceRow | null }
export interface BanquetLine { description: string; amount: number; gst_rate: number; category?: "food" | "service" | "other"; client_ref?: string }

// ───── advances (money taken before check-in) and group billing ─────
export type GroupBilling = "each" | "lead";
export interface GroupInfo { id: string; name: string; billing: GroupBilling; lead_reservation_id: string | null }
export type AdvanceTarget = { reservation_id: string } | { group_id: string };
export interface AdvanceRow { id: string; kind: "advance" | "refund" | "applied" | "kept"; mode: PaymentMode | null; amount: number; reference: string | null; receipt_no: string | null; note: string | null; received_at: string }
export interface AdvanceInfo { held: number; rows: AdvanceRow[] }

/** A group booking that could be linked to a banquet event (a room block). */
export interface GroupBrief { id: string; name: string; rooms: number; check_in: string; check_out: string; billing: GroupBilling }

/** What the "Test Channex connection" button gets back. Never contains the key. */
export interface ChannexTestResult { ok: boolean; message: string; properties?: string[] }

/** Phone keys: a TTLock lock given to a hotel, and the room it is on. */
export interface PhoneLockRow { room_id: string; ttlock_lock_id: number }
/** A hotel that runs its own TTLock account (platform owner view). */
export interface HotelTtAccount { hotel_id: string; hotel: string; username: string; locks: number }
export interface HotelTtlock { hotel_id: string; hotel: string; ttlock_lock_id: number; label: string | null; room: string | null }

/** A phone key sent for a stay, and what came of asking the server to send or remove keys. */
export interface PhoneKeyRow { id: string; receiver: string; ends_at: string; status: "active" | "removed"; created_at: string }
export interface ServiceTeamForm { sales_name: string; sales_phone: string; service_name: string; service_phone: string }
export interface AmcAdmin { live: boolean; until: string | null; code: string | null; team: ServiceTeamForm }
export interface TtlockAccountStatus { connected: boolean; username: string | null }
export interface StayCardRow { id: string; card_number: string; ends_at: string; status: "active" | "removed"; created_at: string }
export interface PhoneKeyResult { ok: boolean; message: string; removed?: number; failed?: number }

/** Staff phone keys: a master key (every lock) or a housekeeping key (rooms on chosen floors). One person's keys are one batch. */
export type StaffKeyKind = "master" | "housekeeping";
export interface StaffKeyBatch { batch_id: string; kind: StaffKeyKind; holder: string; receiver: string; floors: number[] | null; locks: number; ends_at: string; deadbolt: boolean }
export interface StaffKeyInput { batch: string; kind: StaffKeyKind; holder: string; receiver: string; floors: number[]; days: number; offset: number; deadbolt: boolean }
export interface StaffKeyStep { ok: boolean; message: string; sent?: number; total?: number; next_offset?: number | null; removed?: number; remaining?: number }

/** Result of sending a test phone key. */
export interface TtlockSendResult { ok: boolean; message: string }
export interface TtlockCardResult { ok: boolean; message: string; cardId?: number; lockId?: number; locks?: { id: number; name: string }[] }

/** Result of the read-only check that the HMS can reach our TTLock account. */
export interface TtlockTestResult { ok: boolean; message: string; locks?: { id: number; name: string; battery: number | null }[] }

/** Result of connecting one hotel to Channex. */
export interface ChannexConnectResult { ok: boolean; message: string }

/** One connected hotel's state of sending to Channex, for the platform owner. */
export interface ChannexSyncRow { hotel_id: string; name: string; last_ok_at: string | null; last_error: string | null; last_error_at: string | null; pending: boolean }
/** The latest bookings brought in from the booking sites, for the platform owner. */
export interface ChannexBookingsStatus {
  last_poll_at: string | null; last_error: string | null; last_error_at: string | null; received: number;
  recent: Array<{ at: string; hotel: string | null; site: string | null; code: string | null; status: string | null; result: string }>;
}
/** What "Send to Channex now" answers. */
/** The weekly backup, as the platform owner sees it. */
export interface BackupInfo {
  configured: boolean; /** The token is set, so a full backup can be downloaded to the computer. */ downloadReady: boolean; message: string; encrypted: boolean; running: boolean;
  /** Progress of the run in progress: tables copied out of all tables, and the last error if it is stuck. */
  progress: { run: string; done: number; total: number; error: string | null } | null;
  runs: Array<{ run: string; finishedAt: string | null; files: number; bytes: number; encrypted: boolean }>;
}
export interface BackupPart { tables?: string[]; encrypted?: boolean; line?: string; next?: string | null; done?: boolean }
export interface ChannexRunResult { ok: boolean; message: string; hotels: number; failed: number }

// ───────── Form C, booking request link, guest self check-in ─────────
/** The extra details a hotel reports for a foreign guest. Dates are YYYY-MM-DD text. */
export interface FormCData {
  dob?: string; passport_issue_place?: string; passport_issue_date?: string; passport_expiry?: string;
  visa_no?: string; visa_type?: string; visa_issue_place?: string; visa_issue_date?: string; visa_expiry?: string;
  arrived_from?: string; arrival_date?: string; arrival_port?: string; purpose?: string; next_destination?: string; home_address?: string; profession?: string;
}
/** A foreign guest in the house (or who left in the last 3 days) and what is filled in. */
export interface FormCRow {
  stay_id: string; guest_id: string; guest_name: string; room: string; nationality: string | null;
  id_type: GuestIdType | null; id_number: string | null; checked_in_at: string; in_house: boolean; form_c: FormCData | null;
}
export type BookingRequestStatus = "new" | "replied" | "booked" | "declined";
/** A request a guest sent from the hotel's public booking link. */
export interface BookingRequest {
  id: string; name: string; phone: string; email: string | null; check_in: Day; check_out: Day; adults: number;
  room_type_id: string | null; type_name: string | null; note: string | null; status: BookingRequestStatus; created_at: string;
}
export interface CheckinLink { token: string; done_at: string | null; arrival_time: string | null }

/** What the public pages (no sign-in) can ask for. Separate from DataApi on purpose: it can do only these four things. */
export type EngineConfirm = "instant" | "approve";
export type EnginePay = "hotel" | "online" | "both";
/** How the hotel runs its booking page. */
export interface PublicEngine { enabled: boolean; confirm_mode: EngineConfirm; pay_mode: EnginePay; policy: string | null }
export interface BookingEngineSettings extends PublicEngine { slug: string }
export interface PublicHotel { name: string; city: string | null; phone: string | null; room_types: Array<{ id: string; name: string }>; engine?: PublicEngine }
/** One room type offered for the chosen dates: how many are free and the price worked out by the server. */
export interface PublicRoomOffer { id: string; name: string; free: number; nights: number; total: number; avg: number; /** Why these dates cannot be booked (a stay rule), if so. */ problem?: string | null }

/** The Booking sites screen: is the hotel connected to Channex, when was it last sent, which sites have sent bookings. */
export interface SitesOverview {
  linked: boolean; last_ok_at: string | null; last_error: string | null; pending: boolean;
  room_types: Array<{ id: string; name: string; linked: boolean; rooms: number; max_adults: number }>;
  sites: Array<{ source: string; label: string; bookings: number; last_at: string | null }>;
}
/** What one booking site has brought in, who collected the money, the commission, and what it still owes. */
export interface SiteMoneyRow {
  source: string; label: string; bookings: number; cancelled: number; site_collects: number; hotel_collects: number; total: number;
  commission_pct: number; commission: number; owed_ever: number; paid_ever: number; outstanding: number;
}
export interface SitePayout { id: string; source: string; label: string; amount: number; paid_on: Day; note: string | null }
export interface PublicBookInput { name: string; phone: string; email?: string; check_in: Day; check_out: Day; adults: number; room_type_id: string; note?: string }
export interface PublicBookResult { status: "confirmed" | "requested"; total: number; nights: number; code?: string }
export interface PublicBookRequest { name: string; phone: string; email?: string; check_in: Day; check_out: Day; adults: number; room_type_id?: string; note?: string }
export interface PreCheckinInfo { hotel: string; guest: string; check_in: Day; check_out: Day; open: boolean; done_at: string | null }
export interface PreCheckinInput { id_type: GuestIdType; id_number: string; is_foreign: boolean; nationality?: string; arrival_time?: string; form_c?: FormCData }
export interface PublicApi {
  publicHotel(slug: string): Promise<PublicHotel | null>;
  submitBookRequest(slug: string, p: PublicBookRequest): Promise<void>;
  publicAvailability(slug: string, checkIn: Day, checkOut: Day, adults: number): Promise<PublicRoomOffer[]>;
  publicBook(slug: string, p: PublicBookInput): Promise<PublicBookResult>;
  preCheckinGet(token: string): Promise<PreCheckinInfo | null>;
  preCheckinSave(token: string, p: PreCheckinInput): Promise<void>;
}
