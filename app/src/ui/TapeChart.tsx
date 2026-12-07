// Tape chart: every room against the days, with the bookings drawn as bars.
import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { BoardRoom, Day, ReservationRow } from "../domain/types.ts";
import { addDays, todayIn } from "../domain/availability.ts";
import { buildTape, dayList } from "../domain/tape.ts";
import { sourceLabel } from "../domain/sources.ts";
import { NewBooking, type BookingPrefill } from "./Reservations.tsx";

const SHOWN = 14;
const wd = (d: Day) => new Date(d + "T00:00:00Z").toLocaleDateString("en-IN", { weekday: "short", timeZone: "UTC" });
const dm = (d: Day) => new Date(d + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const isWeekend = (d: Day) => { const w = new Date(d + "T00:00:00Z").getUTCDay(); return w === 0 || w === 6; };

export function TapeChartPage({ api, goReservations }: { api: DataApi; goReservations: (q?: string) => void }) {
  const [from, setFrom] = useState<Day>(() => addDays(todayIn(), -1));
  const [rooms, setRooms] = useState<BoardRoom[] | null>(null);
  const [res, setRes] = useState<ReservationRow[]>([]);
  const [err, setErr] = useState("");
  const [booking, setBooking] = useState<BookingPrefill | null>(null);
  const days = useMemo(() => dayList(from, SHOWN), [from]);
  const last = days[days.length - 1];

  const load = useCallback(async () => {
    try {
      setErr("");
      const [board, rows] = await Promise.all([api.listRoomBoard(), api.listReservations({ statuses: ["booked", "checked_in"], arrivingTo: last })]);
      setRooms(board); setRes(rows.filter((r) => r.check_out > from));
    } catch (e) { setErr((e as Error).message || "Could not load the chart."); }
  }, [api, from, last]);
  useEffect(() => { void load(); }, [load]);

  const tape = useMemo(() => (rooms ? buildTape(days, rooms, res) : null), [days, rooms, res]);
  const today = todayIn();
  const pct = (x: number) => `${(x / SHOWN) * 100}%`;
  const LANE = 30;

  return (
    <>
      <div className="top"><div><h1>Tape chart</h1><p className="mute">Every room against the days. Click an empty space to make a booking, or a bar to open it.</p></div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <button className="btn sec sm" onClick={() => goReservations("newgroup")}>+ Group booking</button>
          <button className="btn sec sm" onClick={() => setFrom(addDays(from, -7))} aria-label="Back a week">‹ Week</button>
          <button className="btn sec sm" onClick={() => setFrom(addDays(todayIn(), -1))}>Today</button>
          <button className="btn sec sm" onClick={() => setFrom(addDays(from, 7))} aria-label="Forward a week">Week ›</button>
        </div>
      </div>
      {err && <p className="err">{err}</p>}
      {!tape ? (!err && <div className="spin" />) : (
        <div className="card tape" style={{ padding: 0, overflowX: "auto" }}>
          <div className="tp-grid">
            <div className="tp-row tp-head">
              <div className="tp-name" />
              <div className="tp-cells">{days.map((d) => (
                <div key={d} className={"tp-day" + (d === today ? " today" : "") + (isWeekend(d) ? " wkend" : "")}><span>{wd(d)}</span><b>{dm(d)}</b></div>))}</div>
            </div>
            <div className="tp-row tp-free">
              <div className="tp-name"><span className="sm mute">Rooms free</span></div>
              <div className="tp-cells">{tape.freePerDay.map((n, i) => <div key={i} className={"tp-day sm" + (n === 0 ? " none" : "")}>{n}</div>)}</div>
            </div>
            {tape.rows.map((row, i) => {
              const newType = i === 0 || tape.rows[i - 1].typeId !== row.typeId;
              const h = Math.max(row.lanes.length, 1) * LANE + 6;
              return (
                <React.Fragment key={row.key}>
                  {newType && <div className="tp-type">{row.typeName}</div>}
                  <div className="tp-row" style={{ height: h }}>
                    <div className={"tp-name" + (row.room?.status === "out_of_order" ? " ooo" : "")}>
                      {row.room ? <><b>{row.room.number}</b>{row.room.status === "out_of_order" && <span className="sm"> out of order</span>}</> : <span className="sm mute">Room not chosen yet</span>}
                    </div>
                    <div className="tp-cells">
                      {row.room && days.map((d, di) => (
                        <button key={d} className={"tp-cell" + (d === today ? " today" : "") + (isWeekend(d) ? " wkend" : "")}
                          disabled={!row.room || row.room.status === "out_of_order"}
                          aria-label={row.room ? `Book room ${row.room.number} from ${dm(d)}` : undefined}
                          onClick={() => row.room && setBooking({ typeId: row.typeId, roomId: row.room.room_id, checkIn: d < today ? today : d })} style={{ left: pct(di), width: pct(1) }} />
                      ))}
                      {row.lanes.map((lane, li) => lane.map((b) => (
                        <button key={b.res.id} className={"tp-bar " + (b.res.status === "checked_in" ? "in" : "booked") + (b.cutLeft ? " cl" : "") + (b.cutRight ? " cr" : "")}
                          style={{ left: pct(b.start), width: pct(b.end - b.start), top: 3 + li * LANE, height: LANE - 4 }}
                          title={`${b.res.guest_name}\n${dm(b.res.check_in)} to ${dm(b.res.check_out)} (${b.res.nights} night${b.res.nights === 1 ? "" : "s"})\n${sourceLabel(b.res.source)}${b.res.external_ref ? " " + b.res.external_ref : ""}\n${b.res.status === "checked_in" ? "Checked in" : "Booked"}`}
                          onClick={() => goReservations(b.res.guest_name)}>
                          <span>{b.res.guest_name}</span><small>{sourceLabel(b.res.source)}</small>
                        </button>)))}
                    </div>
                  </div>
                </React.Fragment>
              );
            })}
          </div>
        </div>
      )}
      <p className="sm mute" style={{ marginTop: 10 }}><span className="tp-key booked" /> Booked <span className="tp-key in" style={{ marginLeft: 14 }} /> Checked in. A booking runs from the middle of the arrival day to the middle of the departure day.</p>
      {booking && <NewBooking api={api} prefill={booking} onClose={() => setBooking(null)} onSaved={() => { setBooking(null); void load(); }} />}
    </>
  );
}
