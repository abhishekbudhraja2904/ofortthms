// Banquet: hall calendar, events with per-plate or fixed pricing, advances, and the final GST bill (BQ series).
import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { DataApi } from "../data/api.ts";
import { SLOTS } from "../domain/types.ts";
import type { BanquetEvent, BanquetEventDetail, BanquetEventInput, BanquetSlot, Hall, HallInput, PaymentMode, StaffRole } from "../domain/types.ts";
import { todayIn } from "../domain/availability.ts";
import { Modal, useAction, useToast } from "./kit.tsx";
import { InvoiceView, money } from "./Billing.tsx";
import { Sheet } from "./CheckIn.tsx";
import { NewGroupSheet, GroupSheet } from "./Groups.tsx";
import { AdvancePanel } from "./Advance.tsx";
import type { GroupBrief, GroupInfo } from "../domain/types.ts";
import { HoldButton } from "./fx.tsx";

const newKey = () => Math.random().toString(36).slice(2) + Date.now().toString(36);
const r2 = (n: number) => Math.round(n * 100) / 100;
const slotLabel = (s: BanquetSlot) => SLOTS.find((x) => x.value === s)!.label;
const t12 = (t: string) => { const [h, m] = t.split(":").map(Number); return `${((h + 11) % 12) + 1}${m ? ":" + String(m).padStart(2, "0") : ""} ${h < 12 ? "am" : "pm"}`; };
const dayName = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const addD = (d: string, n: number) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const overlaps = (a: { hall_id: string; event_date: string; start_time: string; end_time: string; id?: string }, b: BanquetEvent) =>
  a.id !== b.id && b.status !== "cancelled" && a.hall_id === b.hall_id && a.event_date === b.event_date && b.start_time < a.end_time && a.start_time < b.end_time;

export function BanquetPage({ api, role }: { api: DataApi; role: StaffRole | null }) {
  const canHalls = role === null || role === "owner" || role === "manager";
  const [tab, setTab] = useState<"events" | "halls">("events");
  return (
    <div>
      <div className="pagetabs" role="tablist">
        <button role="tab" aria-selected={tab === "events"} className={tab === "events" ? "on" : ""} onClick={() => setTab("events")}>Events</button>
        {canHalls && <button role="tab" aria-selected={tab === "halls"} className={tab === "halls" ? "on" : ""} onClick={() => setTab("halls")}>Halls</button>}
      </div>
      {tab === "events" ? <Events api={api} canHalls={canHalls} goHalls={() => setTab("halls")} /> : <HallsEditor api={api} />}
    </div>
  );
}

