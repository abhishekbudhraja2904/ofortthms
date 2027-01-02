// What the screens need from the back end. Two implementations:
//   MemoryDataApi   (memory.ts)   in-browser, for development and demos, same rules as the database
//   SupabaseDataApi (supabase.ts) the real thing, a thin layer over the functions in supabase/migrations
import type { MySlip, PayData, PayProfile, PaySettings, Slip } from "../domain/payroll.ts";
import type { WifiData, WifiSettings } from "../domain/wifi.ts";
import type { Hiring, Review, Stage } from "../domain/hiring.ts";
import type { PushRules, PushSubscriptionInput } from "../domain/types.ts";
import type { ChannexBookingsStatus, ChannexRunResult, BackupInfo, BackupPart, ChannexSyncRow, ChannexConnectResult, ChannexTestResult, AmcAdmin, ServiceTeamForm, TtlockAccountStatus, TtlockTestResult, PhoneLockRow, HotelTtlock, HotelTtAccount, PhoneKeyRow, StayCardRow, PhoneKeyResult, StaffKeyBatch, StaffKeyInput, StaffKeyStep, TtlockSendResult, TtlockCardResult, AdvanceInfo, AdvanceTarget, GroupBilling, GroupInfo, GroupBrief, Hall, HallInput, BanquetEvent, BanquetEventDetail, BanquetEventInput, BanquetLine, BanquetStatus } from "../domain/types.ts";
import type { Pricing } from "../domain/pricing.ts";
import type { Attendance, AttStatus, EmpStatus, HrData, HrSettings, LeaveKind, NewEmployee, Shift } from "../domain/hr.ts";
import type { GuestMark, GuestNote, GuestProfile, NoteKind, PrepTask, Team } from "../domain/guestProfile.ts";
import type { ServiceState } from "../domain/service.ts";
import type { ReportData } from "../domain/report.ts";
import type {
  BoardRoom, ApprovalRow, CashExpected, CashHandover, OwnerToday, CheckInInput, Day, DayClose, ExportData, FolioInfo, NewDayClose, FreeRoom, NewCharge, NewPayment, Hotel, NewReservation, NewGroupBooking, GroupRoomInput, ReservationFilter, ReservationRow, RoomType, NewCard, StayInfo, HkTask, HkStaff, NewRooms, CreditNote, NewCreditNote, InvoiceListRow,
  StaffCard, NewStaffCard, StaffCardStatus, GuestIdInfo, GuestIdInput, FormCData, FormCRow, BookingRequest, BookingRequestStatus, CheckinLink, GuestIdStatusRow, IdSettings,
 StaffRole, HotelPatch, StaffMember, NewStaff, GuestSummary, GuestFlags, Ticket, NewTicket, TicketStatus, LostItem, NewLostItem, GuestVisit, SubscriptionInfo, PaymentMode, HotelFeatures, Feature, MenuItem, MenuItemInput, RestaurantTable, RestaurantTableInput, RestaurantOffer, RestaurantOfferInput, DiscountInput, KitchenLine, KotResult, StockItem, StockItemInput, DishStock, StockReason, RestaurantReport, RestaurantBill, RestaurantBillDetail, NewRestaurantBill, RestaurantLine, PlatformHotel, SubscriptionPatch, NewOwnerLogin, NewSubPayment, SubPaymentSummary,
} from "../domain/types.ts";

export type DataErrorCode = "ROOM_TAKEN" | "INVALID" | "NOT_ALLOWED" | "NOT_FOUND" | "OFFLINE" | "UNKNOWN" | "APPROVAL_SENT";

export class DataError extends Error {
  code: DataErrorCode;
  constructor(code: DataErrorCode, message: string) {
    super(message);
    this.name = "DataError";
    this.code = code;
  }
}

/** True when a request never reached the server (no internet, dropped connection, timeout). */
export function isNetworkError(error: any): boolean {
  if (error instanceof DataError) return error.code === "OFFLINE";
  const msg = String(error?.message ?? error ?? "");
  return (error?.name === "TypeError" && /fetch|network|load/i.test(msg)) || /failed to fetch|networkerror|load failed|network request failed|fetch failed/i.test(msg);
}

