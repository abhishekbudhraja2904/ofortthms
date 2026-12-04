import React, { useCallback, useEffect, useState } from "react";
import type { AuthApi, DataApi } from "../data/api.ts";
import type { Hotel, StaffRole, SubscriptionInfo } from "../domain/types.ts";
import type { LockProvider } from "../../../lock/types.ts";
import { FrontDesk } from "./FrontDesk.tsx";
import { BillingPage, InvoicesPage } from "./Billing.tsx";
import { HousekeepingPage } from "./Housekeeping.tsx";
import { ReportsPage } from "./Reports.tsx";
import { DayClosePage } from "./DayClose.tsx";
import { StaffCardsPage } from "./StaffCards.tsx";
import { GuestIdsPage } from "./GuestIds.tsx";
import { RoomsPage } from "./RoomsPage.tsx";
import { KeysPage } from "./Keys.tsx";
import { Reservations } from "./Reservations.tsx";
import { HotelCtx, Modal, OfflineCtx, PasswordInput, ToastProvider, useAction, useToast } from "./kit.tsx";
import { HotelStaffPage } from "./HotelStaff.tsx";
import { GuestsPage } from "./Guests.tsx";
import { PlatformPage } from "./Platform.tsx";
import { OfflineBar, useOfflineStatus } from "./OfflineBar.tsx";
import type { OfflineControl } from "../data/offline.ts";
import { Wizard } from "./Wizard.tsx";
import { CardDeskPage } from "./CardDesk.tsx";
import { HelpPage } from "./Help.tsx";
import { TapeChartPage } from "./TapeChart.tsx";
import { TodayPage, ApprovalsPage, CashHandoverPage } from "./Owner.tsx";
import { MAKER } from "../branding.ts";

type Page = "desk" | "reservations" | "keys" | "billing" | "invoices" | "housekeeping" | "rooms" | "reports" | "dayclose" | "staffcards" | "guestids" | "carddesk" | "guests" | "hotelstaff" | "help" | "today" | "tape" | "approvals" | "cashhand" | "platform";