function Events({ api, canHalls, goHalls }: { api: DataApi; canHalls: boolean; goHalls: () => void }) {
  const today = todayIn();
  const [halls, setHalls] = useState<Hall[] | null>(null);
  const [events, setEvents] = useState<BanquetEvent[]>([]);
  const [hall, setHall] = useState<string | null>(null);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [open, setOpen] = useState<string | null>(null);
  const [form, setForm] = useState<Partial<BanquetEventInput> | null>(null);
  const [err, setErr] = useState("");

  const [heldEv, setHeldEv] = useState<BanquetEvent[]>([]);
  const load = useCallback(async () => {
    try {
      const [h, e] = await Promise.all([api.listHalls(), api.listBanquetEvents({ from: addD(month + "-01", -7), to: addD(month + "-01", 75) })]);
      setHalls(h.filter((x) => x.active)); setEvents(e); setErr("");
      api.listBanquetEvents().then((all) => setHeldEv(all.filter((x) => x.status === "cancelled" && x.paid - x.kept_amount > 0.009))).catch(() => {});
    } catch (e) { setErr((e as Error).message); }
  }, [api, month]);
  useEffect(() => { load(); }, [load]);

  // Month grid starting on Monday.
  const days = useMemo(() => {
    const first = month + "-01";
    const dow = (new Date(first + "T12:00:00Z").getUTCDay() + 6) % 7;
    const start = addD(first, -dow);
    const out: string[] = [];
    for (let i = 0; i < 42; i++) { const d = addD(start, i); if (i >= 35 && d.slice(0, 7) !== month) break; out.push(d); }
    return out;
  }, [month]);
  const shown = events.filter((e) => e.status !== "cancelled" && (!hall || e.hall_id === hall));
  const upcoming = events.filter((e) => e.status !== "cancelled" && e.event_date >= today && e.event_date <= addD(today, 14));
  const shift = (n: number) => { const [y, m] = month.split("-").map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); setMonth(d.toISOString().slice(0, 7)); };
  const monthName = new Date(month + "-01T12:00:00Z").toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });

  if (halls && halls.length === 0)
    return (
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Add your halls first</h3>
        <p className="mute">Add each banquet hall or lawn once, with how many guests it holds. Then you can book events.</p>
        {canHalls ? <button className="btn" onClick={goHalls}>Add a hall</button> : <p className="mute">Ask the owner or manager to add the halls.</p>}
      </div>
    );

  return (
    <div>
      {err && <div className="banner bad" role="alert">{err}</div>}
      <div className="hkchips" role="group" aria-label="Halls">
        <button className={"hkchip" + (!hall ? " on" : "")} onClick={() => setHall(null)}>All halls</button>
        {(halls ?? []).map((h) => <button key={h.id} className={"hkchip" + (hall === h.id ? " on" : "")} onClick={() => setHall(hall === h.id ? null : h.id)}>{h.name}</button>)}
        <span style={{ marginLeft: "auto", display: "flex", gap: 6, alignItems: "center" }}>
          <button className="btn sec sm" aria-label="Previous month" onClick={() => shift(-1)}>‹</button>
          <b style={{ minWidth: 130, textAlign: "center" }}>{monthName}</b>
          <button className="btn sec sm" aria-label="Next month" onClick={() => shift(1)}>›</button>
          <button className="btn sm" onClick={() => setForm({ hall_id: hall ?? halls?.[0]?.id, event_date: today })}>+ New event</button>
        </span>
      </div>

      <div className="bqgrid">
        <section className="card">
          <div className="bqcal">
            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} className="bqdow">{d}</div>)}
            {days.map((d) => {
              const evs = shown.filter((e) => e.event_date === d);
              return (
                <div key={d} className={"bqday" + (d.slice(0, 7) !== month ? " out" : "") + (d === today ? " today" : "")}
                  onClick={(e) => { if (e.target === e.currentTarget && d >= today) setForm({ hall_id: hall ?? halls?.[0]?.id, event_date: d }); }}>
                  <span className="bqnum">{Number(d.slice(8))}</span>
                  {evs.map((e) => (
                    <button key={e.id} className={"bqtag " + e.status} onClick={() => setOpen(e.id)} title={`${e.name} · ${e.hall} · ${t12(e.start_time)}–${t12(e.end_time)}`}>
                      {e.name}
                    </button>
                  ))}
                </div>
              );
            })}
          </div>
          <p className="mute sm" style={{ marginBottom: 0 }}><span className="bqtag confirmed" style={{ display: "inline" }}>Confirmed</span> blocks the hall. <span className="bqtag enquiry" style={{ display: "inline" }}>Enquiry</span> only holds the date as a warning. Click a free day to book it.</p>
        </section>
        <section className="card">
          <h3 style={{ marginTop: 0 }}>Next 2 weeks</h3>
          {upcoming.length === 0 && <p className="mute">No events coming up.</p>}
          {upcoming.map((e) => (
            <button key={e.id} className="bqrow" onClick={() => setOpen(e.id)}>
              <span><b>{dayName(e.event_date)}</b> · {e.name}<br /><span className="mute sm">{e.hall} · {slotLabel(e.slot)} {t12(e.start_time)}–{t12(e.end_time)}{e.guests ? ` · ${e.guests} guests` : ""}</span></span>
              <span style={{ textAlign: "right" }}>
                <span className={"bqtag " + e.status} style={{ display: "inline-block" }}>{e.status === "confirmed" ? "Confirmed" : "Enquiry"}</span><br />
                {e.balance > 0 ? <span className="sm" style={{ color: "var(--red, #A32D2D)" }}>{money(e.balance)} due</span> : e.total > 0 ? <span className="sm mute">Paid</span> : <span className="sm mute">No price yet</span>}
              </span>
            </button>
          ))}
        </section>
        {heldEv.length > 0 && (
          <section className="card">
            <h3 style={{ marginTop: 0 }}>Money held on cancelled events</h3>
            <p className="mute sm" style={{ marginTop: 0 }}>Give it back or keep it. Open the event to decide.</p>
            {heldEv.map((e) => (
              <button key={e.id} className="bqrow" onClick={() => setOpen(e.id)}>
                <span><b>{dayName(e.event_date)}</b> · {e.name}<br /><span className="mute sm">{e.customer_name}{e.phone ? " · " + e.phone : ""}</span></span>
                <span style={{ textAlign: "right" }}><b>{money(e.paid - e.kept_amount)}</b><br /><span className="sm mute">held</span></span>
              </button>
            ))}
          </section>
        )}
      </div>

      {form && halls && <EventForm api={api} halls={halls} events={events} init={form} onClose={() => setForm(null)} onSaved={async (id) => { setForm(null); await load(); setOpen(id); }} />}
      {open && <EventSheet api={api} id={open} onClose={() => { setOpen(null); load(); }} onEdit={(e) => { setOpen(null); setForm(e); }} />}
    </div>
  );
}

