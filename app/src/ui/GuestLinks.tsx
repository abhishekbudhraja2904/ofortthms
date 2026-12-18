// Form C, the booking request inbox, and the check-in link window. All staff side.
// The hotel files Form C itself on the FRRO portal (indianfrro.gov.in) within 24 hours of check-in. This page keeps the details
// together, shows how long is left, and gives a copy ready summary to type in. It does not file anything.
import React, { useCallback, useContext, useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { BookingEngineSettings, BookingRequest, BookingRequestStatus, CheckinLink, FormCData, FormCRow, ReservationRow } from "../domain/types.ts";
import { Switch } from "./fx.tsx";
import { embedSnippet } from "../domain/booking.ts";
import { HotelCtx, Modal, fmtDay, useAction, useIsOffline, useToast } from "./kit.tsx";
import { idLabel } from "./GuestIds.tsx";
// Guest numbers go to WhatsApp exactly as saved (digits only); no +91 is added.
const waAsSaved = (raw: string) => raw.replace(/\D/g, "").replace(/^00/, "");
import { FORM_C_NEEDED, formCMissing, formCText, hoursLeft } from "../domain/guestlinks.ts";
const FORM_C_COUNT = FORM_C_NEEDED.length;

type FieldDef = { key: keyof FormCData; label: string; type?: "date" };
const SECTIONS: Array<{ title: string; wide?: boolean; fields: FieldDef[] }> = [
  { title: "About the guest", fields: [{ key: "dob", label: "Date of birth", type: "date" }, { key: "profession", label: "Occupation" }, { key: "home_address", label: "Address in home country" }] },
  { title: "Passport", fields: [{ key: "passport_issue_place", label: "Issued at" }, { key: "passport_issue_date", label: "Issue date", type: "date" }, { key: "passport_expiry", label: "Expiry date", type: "date" }] },
  { title: "Visa", fields: [{ key: "visa_no", label: "Visa number" }, { key: "visa_type", label: "Visa type" }, { key: "visa_issue_place", label: "Issued at" }, { key: "visa_issue_date", label: "Issue date", type: "date" }, { key: "visa_expiry", label: "Expiry date", type: "date" }] },
  { title: "This trip", fields: [{ key: "arrived_from", label: "Arrived from (place)" }, { key: "arrival_date", label: "Date of arrival in India", type: "date" }, { key: "arrival_port", label: "Port of arrival" }, { key: "purpose", label: "Purpose of visit" }, { key: "next_destination", label: "Next destination" }] },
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
  const [loaded, setLoaded] = useState(false);
  const load = useCallback(async () => { try { setRows(await api.listFormC()); setLoadError(""); } catch (e) { setLoadError((e as Error).message); } setLoaded(true); }, [api]);
  useEffect(() => { load(); }, [load]);

  const start = (r: FormCRow) => { setOpen(r.stay_id); setDraft({ ...(r.form_c ?? {}) }); act.setError(""); };
  const save = (r: FormCRow) => act.run(async () => { await api.saveFormC(r.guest_id, draft); toast("Saved"); await load(); });
  const copy = (r: FormCRow, d: FormCData) => navigator.clipboard?.writeText(formCText(r, d)).then(() => toast("Details copied. Paste them into the portal."), () => toast("Could not copy. Select the text and copy it."));
  // most urgent first: in house, then least time left
  const sorted = [...rows].sort((a, b) => Number(b.in_house) - Number(a.in_house) || hoursLeft(a.checked_in_at) - hoursLeft(b.checked_in_at));
  const todo = rows.filter((r) => r.in_house && formCMissing(r.form_c).length > 0).length;

  return (
    <>
      <div className="top"><div><h1>Form C</h1><p className="mute">Every foreign guest must be reported on the FRRO portal within 24 hours of check-in. Keep their details here, copy them across, and open the portal.</p></div>
        <a className="btn sec" href="https://indianfrro.gov.in" target="_blank" rel="noreferrer">Open FRRO portal</a></div>
      {offline && <div className="banner">Form C needs the internet.</div>}
      {loadError && <div className="banner" role="alert">{loadError} <button className="btn sm sec" onClick={load}>Try again</button></div>}
      {todo > 0 && <div className="banner" role="status">{todo} {todo === 1 ? "guest still needs" : "guests still need"} details before the report can be filed.</div>}
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Foreign guests</h3>
        {loaded && rows.length === 0 && <p className="mute">No foreign guests in the house right now. When a guest is marked "Foreign guest" on their ID, they appear here with a 24 hour countdown.</p>}
        {sorted.map((r) => {
          const miss = formCMissing(r.form_c), left = hoursLeft(r.checked_in_at), done = miss.length === 0, isOpen = open === r.stay_id;
          const urgent = r.in_house && !done && left < 6;
          return (
            <div key={r.stay_id} style={{ borderTop: "1px solid var(--line)", padding: "12px 0" }}>
              <div className="arr">
                <div>
                  <b>Room {r.room}</b> · {r.guest_name}
                  <div className="sm mute">{r.nationality ?? "Nationality not set"} · {r.id_number ? `${idLabel(r.id_type)} ${r.id_number}` : "no ID yet"}</div>
                  <div className="sm" style={{ marginTop: 4, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    {done ? <span className="chip st-ready">Ready to file</span> : <span className="chip st-cleaning">{FORM_C_COUNT - miss.length} of {FORM_C_COUNT} filled</span>}
                    {r.in_house && !done && (left < 0 ? <span style={{ color: "var(--red)", fontWeight: 700 }}>{-left}h overdue</span> : <span style={urgent ? { color: "var(--red)", fontWeight: 700 } : undefined} className={urgent ? undefined : "mute"}>{left}h left to file</span>)}
                  </div>
                </div>
                <button className={"btn sm" + (isOpen ? " sec" : done ? " sec" : "")} disabled={offline} onClick={() => (isOpen ? setOpen(null) : start(r))} aria-expanded={isOpen}>{isOpen ? "Close" : done ? "View" : "Fill in"}</button>
              </div>
              {isOpen && (
                <div style={{ marginTop: 12 }}>
                  {SECTIONS.map((sec) => (
                    <fieldset key={sec.title} style={{ border: 0, padding: 0, margin: "0 0 12px" }}>
                      <legend className="sm" style={{ fontWeight: 700, padding: 0, marginBottom: 6 }}>{sec.title}</legend>
                      <div className="row" style={{ flexWrap: "wrap" }}>
                        {sec.fields.map((f) => {
                          const need = FORM_C_NEEDED.includes(f.key), empty = !draft[f.key]?.trim();
                          return (
                            <div className="field" key={f.key} style={{ minWidth: 200 }}>
                              <label className="f" htmlFor={`fc-${r.stay_id}-${f.key}`}>{f.label}{need && <span style={{ color: "var(--red)" }} title="Needed for the report"> *</span>}</label>
                              <input id={`fc-${r.stay_id}-${f.key}`} type={f.type ?? "text"} value={draft[f.key] ?? ""} aria-required={need} style={need && empty ? { borderColor: "var(--amber, #E0A800)" } : undefined} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })} />
                            </div>
                          );
                        })}
                      </div>
                    </fieldset>
                  ))}
                  <p className="sm mute" style={{ margin: "0 0 10px" }}><span style={{ color: "var(--red)" }}>*</span> needed for the report.</p>
                  {act.error && <div className="banner" role="alert">{act.error}</div>}
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <button className="btn" disabled={act.busy} onClick={() => save(r)}>Save details</button>
                    <button className="btn sec" onClick={() => copy(r, draft)}>Copy for the portal</button>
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

const ago = (iso: string) => {
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : `${Math.floor(m / 1440)} d ago`;
};

/** Switch the booking page on, choose how bookings are confirmed, and copy the box for the hotel's own website. Owner and manager. */
function OnlineBookingCard({ api, url }: { api: DataApi; url: string }) {
  const toast = useToast();
  const act = useAction();
  const [s, setS] = useState<BookingEngineSettings | null>(null);
  const [policy, setPolicy] = useState("");
  const [noAccess, setNoAccess] = useState(false);
  useEffect(() => { api.getBookingEngine().then((x) => { setS(x); setPolicy(x.policy ?? ""); }).catch(() => setNoAccess(true)); }, [api]);
  if (noAccess) return null;
  if (!s) return <div className="card" style={{ marginBottom: 16 }}><p className="sm mute" style={{ margin: 0 }}>Loading online booking…</p></div>;
  const save = (patch: Partial<BookingEngineSettings>, said?: string) => act.run(async () => {
    const x = await api.saveBookingEngine({ enabled: s.enabled, confirm_mode: s.confirm_mode, pay_mode: s.pay_mode, policy: policy.trim() || null, ...patch });
    setS(x); setPolicy(x.policy ?? ""); if (said) toast(said);
  });
  const copy = (text: string, what: string) => navigator.clipboard?.writeText(text).then(() => toast(what + " copied"), () => toast("Could not copy. Select the text and copy it."));
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="arr" style={{ borderBottom: 0, paddingTop: 0 }}>
        <div><b>Online booking</b><div className="sm mute">Guests see your free rooms and prices on your booking link, and book without calling.</div></div>
        <Switch checked={s.enabled} disabled={act.busy} onChange={(on) => save({ enabled: on }, on ? "Online booking is on" : "Online booking is off")}>{s.enabled ? "On" : "Off"}</Switch>
      </div>
      <div className="row" style={{ marginTop: 6 }}>
        <div className="field"><label className="f" htmlFor="ob-cm">When a guest books</label>
          <select id="ob-cm" value={s.confirm_mode} disabled={act.busy} onChange={(e) => save({ confirm_mode: e.target.value as BookingEngineSettings["confirm_mode"] }, "Saved")}>
            <option value="instant">Confirm it straight away if a room is free</option>
            <option value="approve">Send me a request and I confirm it</option>
          </select></div>
        <div className="field"><label className="f" htmlFor="ob-pm">How the guest pays</label>
          <select id="ob-pm" value="hotel" disabled><option value="hotel">At the hotel</option><option value="online" disabled>Online (needs a payment gateway account)</option></select></div>
      </div>
      <div className="field"><label className="f" htmlFor="ob-po">Cancellation and other rules shown to the guest <span className="mute">(optional)</span></label>
        <textarea id="ob-po" rows={2} maxLength={600} style={{ width: "100%" }} value={policy} placeholder="For example: Free cancellation until 24 hours before check-in." onChange={(e) => setPolicy(e.target.value)} onBlur={() => policy.trim() !== (s.policy ?? "") && save({}, "Saved")} /></div>
      <p className="sm mute" style={{ margin: "0 0 6px" }}>An instant booking goes straight onto your tape chart with no room number. Give the room at check-in, as with any booking. Prices follow your seasons and weekend rates.</p>
      <b className="sm">Put the booking box on your own website</b>
      <textarea readOnly aria-label="Website embed code" rows={3} style={{ width: "100%", fontFamily: "monospace", fontSize: 12, marginTop: 4 }} value={embedSnippet(url)} onFocus={(e) => e.target.select()} />
      <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
        <button className="btn sm" onClick={() => copy(embedSnippet(url), "Website code")}>Copy website code</button>
        <button className="btn sm sec" onClick={() => copy(url, "Link")}>Copy link</button>
      </div>
      {act.error && <div className="banner" role="alert" style={{ marginTop: 10 }}>{act.error}</div>}
    </div>
  );
}

export function BookingRequestsPage({ api }: { api: DataApi }) {
  const offline = useIsOffline();
  const toast = useToast();
  const hotel = useContext(HotelCtx);
  const act = useAction();
  const [rows, setRows] = useState<BookingRequest[]>([]);
  const [slug, setSlug] = useState<string | null>(null);
  const [noLink, setNoLink] = useState(false);
  const [show, setShow] = useState<"new" | "all">("new");
  const [loadError, setLoadError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const load = useCallback(async () => { try { setRows(await api.listBookingRequests()); setLoadError(""); } catch (e) { setLoadError((e as Error).message); } setLoaded(true); }, [api]);
  useEffect(() => { load(); }, [load]);
  // the link is made the first time and shown straight away; front desk cannot make it, so they are told who can
  useEffect(() => { if (!offline) api.getPublicSlug().then(setSlug).catch(() => setNoLink(true)); }, [api, offline]);
  const copy = (text: string, what: string) => navigator.clipboard?.writeText(text).then(() => toast(what + " copied"), () => toast("Could not copy. Select the text and copy it."));
  const mark = (id: string, s: BookingRequestStatus) => act.run(async () => { await api.setBookingRequestStatus(id, s); await load(); });
  const reply = (r: BookingRequest) => `Hello ${r.name.split(" ")[0]}, thank you for your request at ${hotel?.name ?? "our hotel"} for ${fmtDay(r.check_in)} to ${fmtDay(r.check_out)}${r.type_name ? ` (${r.type_name})` : ""}, ${r.adults} ${r.adults === 1 ? "guest" : "guests"}. `;
  const fresh = rows.filter((r) => r.status === "new").length;
  const shown = show === "new" ? rows.filter((r) => r.status === "new") : rows;
  const url = slug ? publicLink("book", slug) : "";

  return (
    <>
      <div className="top"><div><h1>Booking requests{fresh > 0 ? ` (${fresh} new)` : ""}</h1><p className="mute">Share your booking link. With online booking off, guests send their dates and you reply. With it on, they see your free rooms and prices and book themselves. No money is taken either way.</p></div></div>
      {offline && <div className="banner">Booking requests need the internet.</div>}
      {loadError && <div className="banner" role="alert">{loadError} <button className="btn sm sec" onClick={load}>Try again</button></div>}
      <div className="card" style={{ marginBottom: 16 }}>
        <h3 style={{ marginTop: 0 }}>Your booking link</h3>
        {slug ? (
          <>
            <p className="sm mute" style={{ marginTop: 0 }}>Put it in your WhatsApp status, Instagram bio and Google listing.</p>
            <input readOnly aria-label="Your booking link" value={url} onFocus={(e) => e.target.select()} />
            <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
              <button className="btn sm" onClick={() => copy(url, "Link")}>Copy link</button>
              <a className="btn sm green" href={`https://wa.me/?text=${encodeURIComponent(`Book ${hotel?.name ?? "our hotel"} directly: ${url}`)}`} target="_blank" rel="noreferrer">Share on WhatsApp</a>
              <a className="btn sm sec" href={url} target="_blank" rel="noreferrer">Preview</a>
            </div>
          </>
        ) : noLink ? <p className="sm mute" style={{ margin: 0 }}>The owner or a manager needs to open this page once to create the link.</p>
          : <p className="sm mute" style={{ margin: 0 }}>{offline ? "Needs the internet." : "Getting your link…"}</p>}
      </div>
      {slug && !offline && <OnlineBookingCard api={api} url={url} />}
      <div className="card">
        <div className="arr" style={{ marginBottom: 6 }}>
          <h3 style={{ margin: 0 }}>Requests</h3>
          <div style={{ display: "flex", gap: 6 }} role="group" aria-label="Show">
            <button className={"tog" + (show === "new" ? " on" : "")} aria-pressed={show === "new"} onClick={() => setShow("new")}>New{fresh > 0 ? ` (${fresh})` : ""}</button>
            <button className={"tog" + (show === "all" ? " on" : "")} aria-pressed={show === "all"} onClick={() => setShow("all")}>All ({rows.length})</button>
          </div>
        </div>
        {loaded && shown.length === 0 && <p className="mute">{rows.length === 0 ? "No requests yet. When a guest uses your link, the request appears here." : "No new requests. Everything has been answered."}</p>}
        {shown.map((r) => (
          <div key={r.id} style={{ borderTop: "1px solid var(--line)", padding: "12px 0" }}>
            <div className="arr">
              <div>
                <b>{r.name}</b> <span className="sm mute">· {r.phone} · {ago(r.created_at)}</span>{" "}
                <span className={"chip " + (r.status === "new" ? "st-arriving" : r.status === "booked" ? "st-ready" : r.status === "declined" ? "st-cancelled" : "st-inhouse")}>{statusLabel[r.status]}</span>
                <div>{fmtDay(r.check_in)} to {fmtDay(r.check_out)} · {r.adults} {r.adults === 1 ? "guest" : "guests"}{r.type_name ? ` · ${r.type_name}` : ""}</div>
                {r.note && <div className="sm mute">“{r.note}”</div>}
                {r.email && <div className="sm mute">{r.email}</div>}
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                <a className="btn sm green" href={`https://wa.me/${waAsSaved(r.phone)}?text=${encodeURIComponent(reply(r))}`} target="_blank" rel="noreferrer" onClick={() => r.status === "new" && mark(r.id, "replied")}>Reply on WhatsApp</a>
                {r.status !== "booked" && <button className="btn sm sec" disabled={act.busy} onClick={() => mark(r.id, "booked")}>Mark booked</button>}
                {r.status !== "declined" && r.status !== "booked" && <button className="btn sm red" disabled={act.busy} onClick={() => mark(r.id, "declined")}>Decline</button>}
              </div>
            </div>
          </div>
        ))}
        {act.error && <div className="banner" role="alert" style={{ marginTop: 10 }}>{act.error}</div>}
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
            {res.guest_phone && <a className="btn green" href={`https://wa.me/${waAsSaved(res.guest_phone)}?text=${encodeURIComponent(msg)}`} target="_blank" rel="noreferrer">Send on WhatsApp</a>}
            <button className="btn sec" onClick={() => navigator.clipboard?.writeText(msg).then(() => toast("Message copied"), () => toast("Could not copy."))}>Copy message</button>
            <button className="btn sec" onClick={onClose}>Close</button>
          </div>
          <p className="sm mute" style={{ marginTop: 10 }}>The link is private to this booking and stops working once the guest checks in.</p>
        </>
      )}
    </Modal>
  );
}
