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

type Page = "desk" | "reservations" | "keys" | "billing" | "invoices" | "housekeeping" | "rooms" | "reports" | "dayclose" | "staffcards" | "guestids";

export function App({ api, auth, lock, offline, demo }: { api: DataApi; auth?: AuthApi; lock?: LockProvider; offline?: OfflineControl; demo?: { down: boolean; toggle: () => void } }) {
  const [staff, setStaff] = useState("Front desk");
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
          <div className="logo">OFORTT<small>HMS</small></div>
          <div className="sm" style={{ color: "#9DB2D8", marginTop: 6 }}>{hotel.name}</div>
          <nav className="nav">
            <button className={page === "desk" ? "on" : ""} onClick={() => setPage("desk")}>Front desk</button>
            <button className={page === "reservations" ? "on" : ""} onClick={() => goRes()}>Reservations</button>
            <button className={page === "keys" ? "on" : ""} onClick={() => setPage("keys")}>Check-in and keys</button>
            <button className={page === "billing" ? "on" : ""} onClick={() => setPage("billing")}>Billing</button>
            <button className={page === "invoices" ? "on" : ""} onClick={() => setPage("invoices")}>Invoices</button>
            <button className={page === "housekeeping" ? "on" : ""} onClick={() => setPage("housekeeping")}>Housekeeping</button>
            <button className={page === "rooms" ? "on" : ""} onClick={() => setPage("rooms")}>Rooms and floors</button>
            <button className={page === "reports" ? "on" : ""} onClick={() => setPage("reports")}>Reports</button>
            <button className={page === "dayclose" ? "on" : ""} onClick={() => setPage("dayclose")}>Day close</button>
            <button className={page === "guestids" ? "on" : ""} onClick={() => setPage("guestids")}>Guest IDs</button>
            <button className={page === "staffcards" ? "on" : ""} onClick={() => setPage("staffcards")}>Staff cards</button>
          </nav>
          {auth && <div className="encbox"><button className="btn sec sm" onClick={signOut}>Sign out</button></div>}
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
          {page === "staffcards" && <StaffCardsPage api={api} />}
          {page === "keys" && <KeysPage api={api} lock={lock} staff={staff} />}
          {page === "reservations" && <Reservations key={resArg ?? "all"} api={api} initial={resArg} />}
        </main>
      </div>
      </OfflineCtx.Provider>
    </ToastProvider>
  );
}