/** Checks the hotel details form and turns it into the database row. Shared by every data layer. */
export function checkHotelPatch(p: HotelPatch) {
  const name = p.name.trim();
  if (!name) throw new DataError("INVALID", "The hotel needs a name.");
  const gstin = p.gstin.trim().toUpperCase();
  if (gstin && !/^[0-9A-Z]{15}$/.test(gstin)) throw new DataError("INVALID", "A GSTIN has exactly 15 letters and digits.");
  for (const t of [p.checkin_time, p.checkout_time]) if (!/^\d{2}:\d{2}$/.test(t)) throw new DataError("INVALID", "Enter check-in and check-out times like 14:00.");
  const g = p.overdue_grace_min;
  if (g !== undefined && !(Number.isInteger(g) && g >= 0 && g <= 240)) throw new DataError("INVALID", "The grace time is in whole minutes, from 0 to 240.");
  const nul = (v: string) => (v.trim() ? v.trim() : null);
  return { name, city: nul(p.city), address: nul(p.address), phone: nul(p.phone), gstin: gstin || null, checkin_time: p.checkin_time, checkout_time: p.checkout_time, ...(g !== undefined ? { overdue_grace_min: g } : {}) };
}

export type ExportSet = "guests" | "bookings" | "charges" | "payments" | "invoices" | "rooms";
export interface ExportPage { columns: string[]; rows: Array<Array<string | number | null>>; done: boolean }

export interface DataApi {
  /** The signed-in user's hotel, or null if setup has not been done yet. */
  getHotel(): Promise<Hotel | null>;
  /** Payload from buildSetupPayload(). Returns the new hotel id. */
  createHotelFromSetup(payload: Record<string, unknown>): Promise<string>;

  listRoomTypes(): Promise<RoomType[]>;
  listRoomBoard(): Promise<BoardRoom[]>;
  setRoomOutOfOrder(roomId: string, outOfOrder: boolean): Promise<void>;

  listReservations(filter?: ReservationFilter): Promise<ReservationRow[]>;
  availableRooms(typeId: string, checkIn: Day, checkOut: Day): Promise<FreeRoom[]>;
  /** Throws DataError("ROOM_TAKEN") if the room is already booked for those nights. */
  createReservation(input: NewReservation): Promise<string>;
  assignRoom(reservationId: string, roomId: string | null): Promise<void>;
  cancelReservation(reservationId: string, reason?: string): Promise<void>;
  /** A booking that has not arrived gets new dates. A clash names the room. */
  changeBookingDates(reservationId: string, checkIn: Day, checkOut: Day): Promise<void>;
  /** Group bookings (SQL 0026). Each call is all or nothing. */
  createGroupBooking(input: NewGroupBooking): Promise<string>;
  getGroup(groupId: string): Promise<GroupInfo>;
  /** "lead": one room pays for all. Leave leadReservationId empty and the first room checked in pays. */
  setGroupBilling(groupId: string, billing: GroupBilling, leadReservationId?: string | null): Promise<void>;
  // Advances: money taken before check-in. It moves onto the bill at check-in. Needs the internet.
  takeAdvance(target: AdvanceTarget, pay: { mode: PaymentMode; amount: number; reference?: string; client_ref?: string }): Promise<string>;
  getAdvances(target: AdvanceTarget): Promise<AdvanceInfo>;
  /** Held advance per booking ("r:ID") and per group ("g:ID"), only where something is held. */
  heldAdvances(): Promise<Record<string, number>>;
  /** Gives held money back, or keeps it after a cancellation. Follows the owner-approval rule. */
  settleAdvance(target: AdvanceTarget, amount: number, how: { keep: true; note?: string } | { keep: false; mode: PaymentMode; reference?: string }): Promise<void>;
  /** Moves what is held for this stay's booking (and the group's, for the paying room) onto its bill. Returns the amount moved. */
  applyAdvances(stayId: string): Promise<number>;
  /** For a group where each room pays for itself: moves some of the group's held advance onto one room. */
  applyGroupAdvance(groupId: string, stayId: string, amount: number): Promise<void>;
  /** Open group bookings (not cancelled, not yet over) that are not tied to an event, for linking to an event. */
  listGroups(): Promise<GroupBrief[]>;
  /** Cancelled event with money held: give some back (a refund on the bill; may need the owner) . */
  refundBanquet(eventId: string, pay: { mode: PaymentMode; amount: number; reference?: string; client_ref?: string }): Promise<void>;
  /** Cancelled event: keep some of the money held. Needs the owner when approvals are on. */
  keepBanquetMoney(eventId: string, amount: number, note?: string): Promise<void>;
  linkEventGroup(eventId: string, groupId: string | null): Promise<void>;
  addGroupRoom(groupId: string, room: GroupRoomInput): Promise<string>;
  /** Rooms not arrived move to the new dates; rooms checked in get the new check-out. Returns rooms changed. */
  changeGroupDates(groupId: string, reservationIds: string[], checkIn: Day, checkOut: Day): Promise<number>;
  cancelGroupRooms(groupId: string, reservationIds: string[], reason?: string): Promise<number>;

