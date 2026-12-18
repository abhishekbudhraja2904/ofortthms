// The two pages a GUEST opens, with no sign-in: the booking request page and the self check-in page.
// They talk to the PublicApi only, which can do four things and nothing else. Built for a phone held in one hand:
// big touch targets, 16px text (so phones do not zoom in), one column, short sections, clear "required" marks.
import React, { useEffect, useRef, useState } from "react";
import type { FormCData, GuestIdType, PreCheckinInfo, PublicApi, PublicBookResult, PublicHotel, PublicRoomOffer } from "../domain/types.ts";
import { webDatesProblem } from "../domain/booking.ts";
import { ID_TYPES } from "./GuestIds.tsx";
import { addDays, nightsBetween, todayIn } from "../domain/availability.ts";
export { parsePublicRoute } from "../domain/guestlinks.ts";

const fmt = (d: string) => new Date(d + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const COUNTRIES = ["Australia", "Bangladesh", "Bhutan", "Canada", "China", "France", "Germany", "Israel", "Italy", "Japan", "Malaysia", "Nepal", "Netherlands", "Russia", "Singapore", "South Korea", "Sri Lanka", "Thailand", "United Arab Emirates", "United Kingdom", "United States"];

function Shell({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <div className="pub">
      <h1>{title}</h1>
      {sub && <p className="mute" style={{ marginTop: 4 }}>{sub}</p>}
      {children}
      <p className="sm mute" style={{ textAlign: "center", marginTop: 24 }}>Powered by OFORTT HMS</p>
    </div>
  );
}
const Req = () => <span aria-hidden="true" style={{ color: "var(--red)" }}> *</span>;
/** The error shows right above the button and is read out by screen readers. */
function Err({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (text) ref.current?.scrollIntoView?.({ block: "center", behavior: "smooth" }); }, [text]);
  return <div ref={ref} role="alert" aria-live="assertive">{text && <div className="banner" style={{ marginBottom: 12 }}>{text}</div>}</div>;
}

