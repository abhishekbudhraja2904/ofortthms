// Level 1: the guest list. Find anyone by name or phone, and see every stay they have had.
import React, { useCallback, useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { GuestSummary, GuestVisit } from "../domain/types.ts";
import { fmtDay } from "./kit.tsx";
import { money } from "./Billing.tsx";

const STATUS_WORD: Record<string, string> = { booked: "Booked", checked_in: "In house", checked_out: "Stayed", cancelled: "Cancelled", no_show: "Did not arrive" };

export function GuestsPage({ api }: { api: DataApi }) {
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<GuestSummary[] | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [visits, setVisits] = useState<GuestVisit[] | null>(null);

  const load = useCallback(async (text: string) => {
    try { setRows(await api.listGuests(text)); setError(""); } catch (e) { setError((e as Error).message); }
  }, [api]);
  useEffect(() => { const t = setTimeout(() => load(q), 250); return () => clearTimeout(t); }, [q, load]);

  const toggle = async (g: GuestSummary) => {
    if (open === g.id) { setOpen(null); return; }
    setOpen(g.id); setVisits(null);
    try { setVisits(await api.getGuestHistory(g.id)); } catch (e) { setError((e as Error).message); }
  };

  return (
    <>
      <div className="top"><div><h1>Guests</h1><p className="mute">Everyone who has booked or stayed. Search by name or phone, then open a guest to see their stays.</p></div></div>
      {error && <div className="banner" role="alert">{error}</div>}
      <div className="card">
        <div className="field" style={{ maxWidth: 360 }}>
          <label className="f" htmlFor="gl-q">Search</label>
          <input id="gl-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or phone" autoComplete="off" />
        </div>
        {rows && rows.length === 0 && <p className="mute">{q.trim() ? "No guest matches that." : "No guests yet."}</p>}
        {(rows ?? []).map((g) => (
          <div key={g.id} style={{ borderTop: "1px solid var(--line)", padding: "10px 0" }}>
            <div className="arr">
              <div><b>{g.name}</b> <span className="sm mute">· {g.phone ?? "no phone"} · {g.stays === 1 ? "1 stay" : `${g.stays} stays`}{g.last_visit ? ` · last ${fmtDay(g.last_visit)}` : ""}{g.id_on_file ? "" : " · no ID"}</span></div>
              <button className="btn sm sec" onClick={() => toggle(g)}>{open === g.id ? "Hide" : "Stays"}</button>
            </div>
            {open === g.id && (
              <div style={{ marginTop: 8 }}>
                {!visits && <div className="spin" />}
                {visits && visits.length === 0 && <p className="sm mute">No bookings.</p>}
                {visits && visits.length > 0 && (
                  <table className="mx tl">
                    <thead><tr><th>Dates</th><th>Room</th><th>Status</th><th>Invoice</th><th>Total</th></tr></thead>
                    <tbody>{visits.map((v) => (
                      <tr key={v.reservation_id}>
                        <td>{fmtDay(v.check_in)} – {fmtDay(v.check_out)}</td>
                        <td>{v.room_number ? `${v.room_number} · ` : ""}{v.type_name}</td>
                        <td>{STATUS_WORD[v.status] ?? v.status}</td>
                        <td>{v.invoice_no ?? "–"}</td>
                        <td>{v.total != null ? money(v.total) : "–"}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </>
  );
}