  /** Opens the stay and its bill and picks the stay's dai. Returns the stay id. */
  checkIn(input: CheckInInput): Promise<string>;
  getStay(stayId: string): Promise<StayInfo>;
  /** New dai for the stay (a key was lost). Older keys keep working at doors until a new key is used there.
   *  dai: only when the PC already wrote a key with it (offline); leave out to let the database pick. */
  rekeyStay(stayId: string, dai?: number): Promise<number>;
  /** Records a card the encoder has written and verified. Older keys with a different dai are marked superseded. */
  recordCard(card: NewCard): Promise<string>;
  /** Marks a key card (by its row id) as no longer in use, for example because the card was erased. Our record only. */
  voidCard(cardRowId: string, reason: string): Promise<void>;
  /** Manager sets the 8-digit lock number once per room. Pass null to clear. */
  setRoomLockNo(roomId: string, lockNo: string | null): Promise<void>;

  // ───── Stage 1.4 ─────
  /** The stay's bill. For an in-house stay with an open bill it also posts the room tariff, once. */
  getFolio(stayId: string): Promise<FolioInfo>;
  /** What each of these guests owes, in one request. Posts any missing room tariff first, as opening a bill does. */
  stayBalances(stayIds: string[]): Promise<[string, number][]>;
  /** One page of a set of the hotel's records for the "Download all my data" file. Sets: guests, bookings, charges, payments, invoices, rooms. */
  exportRows(set: ExportSet, offset: number, limit: number): Promise<ExportPage>;
  /** Remembers that a copy was just downloaded, and tells when the last one was (null = never). */
  noteExport(): Promise<void>;
  exportStatus(): Promise<string | null>;
  addCharge(input: NewCharge): Promise<string>;
  /** Bill one charge on another room's bill (toStayId), or back on its own room's bill (null). Both bills must be open. */
  moveCharge(chargeId: string, toStayId: string | null): Promise<void>;
  /** Send a room's whole bill to another room's bill (group bill); later charges follow. null takes it back. */
  setPayTo(stayId: string, toStayId: string | null): Promise<void>;
  /** Close a room's bill when everything on it was sent to another bill, so the guest can check out. */
  closeMovedBill(stayId: string): Promise<void>;
  /** A correction is a void with a reason, never a delete. */
  voidCharge(chargeId: string, reason: string): Promise<void>;
  recordPayment(input: NewPayment): Promise<string>;
  /** Closes the bill and writes the GST invoice. Needs the bill paid in full. Returns the invoice number. */
  issueInvoice(folioId: string, opts?: { series?: string; customerGstin?: string; customerName?: string }): Promise<string>;
  /** Refused until the bill is invoiced and paid. */
  checkOut(stayId: string): Promise<void>;
  /** Later date = extension, earlier = early departure. The room charge follows. Keys already written keep their old end time. */
  changeCheckout(stayId: string, newCheckOut: Day): Promise<void>;

  // ───── Stage 1.5: housekeeping ─────
  /** Open tasks, plus those finished in the last 24 hours. No guest names. */
  listHousekeeping(): Promise<HkTask[]>;
  hkStart(taskId: string): Promise<void>;
  // ───── Stage 1.12: credit notes (issue: owner and manager) ─────
  /** Recent GST invoices (newest first), with how much has been credited on each. */
  listInvoices(limit?: number): Promise<InvoiceListRow[]>;
  listCreditNotes(folioId: string): Promise<CreditNote[]>;
  /** Returns the credit note number. */
  issueCreditNote(input: NewCreditNote): Promise<string>;
  /** Staff who can be given cleaning (everyone except accountants). */
  listHousekeepers(): Promise<HkStaff[]>;
  /** Give a task to a staff member, or pass null to take it back. Owner, manager and front desk only. */
  hkAssign(taskId: string, userId: string | null): Promise<void>;
  /** The room becomes ready. */
  hkFinish(taskId: string): Promise<void>;

  // ───── Stage 1.5: rooms and floors (owner and manager) ─────
  /** Adds rooms to a floor, numbered after the highest number already there. Returns the new room numbers. */
  addRooms(input: NewRooms): Promise<string[]>;
  /** Refused if the room has any booking or stay: mark it out of order instead. */
  removeRoom(roomId: string): Promise<void>;
  setRoomType(roomId: string, typeId: string): Promise<void>;

  // ───── Stage 1.6: reports ─────
  /** Rooms now, money collected, sales, GST invoices and unpaid bills. from and to are inclusive India dates. */
  getReport(from: Day, to: Day): Promise<ReportData>;

  // ───── Stage 1.8: day close and export ─────
  /** Recent closed days, newest first. */
  listDayCloses(limit?: number): Promise<DayClose[]>;
  /** Freezes the day's payments, invoices and extra charges, and stores the day's figures with the cash counted. */
  closeDay(input: NewDayClose): Promise<DayClose>;
  /** Owner only. Undoes a close, with a reason that goes in the audit log. */
  reopenDay(day: Day, reason: string): Promise<void>;
  /** Rows for the CSV downloads. from and to are inclusive India dates. */
  getExport(from: Day, to: Day): Promise<ExportData>;

