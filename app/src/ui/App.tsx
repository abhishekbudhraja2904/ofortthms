import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { HotelDataCard } from "./HotelData.tsx";
import type { AuthApi, DataApi } from "../data/api.ts";
import type { Hotel, StaffRole, SubscriptionInfo, HotelFeatures } from "../domain/types.ts";
import { LockError, type LockProvider } from "../../../lock/types.ts";
import { FrontDesk } from "./FrontDesk.tsx";
import { HlsRooms } from "./HlsRooms.tsx";
import { FxProvider, useGlide } from "./fx.tsx";
import { BillingPage, InvoicesPage } from "./Billing.tsx";
import { HousekeepingPage } from "./Housekeeping.tsx";
import { DayClosePage } from "./DayClose.tsx";
import { StaffCardsPage } from "./StaffCards.tsx";
import { GuestIdsPage } from "./GuestIds.tsx";
import { BookingRequestsPage, FormCPage } from "./GuestLinks.tsx";
import { RoomsPage } from "./RoomsPage.tsx";
import { HmsLocked } from "./HmsLocked.tsx";
import { guestCardsOff, hlsLocked, isHls } from "../domain/hls.ts";
import { KeysPage } from "./Keys.tsx";
import { Reservations } from "./Reservations.tsx";
import { FeaturesCtx, HotelCtx, Modal, OfflineCtx, PasswordInput, ToastProvider, useAction, useToast } from "./kit.tsx";
import { HotelStaffPage } from "./HotelStaff.tsx";
import { GuestsPage } from "./Guests.tsx";
import { OfflineBar, useOfflineStatus } from "./OfflineBar.tsx";
import type { OfflineControl } from "../data/offline.ts";
import { Wizard } from "./Wizard.tsx";
import { QuickSetup } from "./QuickSetup.tsx";
import { HmsDetailsPrompt } from "./HmsDetails.tsx";
import { MaintenancePage, LostFoundPage } from "./Maintenance.tsx";
import { TapeChartPage } from "./TapeChart.tsx";
import { TodayPage, ApprovalsPage, CashHandoverPage } from "./Owner.tsx";
import { MAKER } from "../branding.ts";
import { HomePage } from "./Home.tsx";
import { jumpTo } from "./jump.ts";
import { lazyNamed } from "./lazy.ts";
import { SearchBar, type SearchActions } from "./Search.tsx";
import { KeysModal } from "./Keys.tsx";
import { CheckInSheet } from "./CheckIn.tsx";
import { CheckOutSheet } from "./CheckOut.tsx";
import { BillModal } from "./Billing.tsx";
import type { BoardRoom, ReservationRow } from "../domain/types.ts";
import { NotificationsModal } from "./Notifications.tsx";
import { goPage } from "../domain/push.ts";

// Screens that are not needed to start work load when first opened.
const RestaurantPage = lazyNamed(() => import("./Restaurant.tsx"), "RestaurantPage");
const BanquetPage = lazyNamed(() => import("./Banquet.tsx"), "BanquetPage");
const ReportsPage = lazyNamed(() => import("./Reports.tsx"), "ReportsPage");
const PayrollPage = lazyNamed(() => import("./Payroll.tsx"), "PayrollPage");
const PayDetailsPage = lazyNamed(() => import("./Payroll.tsx"), "PayDetailsPage");
const ReviewsPage = lazyNamed(() => import("./Payroll.tsx"), "ReviewsPage");
const HiringPage = lazyNamed(() => import("./Payroll.tsx"), "HiringPage");
const LettersPage = lazyNamed(() => import("./Payroll.tsx"), "LettersPage");
const PeoplePage = lazyNamed(() => import("./People.tsx"), "PeoplePage");
const RosterPage = lazyNamed(() => import("./People.tsx"), "RosterPage");
const AttendancePage = lazyNamed(() => import("./People.tsx"), "AttendancePage");
const LeavePage = lazyNamed(() => import("./People.tsx"), "LeavePage");
const HrSettingsPage = lazyNamed(() => import("./People.tsx"), "HrSettingsPage");
const MyWorkPage = lazyNamed(() => import("./People.tsx"), "MyWorkPage");
const WifiPage = lazyNamed(() => import("./Wifi.tsx"), "WifiPage");
const RevenuePage = lazyNamed(() => import("./Revenue.tsx"), "RevenuePage");
const RevenueReportPage = lazyNamed(() => import("./RevenueReport.tsx"), "RevenueReportPage");
const TallyPage = lazyNamed(() => import("./Tally.tsx"), "TallyPage");
const BookingSitesPage = lazyNamed(() => import("./BookingSites.tsx"), "BookingSitesPage");
const ServiceRequestsPage = lazyNamed(() => import("./Service.tsx"), "ServiceRequestsPage");
const LockCarePage = lazyNamed(() => import("./Service.tsx"), "LockCarePage");
const ServiceGuidesPage = lazyNamed(() => import("./Service.tsx"), "ServiceGuidesPage");
const ServiceRoomsPage = lazyNamed(() => import("./Service.tsx"), "ServiceRoomsPage");
const ServiceYearlyPage = lazyNamed(() => import("./Service.tsx"), "ServiceYearlyPage");
const ServiceReferPage = lazyNamed(() => import("./Service.tsx"), "ServiceReferPage");
const HelpPage = lazyNamed(() => import("./Help.tsx"), "HelpPage");
const GuidePage = lazyNamed(() => import("./Guide.tsx"), "GuidePage");
const PlatformPage = lazyNamed(() => import("./Platform.tsx"), "PlatformPage");
const LookAndFeel = lazyNamed(() => import("./Platform.tsx"), "LookAndFeel");
const PhoneKeysPage = lazyNamed(() => import("./PhoneKeys.tsx"), "PhoneKeysPage");
const LockReportPage = lazyNamed(() => import("./LockReport.tsx"), "LockReportPage");
const RatesPage = lazyNamed(() => import("./Rates.tsx"), "RatesPage");
const CardDeskPage = lazyNamed(() => import("./CardDesk.tsx"), "CardDeskPage");