// ─────────────────────────── booking request ───────────────────────────
export function PublicBookPage({ api, slug }: { api: PublicApi; slug: string }) {
  const [hotel, setHotel] = useState<PublicHotel | null | undefined>(undefined);
  const today = todayIn("Asia/Kolkata");
  const [f, setF] = useState({ name: "", phone: "", email: "", check_in: today, check_out: addDays(today, 1), adults: 2, room_type_id: "", note: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  useEffect(() => { api.publicHotel(slug).then(setHotel).catch(() => setHotel(null)); }, [api, slug]);

  if (hotel === undefined) return <Shell title="Loading…"><p className="mute">One moment.</p></Shell>;
  if (hotel === null) return <Shell title="Link not found"><div className="card"><p>This booking link is not valid. Please check it with the hotel.</p></div></Shell>;
  if (hotel.engine?.enabled) return <EngineBook api={api} slug={slug} hotel={hotel} />;
  const nights = nightsBetween(f.check_in, f.check_out);
  if (sent) return (
    <Shell title="Request sent">
      <div className="card">
        <p style={{ marginTop: 0 }}><b>Thank you, {f.name.trim().split(" ")[0]}.</b></p>
        <p>{hotel.name} has your request for {fmt(f.check_in)} to {fmt(f.check_out)} ({nights} {nights === 1 ? "night" : "nights"}) and will message you on {f.phone} to confirm.</p>
        <p className="sm mute">Your room is not booked until the hotel confirms. No payment has been taken.</p>
        {hotel.phone && <a className="btn sec" style={{ width: "100%" }} href={`tel:${hotel.phone.replace(/[^0-9+]/g, "")}`}>Call the hotel</a>}
      </div>
    </Shell>
  );
  const send = async (e: React.FormEvent) => {
    e.preventDefault(); setError("");
    if (!f.name.trim()) return setError("Please enter your name.");
    if (!/^[0-9+ ()-]{6,20}$/.test(f.phone.trim())) return setError("Please enter a phone number we can message, with digits only.");
    if (!(nights > 0)) return setError("Check-out must be after check-in.");
    setBusy(true);
    try { await api.submitBookRequest(slug, { name: f.name, phone: f.phone.trim(), email: f.email.trim() || undefined, check_in: f.check_in, check_out: f.check_out, adults: f.adults, room_type_id: f.room_type_id || undefined, note: f.note.trim() || undefined }); setSent(true); window.scrollTo?.(0, 0); }
    catch (x) { setError((x as Error).message); } finally { setBusy(false); }
  };
  return (
    <Shell title={hotel.name} sub={[hotel.city, "Tell us your dates and the hotel will reply to confirm."].filter(Boolean).join(" · ")}>
      <form className="card" onSubmit={send} noValidate>
        <h2 className="pub-h">Your stay</h2>
        <div className="row">
          <div className="field"><label className="f" htmlFor="pb-in">Check-in<Req /></label><input id="pb-in" type="date" min={today} value={f.check_in} onChange={(e) => setF({ ...f, check_in: e.target.value, check_out: e.target.value >= f.check_out ? addDays(e.target.value, 1) : f.check_out })} /></div>
          <div className="field"><label className="f" htmlFor="pb-out">Check-out<Req /></label><input id="pb-out" type="date" min={addDays(f.check_in, 1)} value={f.check_out} onChange={(e) => setF({ ...f, check_out: e.target.value })} /></div>
        </div>
        {nights > 0 && <p className="pub-sum">{nights} {nights === 1 ? "night" : "nights"}</p>}
        <div className="field">
          <label className="f" htmlFor="pb-ad">Guests<Req /></label>
          <div className="pub-step">
            <button type="button" className="btn sec" aria-label="Fewer guests" disabled={f.adults <= 1} onClick={() => setF({ ...f, adults: f.adults - 1 })}>−</button>
            <output id="pb-ad" aria-live="polite">{f.adults}</output>
            <button type="button" className="btn sec" aria-label="More guests" disabled={f.adults >= 20} onClick={() => setF({ ...f, adults: f.adults + 1 })}>+</button>
          </div>
        </div>
        {hotel.room_types.length > 0 && (
          <div className="field"><label className="f" htmlFor="pb-ty">Room type</label>
            <select id="pb-ty" value={f.room_type_id} onChange={(e) => setF({ ...f, room_type_id: e.target.value })}><option value="">Any room type</option>{hotel.room_types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
        )}
        <h2 className="pub-h">How to reach you</h2>
        <div className="field"><label className="f" htmlFor="pb-nm">Your name<Req /></label><input id="pb-nm" autoComplete="name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
        <div className="field"><label className="f" htmlFor="pb-ph">Phone number (we reply on WhatsApp)<Req /></label><input id="pb-ph" type="tel" inputMode="tel" autoComplete="tel" required value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></div>
        <div className="field"><label className="f" htmlFor="pb-em">Email <span className="mute">(optional)</span></label><input id="pb-em" type="email" inputMode="email" autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
        <div className="field"><label className="f" htmlFor="pb-no">Anything we should know <span className="mute">(optional)</span></label><input id="pb-no" maxLength={500} placeholder="For example: arriving late, extra bed" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></div>
        <Err text={error} />
        <button className="btn" style={{ width: "100%" }} disabled={busy}>{busy ? "Sending…" : "Send request"}</button>
        <p className="sm mute" style={{ marginTop: 10, textAlign: "center" }}>This sends a request only. Nothing is booked and no payment is taken.</p>
      </form>
    </Shell>
  );
}

// ─────────────────────────── online booking (the booking engine) ───────────────────────────
const rupees = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");

/** Dates, then the rooms that are really free with the real price, then the guest's details, then the booking. */
function EngineBook({ api, slug, hotel }: { api: PublicApi; slug: string; hotel: PublicHotel }) {
  const eng = hotel.engine!;
  const today = todayIn("Asia/Kolkata");
  const [d, setD] = useState({ check_in: today, check_out: addDays(today, 1), adults: 2 });
  const [offers, setOffers] = useState<PublicRoomOffer[] | null>(null);
  const [pick, setPick] = useState<PublicRoomOffer | null>(null);
  const [f, setF] = useState({ name: "", phone: "", email: "", note: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<PublicBookResult | null>(null);
  const nights = nightsBetween(d.check_in, d.check_out);
  const changeDates = (x: Partial<typeof d>) => { setD({ ...d, ...x }); setOffers(null); setPick(null); setError(""); };
  const instant = eng.confirm_mode === "instant";

  const search = async (e: React.FormEvent) => {
    e.preventDefault(); setError("");
    const bad = webDatesProblem(today, d.check_in, d.check_out);
    if (bad) return setError(bad);
    setBusy(true);
    try { setOffers(await api.publicAvailability(slug, d.check_in, d.check_out, d.adults)); setPick(null); }
    catch (x) { setError((x as Error).message); } finally { setBusy(false); }
  };
  const book = async (e: React.FormEvent) => {
    e.preventDefault(); setError("");
    if (!pick) return;
    if (!f.name.trim()) return setError("Please enter your name.");
    if (!/^[0-9+ ()-]{6,20}$/.test(f.phone.trim())) return setError("Please enter a phone number we can message, with digits only.");
    setBusy(true);
    try { setDone(await api.publicBook(slug, { name: f.name, phone: f.phone.trim(), email: f.email.trim() || undefined, check_in: d.check_in, check_out: d.check_out, adults: d.adults, room_type_id: pick.id, note: f.note.trim() || undefined })); }
    catch (x) { setError((x as Error).message); } finally { setBusy(false); }
  };

  if (done) return (
    <Shell title={done.status === "confirmed" ? "You're booked" : "Request sent"}>
      <div className="card">
        <p style={{ marginTop: 0 }}><b>Thank you, {f.name.trim().split(" ")[0]}.</b></p>
        {done.status === "confirmed" && <p className="pub-code" aria-label="Your booking code">{done.code}</p>}
        <p>{pick?.name} at {hotel.name} · {fmt(d.check_in)} to {fmt(d.check_out)} ({done.nights} {done.nights === 1 ? "night" : "nights"}) · {d.adults} {d.adults === 1 ? "guest" : "guests"}</p>
        <p><b>{rupees(done.total)}</b> <span className="mute">before GST. You pay at the hotel.</span></p>
        {done.status === "confirmed"
          ? <p className="sm mute">Keep your booking code. Show it at the front desk when you arrive. The hotel has your number {f.phone} if anything changes.</p>
          : <p className="sm mute">Your room is not booked until the hotel confirms. They will message you on {f.phone}. No payment has been taken.</p>}
        {eng.policy && <p className="pub-note">{eng.policy}</p>}
        {hotel.phone && <a className="btn sec" style={{ width: "100%" }} href={`tel:${hotel.phone.replace(/[^0-9+]/g, "")}`}>Call the hotel</a>}
      </div>
    </Shell>
  );

  return (
    <Shell title={hotel.name} sub={[hotel.city, instant ? "Pick your dates and book your room." : "Pick your dates. The hotel will confirm your booking."].filter(Boolean).join(" · ")}>
      <form className="card" onSubmit={search} noValidate>
        <h2 className="pub-h">Your stay</h2>
        <div className="row">
          <div className="field"><label className="f" htmlFor="eb-in">Check-in<Req /></label><input id="eb-in" type="date" min={today} value={d.check_in} onChange={(e) => changeDates({ check_in: e.target.value, check_out: e.target.value >= d.check_out ? addDays(e.target.value, 1) : d.check_out })} /></div>
          <div className="field"><label className="f" htmlFor="eb-out">Check-out<Req /></label><input id="eb-out" type="date" min={addDays(d.check_in, 1)} value={d.check_out} onChange={(e) => changeDates({ check_out: e.target.value })} /></div>
        </div>
        {nights > 0 && <p className="pub-sum">{nights} {nights === 1 ? "night" : "nights"}</p>}
        <div className="field">
          <label className="f" htmlFor="eb-ad">Guests<Req /></label>
          <div className="pub-step">
            <button type="button" className="btn sec" aria-label="Fewer guests" disabled={d.adults <= 1} onClick={() => changeDates({ adults: d.adults - 1 })}>−</button>
            <output id="eb-ad" aria-live="polite">{d.adults}</output>
            <button type="button" className="btn sec" aria-label="More guests" disabled={d.adults >= 20} onClick={() => changeDates({ adults: d.adults + 1 })}>+</button>
          </div>
        </div>
        {!offers && <Err text={error} />}
        <button className="btn" style={{ width: "100%" }} disabled={busy && !offers}>{busy && !offers ? "Looking…" : offers ? "Update rooms" : "See rooms and prices"}</button>
      </form>

      {offers && (
        <div className="card" style={{ marginTop: 14 }}>
          <h2 className="pub-h">Choose a room</h2>
          {offers.length === 0 && <p className="mute">No rooms to show.</p>}
          {offers.map((o) => {
            const sold = o.free < 1, chosen = pick?.id === o.id;
            return (
              <div key={o.id} className={"pub-offer" + (chosen ? " on" : "") + (sold ? " sold" : "")}>
                <div>
                  <b>{o.name}</b>
                  <div className="sm mute">{o.problem ? o.problem : sold ? "Sold out for these dates" : o.free <= 3 ? `Only ${o.free} left` : "Available"}</div>
                </div>
                <div style={{ textAlign: "right" }}>
                  <div><b>{rupees(o.total)}</b></div>
                  <div className="sm mute">{rupees(o.avg)} a night</div>
                </div>
                <button type="button" className={"btn" + (chosen ? "" : " sec")} disabled={sold} aria-pressed={chosen} onClick={() => { setPick(o); setError(""); }}>{o.problem ? "Not available" : sold ? "Sold out" : chosen ? "Chosen" : "Choose"}</button>
              </div>
            );
          })}
          <p className="sm mute" style={{ marginBottom: 0 }}>Prices are before GST. GST is added at the hotel as it applies.</p>
        </div>
      )}

      {pick && (
        <form className="card" style={{ marginTop: 14 }} onSubmit={book} noValidate>
          <h2 className="pub-h">How to reach you</h2>
          <div className="field"><label className="f" htmlFor="eb-nm">Your name<Req /></label><input id="eb-nm" autoComplete="name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
          <div className="field"><label className="f" htmlFor="eb-ph">Phone number<Req /></label><input id="eb-ph" type="tel" inputMode="tel" autoComplete="tel" required value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></div>
          <div className="field"><label className="f" htmlFor="eb-em">Email <span className="mute">(optional)</span></label><input id="eb-em" type="email" inputMode="email" autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
          <div className="field"><label className="f" htmlFor="eb-no">Anything we should know <span className="mute">(optional)</span></label><input id="eb-no" maxLength={500} placeholder="For example: late arrival" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></div>
          <div className="pub-note"><b>{pick.name}</b> · {nights} {nights === 1 ? "night" : "nights"} · {rupees(pick.total)} before GST<br />You pay at the hotel. {instant ? "Your booking is confirmed straight away." : "The hotel confirms your booking after you send it."}</div>
          {eng.policy && <p className="sm mute">{eng.policy}</p>}
          <Err text={error} />
          <button className="btn" style={{ width: "100%" }} disabled={busy}>{busy ? "Sending…" : instant ? "Confirm booking" : "Send request"}</button>
        </form>
      )}
    </Shell>
  );
}

// ─────────────────────────── self check-in ───────────────────────────
const FOREIGN_SECTIONS: Array<{ title: string; fields: Array<[keyof FormCData, string, "text" | "date"]> }> = [
  { title: "About you", fields: [["dob", "Date of birth", "date"], ["home_address", "Address in your home country", "text"]] },
  { title: "Passport and visa", fields: [["passport_expiry", "Passport expiry date", "date"], ["visa_no", "Visa number", "text"], ["visa_type", "Visa type", "text"], ["visa_expiry", "Visa expiry date", "date"]] },
  { title: "Your trip", fields: [["arrived_from", "Arriving from (city or country)", "text"], ["arrival_date", "Date you arrived in India", "date"], ["arrival_port", "Airport or port of arrival", "text"], ["purpose", "Purpose of visit", "text"], ["next_destination", "Next destination", "text"]] },
];

export function PublicCheckinPage({ api, token }: { api: PublicApi; token: string }) {
  const [info, setInfo] = useState<PreCheckinInfo | null | undefined>(undefined);
  const [f, setF] = useState({ id_type: "" as GuestIdType | "", id_number: "", foreign: false, nationality: "", arrival_time: "" });
  const [c, setC] = useState<FormCData>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  useEffect(() => { api.preCheckinGet(token).then(setInfo).catch(() => setInfo(null)); }, [api, token]);

  if (info === undefined) return <Shell title="Loading…"><p className="mute">One moment.</p></Shell>;
  if (info === null) return <Shell title="Link not found"><div className="card"><p>This check-in link is not valid. Please ask the hotel for a new one.</p></div></Shell>;
  if (!info.open) return <Shell title={info.hotel}><div className="card"><p>This booking is already checked in, so the link is closed. Please speak to the front desk if you need anything.</p></div></Shell>;
  if (sent) return <Shell title="Thank you"><div className="card"><p style={{ marginTop: 0 }}><b>{info.hotel} has your details.</b></p><p>When you arrive, just show your {f.id_type ? ID_TYPES.find((t) => t.value === f.id_type)?.label : "ID"} at the front desk and your check-in will be quick.</p></div></Shell>;

  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  const pickForeign = (foreign: boolean) => set({ foreign, id_type: foreign && (f.id_type === "" || f.id_type === "aadhaar") ? "passport" : !foreign && f.id_type === "passport" ? "" : f.id_type });
  const send = async (e: React.FormEvent) => {
    e.preventDefault(); setError("");
    if (!f.id_type) return setError("Please choose your ID type.");
    if (!f.id_number.trim()) return setError("Please enter your ID number.");
    if (f.foreign && !f.nationality.trim()) return setError("Please enter your nationality.");
    setBusy(true);
    try { await api.preCheckinSave(token, { id_type: f.id_type, id_number: f.id_number.trim(), is_foreign: f.foreign, nationality: f.foreign ? f.nationality.trim() : undefined, arrival_time: f.arrival_time || undefined, form_c: f.foreign ? c : undefined }); setSent(true); window.scrollTo?.(0, 0); }
    catch (x) { setError((x as Error).message); } finally { setBusy(false); }
  };
  return (
    <Shell title={`Welcome, ${info.guest}`} sub={`${info.hotel} · ${fmt(info.check_in)} to ${fmt(info.check_out)}`}>
      <form className="card" onSubmit={send} noValidate>
        <p className="sm mute" style={{ margin: "0 0 14px" }}>Fill this in before you arrive so check-in takes a minute. It goes only to the hotel.{info.done_at ? " You have sent this before; sending again replaces it." : ""}</p>
        <h2 className="pub-h">Who is checking in?</h2>
        <div className="pub-seg" role="group" aria-label="Guest type">
          <button type="button" className={"tog" + (!f.foreign ? " on" : "")} aria-pressed={!f.foreign} onClick={() => pickForeign(false)}>Indian guest</button>
          <button type="button" className={"tog" + (f.foreign ? " on" : "")} aria-pressed={f.foreign} onClick={() => pickForeign(true)}>Foreign guest</button>
        </div>
        <h2 className="pub-h">Your ID</h2>
        <div className="field"><label className="f" htmlFor="pc-ty">ID proof<Req /></label>
          <select id="pc-ty" value={f.id_type} onChange={(e) => set({ id_type: e.target.value as GuestIdType | "" })}><option value="">Choose</option>{ID_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select></div>
        <div className="field"><label className="f" htmlFor="pc-no">{f.id_type ? ID_TYPES.find((t) => t.value === f.id_type)?.label + " number" : "ID number"}<Req /></label><input id="pc-no" autoComplete="off" autoCapitalize="characters" value={f.id_number} onChange={(e) => set({ id_number: e.target.value })} /></div>
        {f.foreign && (
          <div className="field"><label className="f" htmlFor="pc-na">Nationality<Req /></label><input id="pc-na" list="pc-countries" autoComplete="country-name" value={f.nationality} onChange={(e) => set({ nationality: e.target.value })} />
            <datalist id="pc-countries">{COUNTRIES.map((x) => <option key={x} value={x} />)}</datalist></div>
        )}
        <div className="field"><label className="f" htmlFor="pc-ar">When do you expect to arrive? <span className="mute">(optional)</span></label><input id="pc-ar" type="time" value={f.arrival_time} onChange={(e) => set({ arrival_time: e.target.value })} /></div>
        {f.foreign && (
          <>
            <div className="pub-note">Hotels in India must report every foreign guest. Fill in what you can now. Anything left blank, the front desk will ask for when you arrive.</div>
            {FOREIGN_SECTIONS.map((s) => (
              <fieldset key={s.title} className="pub-set"><legend className="pub-h">{s.title}</legend>
                {s.fields.map(([k, label, type]) => (
                  <div className="field" key={k}><label className="f" htmlFor={"pc-" + k}>{label}</label><input id={"pc-" + k} type={type} value={c[k] ?? ""} onChange={(e) => setC({ ...c, [k]: e.target.value })} /></div>
                ))}
              </fieldset>
            ))}
          </>
        )}
        <Err text={error} />
        <button className="btn" style={{ width: "100%" }} disabled={busy}>{busy ? "Sending…" : "Send to the hotel"}</button>
      </form>
    </Shell>
  );
}
