// Form C, the booking request inbox, and the check-in link window. All staff side.
// The hotel files Form C itself on the FRRO portal (indianfrro.gov.in) within 24 hours of check-in. This page keeps the details
// together, shows how long is left, and gives a copy ready summary to type in. It does not file anything.
import React, { useCallback, useContext, useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { BookingRequest, BookingRequestStatus, CheckinLink, FormCData, FormCRow, ReservationRow } from "../domain/types.ts";
import { HotelCtx, Modal, fmtDay, useAction, useIsOffline, useToast } from "./kit.tsx";
import { idLabel } from "./GuestIds.tsx";
import { waNumber } from "./Platform.tsx";
import { formCMissing, formCText, hoursLeft } from "../domain/guestlinks.ts";

const FIELDS: Array<{ key: keyof FormCData; label: string; type?: "date"; wide?: boolean }> = [
  { key: "dob", label: "Date of birth", type: "date" },
  { key: "profession", label: "Occupation" },
  { key: "home_address", label: "Address in home country", wide: true },
  { key: "passport_issue_place", label: "Passport issued at" },
  { key: "passport_issue_date", label: "Passport issue date", type: "date" },
  { key: "passport_expiry", label: "Passport expiry", type: "date" },
  { key: "visa_no", label: "Visa number" },
  { key: "visa_type", label: "Visa type" },
  { key: "visa_issue_place", label: "Visa issued at" },
  { key: "visa_issue_date", label: "Visa issue date", type: "date" },
  { key: "visa_expiry", label: "Visa expiry", type: "date" },
  { key: "arrived_from", label: "Arrived from (place)" },
  { key: "arrival_date", label: "Date of arrival in India", type: "date" },
  { key: "arrival_port", label: "Port of arrival" },
  { key: "purpose", label: "Purpose of visit" },
  { key: "next_destination", label: "Next destination" },
];
// ─────────────────────────── Form C page ───────────────────────────
export function FormCPage({ api }: { api: DataApi }) {
  const offline = useIsOffline();
  const toast = useToast();
  const act = useAction();
  const [rows, setRows] = useState<FormCRow[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [draft, setDraft] = useState<FormCData>({});
  const [loadError, setLoadError] = useState("");
  const load = useCallback(async () => { try { setRows(await api.listFormC()); setLoadError(""); } catch (e) { setLoadError((e as Error).message); } }, [api]);
  useEffect(() => { load(); }, [load]);

  const start = (r: FormCRow) => { setOpen(r.stay_id); setDraft({ ...(r.form_c ?? {}) }); act.setError(""); };
  const save = (r: FormCRow) => act.run(async () => { await api.saveFormC(r.guest_id, draft); toast("Saved"); await load(); });
  const copy = (r: FormCRow, d: FormCData) => navigator.clipboard?.writeText(formCText(r, d)).then(() => toast("Details copied"), () => toast("Could not copy. Select the text and copy it."));
  const todo = rows.filter((r) => r.in_house && formCMissing(r.form_c).length > 0).length;

  return (
    <>
      <div className="top"><div><h1>Form C</h1><p className="mute">Every foreign guest must be reported on the FRRO portal (indianfrro.gov.in) within 24 hours of check-in. Keep their details here, then copy them across.</p></div></div>
      {offline && <div className="banner">Form C needs the internet.</div>}
      {loadError && <div className="banner" role="alert">{loadError} <button className="btn sm sec" onClick={load}>Try again</button></div>}
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Foreign guests</h3>
        {rows.length === 0 && <p className="mute">No foreign guests in house. A guest counts as foreign when "Foreign guest" is ticked on their ID.</p>}
        {todo > 0 && <p className="sm" style={{ color: "var(--red)" }}>{todo} {todo === 1 ? "guest has" : "guests have"} details still missing.</p>}
        {rows.map((r) => {
          const miss = formCMissing(r.form_c), left = hoursLeft(r.checked_in_at);
          return (
            <div key={r.stay_id} style={{ borderTop: "1px solid var(--line)", padding: "10px 0" }}>
              <div className="arr">
                <div>
                  <b>Room {r.room}</b> · {r.guest_name} <span className="sm mute">· {r.nationality ?? "nationality not set"} · {r.id_number ? `${idLabel(r.id_type)} ${r.id_number}` : "no ID"}</span>
                  <div className="sm" style={{ marginTop: 2 }}>
                    {miss.length === 0 ? <span className="chip st-ready">Details complete</span> : <span className="chip st-cleaning">{miss.length} to fill</span>}{" "}
                    {r.in_house && (left < 0 ? <span style={{ color: "var(--red)", fontWeight: 600 }}>Report is {-left}h late if not filed</span> : <span className="mute">{left}h left to file</span>)}
                  </div>
                </div>
                <button className="btn sm sec" disabled={offline} onClick={() => (open === r.stay_id ? setOpen(null) : start(r))}>{open === r.stay_id ? "Close" : "Details"}</button>
              </div>
              {open === r.stay_id && (
                <div style={{ marginTop: 10 }}>
                  <div className="row" style={{ flexWrap: "wrap" }}>
                    {FIELDS.map((f) => (
                      <div className="field" key={f.key} style={f.wide ? { flexBasis: "100%" } : undefined}>
                        <label className="f" htmlFor={`fc-${r.stay_id}-${f.key}`}>{f.label}</label>
                        <input id={`fc-${r.stay_id}-${f.key}`} type={f.type ?? "text"} value={draft[f.key] ?? ""} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })} />
                      </div>
                    ))}
                  </div>
                  {act.error && <div className="banner" role="alert">{act.error}</div>}
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <button className="btn" disabled={act.busy} onClick={() => save(r)}>Save details</button>
                    <button className="btn sec" onClick={() => copy(r, draft)}>Copy for the portal</button>
                    <a className="btn sec" href="https://indianfrro.gov.in" target="_blank" rel="noreferrer">Open FRRO portal</a>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
      <p className="sm mute" style={{ marginTop: 12 }}>This page keeps and prepares the details only. The hotel files the report itself. Rules and penalties differ by state, so please confirm them for your hotel.</p>
    </>
  );
}

// ─────────────────────────── Booking requests ───────────────────────────
export const publicLink = (kind: "book" | "checkin", key: string) => `${location.origin}${location.pathname}#/${kind}/${key}`;
const statusLabel: Record<BookingRequestStatus, string> = { new: "New", replied: "Replied", booked: "Booked", declined: "Declined" };

export function BookingRequestsPage({ api }: { api: DataApi }) {
  const offline = useIsOffline();
  const toast = useToast();
  const hotel = useContext(HotelCtx);
  const act = useAction();
  const [rows, setRows] = useState<BookingRequest[]>([]);
  const [slug, setSlug] = useState<string | null>(null);
  const [loadError, setLoadError] = useState("");
  const load = useCallback(async () => { try { setRows(await api.listBookingRequests()); setLoadError(""); } catch (e) { setLoadError((e as Error).message); } }, [api]);
  useEffect(() => { load(); }, [load]);
  const getLink = () => act.run(async () => { setSlug(await api.getPublicSlug()); });
  const copy = (text: string, what: string) => navigator.clipboard?.writeText(text).then(() => toast(what + " copied"), () => toast("Could not copy. Select the text and copy it."));
  const mark = (id: string, s: BookingRequestStatus) => act.run(async () => { await api.setBookingRequestStatus(id, s); await load(); });
  const reply = (r: BookingRequest) => `Hello ${r.name.split(" ")[0]}, thank you for your request at ${hotel?.name ?? "our hotel"} for ${fmtDay(r.check_in)} to ${fmtDay(r.check_out)}${r.type_name ? ` (${r.type_name})` : ""}, ${r.adults} ${r.adults === 1 ? "guest" : "guests"}. `;
  const fresh = rows.filter((r) => r.status === "new").length;

  return (
    <>
      <div className="top"><div><h1>Booking requests{fresh > 0 ? ` (${fresh} new)` : ""}</h1><p className="mute">Guests send their dates from your booking link. Nothing is booked and no money is taken: you reply, and make the booking yourself.</p></div></div>
      {offline && <div className="banner">Booking requests need the internet.</div>}
      {loadError && <div className="banner" role="alert">{loadError} <button className="btn sm sec" onClick={load}>Try again</button></div>}
      <div className="card" style={{ marginBottom: 16 }}>
        <h3 style={{ marginTop: 0 }}>Your booking link</h3>
        {!slug ? (
          <>
            <p className="sm mute">Share it on WhatsApp, Instagram or Google. Owner and manager can create it.</p>
            <button className="btn" disabled={act.busy || offline} onClick={getLink}>Show my booking link</button>
          </>
        ) : (
          <>
            <input readOnly aria-label="Your booking link" value={publicLink("book", slug)} onFocus={(e) => e.target.select()} />
            <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
              <button className="btn sm" onClick={() => copy(publicLink("book", slug), "Link")}>Copy link</button>
              <a className="btn sm sec" href={publicLink("book", slug)} target="_blank" rel="noreferrer">Open it</a>
            </div>
          </>
        )}
        {act.error && <div className="banner" role="alert" style={{ marginTop: 10 }}>{act.error}</div>}
      </div>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Requests</h3>
        {rows.length === 0 && <p className="mute">No requests yet.</p>}
        {rows.map((r) => (
          <div key={r.id} style={{ borderTop: "1px solid var(--line)", padding: "10px 0" }}>
            <div className="arr">
              <div>
                <b>{r.name}</b> · {r.phone} <span className={"chip " + (r.status === "new" ? "st-arriving" : r.status === "booked" ? "st-ready" : r.status === "declined" ? "st-cancelled" : "st-inhouse")}>{statusLabel[r.status]}</span>
                <div className="sm">{fmtDay(r.check_in)} to {fmtDay(r.check_out)} · {r.adults} {r.adults === 1 ? "guest" : "guests"}{r.type_name ? ` · ${r.type_name}` : ""}</div>
                {r.note && <div className="sm mute">“{r.note}”</div>}
                {r.email && <div className="sm mute">{r.email}</div>}
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                <a className="btn sm green" href={`https://wa.me/${waNumber(r.phone)}?text=${encodeURIComponent(reply(r))}`} target="_blank" rel="noreferrer" onClick={() => r.status === "new" && mark(r.id, "replied")}>Reply on WhatsApp</a>
                {r.status !== "booked" && <button className="btn sm sec" disabled={act.busy} onClick={() => mark(r.id, "booked")}>Mark booked</button>}
                {r.status !== "declined" && r.status !== "booked" && <button className="btn sm sec" disabled={act.busy} onClick={() => mark(r.id, "declined")}>Decline</button>}
              </div>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

// ─────────────────────────── Check-in link (opened from a booking) ───────────────────────────
export function CheckinLinkWindow({ api, res, onClose }: { api: DataApi; res: ReservationRow; onClose: () => void }) {
  const toast = useToast();
  const hotel = useContext(HotelCtx);
  const [link, setLink] = useState<CheckinLink | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { api.getCheckinLink(res.id).then(setLink).catch((e) => setErr((e as Error).message)); }, [api, res.id]);
  const url = link ? publicLink("checkin", link.token) : "";
  const msg = `Hello ${res.guest_name.split(" ")[0]}, welcome to ${hotel?.name ?? "our hotel"}! To check in faster on ${fmtDay(res.check_in)}, please fill in your ID and arrival time here before you arrive: ${url}`;
  return (
    <Modal title={`Check-in link · ${res.guest_name}`} onClose={onClose}>
      {err && <div className="banner" role="alert">{err}</div>}
      {!link && !err && <p className="mute">Loading…</p>}
      {link && (
        <>
          {link.done_at
            ? <p><span className="chip st-ready">Filled in</span> {new Date(link.done_at).toLocaleString("en-IN")}{link.arrival_time ? ` · arriving about ${link.arrival_time}` : ""}. The ID is already on the guest's record.</p>
            : <p className="sm mute">The guest has not filled it in yet. Send them this message.</p>}
          <textarea readOnly aria-label="Message to send" rows={5} style={{ width: "100%", minHeight: 120, fontFamily: "inherit" }} value={msg} onFocus={(e) => e.target.select()} />
          <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
            {res.guest_phone && <a className="btn green" href={`https://wa.me/${waNumber(res.guest_phone)}?text=${encodeURIComponent(msg)}`} target="_blank" rel="noreferrer">Send on WhatsApp</a>}
            <button className="btn sec" onClick={() => navigator.clipboard?.writeText(msg).then(() => toast("Message copied"), () => toast("Could not copy."))}>Copy message</button>
            <button className="btn sec" onClick={onClose}>Close</button>
          </div>
          <p className="sm mute" style={{ marginTop: 10 }}>The link is private to this booking and stops working once the guest checks in.</p>
        </>
      )}
    </Modal>
  );
}