function EventForm({ api, halls, events, init, onClose, onSaved }: { api: DataApi; halls: Hall[]; events: BanquetEvent[]; init: Partial<BanquetEventInput>; onClose: () => void; onSaved: (id: string) => void }) {
  const { busy, error, run } = useAction();
  const [f, setF] = useState<BanquetEventInput>({
    hall_id: halls[0].id, event_date: todayIn(), slot: "evening", start_time: "19:00", end_time: "23:30", name: "", event_type: "", customer_name: "", phone: "", guests: null, notes: "",
    ...init, client_ref: init.id ? undefined : newKey(),
  } as BanquetEventInput);
  const set = (p: Partial<BanquetEventInput>) => setF((x) => ({ ...x, ...p }));
  const pickSlot = (s: BanquetSlot) => { const d = SLOTS.find((x) => x.value === s)!; set({ slot: s, start_time: d.start, end_time: d.end }); };
  const hallCap = halls.find((h) => h.id === f.hall_id)?.capacity;
  const clash = events.filter((e) => overlaps(f, e));
  const save = () => run(async () => {
    if (!f.name.trim()) throw new Error("Enter the event's name, for example “Sharma wedding”.");
    if (!f.customer_name.trim()) throw new Error("Enter the customer's name.");
    if (!(f.end_time > f.start_time)) throw new Error("The end time must be after the start time.");
    onSaved(await api.saveBanquetEvent({ ...f, guests: f.guests || null }));
  });
  return (
    <Sheet title={init.id ? "Change event" : "New event"} onClose={onClose} foot={<button className="btn" disabled={busy} onClick={save}>{init.id ? "Save changes" : "Save as enquiry"}</button>}>
      <div className="field"><label className="f">Hall</label>
        <div className="hkchips">{halls.map((h) => <button key={h.id} className={"hkchip" + (f.hall_id === h.id ? " on" : "")} onClick={() => set({ hall_id: h.id })}>{h.name}{h.capacity ? ` · ${h.capacity}` : ""}</button>)}</div></div>
      <div className="field"><label className="f" htmlFor="bq-d">Date</label><input id="bq-d" type="date" value={f.event_date} onChange={(e) => set({ event_date: e.target.value })} /></div>
      <div className="field"><label className="f">Time</label>
        <div className="hkchips">{SLOTS.map((s) => <button key={s.value} className={"hkchip" + (f.slot === s.value ? " on" : "")} onClick={() => pickSlot(s.value)}>{s.label}</button>)}</div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <input aria-label="Start time" type="time" value={f.start_time} onChange={(e) => set({ start_time: e.target.value })} /> to
          <input aria-label="End time" type="time" value={f.end_time} onChange={(e) => set({ end_time: e.target.value })} />
        </div></div>
      {clash.map((c) => (
        <div key={c.id} className="banner" role="status">
          {c.status === "confirmed" ? `${c.hall} is already booked then for ${c.name} (confirmed). You can save this as an enquiry, but it can't be confirmed for this time.` : `Another enquiry is on the same time: ${c.name} (${c.customer_name}).`}
        </div>
      ))}
      <div className="field"><label className="f" htmlFor="bq-n">Event name</label><input id="bq-n" value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="Sharma wedding" /></div>
      <div className="field"><label className="f" htmlFor="bq-t">Type (optional)</label><input id="bq-t" list="bq-types" value={f.event_type ?? ""} onChange={(e) => set({ event_type: e.target.value })} placeholder="Wedding" />
        <datalist id="bq-types">{["Wedding", "Reception", "Engagement", "Birthday", "Anniversary", "Corporate", "Conference"].map((x) => <option key={x} value={x} />)}</datalist></div>
      <div className="field"><label className="f" htmlFor="bq-c">Customer name</label><input id="bq-c" value={f.customer_name} onChange={(e) => set({ customer_name: e.target.value })} /></div>
      <div className="field"><label className="f" htmlFor="bq-p">Phone</label><input id="bq-p" inputMode="tel" value={f.phone ?? ""} onChange={(e) => set({ phone: e.target.value })} /></div>
      <div className="field"><label className="f" htmlFor="bq-g">Guests</label><input id="bq-g" inputMode="numeric" value={f.guests ?? ""} onChange={(e) => set({ guests: Number(e.target.value.replace(/\D/g, "")) || null })} />
        {hallCap && f.guests && f.guests > hallCap ? <p className="sm" style={{ color: "var(--amberText)" }}>More than the hall holds ({hallCap}).</p> : null}</div>
      <div className="field"><label className="f" htmlFor="bq-o">Notes (optional)</label><input id="bq-o" value={f.notes ?? ""} onChange={(e) => set({ notes: e.target.value })} placeholder="Menu, decoration, DJ…" /></div>
      {error && <div className="banner" role="alert">{error}</div>}
    </Sheet>
  );
}

