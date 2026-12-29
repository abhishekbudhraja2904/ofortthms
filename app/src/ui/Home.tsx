// Reception home: what needs doing now, what to keep an eye on, and a room count.
// Do now: overdue (past check-out time plus the hotel's grace, and bookings that never arrived), arriving today,
// leaving today. Keep an eye on: maintenance, IDs to collect, out of order, approvals.
import { GuestBadges, PrepList } from "./GuestProfile.tsx";
import type { GuestMark } from "../domain/guestProfile.ts";
import React, { useCallback, useContext, useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { BoardRoom, ReservationRow, StaffRole } from "../domain/types.ts";
import { addDays, inr, todayIn } from "../domain/availability.ts";
import type { LockProvider } from "../../../lock/types.ts";
import { HotelCtx, fmtDay } from "./kit.tsx";
import { CheckInSheet } from "./CheckIn.tsx";
import { CheckOutSheet } from "./CheckOut.tsx";
import { Loading } from "./fx.tsx";

export interface HomeGo { reservations: (q?: string) => void; maintenance: () => void; guestIds: () => void; approvals: () => void; rooms: () => void }

interface Data {
  board: BoardRoom[]; arrivals: ReservationRow[]; missed: ReservationRow[];
  balance: Record<string, number>; urgent: number; openTickets: number; idsMissing: number; approvals: number | null;
}

const time = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });

export function HomePage({ api, lock, staff, role, go }: { api: DataApi; lock?: LockProvider; staff: string; role: StaffRole | null; go: HomeGo }) {
  const hotel = useContext(HotelCtx);
  const grace = hotel?.overdue_grace_min ?? 30;
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState("");
  const [checkIn, setCheckIn] = useState<ReservationRow | "walkin" | null>(null);
  const [bill, setBill] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const boss = role === null || role === "owner" || role === "manager";

  const [marks, setMarks] = useState<Record<string, GuestMark>>({});
  const load = useCallback(async () => {
    try {
      const today = todayIn();
      const [board, arrivals, missed] = await Promise.all([
        api.listRoomBoard(),
        api.listReservations({ arrivingOn: today }),
        api.listReservations({ arrivingFrom: addDays(today, -7), arrivingTo: addDays(today, -1) }),
      ]);
      // The rest is extra: if one part cannot load (no internet, not allowed), the lists above still show.
      const leaving = board.filter((r) => r.status === "in_house" && r.stay_id && r.expected_out_at && r.expected_out_at.slice(0, 10) <= today);
      const [bills, tickets, ids, appr] = await Promise.all([
        Promise.all(leaving.map((r) => api.getFolio(r.stay_id!).then((f) => [r.stay_id!, f.balance] as const).catch(() => null))),
        api.listTickets().catch(() => []),
        api.listGuestIdStatus().catch(() => []),
        boss ? api.listApprovals().catch(() => null) : Promise.resolve(null),
      ]);
      api.guestMarks(arrivals.map((a) => a.guest_id)).then(setMarks).catch(() => {});
      const open = tickets.filter((t) => t.status !== "done");
      setD({
        board, arrivals, missed,
        balance: Object.fromEntries(bills.filter((x): x is readonly [string, number] => !!x)),
        urgent: open.filter((t) => t.priority === "urgent").length, openTickets: open.length,
        idsMissing: ids.filter((x) => !x.has_id).length,
        approvals: appr ? appr.filter((a) => a.status === "pending").length : null,
      });
      setErr(""); setNow(Date.now());
    } catch (e) { setErr((e as Error).message); }
  }, [api, boss]);
  useEffect(() => { load(); const t = setInterval(load, 120000); return () => clearInterval(t); }, [load]);

  if (err) return <div className="banner" role="alert">{err} <button className="btn sm sec" onClick={load}>Try again</button></div>;
  if (!d) return <Loading />;

  const today = todayIn();
  const inHouse = d.board.filter((r) => r.status === "in_house" && r.stay_id && r.expected_out_at);
  const overdue = inHouse.filter((r) => Date.parse(r.expected_out_at!) + grace * 60000 < now);
  const leaving = inHouse.filter((r) => r.expected_out_at!.slice(0, 10) <= today && !overdue.includes(r));
  const roomState = (id: string | null) => (id ? d.board.find((r) => r.room_id === id)?.status : undefined);
  const count = (s: BoardRoom["status"]) => d.board.filter((r) => r.status === s).length;
  const hour = new Date().getHours();
  const hello = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const bal = (r: BoardRoom) => { const b = d.balance[r.stay_id!]; return b === undefined ? "" : b > 0 ? `Balance ${inr(b)}` : "Bill paid"; };
  const nothingNow = overdue.length + d.missed.length + d.arrivals.length + leaving.length === 0;

  const Row = ({ title, sub, warn, act }: { title: string; sub: React.ReactNode; warn?: boolean; act: React.ReactNode }) => (
    <div className="hrow"><div style={{ minWidth: 0 }}><b>{title}</b><div className={"sm " + (warn ? "hwarn" : "mute")}>{sub}</div></div>{act}</div>
  );
  const Eye = ({ label, n, tone, onClick }: { label: string; n: number; tone: "bad" | "warn" | "plain"; onClick: () => void }) => (
    <button className="heye" onClick={onClick}><span>{label}</span><span className={"hcount " + (n > 0 ? tone : "plain")}>{n}</span></button>
  );

  return (
    <>
      <div className="top"><div><h1>{hello}</h1><p className="mute">{new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}</p></div>
        <div style={{ display: "flex", gap: 10 }}><button className="btn sec" onClick={() => go.reservations("new")}>+ New booking</button><button className="btn sec" onClick={() => go.reservations("newgroup")}>+ Group booking</button><button className="btn" onClick={() => setCheckIn("walkin")}>+ Walk-in</button></div></div>
      <PrepList api={api} team="front_desk" />
      <div className="hgrid">
        <div className="card">
          <h2>Do now</h2>
          {nothingNow && <p className="mute" style={{ marginTop: 10 }}>Nothing waiting. Arrivals, departures and overdue stays show here.</p>}
          {(overdue.length > 0 || d.missed.length > 0) && <div className="hgrp">Overdue · {overdue.length + d.missed.length}</div>}
          {overdue.map((r) => (
            <Row key={r.room_id} title={`Room ${r.number} · ${r.guest_name ?? ""}`} warn sub={<>Check-out was {r.expected_out_at!.slice(0, 10) < today ? fmtDay(r.expected_out_at!.slice(0, 10)) + ", " : ""}{time(r.expected_out_at!)}{bal(r) ? " · " + bal(r) : ""}</>}
              act={<button className="btn sm" onClick={() => setBill(r.stay_id!)}>Check out</button>} />
          ))}
          {d.missed.map((a) => (
            <Row key={a.id} title={a.guest_name} warn sub={`Was due ${fmtDay(a.check_in)} · no-show?`} act={<button className="btn sm sec" onClick={() => go.reservations(a.guest_name)}>Open</button>} />
          ))}
          {d.arrivals.length > 0 && <div className="hgrp">Arriving today · {d.arrivals.length}</div>}
          {d.arrivals.map((a) => {
            const st = roomState(a.room_id);
            const dirty = st === "cleaning" || st === "out_of_order" || st === "in_house";
            return <Row key={a.id} title={`${a.guest_name} · ${a.type_name} · ${a.nights} night${a.nights > 1 ? "s" : ""}`}
              sub={<>{a.room_number ? "Room " + a.room_number : "No room yet"}<GuestBadges mark={marks[a.guest_id]} />{dirty && <span className="hwarn"> · {st === "in_house" ? "guest still in" : st === "out_of_order" ? "out of order" : "not clean yet"}</span>}</>}
              act={<button className="btn sm" onClick={() => setCheckIn(a)}>Check in</button>} />;
          })}
          {leaving.length > 0 && <div className="hgrp">Leaving today · {leaving.length}</div>}
          {leaving.map((r) => (
            <Row key={r.room_id} title={`Room ${r.number} · ${r.guest_name ?? ""}`} sub={<>By {time(r.expected_out_at!)}{bal(r) ? " · " + bal(r) : ""}</>}
              act={<button className="btn sm sec" onClick={() => setBill(r.stay_id!)}>Check out</button>} />
          ))}
        </div>
        <div className="hside">
          <div className="card">
            <h2>Keep an eye on</h2>
            <Eye label={d.urgent > 0 ? `Maintenance (${d.urgent} urgent)` : "Maintenance open"} n={d.openTickets} tone={d.urgent > 0 ? "bad" : "warn"} onClick={go.maintenance} />
            <Eye label="IDs to collect" n={d.idsMissing} tone="warn" onClick={go.guestIds} />
            <Eye label="Out of order" n={count("out_of_order")} tone="plain" onClick={go.rooms} />
            {d.approvals !== null && <Eye label="Approvals waiting" n={d.approvals} tone="warn" onClick={go.approvals} />}
          </div>
          <button className="card hrooms" onClick={go.rooms}>
            <h2>Rooms</h2>
            <div className="hnums">
              <span><b>{count("ready") + count("arriving")}</b> ready</span><span><b>{count("in_house")}</b> in house</span>
              <span><b>{count("cleaning")}</b> cleaning</span><span><b>{count("out_of_order")}</b> out of order</span>
            </div>
          </button>
        </div>
      </div>
      {checkIn && <CheckInSheet api={api} lock={lock} arrival={checkIn === "walkin" ? null : checkIn} staff={staff} onClose={() => { setCheckIn(null); load(); }} onDone={load} />}
      {bill && <CheckOutSheet api={api} stayId={bill} onClose={() => { setBill(null); load(); }} onDone={load} />}
    </>
  );
}