  // ───── Stage 1.9: staff card register (owner and manager) ─────
  /** A register only: it records who holds which card. It does not make cards or change locks. */
  listStaffCards(): Promise<StaffCard[]>;
  addStaffCard(input: NewStaffCard): Promise<string>;
  updateStaffCard(id: string, patch: Partial<NewStaffCard>): Promise<void>;
  /** Active, returned or lost. The change is stamped and audit-logged. */
  setStaffCardStatus(id: string, status: StaffCardStatus, note?: string): Promise<void>;
  /** A lost-card card was made for this staff card (SQL 0031). */
  markBlockCardMade(id: string): Promise<void>;
  /** The doors where the lost-card card has been shown, so the lost card is refused there. */
  setBlockedDoors(id: string, doors: string[]): Promise<void>;

  // ───── Stage 1.9: ID record for every guest ─────
  /** Foreign guests in the house with their Form C details. */
  listFormC(): Promise<FormCRow[]>;
  saveFormC(guestId: string, data: FormCData): Promise<void>;
  /** The hotel's public booking link name (made the first time it is asked for). Owner and manager. */
  getPublicSlug(): Promise<string>;
  /** Booking sites (Channex): the owner or manager sees what is connected, what the sites owe, and records what they paid. */
  getSitesOverview(): Promise<import("../domain/types.ts").SitesOverview>;
  getSiteMoney(from: Day, to: Day): Promise<import("../domain/types.ts").SiteMoneyRow[]>;
  listSitePayouts(): Promise<import("../domain/types.ts").SitePayout[]>;
  addSitePayout(source: string, amount: number, paidOn: Day, note?: string): Promise<void>;
  deleteSitePayout(id: string): Promise<void>;
  setRoomTypeAdults(typeId: string, adults: number): Promise<void>;
  getBookingEngine(): Promise<import("../domain/types.ts").BookingEngineSettings>;
  saveBookingEngine(p: Omit<import("../domain/types.ts").BookingEngineSettings, "slug">): Promise<import("../domain/types.ts").BookingEngineSettings>;
  listBookingRequests(): Promise<BookingRequest[]>;
  setBookingRequestStatus(id: string, status: BookingRequestStatus): Promise<void>;
  /** The private check-in link of one booking, and whether the guest has filled it in. */
  getCheckinLink(reservationId: string): Promise<CheckinLink>;
  getGuestId(guestId: string): Promise<GuestIdInfo>;
  /** Needed for every guest, Indian or foreign. Replaces what was there. */
  saveGuestId(guestId: string, input: GuestIdInput): Promise<void>;
  /** Guests in house, and whether their ID is on file. */
  listGuestIdStatus(): Promise<GuestIdStatusRow[]>;
  getIdSettings(): Promise<IdSettings>;
  /** Owner only. */
  setIdRetentionDays(days: number): Promise<void>;
  /** The signed-in person's job at this hotel (cosmetic menus; the database enforces the real rules). */
  getMyRole(): Promise<StaffRole | null>;
  /** Owner only. */
  updateHotel(patch: HotelPatch): Promise<void>;
  /** Owner only. Lets managers enter lock numbers (the owner always can; nobody else can). */
  setManagersSetLocks(allow: boolean): Promise<void>;
  /** Owner only: when on, voids, refunds and credit notes by anyone else go to the owner for approval. */
  setApprovalsRequired(on: boolean): Promise<void>;
  /** Owner only: save the seasons, weekend rates and meal plans. */
  setPricing(p: Pricing): Promise<void>;
  /** Owner: everything waiting plus the last 30 days of decisions. Others: their own requests. */
  listApprovals(): Promise<ApprovalRow[]>;
  decideApproval(id: string, approve: boolean, note?: string): Promise<"approved" | "rejected" | "failed">;
  /** Cash this person has taken since their last handover. */
  cashExpected(): Promise<CashExpected>;
  recordCashHandover(counted: number, note?: string): Promise<CashHandover>;
  listCashHandovers(days?: number): Promise<CashHandover[]>;
  /** Owner only: money collected on a day and what to look at over the past week. */
  getOwnerToday(day?: Day): Promise<OwnerToday>;
  listStaff(): Promise<StaffMember[]>;
  /** Owner only. Takes the person out of the hotel (their login stays but sees nothing). */
  removeStaff(userId: string): Promise<void>;
  /** Owner only. Makes the login and gives it a job here. */
  addStaff(input: NewStaff): Promise<void>;
  /** Owner only. Always keeps at least one active owner. */
  updateStaff(userId: string, patch: { name: string; role: StaffRole; active: boolean }): Promise<void>;
  /** Where the hotel stands on its subscription (for the reminder banner). Null if unknown. */
  getSubscription(): Promise<SubscriptionInfo | null>;
  // Restaurant (needs the internet; the hotel must have the restaurant feature)
  listMenu(): Promise<MenuItem[]>;
  saveMenuItem(item: MenuItemInput): Promise<string>;
  deleteMenuItem(id: string): Promise<void>;
  listRestaurantBills(filter?: { open?: boolean; since?: string }): Promise<RestaurantBill[]>;
  getRestaurantBill(id: string): Promise<RestaurantBillDetail>;
  openRestaurantBill(input: NewRestaurantBill): Promise<string>;
  addRestaurantItems(billId: string, lines: RestaurantLine[]): Promise<void>;
  removeRestaurantItem(chargeId: string, reason: string): Promise<void>;
  /** Takes the money; when nothing is left to pay, issues the restaurant GST invoice and returns its number. */
  payRestaurantBill(billId: string, pay: { mode: PaymentMode; amount: number; reference?: string; client_ref?: string }, invoice?: { customerName?: string; customerGstin?: string }): Promise<string | null>;
  restaurantToRoom(billId: string, stayId: string): Promise<void>;
  closeEmptyRestaurantBill(billId: string): Promise<void>;
  // Restaurant plus
  listRestaurantTables(): Promise<RestaurantTable[]>;
  saveRestaurantTable(t: RestaurantTableInput): Promise<string>;
  deleteRestaurantTable(id: string): Promise<void>;
  listRestaurantOffers(): Promise<RestaurantOffer[]>;
  saveRestaurantOffer(o: RestaurantOfferInput): Promise<string>;
  deleteRestaurantOffer(id: string): Promise<void>;
  /** Saves the dishes on the bill, makes the kitchen ticket and uses up stock, all together. */
  sendToKitchen(billId: string, lines: KitchenLine[], note?: string, clientRef?: string): Promise<KotResult>;
  applyRestaurantDiscount(billId: string, d: DiscountInput): Promise<void>;
  removeRestaurantDiscount(billId: string): Promise<void>;
  splitRestaurantBill(billId: string, chargeIds: string[], label?: string): Promise<string>;
  mergeRestaurantBills(fromId: string, intoId: string): Promise<void>;
  listStock(): Promise<StockItem[]>;
  saveStockItem(i: StockItemInput): Promise<string>;
  deleteStockItem(id: string): Promise<void>;
  /** received and wasted add or take away that amount; count sets the amount. Returns what is now in stock. */
  changeStock(id: string, amount: number, reason: StockReason, note?: string): Promise<number>;
  listDishStock(): Promise<DishStock[]>;
  setDishStock(menuItemId: string, links: { stock_item_id: string; qty: number }[]): Promise<void>;
  restaurantReport(from: string, to: string): Promise<RestaurantReport>;
  // Banquet (needs the internet; the hotel must have the banquet feature)
  listHalls(): Promise<Hall[]>;
  saveHall(h: HallInput): Promise<string>;
  deleteHall(id: string): Promise<void>;
  listBanquetEvents(filter?: { from?: Day; to?: Day }): Promise<BanquetEvent[]>;
  getBanquetEvent(id: string): Promise<BanquetEventDetail>;
  /** New events start as enquiries. Returns the event id. */
  saveBanquetEvent(input: BanquetEventInput): Promise<string>;
  /** Confirming fails with HALL_TAKEN when another confirmed event has the hall then. */
  setBanquetStatus(id: string, status: BanquetStatus): Promise<void>;
  addBanquetItem(eventId: string, line: BanquetLine): Promise<void>;
  removeBanquetItem(chargeId: string, reason: string): Promise<void>;
  payBanquet(eventId: string, pay: { mode: PaymentMode; amount: number; reference?: string; client_ref?: string }): Promise<void>;
  /** The final GST bill (series BQ). Everything must be paid first. Returns the invoice number. */
  finalBanquetBill(eventId: string, invoice?: { customerName?: string; customerGstin?: string }): Promise<string>;
  /** Plan name and extra features of the signed-in hotel. */
  myFeatures(): Promise<HotelFeatures | null>;
  /** The look-and-feel effects the platform owner has switched off ({effect: false}). Anything missing is on. */
  getUiEffects(): Promise<Record<string, boolean>>;
  /** Push notifications: this device on or off, and which jobs hear about which events (owner and manager). */
  pushDeviceSave(sub: PushSubscriptionInput): Promise<void>;
  pushDeviceRemove(endpoint: string): Promise<void>;
  pushDeviceKnown(endpoint: string): Promise<boolean>;
  pushTest(): Promise<void>;
  getPushRules(): Promise<PushRules>;
  savePushRules(rules: Partial<PushRules>): Promise<PushRules>;
  /** Platform owner only. Returns the whole saved setting. */
  adminSetUiEffect(key: string, on: boolean): Promise<Record<string, boolean>>;
  /** Platform owner: set a hotel's plan name and features. */
  adminSetFeatures(hotelId: string, plan: string, features: Feature[]): Promise<void>;
  /** Platform owner only. Deletes the hotel and everything in it for good; the exact name must be typed. */
  deleteHotel(hotelId: string, typedName: string): Promise<void>;
  /** True only for the platform owner's login. */
  isPlatformAdmin(): Promise<boolean>;
  /** Platform owner only. Asks the server piece to read our Channex account (read only). The key stays on the server. */
  channexTest(): Promise<ChannexTestResult>;
  /** Platform owner only. Read only: lists the locks in our TTLock account. */
  ttlockTest(): Promise<TtlockTestResult>;
  /** Phone keys (needs the feature). Which TTLock lock is on which room. */
  listPhoneLocks(): Promise<PhoneLockRow[]>;
  setPhoneLock(roomId: string, lockId: number | null): Promise<void>;
  /** Owner or manager: the locks the platform owner gave to this hotel (names and battery from TTLock). */
  phoneAccountLocks(): Promise<TtlockTestResult>;
  /** Whether the hotel has connected its own TTLock account (owner or manager). */
  ttlockAccountStatus(): Promise<TtlockAccountStatus>;
  /** Owner only. Tests the login with TTLock, then saves it encrypted. The password is never sent back. */
  ttlockAccountConnect(username: string, password: string): Promise<PhoneKeyResult>;
  ttlockAccountDisconnect(): Promise<PhoneKeyResult>;
  /** Phone keys for a stay (needs the feature and a lock on the room). The server piece sends and removes the keys through TTLock. */
  listPhoneKeys(stayId: string): Promise<PhoneKeyRow[]>;
  issuePhoneKey(stayId: string, receiver: string): Promise<PhoneKeyResult>;
  removePhoneKeys(stayId: string): Promise<PhoneKeyResult>;
  /** Owner, manager or front desk (needs the feature): door history, battery levels and cards and phone keys given, for the last few days. */
  lockReport(days: number, lockId?: number): Promise<import("../domain/lockReport.ts").LockReportRaw>;
  listStayCards(stayId: string): Promise<StayCardRow[]>;
  issueStayCard(stayId: string, cardNumber: string): Promise<PhoneKeyResult>;
  removeStayCards(stayId: string): Promise<PhoneKeyResult>;
  /** Staff phone keys (owner and manager). A key is sent in chunks: call again with the returned next_offset until it is null. */
  listStaffPhoneKeys(): Promise<StaffKeyBatch[]>;
  issueStaffPhoneKeys(input: StaffKeyInput): Promise<StaffKeyStep>;
  /** Takes back one chunk of a person's keys: call again while remaining is above 0. */
  removeStaffPhoneKeys(batch: string): Promise<StaffKeyStep>;
  /** Platform owner only: give locks to hotels, take them back, see who has what. */
  adminListTtlocks(): Promise<HotelTtlock[]>;
  adminAssignTtlock(hotelId: string, lockId: number, label: string | null): Promise<void>;
  adminUnassignTtlock(lockId: number): Promise<void>;
  /** Platform owner only: the hotels that run their own TTLock account, and switching one back to the shared account. */
  adminTtAccounts(): Promise<HotelTtAccount[]>;
  adminRemoveTtAccount(hotelId: string): Promise<void>;
  /** Platform owner only. Sends a real time-limited phone key from our TTLock account to another TTLock account. */
  ttlockSendTestKey(receiver: string, hours: number, lockId?: number): Promise<TtlockSendResult>;
  /** Platform owner only: adds one test IC card to a lock through the gateway, or takes it off again. */
  ttlockTestCard(input: { action: "add" | "remove"; cardNumber?: string; hours?: number; lockId?: number; cardId?: number }): Promise<TtlockCardResult>;
  /** Platform owner only. Creates the hotel, its room types and rate plans at Channex and saves the links. Safe to run again: it only fills gaps. */
  channexConnectHotel(hotelId: string): Promise<ChannexConnectResult>;
  /** Platform owner only. Each connected hotel: when Channex was last updated, and any error. */
  channexSyncStatus(): Promise<ChannexSyncRow[]>;
  channexBookingsStatus(): Promise<ChannexBookingsStatus>;
  /** Platform owner only. Runs the update to Channex now instead of waiting for the next scheduled run. */
  channexRunNow(): Promise<ChannexRunResult>;
  backupInfo(): Promise<BackupInfo>;
  backupRunNow(): Promise<{ ok: boolean; message: string }>;
  /** One step of the download to this computer: { list: true } or { table, after }. */
  backupPart(p: { list?: boolean; table?: string; after?: string | null }): Promise<BackupPart>;
  /** Platform owner only: every hotel with its subscription. */
  adminListHotels(): Promise<PlatformHotel[]>;
  /** Platform owner only. Makes a login for a new hotel's owner. The hotel itself appears once they finish setup. */
  /** Returns the new login's id (null if the server did not say). */
  adminCreateOwnerLogin(input: NewOwnerLogin): Promise<string | null>;
  /** Platform owner only: the login that already uses this email (and the hotel it belongs to, if any), or null. */
  /** Platform owner only: takes a login off its hotel's staff entirely. Returns the hotel it was on. */
  adminReleaseLogin(userId: string): Promise<string>;
  adminFindLogin(email: string): Promise<{ id: string; hotel: string | null } | null>;
  /** Platform owner: make the hotel for an owner login, so it is in the list before the owner signs in. */
  adminCreateHotel(ownerUserId: string, hotel: { name: string; city: string; phone: string; gstin: string }, ownerName: string): Promise<string>;
  /** The owner's first login: rooms for the hotel the platform owner made. Same payload as createHotelFromSetup. */
  completeHotelSetup(payload: Record<string, unknown>): Promise<string>;
  /** Owner: save one HMS step (rates, tax or invoice). Returns the steps done so far. */
  saveHmsStep(step: "rates" | "tax" | "invoice", payload: Record<string, unknown>): Promise<string[]>;
  /** Platform owner only. Records a payment, moves the paid-until date forward and clears the reminder. Returns the new date. */
  adminRecordPayment(hotelId: string, input: NewSubPayment): Promise<Day>;
  adminPaymentSummary(): Promise<SubPaymentSummary>;
  /** Removes a wrongly entered payment from the record (the paid-until date is not changed). */
  adminDeletePayment(id: string): Promise<void>;
  /** Platform owner only. Only the fields present change. */
  adminSaveSubscription(hotelId: string, patch: SubscriptionPatch): Promise<void>;
  /** Owner (for their own staff) or platform owner. Signs the person out everywhere. */
  resetPassword(userId: string, newPassword: string): Promise<void>;
  /** True when the password they signed in with was set by someone else and must be replaced. */
  mustChangePassword(): Promise<boolean>;
  /** The signed-in person changes their own password. */
  changeMyPassword(newPassword: string): Promise<void>;
  /** Everyone who has stayed or booked, newest first; searched by name or phone. */
  /** Guests, newest first. With page: just that slice (limit, offset). Without: up to 200. */
  listGuests(query?: string, page?: { limit?: number; offset?: number }): Promise<GuestSummary[]>;
  /** Notes and the do-not-book list. Only the owner or a manager can change the list. */
  setGuestFlags(guestId: string, flags: GuestFlags): Promise<void>;
  /** The Service tab: problem reports to OFORTT, lock care reminders, card stock, room notes, referrals. One saved record per hotel. */
  /** Platform owner only: the OFORTT AMC switch for one hotel. */
  adminGetAmc(hotelId: string): Promise<AmcAdmin>;
  /** Platform owner only: change the hotel's AMC code (made automatically when AMC is first switched on). */
  adminSetAmcCode(hotelId: string, code: string): Promise<void>;
  /** Platform owner only: the hotel's sales and service executives (name + WhatsApp number). Empty clears one. */
  adminSetTeam(hotelId: string, team: ServiceTeamForm): Promise<void>;
  /** Platform owner only: the same, typed while the owner's login is made. It moves onto the hotel when the owner creates it. */
  adminSetPendingTeam(ownerUserId: string, team: ServiceTeamForm): Promise<void>;
  adminSetAmc(hotelId: string, live: boolean, until: string | null): Promise<void>;
  getServiceState(): Promise<ServiceState>;
  saveServiceState(state: ServiceState): Promise<void>;
  listTickets(): Promise<Ticket[]>;
  createTicket(t: NewTicket): Promise<string>;
  updateTicket(id: string, patch: { status: TicketStatus; done_note?: string }): Promise<void>;
  listLostFound(): Promise<LostItem[]>;
  addLostItem(i: NewLostItem): Promise<string>;
  closeLostItem(id: string, status: "returned" | "discarded", returnedTo?: string): Promise<void>;
  getGuestHistory(guestId: string): Promise<GuestVisit[]>;
  /** What the hotel remembers about a guest: preferences, occasions, and the notes from every stay. Everyone on staff but the accountant. */
  getGuestProfile(guestId: string): Promise<{ profile: GuestProfile; notes: GuestNote[] }>;
  saveGuestProfile(guestId: string, profile: GuestProfile): Promise<void>;
  addGuestNote(guestId: string, note: { kind: NoteKind; body: string; reservation_id?: string | null; team?: Team | null }): Promise<string>;
  /** Marks a problem or a preparation task done (with what was done about it), or opens it again. */
  setGuestNoteDone(noteId: string, done: boolean, resolution?: string): Promise<void>;
  /** A small summary per guest for lists: returning, VIP, open issues. */
  guestMarks(guestIds: string[]): Promise<Record<string, GuestMark>>;
  /** Open preparation tasks for housekeeping or the restaurant, with the room and the guest. */
  listPrepTasks(team?: Team): Promise<PrepTask[]>;
  /** Owner or manager. Clears IDs past their retention date. Returns how many guests. */
  purgeExpiredIds(): Promise<number>;