function EventSheet({ api, id, onClose, onEdit }: { api: DataApi; id: string; onClose: () => void; onEdit: (e: BanquetEventInput) => void }) {
  const toast = useToast();
  const { busy, error, setError, run } = useAction();
  const [e, setE] = useState<BanquetEventDetail | null>(null);
  const [adding, setAdding] = useState(false);
  const [paying, setPaying] = useState(false);
  const [settling, setSettling] = useState(false);
  const [billing, setBilling] = useState(false);
  const load = useCallback(async () => { try { setE(await api.getBanquetEvent(id)); } catch (x) { setError((x as Error).message); } }, [api, id, setError]);
  useEffect(() => { load(); }, [load]);
  if (!e) return <Sheet title="Event" onClose={onClose}>{error ? <div className="banner">{error}</div> : <p className="mute">Loading…</p>}</Sheet>;
  const closed = e.bill_status === "closed";
  const live = e.charges.filter((c) => !c.voided);
  const remove = (cid: string, name: string) => {
    const reason = window.prompt(`Why remove “${name}”?`, "Changed by the customer");
    if (reason) run(async () => { await api.removeBanquetItem(cid, reason); await load(); });
  };
  const status = (s: "confirmed" | "cancelled" | "enquiry") => run(async () => {
    if (s === "cancelled" && !window.confirm(e.paid > 0 ? `Cancel this event? ${money(e.paid)} was received; you can give it back or keep it afterwards.` : "Cancel this event?")) return;
    await api.setBanquetStatus(e.id, s); toast(s === "confirmed" ? "Event confirmed" : s === "cancelled" ? "Event cancelled" : "Back to enquiry"); await load();
  });
  const foot = closed ? undefined : (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, width: "100%" }}>
      {e.status !== "cancelled" && <button className="btn" disabled={busy} onClick={() => setPaying(true)}>{e.paid > 0 ? "Take payment" : "Take advance"}</button>}
      {e.status !== "cancelled" && e.total > 0 && e.balance <= 0.009 && <button className="btn sec" disabled={busy} onClick={() => setBilling(true)}>Make final bill and print</button>}
    </div>
  );
  return (
    <Sheet title={e.name} onClose={onClose} foot={foot}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "flex-start" }}>
        <div>
          <div><b>{dayName(e.event_date)}</b> · {e.hall}</div>
          <div className="mute sm">{slotLabel(e.slot)} {t12(e.start_time)}–{t12(e.end_time)}{e.guests ? ` · ${e.guests} guests` : ""}{e.event_type ? ` · ${e.event_type}` : ""}</div>
          <div className="mute sm">{e.customer_name}{e.phone ? " · " + e.phone : ""}</div>
          {e.notes && <div className="sm" style={{ marginTop: 4 }}>{e.notes}</div>}
        </div>
        <span className={"bqtag " + e.status}>{closed ? "Billed" : e.status === "confirmed" ? "Confirmed" : e.status === "cancelled" ? "Cancelled" : "Enquiry"}</span>
      </div>
      {!closed && e.status !== "cancelled" && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", margin: "10px 0" }}>
          {e.status === "enquiry" && <button className="btn sec sm" disabled={busy} onClick={() => status("confirmed")}>Confirm (block the hall)</button>}
          <button className="btn sec sm" onClick={() => onEdit({ id: e.id, hall_id: e.hall_id, event_date: e.event_date, slot: e.slot, start_time: e.start_time, end_time: e.end_time, name: e.name, event_type: e.event_type, customer_name: e.customer_name, phone: e.phone, guests: e.guests, notes: e.notes })}>Change date or details</button>
          <button className="btn sec sm" disabled={busy} onClick={() => status("cancelled")}>Cancel event</button>
        </div>
      )}
      {e.status === "cancelled" && !closed && <p className="sm"><button className="btn sec sm" disabled={busy} onClick={() => status("enquiry")}>Bring back as enquiry</button></p>}
      {e.status === "cancelled" && e.paid - e.kept_amount > 0.009 && (
        <div className="banner" style={{ margin: "10px 0" }}>
          <b>{money(e.paid - e.kept_amount)} is held</b> from this cancelled event.{" "}
          <button className="btn sm" onClick={() => setSettling(true)}>Give back or keep</button>
        </div>
      )}
      {e.status === "cancelled" && e.kept_amount > 0 && <p className="sm mute">{money(e.kept_amount)} was kept{e.paid - e.kept_amount <= 0.009 ? "; nothing else is held" : ""}.</p>}
      {settling && <SettleCancelled api={api} e={e} onClose={() => setSettling(false)} onDone={async () => { setSettling(false); await load(); }} />}
      {error && <div className="banner" role="alert">{error}</div>}

      {e.status !== "cancelled" && !closed && <RoomsForEvent api={api} e={e} onChanged={load} />}

      <div className="shlbl" style={{ marginTop: 12 }}>Price</div>
      {live.length === 0 && <p className="mute sm">No price yet. Add the plates and anything extra.</p>}
      <div className="rlines">
        {live.map((c) => (
          <div key={c.id} className="rline">
            <span>{c.description} <span className="mute sm">· GST {c.gst_rate}%</span></span><span>{money(c.amount)}</span>
            {!closed ? <button className="srchx" aria-label={"Remove " + c.description} disabled={busy} onClick={() => remove(c.id, c.description)}>×</button> : <span />}
          </div>
        ))}
      </div>
      {!closed && (adding ? <AddLine api={api} e={e} onDone={async () => { setAdding(false); await load(); }} onCancel={() => setAdding(false)} />
        : <button className="btn sec sm" onClick={() => setAdding(true)}>+ Add plates or an item</button>)}
      <div className="rsum" style={{ marginTop: 10 }}>
        <div><span>Before GST</span><span>{money(e.taxable)}</span></div>
        <div><span>GST</span><span>{money(e.tax)}</span></div>
        <div><span>Total</span><span>{money(e.total)}</span></div>
        <div><span>Received</span><span>{money(e.paid)}</span></div>
        <div className="big"><span>Balance</span><span>{money(e.balance)}</span></div>
      </div>
      {e.payments.length > 0 && <>
        <div className="shlbl" style={{ marginTop: 12 }}>Money received</div>
        {e.payments.map((p) => <div key={p.id} className="rline" style={{ gridTemplateColumns: "1fr auto" }}><span>{new Date(p.received_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })} · {p.mode.toUpperCase()}{p.reference ? " · " + p.reference : ""}{p.kind === "refund" ? " (refund)" : ""}</span><span>{money(p.amount)}</span></div>)}
      </>}
      {closed && e.invoice && <div style={{ marginTop: 12 }}><InvoiceView inv={e.invoice} details={[["Event", e.name], ["Date", dayName(e.event_date)], ["Hall", e.hall + " · " + slotLabel(e.slot) + " " + t12(e.start_time) + "–" + t12(e.end_time)], ...(e.guests ? [["Guests", String(e.guests)] as [string, string]] : [])]} received={e.payments.map((p) => ({ label: (p.kind === "refund" ? "Refunded " : "Received ") + (p.mode === "upi" ? "UPI" : p.mode), amount: p.kind === "refund" ? -p.amount : p.amount }))} balance={Math.max(e.balance, 0)} /><button className="btn" style={{ marginTop: 8 }} onClick={() => window.print()}>Print bill</button></div>}

      {paying && <PayEvent api={api} e={e} onClose={() => setPaying(false)} onDone={async (msg) => { setPaying(false); toast(msg); await load(); }} />}
      {billing && <FinalBill api={api} e={e} onClose={() => setBilling(false)} onDone={async (no) => { setBilling(false); toast("Bill " + no + " made"); await load(); }} />}
    </Sheet>
  );
}