type Page = "revreport" | "tally" | "revenue" | "revsuggest" | "revcal" | "revrules" | "lockreport" | "sites" | "home" | "desk" | "reservations" | "keys" | "billing" | "invoices" | "housekeeping" | "rooms" | "reports" | "dayclose" | "staffcards" | "guestids" | "carddesk" | "guests" | "hotelstaff" | "help" | "today" | "tape" | "approvals" | "cashhand" | "rates" | "maintenance" | "lostfound" | "platform" | "restaurant" | "banquet" | "service" | "lockcare" | "svcguides" | "svcrooms" | "svcyearly" | "svcrefer" | "formc" | "bookreq" | "phonekeys" | "guide" | "lookfeel" | "people" | "hrroster" | "hrattend" | "hrleave" | "hrsettings" | "mywork" | "hrpay" | "hrpayset" | "hrreview" | "hrhire" | "hrletters" | "wifi";

/** Menu entries that hold several pages show them as tabs at the top, so the menu stays short. The first page is where the entry opens. */
const TABS: Partial<Record<Page, { page: Page; label: string }[]>> = {
  desk: [{ page: "home", label: "Home" }, { page: "desk", label: "Rooms" }, { page: "tape", label: "Tape chart" }, { page: "reservations", label: "Reservations" }, { page: "bookreq", label: "Booking requests" }],
  revenue: [{ page: "revenue", label: "Overview" }, { page: "revsuggest", label: "Rate suggestions" }, { page: "revcal", label: "Demand calendar" }, { page: "revrules", label: "Rules" }, { page: "revreport", label: "Revenue report" }],
  keys: [{ page: "keys", label: "Check-in and keys" }, { page: "carddesk", label: "Card desk" }, { page: "staffcards", label: "Staff cards" }, { page: "lockreport", label: "Lock report" }, { page: "wifi", label: "Guest wifi" }],
  housekeeping: [{ page: "housekeeping", label: "Cleaning" }, { page: "maintenance", label: "Maintenance" }, { page: "lostfound", label: "Lost and found" }],
  guests: [{ page: "guests", label: "Guests" }, { page: "guestids", label: "Guest IDs" }, { page: "formc", label: "Form C" }],
  billing: [{ page: "billing", label: "Bills" }, { page: "invoices", label: "Invoices" }, { page: "tally", label: "Tally export" }],
  dayclose: [{ page: "dayclose", label: "Day close" }, { page: "cashhand", label: "Cash handover" }, { page: "approvals", label: "Approvals" }],
  service: [{ page: "service", label: "Report a problem" }, { page: "lockcare", label: "Lock care" }, { page: "svcguides", label: "Guides" }, { page: "svcrooms", label: "Room register" }, { page: "svcyearly", label: "Yearly report" }, { page: "svcrefer", label: "Refer a hotel" }],
  people: [{ page: "people", label: "Employees" }, { page: "hrroster", label: "Roster" }, { page: "hrattend", label: "Attendance" }, { page: "hrleave", label: "Leave" }, { page: "hrpay", label: "Payroll" }, { page: "hrpayset", label: "Pay details" }, { page: "hrreview", label: "Performance" }, { page: "hrhire", label: "Hiring" }, { page: "hrletters", label: "Letters" }, { page: "hrsettings", label: "Shifts and settings" }],
  rooms: [{ page: "rooms", label: "Rooms and floors" }, { page: "rates", label: "Rates and items" }, { page: "sites", label: "Booking sites" }, { page: "hotelstaff", label: "Hotel and staff" }],
};
const labelOf = (p: Page): string => { for (const g of NAV) for (const it of g.items) { if (it.page === p) return it.label; for (const t of TABS[it.page] ?? []) if (t.page === p) return t.label; } for (const k of Object.keys(TABS) as Page[]) for (const t of TABS[k]!) if (t.page === p) return t.label; return ""; };
const entryOf = (p: Page): Page => (Object.keys(TABS) as Page[]).find((k) => TABS[k]!.some((t) => t.page === p)) ?? p;