  // ---- People and HR (SQL 0061) ----
  /** Everything for a date range: employees, shifts, roster, attendance and leave. Owner and manager see all; the accountant sees names and attendance; everyone else only themselves. */
  getHr(from: string, to: string): Promise<HrData>;
  saveEmployee(e: NewEmployee): Promise<string>;
  setEmployeeStatus(id: string, status: EmpStatus, leftOn?: string): Promise<void>;
  saveShift(s: { id?: string; name: string; starts: string; ends: string; department?: string | null }): Promise<string>;
  deleteShift(id: string): Promise<void>;
  /** Sets or clears roster cells. A cell with no shift and not off is cleared. */
  setRoster(cells: { employee_id: string; day: string; shift_id: string | null; off: boolean }[]): Promise<number>;
  /** Clock the signed-in person in or out. Needs their login to be linked to an employee. */
  hrClock(action: "in" | "out"): Promise<void>;
  /** A manager marks or corrects a day (times are HH:MM). "clear" removes the mark. */
  markAttendance(employeeId: string, day: string, status: AttStatus | "clear", clockIn?: string, clockOut?: string, note?: string): Promise<void>;
  /** A person asks for their own leave. A manager can enter it for someone else. */
  requestLeave(r: { employee_id?: string | null; kind: LeaveKind; from: string; to: string; half: boolean; reason?: string }): Promise<string>;
  decideLeave(id: string, approve: boolean, note?: string): Promise<void>;
  cancelLeave(id: string): Promise<void>;
  saveHrSettings(s: HrSettings): Promise<void>;

