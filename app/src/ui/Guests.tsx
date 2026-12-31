// Level 1: the guest list. Find anyone by name or phone, and see every stay they have had.
import { GuestBadges, GuestProfileModal } from "./GuestProfile.tsx";
import type { GuestMark } from "../domain/guestProfile.ts";
import React, { useCallback, useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { GuestSummary, GuestVisit } from "../domain/types.ts";
import { Empty, Modal, fmtDay } from "./kit.tsx";
import { money } from "./Billing.tsx";

const STATUS_WORD: Record<string, string> = { booked: "Booked", checked_in: "In house", checked_out: "Stayed", cancelled: "Cancelled", no_show: "Did not arrive" };

const GPAGE = 50;

export function GuestsPage({ api, canBlock, initial }: { api: DataApi; canBlock: boolean; initial?: string }) {
  const [q, setQ] = useState(initial ?? "");
  const [rows, setRows] = useState<GuestSummary[] | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [visits, setVisits] = useState<GuestVisit[] | null>(null);
  const [edit, setEdit] = useState<GuestSummary | null>(null);
  const [fl, setFl] = useState({ notes: "", blocked: false, reason: "" });
  const [marks, setMarks] = useState<Record<string, GuestMark>>({});
  const [profile, setProfile] = useState<GuestSummary | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState("");
  const startEdit = (g: GuestSummary) => { setEdit(g); setFl({ notes: g.notes ?? "", blocked: !!g.blocked, reason: g.block_reason ?? "" }); setSaveErr(""); };
  const saveFlags = async () => {
    if (!edit) return;
    setSaving(true); setSaveErr("");
    try { await api.setGuestFlags(edit.id, fl); setEdit(null); await load(q); } catch (e) { setSaveErr((e as Error).message); }
    setSaving(false);
  };

  const [more, setMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const load = useCallback(async (text: string) => {
    try { const g = await api.listGuests(text, { limit: GPAGE }); setRows(g); setMore(g.length === GPAGE); setError(""); api.guestMarks(g.map((x) => x.id)).then(setMarks).catch(() => {}); } catch (e) { setError((e as Error).message); }
  }, [api]);
  const loadMore = async () => {
    if (!rows) return;
    setLoadingMore(true);
    try {
      const g = await api.listGuests(q, { limit: GPAGE, offset: rows.length });
      setRows([...rows, ...g]); setMore(g.length === GPAGE);
      api.guestMarks(g.map((x) => x.id)).then((m) => setMarks((o) => ({ ...o, ...m }))).catch(() => {});
    } catch (e) { setError((e as Error).message); }
    setLoadingMore(false);
  };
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
        {rows && rows.length === 0 && (q.trim() ? <Empty title="No guest matches that" hint="Try part of the name or the phone number." /> : <Empty title="No guests yet" hint="Guests are added when you make the first booking or check someone in." />)}
        {(rows ?? []).map((g) => (
          <div key={g.id} style={{ borderTop: "1px solid var(--line)", padding: "10px 0" }}>
            <div className="arr">
              <div><b>{g.name}</b><GuestBadges mark={marks[g.id]} /> <span className="sm mute">· {g.phone ?? "no phone"} · {g.stays === 1 ? "1 stay" : `${g.stays} stays`}{g.last_visit ? ` · last ${fmtDay(g.last_visit)}` : ""}{g.id_on_file ? "" : " · no ID"}</span></div>
              <div style={{ display: "flex", gap: 6 }}>
                <button className="btn sm" onClick={() => setProfile(g)}>Profile</button>
                <button className="btn sm sec" onClick={() => startEdit(g)}>Notes</button>
                <button className="btn sm sec" onClick={() => toggle(g)}>{open === g.id ? "Hide" : "Stays"}</button>
              </div>
            </div>
            {g.blocked && <div className="banner bad" style={{ margin: "6px 0" }}>Do not book: {g.block_reason}</div>}
            {g.notes && <div className="sm" style={{ margin: "4px 0" }}>📝 {g.notes}</div>}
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
        {rows && rows.length > 0 && <p className="mute sm" style={{ margin: "10px 0 0" }}>Showing {rows.length} guest{rows.length === 1 ? "" : "s"}.{more && <> <button className="btn sec sm" disabled={loadingMore} onClick={loadMore}>{loadingMore ? "Loading…" : "Show more"}</button></>}</p>}
      </div>
      {profile && <GuestProfileModal api={api} guestId={profile.id} name={profile.name} onClose={() => { setProfile(null); load(q); }} />}
      {edit && (
        <Modal title={`Notes: ${edit.name}`} onClose={() => setEdit(null)}>
          <div className="field"><label className="f" htmlFor="gf-notes">Private notes (only the hotel sees these)</label>
            <textarea id="gf-notes" rows={4} style={{ width: "100%" }} value={fl.notes} placeholder="Likes a high floor. Always pays by card." onChange={(e) => setFl({ ...fl, notes: e.target.value })} /></div>
          {canBlock ? (
            <>
              <label style={{ display: "flex", gap: 8, alignItems: "center", margin: "8px 0" }}><input type="checkbox" style={{ width: "auto" }} checked={fl.blocked} onChange={(e) => setFl({ ...fl, blocked: e.target.checked })} /> Do not book this guest again</label>
              {fl.blocked && <div className="field"><label className="f" htmlFor="gf-reason">Why</label><input id="gf-reason" value={fl.reason} onChange={(e) => setFl({ ...fl, reason: e.target.value })} /></div>}
            </>
          ) : <p className="sm mute">Only the owner or a manager can put a guest on the do-not-book list.</p>}
          {saveErr && <div className="banner bad" role="alert">{saveErr}</div>}
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}><button className="btn" disabled={saving} onClick={saveFlags}>Save</button><button className="btn sec" onClick={() => setEdit(null)}>Cancel</button></div>
        </Modal>
      )}
    </>
  );
}