function AddLine({ api, e, onDone, onCancel }: { api: DataApi; e: BanquetEventDetail; onDone: () => void; onCancel: () => void }) {
  const { busy, error, run } = useAction();
  const [mode, setMode] = useState<"plate" | "item">(e.charges.some((c) => !c.voided) ? "item" : "plate");
  const [what, setWhat] = useState("Veg plate");
  const [plates, setPlates] = useState(String(e.guests ?? ""));
  const [rate, setRate] = useState("");
  const [amount, setAmount] = useState("");
  const [gst, setGst] = useState("");
  const [key] = useState(newKey);
  const total = mode === "plate" ? r2((Number(plates) || 0) * (Number(rate) || 0)) : Number(amount) || 0;
  const add = () => run(async () => {
    if (!what.trim()) throw new Error(mode === "plate" ? "Enter what the plate is, for example “Veg plate”." : "Enter what the item is.");
    if (!(total > 0)) throw new Error(mode === "plate" ? "Enter the number of plates and the price per plate." : "Enter the amount.");
    if (gst.trim() === "" || !(Number(gst) >= 0 && Number(gst) <= 40)) throw new Error("Enter the GST % (0 to 40).");
    const description = mode === "plate" ? `${what.trim()} × ${Number(plates)} @ ${money(Number(rate))}` : what.trim();
    await api.addBanquetItem(e.id, { description, amount: total, gst_rate: Number(gst), category: mode === "plate" ? "food" : "service", client_ref: key });
    onDone();
  });
  return (
    <div className="bqadd">
      <div className="hkchips" style={{ marginBottom: 8 }}>
        <button className={"hkchip" + (mode === "plate" ? " on" : "")} onClick={() => { setMode("plate"); setWhat("Veg plate"); }}>Per plate</button>
        <button className={"hkchip" + (mode === "item" ? " on" : "")} onClick={() => { setMode("item"); setWhat(""); }}>Fixed amount</button>
      </div>
      <div className="field"><label className="f" htmlFor="bl-w">{mode === "plate" ? "Plate" : "Item"}</label><input id="bl-w" value={what} onChange={(x) => setWhat(x.target.value)} placeholder={mode === "plate" ? "Veg plate" : "Hall decoration"} /></div>
      {mode === "plate" ? (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <div className="field"><label className="f" htmlFor="bl-n">Plates</label><input id="bl-n" inputMode="numeric" value={plates} onChange={(x) => setPlates(x.target.value)} /></div>
          <div className="field"><label className="f" htmlFor="bl-r">Price per plate before GST (₹)</label><input id="bl-r" inputMode="decimal" value={rate} onChange={(x) => setRate(x.target.value)} /></div>
        </div>
      ) : <div className="field"><label className="f" htmlFor="bl-a">Amount before GST (₹)</label><input id="bl-a" inputMode="decimal" value={amount} onChange={(x) => setAmount(x.target.value)} /></div>}
      <div className="field"><label className="f" htmlFor="bl-g">GST %</label><input id="bl-g" inputMode="decimal" value={gst} onChange={(x) => setGst(x.target.value)} placeholder="Ask your accountant, then enter" /></div>
      {error && <div className="banner" role="alert">{error}</div>}
      <div style={{ display: "flex", gap: 8 }}>
        <button className="btn sm" disabled={busy} onClick={add}>Add {total > 0 ? money(total) : ""}</button>
        <button className="btn sec sm" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

function PayEvent({ api, e, onClose, onDone }: { api: DataApi; e: BanquetEventDetail; onClose: () => void; onDone: (msg: string) => void }) {
  const { busy, error, run } = useAction();
  const [mode, setMode] = useState<PaymentMode>("cash");
  const [amount, setAmount] = useState(e.balance > 0 ? String(e.balance) : "");
  const [ref, setRef] = useState("");
  const [key] = useState(newKey);
  const pay = () => run(async () => {
    const amt = Number(amount);
    if (!(amt > 0)) throw new Error("Enter the amount received.");
    if (e.total > 0 && amt > e.balance + 0.009) throw new Error(`That is more than the balance (${money(e.balance)}).`);
    await api.payBanquet(e.id, { mode, amount: amt, reference: ref || undefined, client_ref: key });
    let msg = `${money(amt)} received`;
    if (e.status === "enquiry") {
      try { await api.setBanquetStatus(e.id, "confirmed"); msg += " · event confirmed"; }
      catch (x) { msg += ". Not confirmed: " + (x as Error).message; }
    }
    onDone(msg);
  });
  return (
    <Modal title={(e.paid > 0 ? "Payment · " : "Advance · ") + e.name} onClose={onClose}>
      {e.total > 0 ? <p style={{ marginTop: 0 }}>Balance: <b>{money(e.balance)}</b></p> : <p className="mute" style={{ marginTop: 0 }}>No price added yet. You can still take an advance.</p>}
      <div className="hkchips">{(["cash", "upi", "card"] as PaymentMode[]).map((m) => <button key={m} className={"hkchip" + (mode === m ? " on" : "")} onClick={() => setMode(m)}>{m === "upi" ? "UPI" : m[0].toUpperCase() + m.slice(1)}</button>)}</div>
      <div className="field"><label className="f" htmlFor="bp-a">Amount received</label><input id="bp-a" inputMode="decimal" value={amount} onChange={(x) => setAmount(x.target.value)} autoFocus /></div>
      {mode !== "cash" && <div className="field"><label className="f" htmlFor="bp-r">Reference (optional)</label><input id="bp-r" value={ref} onChange={(x) => setRef(x.target.value)} /></div>}
      {e.status === "enquiry" && <p className="mute sm">Taking money confirms the event and blocks the hall.</p>}
      {error && <div className="banner" role="alert">{error}</div>}
      <button className="btn" disabled={busy} onClick={pay}>Receive {money(Number(amount) || 0)}</button>
    </Modal>
  );
}

function FinalBill({ api, e, onClose, onDone }: { api: DataApi; e: BanquetEventDetail; onClose: () => void; onDone: (no: string) => void }) {
  const { busy, error, run } = useAction();
  const [name, setName] = useState(e.customer_name);
  const [gstin, setGstin] = useState("");
  const make = () => run(async () => {
    if (gstin.trim() && !/^[0-9A-Z]{15}$/.test(gstin.trim().toUpperCase())) throw new Error("A GSTIN has 15 letters and numbers.");
    onDone(await api.finalBanquetBill(e.id, { customerName: name, customerGstin: gstin.trim().toUpperCase() || undefined }));
  });
  return (
    <Modal title="Final bill" onClose={onClose}>
      <p className="mute" style={{ marginTop: 0 }}>This makes the GST bill. After this the price can't be changed; corrections need a credit note.</p>
      <div className="field"><label className="f" htmlFor="fb-n">Bill in the name of</label><input id="fb-n" value={name} onChange={(x) => setName(x.target.value)} /></div>
      <div className="field"><label className="f" htmlFor="fb-g">GSTIN (optional)</label><input id="fb-g" value={gstin} onChange={(x) => setGstin(x.target.value)} /></div>
      {error && <div className="banner" role="alert">{error}</div>}
      <button className="btn" disabled={busy} onClick={make}>Make bill for {money(e.total)}</button>
    </Modal>
  );
}

function HallsEditor({ api }: { api: DataApi }) {
  const toast = useToast();
  const { busy, error, setError, run } = useAction();
  const [halls, setHalls] = useState<Hall[]>([]);
  const [edit, setEdit] = useState<HallInput | null>(null);
  const [cap, setCap] = useState("");
  const load = useCallback(() => api.listHalls().then(setHalls).catch((x) => setError((x as Error).message)), [api, setError]);
  useEffect(() => { load(); }, [load]);
  const start = (h: HallInput) => { setEdit({ ...h }); setCap(h.capacity ? String(h.capacity) : ""); setError(""); };
  const save = () => run(async () => {
    if (!edit) return;
    await api.saveHall({ ...edit, capacity: Number(cap) || null, sort: edit.id ? edit.sort : halls.length });
    toast(edit.id ? "Hall saved" : "Hall added"); setEdit(null); await load();
  });
  const del = (h: Hall) => { if (window.confirm(`Remove “${h.name}”?`)) run(async () => { await api.deleteHall(h.id); await load(); }); };
  return (
    <div className="card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div><h3 style={{ margin: 0 }}>Halls</h3><p className="mute sm" style={{ margin: "4px 0 0" }}>Banquet halls, lawns and party rooms that you book for events.</p></div>
        <button className="btn sm" onClick={() => start({ name: "", capacity: null, active: true, sort: 0 })}>+ Add hall</button>
      </div>
      {error && !edit && <div className="banner" role="alert">{error}</div>}
      <div style={{ marginTop: 12 }}>
        {halls.length === 0 && <p className="mute">No halls yet.</p>}
        {halls.map((h) => (
          <div key={h.id} className="rline menu" style={{ opacity: h.active ? 1 : 0.55 }}>
            <span>{h.name}</span>
            <span className="mute">{h.capacity ? `Up to ${h.capacity} guests` : ""}{h.active ? "" : " · Not in use"}</span>
            <span style={{ display: "flex", gap: 6 }}>
              <button className="btn sec sm" onClick={() => start(h)}>Edit</button>
              <HoldButton className="btn sec sm" disabled={busy} onConfirm={() => del(h)}>Remove</HoldButton>
            </span>
          </div>
        ))}
      </div>
      {edit && (
        <Sheet title={edit.id ? "Edit hall" : "Add a hall"} onClose={() => setEdit(null)} foot={<button className="btn" disabled={busy} onClick={save}>Save</button>}>
          <div className="field"><label className="f" htmlFor="hl-n">Name</label><input id="hl-n" value={edit.name} onChange={(x) => setEdit({ ...edit, name: x.target.value })} placeholder="Crystal hall" /></div>
          <div className="field"><label className="f" htmlFor="hl-c">How many guests it holds (optional)</label><input id="hl-c" inputMode="numeric" value={cap} onChange={(x) => setCap(x.target.value.replace(/\D/g, ""))} /></div>
          <label className="sm" style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={edit.active} onChange={(x) => setEdit({ ...edit, active: x.target.checked })} /> In use</label>
          {error && <div className="banner" role="alert">{error}</div>}
        </Sheet>
      )}
    </div>
  );
}

/** Guests of the event who stay in the hotel: the rooms live in a group, linked to this event. */
function RoomsForEvent({ api, e, onChanged }: { api: DataApi; e: BanquetEventDetail; onChanged: () => void }) {
  const [info, setInfo] = useState<GroupInfo | null>(null);
  const [booking, setBooking] = useState(false);
  const [open, setOpen] = useState(false);
  const [combined, setCombined] = useState(false);
  const [picking, setPicking] = useState(false);
  const toast = useToast();
  useEffect(() => { if (e.group_id) api.getGroup(e.group_id).then(setInfo).catch(() => {}); else setInfo(null); }, [api, e.group_id]);
  return (
    <>
      <div className="shlbl" style={{ marginTop: 12 }}>Rooms for this event</div>
      {!e.group_id ? (
        <>
          <p className="mute sm" style={{ marginTop: 0 }}>Guests staying over? Book their rooms here and keep it all together.</p>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button className="btn sec sm" onClick={() => setBooking(true)}>Book rooms for this event</button>
            <button className="btn sec sm" onClick={() => setPicking(true)}>Link a group already booked</button>
          </div>
        </>
      ) : (
        <>
          <p className="sm" style={{ marginTop: 0 }}><b>{info?.name ?? "Rooms"}</b> · {info?.billing === "lead" ? "one person pays for all" : "each room pays for itself"}</p>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button className="btn sec sm" onClick={() => setOpen(true)}>Open the rooms</button>
            <button className="btn sec sm" onClick={() => setCombined(true)}>One advance for hall and rooms</button>
          </div>
          <div style={{ marginTop: 8 }}><AdvancePanel api={api} target={{ group_id: e.group_id }} who={info?.name ?? e.name} /></div>
        </>
      )}
      {booking && <NewGroupSheet api={api} prefill={{ name: e.name, guest: e.customer_name, phone: e.phone ?? undefined, checkIn: e.event_date, checkOut: addD(e.event_date, 1), eventId: e.id }}
        onClose={() => setBooking(false)} onSaved={() => { setBooking(false); onChanged(); }} />}
      {open && e.group_id && <GroupSheet api={api} groupId={e.group_id} staff="" onClose={() => setOpen(false)} onChanged={onChanged} />}
      {picking && <PickGroup api={api} onClose={() => setPicking(false)} onPick={async (gid) => { await api.linkEventGroup(e.id, gid); setPicking(false); toast("Rooms linked to this event"); onChanged(); }} />}
      {combined && e.group_id && <CombinedAdvance api={api} e={e} groupId={e.group_id} onClose={() => setCombined(false)} onDone={() => { setCombined(false); toast("Advance received"); onChanged(); }} />}
    </>
  );
}

/** One amount from the customer, split between the hall and the rooms. */
function CombinedAdvance({ api, e, groupId, onClose, onDone }: { api: DataApi; e: BanquetEventDetail; groupId: string; onClose: () => void; onDone: () => void }) {
  const { busy, error, run } = useAction();
  const [mode, setMode] = useState<PaymentMode>("cash");
  const [total, setTotal] = useState("");
  const [hall, setHall] = useState("");
  const [ref, setRef] = useState("");
  const [k1] = useState(newKey); const [k2] = useState(newKey);
  const t = Number(total) || 0; const h = Math.min(Number(hall) || 0, t); const rooms = r2(t - h);
  const go = () => run(async () => {
    if (!(t > 0)) throw new Error("Enter the amount received.");
    if (h > 0) await api.payBanquet(e.id, { mode, amount: h, reference: ref || undefined, client_ref: k1 });
    if (rooms > 0) await api.takeAdvance({ group_id: groupId }, { mode, amount: rooms, reference: ref || undefined, client_ref: k2 });
    if (h > 0 && e.status === "enquiry") await api.setBanquetStatus(e.id, "confirmed").catch(() => {});
    onDone();
  });
  return (
    <Modal title="One advance for hall and rooms" onClose={onClose}>
      <div className="hkchips">{(["cash", "upi", "card"] as PaymentMode[]).map((m) => <button key={m} className={"hkchip" + (mode === m ? " on" : "")} onClick={() => setMode(m)}>{m === "upi" ? "UPI" : m[0].toUpperCase() + m.slice(1)}</button>)}</div>
      <div className="field"><label className="f" htmlFor="ca-t">Total received (₹)</label><input id="ca-t" inputMode="decimal" value={total} onChange={(x) => setTotal(x.target.value)} autoFocus /></div>
      <div className="field"><label className="f" htmlFor="ca-h">Of this, for the hall (₹)</label><input id="ca-h" inputMode="decimal" value={hall} onChange={(x) => setHall(x.target.value)} /></div>
      <p className="sm">Hall {money(h)} · Rooms {money(rooms)}</p>
      {mode !== "cash" && <div className="field"><label className="f" htmlFor="ca-r">Reference (optional)</label><input id="ca-r" value={ref} onChange={(x) => setRef(x.target.value)} /></div>}
      {error && <div className="banner" role="alert">{error}</div>}
      <button className="btn" disabled={busy || t <= 0} onClick={go}>Receive {money(t)}</button>
    </Modal>
  );
}

/** Choose a group booking that already exists, to tie to this event. */
function PickGroup({ api, onClose, onPick }: { api: DataApi; onClose: () => void; onPick: (groupId: string) => Promise<void> }) {
  const [groups, setGroups] = useState<GroupBrief[] | null>(null);
  const { busy, error, run } = useAction();
  useEffect(() => { api.listGroups().then(setGroups).catch(() => setGroups([])); }, [api]);
  const fmt = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
  return (
    <Modal title="Link a group already booked" onClose={onClose}>
      {groups === null && <p className="mute">Loading…</p>}
      {groups && groups.length === 0 && <p className="mute">No open group bookings that are free to link. A group can only be tied to one event.</p>}
      {groups?.map((g) => (
        <button key={g.id} className="bqrow" disabled={busy} onClick={() => run(() => onPick(g.id))}>
          <span><b>{g.name}</b><br /><span className="mute sm">{g.rooms} room{g.rooms === 1 ? "" : "s"} · {fmt(g.check_in)} to {fmt(g.check_out)}</span></span>
          <span className="sm mute">{g.billing === "lead" ? "One person pays" : "Each pays"}</span>
        </button>
      ))}
      {error && <div className="banner" role="alert">{error}</div>}
    </Modal>
  );
}

/** A cancelled event with money held: give some back, or keep some. */
function SettleCancelled({ api, e, onClose, onDone }: { api: DataApi; e: BanquetEventDetail; onClose: () => void; onDone: () => void }) {
  const held = Math.round((e.paid - e.kept_amount) * 100) / 100;
  const [keep, setKeep] = useState(false);
  const [amount, setAmount] = useState(held);
  const [mode, setMode] = useState<PaymentMode>("upi");
  const [ref, setRef] = useState("");
  const [note, setNote] = useState("");
  const [clientRef] = useState(newKey);
  const { busy, error, run } = useAction();
  const toast = useToast();
  const go = async () => {
    const ok = await run(async () => {
      if (keep) await api.keepBanquetMoney(e.id, amount, note || undefined);
      else await api.refundBanquet(e.id, { mode, amount, reference: ref || undefined, client_ref: clientRef });
      return true;
    });
    if (ok) { toast(keep ? "Money kept" : "Money given back"); onDone(); }
  };
  return (
    <Modal title={"Cancelled event: " + e.name} onClose={onClose}>
      <div className="hkchips">
        <button className={"hkchip" + (!keep ? " on" : "")} onClick={() => setKeep(false)}>Give back</button>
        <button className={"hkchip" + (keep ? " on" : "")} onClick={() => setKeep(true)}>Keep it</button>
      </div>
      <div className="field"><label className="f" htmlFor="sc-a">Amount (₹), up to {money(held)}</label><input id="sc-a" type="number" min={0} max={held} value={amount || ""} onChange={(x) => setAmount(Math.min(held, Number(x.target.value)))} /></div>
      {!keep ? (
        <>
          <div className="hkchips">{(["cash", "upi", "card"] as PaymentMode[]).map((m) => <button key={m} className={"hkchip" + (mode === m ? " on" : "")} onClick={() => setMode(m)}>{m === "upi" ? "UPI" : m[0].toUpperCase() + m.slice(1)}</button>)}</div>
          {mode !== "cash" && <div className="field"><label className="f" htmlFor="sc-r">Reference (optional)</label><input id="sc-r" value={ref} onChange={(x) => setRef(x.target.value)} /></div>}
          <p className="note">A refund needs the owner's approval when approvals are on.</p>
        </>
      ) : (
        <>
          <div className="field"><label className="f" htmlFor="sc-n">Why (optional)</label><input id="sc-n" value={note} onChange={(x) => setNote(x.target.value)} placeholder="Late cancellation" /></div>
          <p className="note">Keeping money needs the owner's approval when approvals are on.</p>
        </>
      )}
      {error && <div className="banner" role="alert">{error}</div>}
      <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 8 }}>
        <button className="btn sec" onClick={onClose}>Close</button>
        <button className={keep ? "btn red" : "btn"} disabled={busy || amount <= 0} onClick={go}>{keep ? "Keep " : "Give back "}{money(amount)}</button>
      </div>
    </Modal>
  );
}
