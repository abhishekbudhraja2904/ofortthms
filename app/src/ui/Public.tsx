// The two pages a GUEST opens, with no sign-in: the booking request page and the self check-in page.
// They talk to the PublicApi only, which can do four things and nothing else. Mobile first.
import React, { useEffect, useState } from "react";
import type { FormCData, GuestIdType, PreCheckinInfo, PublicApi, PublicHotel } from "../domain/types.ts";
import { ID_TYPES } from "./GuestIds.tsx";
import { addDays, todayIn } from "../domain/availability.ts";
export { parsePublicRoute } from "../domain/guestlinks.ts";

const fmt = (d: string) => new Date(d + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

function Shell({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <div className="main" style={{ maxWidth: 560, margin: "0 auto", padding: "24px 16px" }}>
      <h1 style={{ fontSize: 26 }}>{title}</h1>
      {sub && <p className="mute" style={{ marginTop: 4 }}>{sub}</p>}
      {children}
      <p className="sm mute" style={{ textAlign: "center", marginTop: 24 }}>Powered by OFORTT HMS</p>
    </div>
  );
}

// ─────────────────────────── booking request ───────────────────────────
export function PublicBookPage({ api, slug }: { api: PublicApi; slug: string }) {
  const [hotel, setHotel] = useState<PublicHotel | null | undefined>(undefined);
  const today = todayIn("Asia/Kolkata");
  const [f, setF] = useState({ name: "", phone: "", email: "", check_in: today, check_out: addDays(today, 1), adults: "2", room_type_id: "", note: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  useEffect(() => { api.publicHotel(slug).then(setHotel).catch(() => setHotel(null)); }, [api, slug]);

  if (hotel === undefined) return <Shell title="Loading…"><p className="mute">One moment.</p></Shell>;
  if (hotel === null) return <Shell title="Link not found"><p>This booking link is not valid. Please check it with the hotel.</p></Shell>;
  if (sent) return (
    <Shell title="Request sent">
      <div className="card"><p>Thank you, {f.name.split(" ")[0]}. {hotel.name} has your request for {fmt(f.check_in)} to {fmt(f.check_out)} and will message you on {f.phone} to confirm.</p>
        <p className="sm mute">Your room is not booked until the hotel confirms. No payment has been taken.</p></div>
    </Shell>
  );
  const send = async (e: React.FormEvent) => {
    e.preventDefault(); setError(""); setBusy(true);
    try { await api.submitBookRequest(slug, { name: f.name, phone: f.phone, email: f.email || undefined, check_in: f.check_in, check_out: f.check_out, adults: Number(f.adults) || 0, room_type_id: f.room_type_id || undefined, note: f.note || undefined }); setSent(true); }
    catch (x) { setError((x as Error).message); } finally { setBusy(false); }
  };
  return (
    <Shell title={hotel.name} sub={[hotel.city, "Ask for your dates. The hotel replies to confirm."].filter(Boolean).join(" · ")}>
      <form className="card" onSubmit={send}>
        <div className="row">
          <div className="field"><label className="f" htmlFor="pb-in">Check-in</label><input id="pb-in" type="date" min={today} value={f.check_in} onChange={(e) => setF({ ...f, check_in: e.target.value, check_out: e.target.value >= f.check_out ? addDays(e.target.value, 1) : f.check_out })} /></div>
          <div className="field"><label className="f" htmlFor="pb-out">Check-out</label><input id="pb-out" type="date" min={addDays(f.check_in, 1)} value={f.check_out} onChange={(e) => setF({ ...f, check_out: e.target.value })} /></div>
        </div>
        <div className="row">
          <div className="field"><label className="f" htmlFor="pb-ad">Guests</label><input id="pb-ad" inputMode="numeric" value={f.adults} onChange={(e) => setF({ ...f, adults: e.target.value })} /></div>
          <div className="field"><label className="f" htmlFor="pb-ty">Room type</label>
            <select id="pb-ty" value={f.room_type_id} onChange={(e) => setF({ ...f, room_type_id: e.target.value })}><option value="">Any</option>{hotel.room_types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
        </div>
        <div className="field"><label className="f" htmlFor="pb-nm">Your name</label><input id="pb-nm" autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
        <div className="field"><label className="f" htmlFor="pb-ph">Phone (WhatsApp)</label><input id="pb-ph" type="tel" autoComplete="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></div>
        <div className="field"><label className="f" htmlFor="pb-em">Email (optional)</label><input id="pb-em" type="email" autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
        <div className="field"><label className="f" htmlFor="pb-no">Anything we should know (optional)</label><input id="pb-no" maxLength={500} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></div>
        {error && <div className="banner" role="alert">{error}</div>}
        <button className="btn" style={{ width: "100%" }} disabled={busy}>{busy ? "Sending…" : "Send request"}</button>
        <p className="sm mute" style={{ marginTop: 10 }}>This sends a request only. Nothing is booked and no payment is taken.</p>
      </form>
    </Shell>
  );
}

// ─────────────────────────── self check-in ───────────────────────────
export function PublicCheckinPage({ api, token }: { api: PublicApi; token: string }) {
  const [info, setInfo] = useState<PreCheckinInfo | null | undefined>(undefined);
  const [f, setF] = useState({ id_type: "" as GuestIdType | "", id_number: "", foreign: false, nationality: "", arrival_time: "" });
  const [c, setC] = useState<FormCData>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  useEffect(() => { api.preCheckinGet(token).then(setInfo).catch(() => setInfo(null)); }, [api, token]);

  if (info === undefined) return <Shell title="Loading…"><p className="mute">One moment.</p></Shell>;
  if (info === null) return <Shell title="Link not found"><p>This check-in link is not valid. Please ask the hotel for a new one.</p></Shell>;
  if (!info.open) return <Shell title={info.hotel}><div className="card"><p>This booking is already checked in, so the link is closed. Please speak to the front desk if you need anything.</p></div></Shell>;
  if (sent) return <Shell title="Thank you"><div className="card"><p>{info.hotel} has your details. Show your ID at the front desk when you arrive and your check-in will be quick.</p></div></Shell>;
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  const send = async (e: React.FormEvent) => {
    e.preventDefault(); setError("");
    if (!f.id_type) return setError("Please choose your ID type.");
    if (!f.id_number.trim()) return setError("Please enter your ID number.");
    if (f.foreign && !f.nationality.trim()) return setError("Please enter your nationality.");
    setBusy(true);
    try { await api.preCheckinSave(token, { id_type: f.id_type, id_number: f.id_number.trim(), is_foreign: f.foreign, nationality: f.foreign ? f.nationality.trim() : undefined, arrival_time: f.arrival_time || undefined, form_c: f.foreign ? c : undefined }); setSent(true); }
    catch (x) { setError((x as Error).message); } finally { setBusy(false); }
  };
  return (
    <Shell title={`Welcome, ${info.guest}`} sub={`${info.hotel} · ${fmt(info.check_in)} to ${fmt(info.check_out)}`}>
      <form className="card" onSubmit={send}>
        <p className="sm mute" style={{ marginTop: 0, marginBottom: 14 }}>Fill this in before you arrive so check-in is quick. Your details go only to the hotel.{info.done_at ? " You have filled this before. Sending again replaces what you sent." : ""}</p>
        <div className="field"><label className="f" htmlFor="pc-ty">ID proof</label>
          <select id="pc-ty" value={f.id_type} onChange={(e) => set({ id_type: e.target.value as GuestIdType | "" })}><option value="">Choose</option>{ID_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select></div>
        <div className="field"><label className="f" htmlFor="pc-no">ID number</label><input id="pc-no" autoComplete="off" value={f.id_number} onChange={(e) => set({ id_number: e.target.value })} /></div>
        <div className="field"><label className="f" htmlFor="pc-ar">Expected arrival time (optional)</label><input id="pc-ar" type="time" value={f.arrival_time} onChange={(e) => set({ arrival_time: e.target.value })} /></div>
        <div className="field">
          <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" style={{ width: "auto" }} checked={f.foreign} onChange={(e) => set({ foreign: e.target.checked, id_type: e.target.checked && !f.id_type ? "passport" : f.id_type })} /> I am a foreign guest</label>
        </div>
        {f.foreign && (
          <>
            <div className="field"><label className="f" htmlFor="pc-na">Nationality</label><input id="pc-na" value={f.nationality} onChange={(e) => set({ nationality: e.target.value })} /></div>
            <p className="sm mute" style={{ margin: "0 0 12px" }}>Hotels in India must report foreign guests. Please add what you can.</p>
            {([["dob", "Date of birth", "date"], ["visa_no", "Visa number", "text"], ["visa_type", "Visa type", "text"], ["visa_expiry", "Visa expiry", "date"], ["passport_expiry", "Passport expiry", "date"],
               ["arrived_from", "Arriving from (place)", "text"], ["arrival_date", "Date you arrived in India", "date"], ["arrival_port", "Port of arrival", "text"], ["purpose", "Purpose of visit", "text"], ["next_destination", "Next destination", "text"], ["home_address", "Address in your home country", "text"]] as const).map(([k, label, type]) => (
              <div className="field" key={k}><label className="f" htmlFor={"pc-" + k}>{label}</label><input id={"pc-" + k} type={type} value={c[k] ?? ""} onChange={(e) => setC({ ...c, [k]: e.target.value })} /></div>
            ))}
          </>
        )}
        {error && <div className="banner" role="alert">{error}</div>}
        <button className="btn" style={{ width: "100%" }} disabled={busy}>{busy ? "Sending…" : "Send to the hotel"}</button>
      </form>
    </Shell>
  );
}