const NAV: { group: string; items: { page: Page; label: string; icon: string }[] }[] = [
  { group: "Daily", items: [
    { page: "today", label: "Today", icon: "M12 3v3 M12 18v3 M3 12h3 M18 12h3 M5.6 5.6l2.1 2.1 M16.3 16.3l2.1 2.1 M5.6 18.4l2.1-2.1 M16.3 7.7l2.1-2.1 M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z" },
    { page: "desk", label: "Front desk", icon: "M3 3h7v7H3z M14 3h7v7h-7z M14 14h7v7h-7z M3 14h7v7H3z" },
    { page: "keys", label: "Keys and cards", icon: "M21 2l-2 2m-7.6 7.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8z m0 0L15.5 7.5m0 0l3 3L22 7l-3-3" },
    { page: "guests", label: "Guests", icon: "M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M23 21v-2a4 4 0 0 0-3-3.9 M16 3.1a4 4 0 0 1 0 7.8" },
    { page: "mywork", label: "My work", icon: "M12 8v4l3 2 M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z" },
    { page: "housekeeping", label: "Housekeeping", icon: "M22 11.1V12a10 10 0 1 1-5.9-9.1 M22 4L12 14l-3-3" },
    { page: "restaurant", label: "Restaurant", icon: "M7 2v20 M4 2v6a3 3 0 0 0 6 0V2 M17 2c-2 0-3 3-3 7s1 5 3 5v8" },
    { page: "banquet", label: "Banquet", icon: "M3 4h18v18H3z M3 10h18 M8 2v4 M16 2v4" },
  ] },
  { group: "Money", items: [
    { page: "billing", label: "Billing", icon: "M2 5h20v14H2z M2 10h20" },
    { page: "dayclose", label: "Day close and cash", icon: "M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z" },
    { page: "revenue", label: "Revenue", icon: "M3 17l6-6 4 4 8-8 M15 7h6v6" },
    { page: "reports", label: "Reports", icon: "M4 20V10 M10 20V4 M16 20v-8 M22 20H2" },
  ] },
  { group: "Setup", items: [
    { page: "rooms", label: "Hotel setup", icon: "M3 21h18 M5 21V7l7-4 7 4v14 M9 21v-6h6v6" },
    { page: "people", label: "People", icon: "M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M23 21v-2a4 4 0 0 0-3-3.9 M16 3.1a4 4 0 0 1 0 7.8" },
    { page: "phonekeys", label: "Phone keys", icon: "M7 2h10a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z M11 18h2" },
    { page: "service", label: "Service", icon: "M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18v3h3l6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.2-.6-.6-2.2z" },
    { page: "help", label: "Help and support", icon: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3 M12 17h.01" },
    { page: "guide", label: "Setup guide", icon: "M9 11l3 3L22 4 M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" },
    { page: "lookfeel", label: "Look and feel", icon: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" },
  ] },
];
const PLATFORM_NAV = { group: "Platform", items: [{ page: "platform" as Page, label: "All hotels", icon: "M3 21h18 M5 21V7l7-4 7 4v14 M9 9h2 M13 9h2 M9 13h2 M13 13h2" }] };

/** Which menu pages each job sees. This only tidies the menu; the database enforces the real rules. */
const ROLE_PAGES: Record<StaffRole, Page[] | "all"> = {
  owner: "all",
  manager: ["people", "hrroster", "hrattend", "hrleave", "hrsettings", "hrreview", "hrhire", "hrletters", "tally", "home", "desk", "tape", "reservations", "keys", "carddesk", "guests", "housekeeping", "maintenance", "lostfound", "billing", "invoices", "dayclose", "reports", "rooms", "guestids", "staffcards", "hotelstaff", "sites", "restaurant", "banquet", "service", "lockcare", "svcguides", "svcrooms", "svcyearly", "svcrefer", "formc", "bookreq", "phonekeys", "lockreport", "wifi"],
  front_desk: ["home", "desk", "tape", "reservations", "keys", "carddesk", "guests", "housekeeping", "maintenance", "lostfound", "billing", "invoices", "dayclose", "guestids", "restaurant", "banquet", "service", "lockcare", "svcguides", "svcrooms", "svcyearly", "svcrefer", "formc", "bookreq", "lockreport", "wifi"],
  housekeeping: ["housekeeping", "maintenance", "lostfound"],
  accountant: ["billing", "invoices", "tally", "dayclose", "reports"],
};
const canSee = (role: StaffRole | null, page: Page) => { if (page === "platform" || page === "help" || page === "mywork") return true; if (page === "hrpay" || page === "hrpayset") return !role || role === "owner"; if (page === "guide") return !role || role === "owner" || role === "manager"; if (page === "rates" || page === "revenue" || page === "revsuggest" || page === "revcal" || page === "revrules" || page === "revreport") return !role || role === "owner"; if (page === "today") return !role || role === "owner"; if (page === "cashhand") return !role || role !== "housekeeping"; if (page === "approvals") return !role || role !== "housekeeping"; if (!role) return true; const p = ROLE_PAGES[role]; return p === "all" || p.includes(page); };

/** The page each job opens on. */
const homeOf = (role: StaffRole | null): Page =>
  role === "owner" ? "today" : role === "housekeeping" ? "housekeeping" : role === "accountant" ? "billing" : "home";

/** Tells a hotel about its subscription. Owner, manager and accountant see the reminder; everyone sees that it is on hold. */
function SubscriptionBanner({ sub, role }: { sub: SubscriptionInfo | null; role: StaffRole | null }) {
  const boss = role === null || role === "owner" || role === "manager" || role === "accountant";
  if (!sub || sub.state === "ok") return null;
  const note = sub.message ? <> {sub.message}</> : null;
  if (sub.state === "read_only")
    return <div className="banner bad" role="alert">This hotel's subscription is on hold. You can look at everything, but new bookings, check-ins, keys and bills are switched off until the payment is received.{note}</div>;
  // Before the hold the hotel is told nothing, unless you wrote a note for it in the platform page.
  if (!boss || !sub.message) return null;
  return <div className="banner" role="status">{sub.message}</div>;
}

/** The signed-in person changes their own password. */
function ChangePassword({ api, onClose, required, onSignOut }: { api: DataApi; onClose: () => void; required?: boolean; onSignOut?: () => void }) {
  const toast = useToast();
  const act = useAction();
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const save = () => act.run(async () => {
    if (a !== b) throw new Error("The two passwords are not the same.");
    await api.changeMyPassword(a); toast("Your password is changed"); onClose();
  });
  const form = (
    <>
      {required && <p className="mute" style={{ marginTop: 0 }}>The password you signed in with was given to you by someone else. Choose your own now. You will use it from now on.</p>}
      <div className="field"><label className="f" htmlFor="cp-a">New password</label><PasswordInput id="cp-a" value={a} onChange={setA} autoComplete="new-password" placeholder="At least 8 characters" /></div>
      <div className="field"><label className="f" htmlFor="cp-b">Type it again</label><PasswordInput id="cp-b" value={b} onChange={setB} autoComplete="new-password" /></div>
      {act.error && <div className="banner" role="alert">{act.error}</div>}
      <button className="btn" disabled={act.busy || a.length === 0} onClick={save}>Change password</button>
      {required && onSignOut && <button className="btn sec" style={{ marginLeft: 8 }} onClick={onSignOut}>Sign out</button>}
    </>
  );
  if (required)
    return <div className="main" style={{ maxWidth: 460, margin: "10vh auto" }}><div className="card"><h3 style={{ marginTop: 0 }}>Choose your own password</h3>{form}</div></div>;
  return <Modal title="Change my password" onClose={onClose}>{form}</Modal>;
}

type AppProps = { api: DataApi; auth?: AuthApi; lock?: LockProvider; offline?: OfflineControl; demo?: { down: boolean; toggle: () => void }; /** The public demo has no hotel plan, so it shows the Lock report anyway. */ showLockReport?: boolean; /** The public demo has no Platform page, so it gets the Look and feel switches as a page of its own. */ showLookAndFeel?: boolean };
/** The whole app sits inside the look-and-feel switches (Platform page, "Look and feel"). */
export function App(props: AppProps) {
  return <FxProvider api={props.api}><AppShell {...props} /></FxProvider>;
}

function AppShell({ api, auth, lock: lockIn, offline, demo, showLockReport, showLookAndFeel }: AppProps) {
  const [staff, setStaff] = useState("Front desk");
  const [theme, setTheme] = useState<"light" | "dark">(() => (document.documentElement.dataset.theme === "dark" ? "dark" : "light"));
  const flipTheme = () => {
    const t = theme === "dark" ? "light" : "dark";
    setTheme(t);
    document.documentElement.dataset.theme = t;
    try { localStorage.setItem("ofortt.theme", t); } catch { /* storage blocked: the choice lasts until the page closes */ }
  };
  useEffect(() => { auth?.currentUser().then((u) => u?.email && setStaff(u.email)); }, [auth]);
  const [hotel, setHotel] = useState<Hotel | null | undefined>(undefined);
  const [role, setRole] = useState<StaffRole | null>(() => { try { return (localStorage.getItem("ofortt.role") as StaffRole | null) || null; } catch { return null; } });
  const [sub, setSub] = useState<SubscriptionInfo | null>(null);
  // The job remembered on this PC picks the first page; if the real job turns out different, its own home opens.
  const roleAtStart = React.useRef(role);
  // While a hotel is on hold, the encoder is not asked to write new keys. Cancelling, erasing, reading and the
  // lost-card card stay available, so a lost key can still be blocked.
  const held = sub?.state === "read_only";
  const lock = useMemo<LockProvider | undefined>(() => {
    if (!lockIn || !held) return lockIn;
    const stop = async (): Promise<never> => { throw new LockError("SUBSCRIPTION_ENDED", "This hotel's subscription is on hold, so new keys cannot be made. Renew the subscription to make keys again."); };
    return { status: () => lockIn.status(), cancelCard: (a, b) => lockIn.cancelCard(a, b), writeLostCard: (r) => lockIn.writeLostCard(r), readCard: () => lockIn.readCard(), eraseCard: () => lockIn.eraseCard(), listCards: (o) => lockIn.listCards(o), issueCard: stop, replaceCard: stop };
  }, [lockIn, held]);
  const [pwOpen, setPwOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [mustChange, setMustChange] = useState(false);
  const [admin, setAdmin] = useState<boolean | undefined>(undefined);
  const [hasEmp, setHasEmp] = useState(false);
  const [page, setPage] = useState<Page>(() => { try { return homeOf((localStorage.getItem("ofortt.role") as StaffRole | null) || null); } catch { return "home"; } });
  const [approvalTick, setApprovalTick] = useState(0);
  const [pendingCount, setPendingCount] = useState(0);
  const [resArg, setResArg] = useState<string | undefined>();
  const [guestArg, setGuestArg] = useState<string | undefined>();
  // Opened from the search bar, on top of whatever page is showing. "refresh" redraws the page behind afterwards.
  const [sCheckIn, setSCheckIn] = useState<ReservationRow | null>(null);
  const [sKeys, setSKeys] = useState<BoardRoom | null>(null);
  const [sBill, setSBill] = useState<string | null>(null);
  const [sOut, setSOut] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState("");
  const net = useOfflineStatus(offline);
  const signOut = async () => {
    const n = offline?.status().pending ?? 0;
    if (n > 0 && !window.confirm(`${n} ${n === 1 ? "change" : "changes"} made without internet ${n === 1 ? "has" : "have"} not been sent yet. They stay saved on this PC and are sent after the next sign-in. Sign out anyway?`)) return;
    try {
      // This phone stops getting this person's notices. Best effort: signing out must never wait on it.
      const sub = await (await navigator.serviceWorker?.ready)?.pushManager.getSubscription();
      if (sub) { await api.pushDeviceRemove(sub.endpoint).catch(() => {}); await sub.unsubscribe().catch(() => {}); }
    } catch { /* no notifications on this device */ }
    await auth?.signOut();
    offline?.forgetThisPc();
    location.reload();
  };

  const loadHotel = useCallback(() => {
    api.getHotel().then(setHotel).catch((e) => setError((e as Error).message));
    api.myFeatures().then((f) => { setFeats(f); setFeatsFresh(true); try { localStorage.setItem("ofortt.features", JSON.stringify(f)); } catch { /* storage blocked */ } }).catch(() => { /* offline: keep the last known */ });
  }, [api]);
  useEffect(loadHotel, [loadHotel]);
  const [featsFresh, setFeatsFresh] = useState(false);
  const [feats, setFeats] = useState<HotelFeatures | null>(() => { try { return JSON.parse(localStorage.getItem("ofortt.features") || "null"); } catch { return null; } });
  const hls = isHls(feats?.features);
  const tabOk = (t: { page: Page }) => canSee(role, t.page) && (t.page !== "lockreport" || !!showLockReport || !!feats?.features.includes("phone_keys")) && (t.page !== "carddesk" || !guestCardsOff(feats?.features));
  const navRef = useGlide<HTMLElement>("button.on");
  const tabsRef = useGlide<HTMLDivElement>("button.on");
  // A lock-software-only hotel lands on its own pages, not on a locked HMS page.
  const hlsLanded = React.useRef(false);
  useEffect(() => { if (hls && !hlsLanded.current) { hlsLanded.current = true; setPage((p) => (hlsLocked(p) ? "keys" : p)); } }, [hls]);
  // A tapped notification opens the page it is about: the app was closed (?go=...) or already open (a message from the service worker).
  const goPending = React.useRef<string | null>((() => { try { return goPage(new URLSearchParams(location.search).get("go")); } catch { return null; } })());
  useEffect(() => {
    try { if (new URLSearchParams(location.search).has("go")) history.replaceState(null, "", location.pathname + location.hash); } catch { /* not important */ }
    const onMsg = (e: MessageEvent) => { const g = e.data?.type === "ofortt-go" ? goPage(String(e.data.go ?? "")) : null; if (g) setPage(g); };
    navigator.serviceWorker?.addEventListener("message", onMsg);
    return () => navigator.serviceWorker?.removeEventListener("message", onMsg);
  }, []);
  useEffect(() => { if (goPending.current && hotel && role !== undefined) { const g = goPending.current; goPending.current = null; setPage(g); } }, [hotel, role]);
  useEffect(() => {
    api.getMyRole().then((r) => { if (r !== roleAtStart.current) setPage(homeOf(r)); setRole(r); try { if (r) localStorage.setItem("ofortt.role", r); } catch { /* storage blocked */ } }).catch(() => { /* keep the last known job */ });
  }, [api]);
  useEffect(() => {
    api.getSubscription().then(setSub).catch(() => { /* offline: keep the last known state */ });
    // Only owners are forced to choose their own password. (A login with no hotel yet is a new owner about to set one up.)
    Promise.all([api.mustChangePassword(), api.getMyRole()]).then(([m, r]) => setMustChange(m && (r === null || r === "owner"))).catch(() => { /* offline: ask again next time */ });
    api.isPlatformAdmin().then(setAdmin).catch(() => setAdmin(false));
    const t = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    api.getHr(t, t).then((h) => setHasEmp(!!h.me.employee_id)).catch(() => setHasEmp(false));
  }, [api]);
  // The owner's menu shows how many requests are waiting.
  useEffect(() => {
    if (role !== "owner") { setPendingCount(0); return; }
    let dead = false;
    const check = () => api.listApprovals().then((r) => { if (!dead) setPendingCount(r.filter((x) => x.status === "pending").length); }).catch(() => { /* offline: keep the last count */ });
    check(); const t = setInterval(check, 60000);
    return () => { dead = true; clearInterval(t); };
  }, [api, role, approvalTick]);
  // A person whose job cannot see the current page lands on their first allowed page.
  useEffect(() => {
    if (role && !canSee(role, page)) { const first = NAV.flatMap((g) => g.items.flatMap((i) => [i.page, ...(TABS[i.page] ?? []).map((t) => t.page)])).find((p) => canSee(role, p)); if (first) setPage(first); }
  }, [role, page]);

  const goRes = (q?: string) => { setResArg(q); setPage("reservations"); };
  const searchAct: SearchActions = {
    checkIn: setSCheckIn, keys: setSKeys, bill: setSBill, checkOut: setSOut, booking: goRes,
    guest: (name) => { setGuestArg(name); setPage("guests"); }, desk: () => setPage("desk"),
    pages: NAV.flatMap((g) => g.items.flatMap((it) => [{ page: it.page, label: it.label }, ...(TABS[it.page] ?? []).map((t) => ({ page: t.page, label: t.label }))]))
      .filter((x, i, a) => a.findIndex((y) => y.page === x.page) === i && canSee(role, x.page as Page) && (!(x.page === "restaurant" || x.page === "banquet") || !!feats?.features.includes(x.page))),
    go: (pg) => setPage(pg as Page),
    goTo: (pg, heading, tab) => { setPage(pg as Page); jumpTo(heading, tab); },
  };
  const afterSearch = () => setRefresh((n) => n + 1);

  // Lock numbers: the owner always; a manager only when the owner has allowed it. Everyone else can only read them.
  const canSetLocks = role === null || role === "owner" || (role === "manager" && !!hotel?.managers_set_locks);

  if (mustChange)
    return <ToastProvider><ChangePassword api={api} required onClose={() => setMustChange(false)} onSignOut={auth ? signOut : undefined} /></ToastProvider>;
  if (error) return <div className="main"><div className="banner" role="alert">{error}</div></div>;
  if (hotel === undefined) return <div className="main"><div className="spin" /></div>;
  if (hotel === null && admin === undefined) return <div className="main"><div className="spin" /></div>;
  // The platform owner has no hotel of their own: they get the list of hotels instead of the setup wizard.
  if (hotel === null && admin)
    return (
      <ToastProvider>
        <main className="main" style={{ maxWidth: 980, margin: "0 auto" }}>
          <PlatformPage api={api} />
          {auth && <p><button className="btn sec sm" onClick={signOut}>Sign out</button></p>}
        </main>
      </ToastProvider>
    );
  if (hotel === null) return <ToastProvider><Wizard api={api} onDone={loadHotel} /></ToastProvider>;
  if (hotel.setup_done === false) {
    return (
      <ToastProvider>
        {role === null || role === "owner"
          ? <QuickSetup api={api} hotelName={hotel.name} ownerName="" onDone={loadHotel} onSignOut={auth ? signOut : undefined} />
          : <main className="main" style={{ maxWidth: 560, margin: "40px auto" }}><div className="card"><h2 style={{ marginTop: 0 }}>{hotel.name} is not set up yet</h2><p>The hotel owner needs to sign in once and finish the short setup. Then you can use the HMS.</p>{auth && <button className="btn sec" onClick={signOut}>Sign out</button>}</div></main>}
      </ToastProvider>
    );
  }

  return (
    <ToastProvider>
      <OfflineCtx.Provider value={net.state !== "online"}>
      <HotelCtx.Provider value={hotel}><FeaturesCtx.Provider value={feats}>
      <div className="app">
        {featsFresh && !hls && (role === null || role === "owner") && <HmsDetailsPrompt api={api} hotel={hotel} onChanged={loadHotel} />}
        <aside className="side">
          <div className="brand"><img src="logo-dark.svg" alt="OFORTT" /><small>HMS</small></div>
          <div className="hotelbox"><span>Hotel</span>{hotel.name}</div>
          <div className="sidescroll">
          <nav className="nav" ref={navRef}>
            {(admin ? [...NAV, PLATFORM_NAV] : NAV).map((g) => ({ ...g, items: g.items.filter((it) => canSee(role, it.page) && (!(it.page === "restaurant" || it.page === "banquet") || !!feats?.features.includes(it.page)) && (it.page !== "phonekeys" || (canSetLocks && !!feats?.features.includes("phone_keys"))) && (it.page !== "lookfeel" || !!showLookAndFeel) && (it.page !== "mywork" || hasEmp)) })).filter((g) => g.items.length > 0).map((g) => (
              <React.Fragment key={g.group}>
                <div className="grp">{g.group}</div>
                {g.items.map((it) => (
                  <button key={it.page} className={entryOf(page) === it.page ? "on" : ""} onClick={() => setPage((TABS[it.page] ?? []).find(tabOk)?.page ?? it.page)}>
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d={it.icon} /></svg>{it.label}{hls && hlsLocked(it.page) && <span className="hlslock" title="Part of the HMS" aria-label="Part of the HMS"> 🔒</span>}{it.page === "dayclose" && pendingCount > 0 && <span className="navbadge">{pendingCount}</span>}
                  </button>
                ))}
              </React.Fragment>
            ))}
          </nav>
          <div className="encbox" style={{ background: "none", padding: 0, marginTop: 18 }}>
            <button className="themebtn" onClick={flipTheme} aria-label="Switch between light and dark">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d={theme === "dark" ? "M12 3v2 M12 19v2 M3 12h2 M19 12h2 M5.6 5.6l1.4 1.4 M17 17l1.4 1.4 M5.6 18.4L7 17 M17 7l1.4-1.4 M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z" : "M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z"} /></svg>
              {theme === "dark" ? "Light theme" : "Dark theme"}
            </button>
            {auth && <button className="btn sec sm" onClick={() => setNotifOpen(true)}>Notifications</button>}
            {auth && <button className="btn sec sm" onClick={() => setPwOpen(true)}>Change password</button>}
            {auth && <button className="btn sec sm" onClick={signOut}>Sign out</button>}
            <a className="madeby" href={MAKER.site} target="_blank" rel="noreferrer">Built by {MAKER.name}</a>
          </div>
          </div>
        </aside>
        <main className="main" key={(net.lastSyncAt ?? "never") + ":" + refresh}>
          <SearchBar api={api} role={role} act={searchAct} />
          <OfflineBar control={offline} demo={demo} />
          <SubscriptionBanner sub={sub} role={role} />
          {(TABS[entryOf(page)] ?? []).filter(tabOk).length > 1 && (
            <div className="pagetabs" role="tablist" ref={tabsRef}>
              {TABS[entryOf(page)]!.filter(tabOk).map((t) => (
                <button key={t.page} role="tab" aria-selected={page === t.page} className={page === t.page ? "on" : ""} onClick={() => (t.page === "reservations" ? goRes() : setPage(t.page))}>
                  {t.label}{hls && hlsLocked(t.page) && <span aria-label="Part of the HMS"> 🔒</span>}{t.page === "approvals" && pendingCount > 0 && <span className="navbadge">{pendingCount}</span>}
                </button>
              ))}
            </div>
          )}
          {hls && hlsLocked(page) && <HmsLocked api={api} page={page} label={labelOf(page)} />}
          {!(hls && hlsLocked(page)) && <Suspense fallback={<div className="spin" style={{ margin: "40px auto" }} />}>
          {page === "home" && <HomePage api={api} lock={lock} staff={staff} role={role} go={{ reservations: goRes, maintenance: () => setPage("maintenance"), guestIds: () => setPage("guestids"), approvals: () => setPage("approvals"), rooms: () => setPage("desk") }} />}
          {page === "desk" && hls && <HlsRooms api={api} lock={lock} staff={staff} goStaffCards={() => setPage("staffcards")} />}
          {page === "desk" && !hls && <FrontDesk api={api} lock={lock} staff={staff} goReservations={goRes} canSetLocks={canSetLocks} />}
          {page === "billing" && <BillingPage api={api} />}
          {page === "invoices" && <InvoicesPage api={api} />}
          {page === "housekeeping" && <HousekeepingPage api={api} role={role} />}
          {page === "restaurant" && <RestaurantPage api={api} role={role} />}
          {page === "banquet" && <BanquetPage api={api} role={role} />}
          {page === "guide" && <GuidePage api={api} go={(p) => setPage(p as Page)} isOwner={role === null || role === "owner"} />}
          {page === "phonekeys" && <PhoneKeysPage api={api} isOwner={role === null || role === "owner"} />}
          {page === "rooms" && <><RoomsPage api={api} canSetLocks={canSetLocks} /><HotelDataCard api={api} /></>}
          {page === "reports" && <ReportsPage api={api} />}
          {page === "dayclose" && <DayClosePage api={api} />}
          {page === "guestids" && <GuestIdsPage api={api} />}
          {page === "formc" && <FormCPage api={api} />}
          {page === "bookreq" && <BookingRequestsPage api={api} />}
          {page === "staffcards" && <StaffCardsPage api={api} lock={lock} staff={staff} />}
          {page === "lockreport" && <LockReportPage api={api} />}
          {page === "carddesk" && <CardDeskPage api={api} lock={lock} goBilling={() => setPage("billing")} />}
          {page === "platform" && <PlatformPage api={api} />}
          {page === "lookfeel" && showLookAndFeel && <div><div className="top"><div><h1>Look and feel</h1><p className="mute">Switch each small animation on or off and watch the demo change straight away.</p></div></div><LookAndFeel api={api} /></div>}
          {page === "guests" && <GuestsPage key={guestArg ?? "all"} api={api} initial={guestArg} canBlock={role === null || role === "owner" || role === "manager"} />}
          {page === "help" && <HelpPage />}
          {page === "tape" && <TapeChartPage api={api} goReservations={goRes} />}
          {page === "today" && <TodayPage api={api} hotelName={hotel?.name ?? ""} go={(p) => (p === "reservations" ? goRes() : setPage(p))} />}
          {page === "approvals" && <ApprovalsPage api={api} role={role} onChanged={() => setApprovalTick((n) => n + 1)} />}
          {page === "cashhand" && <CashHandoverPage api={api} role={role} />}
          {page === "maintenance" && <MaintenancePage api={api} />}
          {page === "service" && <ServiceRequestsPage api={api} />}
          {page === "lockcare" && <LockCarePage api={api} />}
          {page === "svcguides" && <ServiceGuidesPage api={api} />}
          {page === "svcrooms" && <ServiceRoomsPage api={api} />}
          {page === "svcyearly" && <ServiceYearlyPage api={api} />}
          {page === "svcrefer" && <ServiceReferPage api={api} />}
          {page === "lostfound" && <LostFoundPage api={api} canClose={role !== "housekeeping"} />}
          {page === "sites" && <BookingSitesPage api={api} />}
          {(page === "revenue" || page === "revsuggest" || page === "revcal" || page === "revrules") && <RevenuePage api={api} view={page === "revenue" ? "dashboard" : page === "revsuggest" ? "suggest" : page === "revcal" ? "calendar" : "rules"} canEdit={role === "owner" || role === null} onChanged={loadHotel} />}
          {page === "revreport" && <RevenueReportPage api={api} />}
          {page === "people" && <PeoplePage api={api} />}
          {page === "hrroster" && <RosterPage api={api} />}
          {page === "hrattend" && <AttendancePage api={api} />}
          {page === "hrleave" && <LeavePage api={api} />}
          {page === "hrsettings" && <HrSettingsPage api={api} />}
          {page === "hrpay" && <PayrollPage api={api} hotelName={hotel?.name ?? ""} />}
          {page === "hrpayset" && <PayDetailsPage api={api} />}
          {page === "hrreview" && <ReviewsPage api={api} />}
          {page === "hrhire" && <HiringPage api={api} />}
          {page === "wifi" && <WifiPage api={api} hotelName={hotel?.name ?? ""} canAdmin={role === null || role === "owner" || role === "manager"} />}
          {page === "hrletters" && <LettersPage api={api} hotelName={hotel?.name ?? ""} />}
          {page === "mywork" && <MyWorkPage api={api} hotelName={hotel?.name ?? ""} />}
          {page === "tally" && <TallyPage api={api} canEdit={role === "owner" || role === null} onChanged={loadHotel} />}
          {page === "rates" && <RatesPage api={api} canEdit={role === "owner" || role === null} onChanged={loadHotel} />}
          {page === "hotelstaff" && <HotelStaffPage api={api} canEdit={role === "owner" || role === null} onHotelChanged={loadHotel} goHelp={() => setPage("help")} />}
          {page === "keys" && <KeysPage api={api} lock={lock} staff={staff} />}
          {page === "reservations" && <Reservations key={resArg ?? "all"} api={api} initial={resArg} lock={lock} staff={staff} />}
          </Suspense>}
        </main>
      </div>
      {pwOpen && <ChangePassword api={api} onClose={() => setPwOpen(false)} />}
      {notifOpen && <NotificationsModal api={api} role={role} onClose={() => setNotifOpen(false)} />}
      {sCheckIn && <CheckInSheet api={api} lock={lock} arrival={sCheckIn} staff={staff} onClose={() => { setSCheckIn(null); afterSearch(); }} onDone={() => { /* the page redraws when the sheet closes */ }} />}
      {sKeys && <KeysModal api={api} lock={lock} room={sKeys} staff={staff} onClose={() => { setSKeys(null); afterSearch(); }} />}
      {sOut && <CheckOutSheet api={api} stayId={sOut} onClose={() => { setSOut(null); afterSearch(); }} />}
      {sBill && <BillModal api={api} stayId={sBill} onClose={() => { setSBill(null); afterSearch(); }} />}
      </FeaturesCtx.Provider></HotelCtx.Provider>
      </OfflineCtx.Provider>
    </ToastProvider>
  );
}
