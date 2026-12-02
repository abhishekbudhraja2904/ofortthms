import React, { useCallback, useEffect, useState } from "react";
import type { AuthApi, DataApi } from "../data/api.ts";
import type { Hotel } from "../domain/types.ts";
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
import { OfflineCtx, ToastProvider } from "./kit.tsx";
import { OfflineBar, useOfflineStatus } from "./OfflineBar.tsx";
import type { OfflineControl } from "../data/offline.ts";
import { Wizard } from "./Wizard.tsx";
import { CardDeskPage } from "./CardDesk.tsx";

type Page = "desk" | "reservations" | "keys" | "billing" | "invoices" | "housekeeping" | "rooms" | "reports" | "dayclose" | "staffcards" | "guestids" | "carddesk";

const NAV: { group: string; items: { page: Page; label: string; icon: string }[] }[] = [
  { group: "Daily", items: [
    { page: "desk", label: "Front desk", icon: "M3 3h7v7H3z M14 3h7v7h-7z M14 14h7v7h-7z M3 14h7v7H3z" },
    { page: "reservations", label: "Reservations", icon: "M3 5h18v16H3z M3 10h18 M8 3v4 M16 3v4" },
    { page: "keys", label: "Check-in and keys", icon: "M21 2l-2 2m-7.6 7.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8z m0 0L15.5 7.5m0 0l3 3L22 7l-3-3" },
    { page: "carddesk", label: "Card desk", icon: "M2 5h20v14H2z M2 10h20 M6 15h4" },
    { page: "housekeeping", label: "Housekeeping", icon: "M22 11.1V12a10 10 0 1 1-5.9-9.1 M22 4L12 14l-3-3" },
  ] },
  { group: "Money", items: [
    { page: "billing", label: "Billing", icon: "M2 5h20v14H2z M2 10h20" },
    { page: "invoices", label: "Invoices", icon: "M14 2H6v20h12V8z M14 2v6h6 M9 13h6 M9 17h6" },
    { page: "dayclose", label: "Day close", icon: "M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z" },
    { page: "reports", label: "Reports", icon: "M4 20V10 M10 20V4 M16 20v-8 M22 20H2" },
  ] },
  { group: "Setup", items: [
    { page: "rooms", label: "Rooms and floors", icon: "M3 21h18 M5 21V7l7-4 7 4v14 M9 21v-6h6v6" },
    { page: "guestids", label: "Guest IDs", icon: "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z" },
    { page: "staffcards", label: "Staff cards", icon: "M2 5h20v14H2z M7 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4z M14 9h5 M14 13h5" },
  ] },
];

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
  const [page, setPage] = useState<Page>("desk");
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

  const goRes = (q?: string) => { setResArg(q); setPage("reservations"); };

  if (error) return <div className="main"><div className="banner" role="alert">{error}</div></div>;
  if (hotel === undefined) return <div className="main"><div className="spin" /></div>;
  if (hotel === null) return <ToastProvider><Wizard api={api} onDone={loadHotel} /></ToastProvider>;

  return (
    <ToastProvider>
      <OfflineCtx.Provider value={net.state !== "online"}>
      <div className="app">
        <aside className="side">
          <div className="brand"><img src="logo-dark.svg" alt="" /><div><b>OFORTT</b><small>HMS</small></div></div>
          <div className="hotelbox"><span>Hotel</span>{hotel.name}</div>
          <nav className="nav">
            {NAV.map((g) => (
              <React.Fragment key={g.group}>
                <div className="grp">{g.group}</div>
                {g.items.map((it) => (
                  <button key={it.page} className={page === it.page ? "on" : ""} onClick={() => (it.page === "reservations" ? goRes() : setPage(it.page))}>
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d={it.icon} /></svg>{it.label}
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
            {auth && <button className="btn sec sm" onClick={signOut}>Sign out</button>}
          </div>
        </aside>
        <main className="main" key={net.lastSyncAt ?? "never"}>
          <OfflineBar control={offline} demo={demo} />
          {page === "desk" && <FrontDesk api={api} lock={lock} staff={staff} goReservations={goRes} />}
          {page === "billing" && <BillingPage api={api} />}
          {page === "invoices" && <InvoicesPage api={api} />}
          {page === "housekeeping" && <HousekeepingPage api={api} />}
          {page === "rooms" && <RoomsPage api={api} />}
          {page === "reports" && <ReportsPage api={api} />}
          {page === "dayclose" && <DayClosePage api={api} />}
          {page === "guestids" && <GuestIdsPage api={api} />}
          {page === "staffcards" && <StaffCardsPage api={api} lock={lock} staff={staff} />}
          {page === "carddesk" && <CardDeskPage api={api} lock={lock} goBilling={() => setPage("billing")} />}
          {page === "keys" && <KeysPage api={api} lock={lock} staff={staff} />}
          {page === "reservations" && <Reservations key={resArg ?? "all"} api={api} initial={resArg} />}
        </main>
      </div>
      </OfflineCtx.Provider>
    </ToastProvider>
  );
}