const NAV: { group: string; items: { page: Page; label: string; icon: string }[] }[] = [
  { group: "Daily", items: [
    { page: "today", label: "Today", icon: "M12 3v3 M12 18v3 M3 12h3 M18 12h3 M5.6 5.6l2.1 2.1 M16.3 16.3l2.1 2.1 M5.6 18.4l2.1-2.1 M16.3 7.7l2.1-2.1 M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z" },
    { page: "tape", label: "Tape chart", icon: "M3 6h18 M3 12h18 M3 18h18 M7 4v4 M15 10v4 M10 16v4" },
    { page: "desk", label: "Front desk", icon: "M3 3h7v7H3z M14 3h7v7h-7z M14 14h7v7h-7z M3 14h7v7H3z" },
    { page: "reservations", label: "Reservations", icon: "M3 5h18v16H3z M3 10h18 M8 3v4 M16 3v4" },
    { page: "keys", label: "Check-in and keys", icon: "M21 2l-2 2m-7.6 7.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8z m0 0L15.5 7.5m0 0l3 3L22 7l-3-3" },
    { page: "guests", label: "Guests", icon: "M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M23 21v-2a4 4 0 0 0-3-3.9 M16 3.1a4 4 0 0 1 0 7.8" },
    { page: "carddesk", label: "Card desk", icon: "M2 5h20v14H2z M2 10h20 M6 15h4" },
    { page: "housekeeping", label: "Housekeeping", icon: "M22 11.1V12a10 10 0 1 1-5.9-9.1 M22 4L12 14l-3-3" },
  ] },
  { group: "Money", items: [
    { page: "billing", label: "Billing", icon: "M2 5h20v14H2z M2 10h20" },
    { page: "invoices", label: "Invoices", icon: "M14 2H6v20h12V8z M14 2v6h6 M9 13h6 M9 17h6" },
    { page: "cashhand", label: "Cash handover", icon: "M12 1v22 M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" },
    { page: "approvals", label: "Approvals", icon: "M9 12l2 2 4-4 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z" },
    { page: "dayclose", label: "Day close", icon: "M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z" },
    { page: "reports", label: "Reports", icon: "M4 20V10 M10 20V4 M16 20v-8 M22 20H2" },
  ] },
  { group: "Setup", items: [
    { page: "rooms", label: "Rooms and floors", icon: "M3 21h18 M5 21V7l7-4 7 4v14 M9 21v-6h6v6" },
    { page: "guestids", label: "Guest IDs", icon: "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z" },
    { page: "staffcards", label: "Staff cards", icon: "M2 5h20v14H2z M7 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4z M14 9h5 M14 13h5" },
    { page: "help", label: "Help and support", icon: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3 M12 17h.01" },
    { page: "hotelstaff", label: "Hotel and staff", icon: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h0a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5h0a1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v0a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" },
  ] },
];
const PLATFORM_NAV = { group: "Platform", items: [{ page: "platform" as Page, label: "All hotels", icon: "M3 21h18 M5 21V7l7-4 7 4v14 M9 9h2 M13 9h2 M9 13h2 M13 13h2" }] };

/** Which menu pages each job sees. This only tidies the menu; the database enforces the real rules. */
const ROLE_PAGES: Record<StaffRole, Page[] | "all"> = {
  owner: "all",
  manager: ["desk", "tape", "reservations", "keys", "carddesk", "guests", "housekeeping", "billing", "invoices", "dayclose", "reports", "rooms", "guestids", "staffcards", "hotelstaff"],
  front_desk: ["desk", "tape", "reservations", "keys", "carddesk", "guests", "housekeeping", "billing", "invoices", "dayclose", "guestids"],
  housekeeping: ["housekeeping"],
  accountant: ["billing", "invoices", "dayclose", "reports"],
};
const canSee = (role: StaffRole | null, page: Page) => { if (page === "platform" || page === "help") return true; if (page === "today") return !role || role === "owner"; if (page === "cashhand") return !role || role !== "housekeeping"; if (page === "approvals") return !role || role !== "housekeeping"; if (!role) return true; const p = ROLE_PAGES[role]; return p === "all" || p.includes(page); };

/** Tells a hotel about its subscription. Owner, manager and accountant see the reminder; everyone sees that it is on hold. */
function SubscriptionBanner({ sub, role }: { sub: SubscriptionInfo | null; role: StaffRole | null }) {
  if (!sub || sub.state === "ok") return null;
  const boss = role === null || role === "owner" || role === "manager" || role === "accountant";
  const note = sub.message ? <> {sub.message}</> : null;
  if (sub.state === "read_only")
    return <div className="banner bad" role="alert">This hotel's subscription is on hold. You can look at everything, but new bookings, check-ins, keys and bills are switched off until the payment is received.{note}</div>;
  if (!boss) return null;
  const left = sub.days_left ?? 0;
  const when = sub.state === "due_soon"
    ? (left === 0 ? "The subscription is due today." : `The subscription is due in ${left} ${left === 1 ? "day" : "days"}.`)
    : `The subscription is ${-left} ${-left === 1 ? "day" : "days"} overdue. If it is not paid, the system will be put on hold ${Math.max(0, sub.grace_days + left)} ${Math.max(0, sub.grace_days + left) === 1 ? "day" : "days"} from now.`;
  return <div className="banner" role="status">{when}{note}</div>;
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

export function App({ api, auth, lock, offline, demo }: { api: DataApi; auth?: AuthApi; lock?: LockProvider; offline?: OfflineControl; demo?: { down: boolean; toggle: () => void } }) {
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
  const [pwOpen, setPwOpen] = useState(false);
  const [mustChange, setMustChange] = useState(false);
  const [admin, setAdmin] = useState<boolean | undefined>(undefined);
  const [page, setPage] = useState<Page>(() => { try { return localStorage.getItem("ofortt.role") === "owner" ? "today" : "desk"; } catch { return "desk"; } });
  const [approvalTick, setApprovalTick] = useState(0);
  const [pendingCount, setPendingCount] = useState(0);
  const [resArg, setResArg] = useState<string | undefined>();
  const [error, setError] = useState("");
  const net = useOfflineStatus(offline);
  const signOut = async () => {
    const n = offline?.status().pending ?? 0;
    if (n > 0 && !window.confirm(`${n} ${n === 1 ? "change" : "changes"} made without internet ${n === 1 ? "has" : "have"} not been sent yet. They stay saved on this PC and are sent after the next sign-in. Sign out anyway?`)) return;
    await auth?.signOut();
    offline?.forgetThisPc();
    location.reload();
  };

  const loadHotel = useCallback(() => {
    api.getHotel().then(setHotel).catch((e) => setError((e as Error).message));
  }, [api]);
  useEffect(loadHotel, [loadHotel]);
  useEffect(() => {
    api.getMyRole().then((r) => { setRole(r); try { if (r) localStorage.setItem("ofortt.role", r); } catch { /* storage blocked */ } }).catch(() => { /* keep the last known job */ });
  }, [api]);
  useEffect(() => {
    api.getSubscription().then(setSub).catch(() => { /* offline: keep the last known state */ });
    // Only owners are forced to choose their own password. (A login with no hotel yet is a new owner about to set one up.)
    Promise.all([api.mustChangePassword(), api.getMyRole()]).then(([m, r]) => setMustChange(m && (r === null || r === "owner"))).catch(() => { /* offline: ask again next time */ });
    api.isPlatformAdmin().then(setAdmin).catch(() => setAdmin(false));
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
    if (role && !canSee(role, page)) { const first = NAV.flatMap((g) => g.items).find((i) => canSee(role, i.page)); if (first) setPage(first.page); }
  }, [role, page]);

  const goRes = (q?: string) => { setResArg(q); setPage("reservations"); };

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

  return (
    <ToastProvider>
      <OfflineCtx.Provider value={net.state !== "online"}>
      <HotelCtx.Provider value={hotel}>
      <div className="app">
        <aside className="side">
          <div className="brand"><img src="logo-dark.svg" alt="OFORTT" /><small>HMS</small></div>
          <div className="hotelbox"><span>Hotel</span>{hotel.name}</div>
          <nav className="nav">
            {(admin ? [...NAV, PLATFORM_NAV] : NAV).map((g) => ({ ...g, items: g.items.filter((it) => canSee(role, it.page)) })).filter((g) => g.items.length > 0).map((g) => (
              <React.Fragment key={g.group}>
                <div className="grp">{g.group}</div>
                {g.items.map((it) => (
                  <button key={it.page} className={page === it.page ? "on" : ""} onClick={() => (it.page === "reservations" ? goRes() : setPage(it.page))}>
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d={it.icon} /></svg>{it.label}{it.page === "approvals" && pendingCount > 0 && <span className="navbadge">{pendingCount}</span>}
                  </button>
                ))}
              </React.Fragment>
            ))}
          </nav>
          <div className="encbox" style={{ background: "none", padding: 0, marginTop: 10 }}>
            <button className="themebtn" onClick={flipTheme} aria-label="Switch between light and dark">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d={theme === "dark" ? "M12 3v2 M12 19v2 M3 12h2 M19 12h2 M5.6 5.6l1.4 1.4 M17 17l1.4 1.4 M5.6 18.4L7 17 M17 7l1.4-1.4 M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z" : "M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z"} /></svg>
              {theme === "dark" ? "Light theme" : "Dark theme"}
            </button>
            {auth && <button className="btn sec sm" onClick={() => setPwOpen(true)}>Change password</button>}
            {auth && <button className="btn sec sm" onClick={signOut}>Sign out</button>}
            <a className="madeby" href={MAKER.site} target="_blank" rel="noreferrer">Built by {MAKER.name}</a>
          </div>
        </aside>
        <main className="main" key={net.lastSyncAt ?? "never"}>
          <OfflineBar control={offline} demo={demo} />
          <SubscriptionBanner sub={sub} role={role} />
          {page === "desk" && <FrontDesk api={api} lock={lock} staff={staff} goReservations={goRes} canSetLocks={canSetLocks} />}
          {page === "billing" && <BillingPage api={api} />}
          {page === "invoices" && <InvoicesPage api={api} />}
          {page === "housekeeping" && <HousekeepingPage api={api} />}
          {page === "rooms" && <RoomsPage api={api} canSetLocks={canSetLocks} />}
          {page === "reports" && <ReportsPage api={api} />}
          {page === "dayclose" && <DayClosePage api={api} />}
          {page === "guestids" && <GuestIdsPage api={api} />}
          {page === "staffcards" && <StaffCardsPage api={api} lock={lock} staff={staff} />}
          {page === "carddesk" && <CardDeskPage api={api} lock={lock} goBilling={() => setPage("billing")} />}
          {page === "platform" && <PlatformPage api={api} />}
          {page === "guests" && <GuestsPage api={api} />}
          {page === "help" && <HelpPage />}
          {page === "tape" && <TapeChartPage api={api} goReservations={goRes} />}
          {page === "today" && <TodayPage api={api} hotelName={hotel?.name ?? ""} goApprovals={() => setPage("approvals")} />}
          {page === "approvals" && <ApprovalsPage api={api} role={role} onChanged={() => setApprovalTick((n) => n + 1)} />}
          {page === "cashhand" && <CashHandoverPage api={api} role={role} />}
          {page === "hotelstaff" && <HotelStaffPage api={api} canEdit={role === "owner" || role === null} onHotelChanged={loadHotel} />}
          {page === "keys" && <KeysPage api={api} lock={lock} staff={staff} />}
          {page === "reservations" && <Reservations key={resArg ?? "all"} api={api} initial={resArg} />}
        </main>
      </div>
      {pwOpen && <ChangePassword api={api} onClose={() => setPwOpen(false)} />}
      </HotelCtx.Provider>
      </OfflineCtx.Provider>
    </ToastProvider>
  );
}
