// Search bar at the top of every page. Finds guests, bookings and rooms in one place and offers the next step
// (check in, keys, bill) right in the result. It only tidies what each job sees; the database enforces the real rules.
import { findSections } from "../domain/searchIndex.ts";
import React, { useEffect, useMemo, useRef, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { BoardRoom, GuestSummary, ReservationRow, StaffRole } from "../domain/types.ts";
import { todayIn } from "../domain/availability.ts";
import { STATUS, fmtDay } from "./kit.tsx";
import { useFx } from "./fx.tsx";

export interface SearchActions {
  checkIn: (r: ReservationRow) => void;
  keys: (room: BoardRoom) => void;
  bill: (stayId: string) => void;
  checkOut: (stayId: string) => void;
  booking: (q: string) => void;
  guest: (name: string) => void;
  desk: () => void;
  pages: { page: string; label: string }[];
  go: (page: string) => void;
  /** Open a screen and scroll to (and flash) one heading on it, opening an inner tab first when needed. */
  goTo?: (page: string, heading: string, tab?: string) => void;
}

interface Hit { key: string; group: "Pages" | "Sections" | "Guests" | "Bookings" | "Rooms"; title: string; sub: string; acts: { label: string; run: () => void }[] }

const isTyping = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
};

export function SearchBar({ api, role, act }: { api: DataApi; role: StaffRole | null; act: SearchActions }) {
  const desk = role === null || role === "owner" || role === "manager" || role === "front_desk";
  const money = desk || role === "accountant";
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [guests, setGuests] = useState<GuestSummary[]>([]);
  const [bookings, setBookings] = useState<ReservationRow[]>([]);
  const [board, setBoard] = useState<BoardRoom[] | null>(null);
  const [pick, setPick] = useState(0);
  const [failed, setFailed] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const { on: fx } = useFx();
  const [focused, setFocused] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  // "/" anywhere jumps to the search bar (unless you are already typing in a box).
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === "/" && !isTyping(e.target) && !document.querySelector(".ov")) { e.preventDefault(); input.current?.focus(); setOpen(true); }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  // A click outside closes the results.
  useEffect(() => {
    const m = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", m);
    return () => document.removeEventListener("mousedown", m);
  }, []);

  const text = q.trim();
  // A short number (up to 3 digits) is a room number. Names need 2 letters; phone numbers 4 digits.
  const roomOnly = /^\d{1,3}$/.test(text);
  const tooShort = !roomOnly && text.length < 2;
  useEffect(() => {
    if (tooShort) { setGuests([]); setBookings([]); setBusy(false); return; }
    let dead = false;
    setBusy(true);
    const t = setTimeout(async () => {
      // Each source is asked on its own, so one that fails (no internet, not allowed for this job) does not hide the others.
      let bad = "";
      const [g, b, r] = await Promise.all([
        desk && !roomOnly ? api.listGuests(text, { limit: 5 }).catch((e) => { bad = String(e?.message ?? e); return [] as GuestSummary[]; }) : Promise.resolve([] as GuestSummary[]),
        money && !roomOnly ? api.listReservations({ q: text, statuses: ["booked", "checked_in"], limit: 30 }).catch((e) => { bad = String(e?.message ?? e); return [] as ReservationRow[]; }) : Promise.resolve([] as ReservationRow[]),
        api.listRoomBoard().catch(() => null),
      ]);
      if (dead) return;
      // Arriving now first, then guests in the house, then later bookings.
      const today = todayIn();
      const rank = (x: ReservationRow) => (x.status === "booked" && x.check_in <= today ? 0 : x.status === "checked_in" ? 1 : 2);
      setGuests(g.slice(0, 5)); setBookings([...b].sort((x, y) => rank(x) - rank(y) || x.check_in.localeCompare(y.check_in)).slice(0, 8)); if (r) setBoard(r); setFailed(bad); setBusy(false); setPick(0);
    }, 250);
    return () => { dead = true; clearTimeout(t); };
  }, [api, text, desk, money, roomOnly, tooShort]);

  const hits = useMemo<Hit[]>(() => {
    if (!text) return [];
    const today = todayIn();
    const close = (f: () => void) => () => { setOpen(false); setQ(""); f(); };
    const roomOf = (id: string | null) => (id && board ? board.find((x) => x.room_id === id) ?? null : null);
    const out: Hit[] = [];
    const seenGroup = new Set<string>();
    for (const b of bookings) {
      // A group's booked rooms show once; rooms already in the hotel still show one by one.
      if (b.group_id && b.status !== "checked_in") { if (seenGroup.has(b.group_id)) continue; seenGroup.add(b.group_id); }
      const room = roomOf(b.room_id);
      const acts: Hit["acts"] = [];
      let sub: string;
      if (b.status === "checked_in") {
        sub = `In room ${b.room_number ?? "?"} · leaves ${fmtDay(b.check_out)}`;
        if (money && room?.stay_id) acts.push({ label: "Open bill", run: close(() => act.bill(room.stay_id!)) });
        if (desk && room?.stay_id) acts.push({ label: "Keys", run: close(() => act.keys(room)) });
        if (desk && room?.stay_id) acts.push({ label: "Check out", run: close(() => act.checkOut(room.stay_id!)) });
      } else {
        sub = (b.check_in === today ? "Arriving today" : b.check_in < today ? `Was due ${fmtDay(b.check_in)}` : `Arrives ${fmtDay(b.check_in)}`) + ` · ${b.type_name} · ${b.nights} night${b.nights > 1 ? "s" : ""}`;
        if (desk && b.check_in <= today) acts.push({ label: "Check in", run: close(() => act.checkIn(b)) });
      }
      if (b.group_id) sub = `Group: ${b.group_name ?? ""} · ` + sub;
      if (desk && b.group_id) acts.push({ label: "Group", run: close(() => act.booking("group:" + b.group_id)) });
      else if (desk) acts.push({ label: "Open", run: close(() => act.booking(b.guest_name)) });
      out.push({ key: "b" + b.id, group: "Bookings", title: b.guest_name + (b.guest_phone ? ` · ${b.guest_phone}` : ""), sub, acts });
    }
    // A guest already shown with a booking above is not repeated.
    const booked = new Set(bookings.map((b) => b.guest_id));
    for (const g of guests) {
      if (booked.has(g.id)) continue;
      const visit = !g.last_visit ? null : g.last_visit > today ? `booked for ${fmtDay(g.last_visit)}` : `last visit ${fmtDay(g.last_visit)}`;
      const sub = [g.phone, g.stays ? `${g.stays} stay${g.stays > 1 ? "s" : ""}` : "new guest", visit, g.blocked ? "do not book" : null].filter(Boolean).join(" · ");
      out.push({ key: "g" + g.id, group: "Guests", title: g.name, sub, acts: [{ label: "Open", run: close(() => act.guest(g.name)) }] });
    }
    if (board && /^\d{1,4}$/.test(text)) {
      for (const r of board.filter((x) => x.number.toLowerCase().startsWith(text.toLowerCase())).slice(0, 6)) {
        const acts: Hit["acts"] = [];
        if (r.stay_id && money) acts.push({ label: "Open bill", run: close(() => act.bill(r.stay_id!)) });
        if (r.stay_id && desk) acts.push({ label: "Keys", run: close(() => act.keys(r)) });
        if (r.stay_id && desk) acts.push({ label: "Check out", run: close(() => act.checkOut(r.stay_id!)) });
        if (desk) acts.push({ label: "Front desk", run: close(() => act.desk()) });
        out.push({ key: "r" + r.room_id, group: "Rooms", title: `Room ${r.number}`, sub: `${STATUS[r.status].label}${r.guest_name ? " · " + r.guest_name : ""} · ${r.type_name}`, acts });
      }
    }
    // Screens of the app: "report" jumps to Reports.
    if (!roomOnly && text.length >= 2) {
      const lc = text.toLowerCase();
      for (const pg of act.pages.filter((x) => x.label.toLowerCase().includes(lc)).slice(0, 5))
        out.push({ key: "p" + pg.page, group: "Pages", title: pg.label, sub: "Open this screen", acts: [{ label: "Go", run: close(() => act.go(pg.page)) }] });
    }
    // Sections inside screens: "battery" opens Lock care and flashes the battery heading.
    if (!roomOnly && text.length >= 2 && act.goTo) {
      const allowed = new Set(act.pages.map((x) => x.page as string));
      const have = new Set(out.filter((h) => h.group === "Pages").map((h) => h.title));
      for (const sec of findSections(text, allowed)) {
        if (have.has(sec.heading) && sec.heading === sec.where.split(" › ").pop()) continue;
        out.push({ key: "s" + sec.page + sec.heading, group: "Sections", title: sec.heading, sub: sec.where, acts: [{ label: "Go", run: close(() => act.goTo!(sec.page, sec.heading, sec.tab)) }] });
      }
    }
    const order = roomOnly ? { Rooms: 0, Bookings: 1, Guests: 2, Pages: 3, Sections: 4 } : { Pages: 0, Sections: 1, Bookings: 2, Guests: 3, Rooms: 4 };
    return out.sort((a, b) => order[a.group] - order[b.group]);
  }, [text, bookings, guests, board, act, desk, money, roomOnly]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { setOpen(false); input.current?.blur(); return; }
    if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setPick((p) => Math.min(p + 1, Math.max(hits.length - 1, 0))); }
    if (e.key === "ArrowUp") { e.preventDefault(); setPick((p) => Math.max(p - 1, 0)); }
    if (e.key === "Enter" && hits[pick]?.acts[0]) { e.preventDefault(); hits[pick].acts[0].run(); }
  };

  const hint = desk ? "Search guest, phone, room or booking" : money ? "Search guest or room" : "Search room number";
  const showList = open && text.length > 0;
  return (
    <div className={"srch" + (fx.search_expand && !focused && !q && !open ? " srch-c" : "")} ref={box} onFocus={() => setFocused(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false); }}>
      <div className="srchbox">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z M21 21l-5-5" /></svg>
        <input ref={input} value={q} placeholder={hint} aria-label="Search" role="combobox" aria-expanded={showList} aria-controls="srch-list" autoComplete="off"
          onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onKeyDown={onKey} />
        {q ? <button className="srchx" aria-label="Clear search" onClick={() => { setQ(""); input.current?.focus(); }}>×</button> : <kbd>/</kbd>}
      </div>
      {showList && (
        <div className="srchlist" id="srch-list" role="listbox">
          {hits.length === 0 && <p className="sm mute" style={{ padding: "12px 14px" }}>{busy ? "Searching…" : tooShort ? "Keep typing…" : failed ? "Search could not run: " + failed : "Nothing found."}</p>}
          {hits.map((h, i) => (
            <React.Fragment key={h.key}>
              {(i === 0 || hits[i - 1].group !== h.group) && <div className="srchgrp">{h.group}</div>}
              <div className={"srchrow" + (i === pick ? " on" : "")} role="option" aria-selected={i === pick} onMouseEnter={() => setPick(i)}>
                <div style={{ minWidth: 0 }}><b>{h.title}</b><div className="sm mute">{h.sub}</div></div>
                <div className="srchacts">
                  {h.acts.map((a, j) => <button key={a.label} className={"btn sm" + (j === 0 ? "" : " sec")} onClick={a.run}>{a.label}</button>)}
                </div>
              </div>
            </React.Fragment>
          ))}
        </div>
      )}
    </div>
  );
}