  // ---- Payroll, reviews and hiring (SQL 0062) ----
  /** Owner only. Pay settings, each person's pay, advances, and the month's finalised run if there is one. */
  getPayroll(month: string): Promise<PayData>;
  savePayProfile(employeeId: string, p: PayProfile): Promise<void>;
  savePaySettings(s: PaySettings): Promise<void>;
  addAdvance(employeeId: string, amount: number, monthly: number, note?: string): Promise<string>;
  closeAdvance(id: string): Promise<void>;
  finalizePayrun(month: string, slips: Slip[]): Promise<void>;
  markPayrunPaid(month: string, on: string): Promise<void>;
  reopenPayrun(month: string): Promise<void>;
  /** The signed-in person's own finalised pay slips. */
  getMyPayslips(): Promise<MySlip[]>;
  /** Owner or manager. The month and the five before it. */
  getReviews(month: string): Promise<Review[]>;
  saveReview(employeeId: string, month: string, ratings: Review["ratings"], note?: string): Promise<void>;
  /** Guest wifi. Owner, manager and front desk read it; settings and the gateway key are owner and manager only. */
  getWifi(): Promise<WifiData>;
  saveWifiSettings(s: Pick<WifiSettings, "enabled" | "mode" | "max_devices" | "grace_hours" | "login_url" | "welcome">): Promise<void>;
  /** Makes a new gateway key and returns it. It is shown once; the old key stops working. */
  newWifiKey(): Promise<string>;
  addWifiVoucher(v: { label: string; hours: number; username?: string; secret?: string }): Promise<{ id: string; username: string; secret: string }>;
  revokeWifiVoucher(id: string): Promise<void>;
  /** Tries a login the way a guest would, to check the setup. */
  testWifiLogin(user: string, secret: string): Promise<{ ok: boolean; message: string }>;
  getHiring(): Promise<Hiring>;
  saveOpening(o: { id?: string; title: string; department: string; positions: number; status: "open" | "closed"; notes?: string | null }): Promise<string>;
  deleteOpening(id: string): Promise<void>;
  saveCandidate(c: { id?: string; opening_id: string; name: string; phone?: string | null; source?: string | null; stage?: Stage; interview_on?: string | null; expected_pay?: string | null; notes?: string | null }): Promise<string>;
  setCandidateStage(id: string, stage: Stage): Promise<void>;
  deleteCandidate(id: string): Promise<void>;
}

export interface AuthApi {
  currentUser(): Promise<{ email: string } | null>;
  signIn(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
}
