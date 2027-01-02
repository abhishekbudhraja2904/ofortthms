// The platform owner's page: every hotel, what it pays, when it is paid until, and the switch to stop it.
// Only a login listed as a platform admin gets any data here; everyone else is refused by the database.
import { BackupCard } from "./BackupCard.tsx";
import React, { useCallback, useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import { PhoneLocksAdmin } from "./PhoneKeys.tsx";
import { modulesOf, featuresOf, moduleRows } from "../domain/hls.ts";
import { type ChannexBookingsStatus, type ChannexRunResult, type ChannexSyncRow, type ChannexTestResult, type TtlockTestResult, type ServiceTeamForm, type TtlockSendResult, TtlockCardResult, type Feature, type PlatformHotel, type SubPaymentSummary, type SubscriptionState } from "../domain/types.ts";
import { addDays, nightsBetween, todayIn } from "../domain/availability.ts";
import { PasswordInput, useAction, useToast, fmtDay } from "./kit.tsx";
import { money } from "./Billing.tsx";
import { ActionButton, HoldButton, Switch, useFx } from "./fx.tsx";
import { FX_INFO, FX_KEYS, parseFx } from "../domain/fx.ts";
import type { FxKey } from "../domain/fx.ts";

export const STATE_WORD: Record<SubscriptionState, { label: string; cls: string }> = {
  ok: { label: "Paid", cls: "st-ready" },
  due_soon: { label: "Due soon", cls: "st-cleaning" },
  overdue: { label: "Overdue", cls: "st-cleaning" },
  read_only: { label: "On hold", cls: "st-ooo" },
};

/** The same day-of-month next month, or the last day of that month when it has no such day. */
export function addMonths(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}

// The amount is stored under the database key `monthly` (a free note for the platform owner); it is shown here as a yearly figure.
interface Draft { plan_code: string; monthly: string; valid_until: string; warn_days: string; grace_days: string; message: string }
const toDraft = (h: PlatformHotel): Draft => ({
  plan_code: h.plan_code ?? "", monthly: h.monthly == null ? "" : String(h.monthly), valid_until: h.valid_until ?? "",
  warn_days: String(h.warn_days ?? 30), grace_days: String(h.grace_days ?? 14), message: h.message ?? "",
});

/** The invitation text. It carries the temporary password, so it is only ever copied or opened in the person's own mail or WhatsApp. */
export function inviteText(i: { name: string; email: string; password: string }, url: string): string {
  return `Hello ${i.name.trim()},\n\nYour OFORTT HMS login is ready.\n\nLink: ${url}\nEmail: ${i.email.trim()}\nTemporary password: ${i.password}\n\nWhen you first sign in you will be asked to choose your own password.`;
}
/** A WhatsApp number as digits with the country code; a 10-digit Indian number gets 91 in front. */
export function waNumber(raw: string): string {
  const d = raw.replace(/\D/g, "").replace(/^0+/, "");
  return d.length === 10 ? "91" + d : d;
}

export function PlatformPage({ api }: { api: DataApi }) {
  const toast = useToast();
  const act = useAction();
  const [rows, setRows] = useState<PlatformHotel[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [d, setD] = useState<Draft | null>(null);
  const [daysTxt, setDaysTxt] = useState<string | null>(null);
  const [plan, setPlan] = useState("");
  const [feats, setFeats] = useState<Feature[]>([]);
  const [pw, setPw] = useState("");
  const [q, setQ] = useState("");
  const [delName, setDelName] = useState("");
  const [sortBy, setSortBy] = useState("name");
  const [only, setOnly] = useState("all");
  const addAct = useAction();
  const chx = useAction();
  const tt = useAction();
  const [ttRes, setTtRes] = useState<TtlockTestResult | null>(null);
  const ttSend = useAction();
  const [ttTo, setTtTo] = useState("");
  const [ttHours, setTtHours] = useState("2");
  const [ttLock, setTtLock] = useState("");
  const [ttSendRes, setTtSendRes] = useState<TtlockSendResult | null>(null);
  const cardAct = useAction();
  const [cardNo, setCardNo] = useState("");
  const [cardHours, setCardHours] = useState("2");
  const [cardLock, setCardLock] = useState("");
  const [cardLockTxt, setCardLockTxt] = useState("");
  const [cardRes, setCardRes] = useState<TtlockCardResult | null>(null);
  const [cardSaved, setCardSaved] = useState<{ cardId: number; lockId: number } | null>(null);
  const addTestCard = () => cardAct.run(async () => { setCardRes(null); const r = await api.ttlockTestCard({ action: "add", cardNumber: cardNo, hours: Number(cardHours), lockId: cardLock ? Number(cardLock) : Number(cardLockTxt.replace(/\D/g, "")) || undefined }); setCardRes(r); if (r.ok && r.cardId && r.lockId) setCardSaved({ cardId: r.cardId, lockId: r.lockId }); });
  const removeTestCard = () => cardAct.run(async () => { if (!cardSaved) return; const r = await api.ttlockTestCard({ action: "remove", cardId: cardSaved.cardId, lockId: cardSaved.lockId }); setCardRes(r); if (r.ok) setCardSaved(null); });
  const [chxRes, setChxRes] = useState<ChannexTestResult | null>(null);
  const runAct = useAction();
  const [runRes, setRunRes] = useState<ChannexRunResult | null>(null);
  const [sync, setSync] = useState<ChannexSyncRow[] | null>(null);
  const loadSync = useCallback(async () => { try { setSync(await api.channexSyncStatus()); } catch { /* the card still works without the list */ } }, [api]);
  const [bk, setBk] = useState<ChannexBookingsStatus | null>(null);
  const loadBk = useCallback(async () => { try { setBk(await api.channexBookingsStatus()); } catch { /* the card still works without the list */ } }, [api]);
  useEffect(() => { loadSync(); loadBk(); }, [loadSync, loadBk]);
  const runNow = () => runAct.run(async () => { setRunRes(null); setRunRes(await api.channexRunNow()); await loadSync(); await loadBk(); });
  const connectAct = useAction();
  const [connectRes, setConnectRes] = useState<{ id: string; ok: boolean; message: string } | null>(null);
  const connectChannex = (hotelId: string) => connectAct.run(async () => { setConnectRes(null); const r = await api.channexConnectHotel(hotelId); setConnectRes({ id: hotelId, ...r }); });
  const sendTtKey = () => ttSend.run(async () => { setTtSendRes(null); setTtSendRes(await api.ttlockSendTestKey(ttTo.trim(), Number(ttHours), ttLock ? Number(ttLock) : undefined)); });
  const testTtlock = () => tt.run(async () => { setTtRes(null); setTtRes(await api.ttlockTest()); });
  const testChannex = () => chx.run(async () => { setChxRes(null); setChxRes(await api.channexTest()); });
  const [nw, setNw] = useState({ name: "", email: "", password: "", phone: "" });
  const noTeam: ServiceTeamForm = { sales_name: "", sales_phone: "", service_name: "", service_phone: "" };
  const [nwTeam, setNwTeam] = useState<ServiceTeamForm>(noTeam);
  const [invite, setInvite] = useState<{ name: string; email: string; password: string; phone: string } | null>(null);
  const noHotel = { name: "", city: "", phone: "", gstin: "" };
  const [nwHotel, setNwHotel] = useState(noHotel);
  // A login the platform owner tried to use that already sits on another hotel's staff.
  const [taken, setTaken] = useState<{ id: string; hotel: string; email: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const addOwner = () => addAct.run(async () => {
    if (!nwHotel.name.trim()) throw new Error("Enter the hotel name.");
    if (nwHotel.gstin.trim() && !/^[0-9A-Za-z]{15}$/.test(nwHotel.gstin.trim())) throw new Error("A GSTIN has 15 letters and digits. Leave it blank if unsure.");
    // An email that already has a login is reused, as long as that login is not already a hotel's. It keeps its own password.
    const found = /^\S+@\S+\.\S+$/.test(nw.email.trim()) ? await api.adminFindLogin(nw.email) : null;
    setTaken(null);
    if (found?.hotel) setTaken({ id: found.id, hotel: found.hotel, email: nw.email.trim() });
    if (found?.hotel) throw new Error(`That login already belongs to ${found.hotel}. Use a different email for this hotel.`);
    if (found && !nw.name.trim()) throw new Error("Enter the owner's name.");
    const uid = found ? found.id : await api.adminCreateOwnerLogin(nw);
    let note = "";
    if (Object.values(nwTeam).some((v) => v.trim())) {
      try { if (!uid) throw new Error("no id"); await api.adminSetPendingTeam(uid, nwTeam); }
      catch (e) { note = ` The sales and service executives could not be saved (${(e as Error).message}). Add them on the hotel's row once it appears.`; }
    }
    try { if (!uid) throw new Error("no id"); await api.adminCreateHotel(uid, nwHotel, nw.name); }
    catch (e) { note += ` The hotel itself could not be added (${(e as Error).message}). The owner will see the full setup on first sign-in.`; }
    toast(found ? `${nwHotel.name.trim()} added. ${nw.email.trim()} already had a login, so it keeps its own password.${note}` : `${nwHotel.name.trim()} added, with a login for ${nw.name.trim()}.${note}`); setInvite(found ? null : { ...nw }); setNw({ name: "", email: "", password: "", phone: "" }); setNwTeam(noTeam); setNwHotel(noHotel); setAdding(false);
    await load();
  });

  const [sum, setSum] = useState<SubPaymentSummary | null>(null);
  const [showPays, setShowPays] = useState(false);
  const [payFor, setPayFor] = useState<string | null>(null);
  const [pay, setPay] = useState({ amount: "", months: "12", paid_on: "", note: "" });
  const loadSummary = useCallback(async () => { try { setSum(await api.adminPaymentSummary()); } catch { /* the list shows the error */ } }, [api]);
  useEffect(() => { loadSummary(); }, [loadSummary]);
  const load = useCallback(async () => {
    try { setRows(await api.adminListHotels()); setLoadError(""); } catch (e) { setLoadError((e as Error).message); }
  }, [api]);
  useEffect(() => { load(); }, [load]);

  const edit = (h: PlatformHotel) => { if (open === h.hotel_id) { setOpen(null); return; } setPayFor(null); setOpen(h.hotel_id); loadAmc(h.hotel_id); setDaysTxt(null); setD(toDraft(h)); setPlan(h.plan_code ?? ""); setFeats(h.features ?? []); setPw(""); setDelName(""); act.setError(""); };
  const resetOwner = (h: PlatformHotel) => act.run(async () => {
    await api.resetPassword(h.owner_user_id!, pw); toast(`${h.owner_name ?? "The owner"}'s password is changed`); setPw("");
  });
  const deleteHotel = (h: PlatformHotel) => act.run(async () => {
    if (delName.trim() !== h.name.trim()) throw new Error("Type the hotel's exact name to delete it.");
    await api.deleteHotel(h.hotel_id, delName);
    toast(`${h.name} is deleted`); setDelName(""); setOpen(null); await load();
  });
  const patchOf = (x: Draft) => {
    const wd = Number(x.warn_days), gd = Number(x.grace_days);
    if (!Number.isInteger(wd) || wd < 0 || wd > 90) throw new Error("Reminder days must be a whole number from 0 to 90.");
    if (!Number.isInteger(gd) || gd < 0 || gd > 180) throw new Error("Grace days must be a whole number from 0 to 180.");
    if (x.monthly.trim() !== "" && !(Number(x.monthly) >= 0)) throw new Error("The monthly amount must be a number.");
    return { plan_code: x.plan_code.trim() || undefined, monthly: x.monthly.trim() === "" ? null : Number(x.monthly),
      valid_until: x.valid_until || null, warn_days: wd, grace_days: gd, message: x.message.trim() || null };
  };
  const [amc, setAmc] = useState<{ live: boolean; until: string; code: string; team: ServiceTeamForm } | null>(null);
  const amcAct = useAction();
  const loadAmc = (id: string) => { setAmc(null); api.adminGetAmc(id).then((a) => setAmc({ live: a.live, until: a.until ?? "", code: a.code ?? "", team: a.team })).catch(() => setAmc(null)); };
  const saveAmc = (h: PlatformHotel, a: { live: boolean; until: string }) => amcAct.run(async () => { await api.adminSetAmc(h.hotel_id, a.live, a.until || null); await api.adminGetAmc(h.hotel_id).then((x) => setAmc({ live: x.live, until: x.until ?? "", code: x.code ?? "", team: x.team })); toast(`${h.name}: AMC perks ${a.live ? "switched on" : "switched off"}`); });
  const saveCode = (h: PlatformHotel, code: string) => amcAct.run(async () => { await api.adminSetAmcCode(h.hotel_id, code); loadAmc(h.hotel_id); toast(`${h.name}: AMC code saved`); });
  const saveTeam = (h: PlatformHotel, t: ServiceTeamForm) => amcAct.run(async () => { await api.adminSetTeam(h.hotel_id, t); loadAmc(h.hotel_id); toast(`${h.name}: executives saved`); });
  const saveFeatures = (h: PlatformHotel) => act.run(async () => { await api.adminSetFeatures(h.hotel_id, plan, feats); toast(`${h.name}: plan and features saved`); await load(); });
  const save = (h: PlatformHotel) => act.run(async () => { await api.adminSaveSubscription(h.hotel_id, patchOf(d!)); toast("Saved"); await load(); });
  const startPay = (h: PlatformHotel) => {
    if (payFor === h.hotel_id) { setPayFor(null); return; }
    setOpen(null); setPayFor(h.hotel_id); setPay({ amount: h.monthly == null ? "" : String(h.monthly), months: "12", paid_on: todayIn(), note: "" }); act.setError("");
  };
  const recordPay = (h: PlatformHotel) => act.run(async () => {
    const amount = Number(pay.amount);
    if (pay.amount.trim() === "" || !(amount >= 0)) throw new Error("Enter the amount you received.");
    const to = await api.adminRecordPayment(h.hotel_id, { amount, months: Number(pay.months), paid_on: pay.paid_on || null, note: pay.note.trim() || null });
    toast(`${h.name} is paid until ${fmtDay(to)}`); setPayFor(null); await load(); await loadSummary();
  });
  const removePay = (id: string, hotel: string) => act.run(async () => {
    if (!window.confirm(`Remove this payment from ${hotel} from the record? The hotel's paid-until date does not change.`)) return;
    await api.adminDeletePayment(id); await loadSummary();
  });
  const stop = (h: PlatformHotel) => act.run(async () => {
    if (!window.confirm(`Put ${h.name} on hold now? They can still look at everything, but new bookings, check-ins, keys and bills are switched off until you switch them back on.`)) return;
    await api.adminSaveSubscription(h.hotel_id, { status: "suspended" }); toast("On hold"); await load();
  });
  const resume = (h: PlatformHotel) => act.run(async () => { await api.adminSaveSubscription(h.hotel_id, { status: "active" }); toast("Switched on"); await load(); });

  // Alerts, worked out from the list: due today, overdue or on hold for non-payment, and in the last 30 days of the paid period.
  const withDate = (rows ?? []).filter((h) => h.valid_until && h.days_left != null && h.status !== "cancelled");
  const dueToday = withDate.filter((h) => h.days_left === 0);
  const late = withDate.filter((h) => (h.days_left as number) < 0).sort((a, b) => (a.days_left as number) - (b.days_left as number));
  const lastMonth = withDate.filter((h) => (h.days_left as number) >= 1 && (h.days_left as number) <= 30).sort((a, b) => (a.days_left as number) - (b.days_left as number));
  const alertRow = (h: PlatformHotel, text: string) => (
    <div key={h.hotel_id} className="arr" style={{ padding: "6px 0" }}>
      <div><b>{h.name}</b> <span className="sm mute">· {text}{h.monthly != null ? ` · ₹${h.monthly.toLocaleString("en-IN")}` : ""}{h.owner_name ? ` · ${h.owner_name}` : ""}</span></div>
      <button className="btn sm sec" onClick={() => { setQ(h.name); startPay(h); }}>Record payment</button>
    </div>
  );
  const needle = q.trim().toLowerCase();
  const kindOf = (h: PlatformHotel) => (h.status === "suspended" ? "hold" : h.state === "ok" ? "paid" : h.state === "due_soon" ? "soon" : "late");
  const until = (h: PlatformHotel) => h.valid_until ?? "";
  const byDate = (dir: 1 | -1) => (a: PlatformHotel, b: PlatformHotel) => (!until(a) ? 1 : !until(b) ? -1 : dir * until(a).localeCompare(until(b)));
  const SORTS: Record<string, (a: PlatformHotel, b: PlatformHotel) => number> = {
    name: (a, b) => a.name.localeCompare(b.name),
    soonest: byDate(1), latest: byDate(-1),
    rooms_hi: (a, b) => b.rooms - a.rooms, rooms_lo: (a, b) => a.rooms - b.rooms,
  };
  const shown = (rows ?? [])
    .filter((h) => !needle || [h.name, h.city, h.owner_name, h.owner_email].some((x) => (x ?? "").toLowerCase().includes(needle)))
    .filter((h) => only === "all" || kindOf(h) === only)
    .sort(SORTS[sortBy] ?? SORTS.name);
  return (
    <>
      <div className="top"><div><h1>All hotels</h1><p className="mute">Record payments, show a reminder on a hotel's screen, or put a hotel on hold. A reminder disappears as soon as you record the payment.</p></div></div>
      {invite && (() => {
        const url = location.origin + location.pathname;
        const text = inviteText(invite, url);
        const num = waNumber(invite.phone);
        return (
      <div className="card" style={{ marginBottom: 16 }}>
            <h3 style={{ marginTop: 0 }}>Send the invitation to {invite.name.trim()}</h3>
            <p className="sm mute">The login is ready. Nothing has been sent yet. Choose how to send it; the message opens in your own WhatsApp or email, ready for you to send.</p>
            <pre style={{ whiteSpace: "pre-wrap", font: "inherit", background: "var(--soft, rgba(127,127,127,.12))", borderRadius: 12, padding: 12, margin: "0 0 12px" }}>{text}</pre>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <a className="btn" href={`https://wa.me/${num}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">Send on WhatsApp</a>
              <a className="btn sec" href={`mailto:${encodeURIComponent(invite.email.trim())}?subject=${encodeURIComponent("Your OFORTT HMS login")}&body=${encodeURIComponent(text)}`}>Send by email</a>
              <button className="btn sec" onClick={() => { navigator.clipboard?.writeText(text).then(() => toast("Message copied"), () => toast("Could not copy. Select the text and copy it.")); }}>Copy message</button>
              <button className="btn sec" onClick={() => setInvite(null)}>Done</button>
            </div>
          </div>
        );
      })()}
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="arr" style={{ alignItems: "flex-start" }}>
          <div>
            <b>Money earned</b>
            <div style={{ display: "flex", gap: 28, flexWrap: "wrap", marginTop: 8 }}>
              <div><div className="sm mute">All time</div><div style={{ fontSize: 22, fontWeight: 700 }}>{money(sum?.total ?? 0)}</div></div>
              <div><div className="sm mute">This financial year{sum ? ` (${sum.fy_label})` : ""}</div><div style={{ fontSize: 22, fontWeight: 700 }}>{money(sum?.fy_total ?? 0)}</div></div>
              <div><div className="sm mute">This month</div><div style={{ fontSize: 22, fontWeight: 700 }}>{money(sum?.month_total ?? 0)}</div></div>
            </div>
            <div className="sm mute" style={{ marginTop: 6 }}>{sum ? `${sum.payments} ${sum.payments === 1 ? "payment" : "payments"} from ${sum.paying_hotels} ${sum.paying_hotels === 1 ? "hotel" : "hotels"}` : ""}</div>
          </div>
          <button className="btn sm sec" onClick={() => setShowPays(!showPays)}>{showPays ? "Hide payments" : "Recent payments"}</button>
        </div>
        {showPays && (
          <div style={{ marginTop: 12 }}>
            {sum && sum.recent.length === 0 && <p className="sm mute">No payments recorded yet.</p>}
            {(sum?.recent ?? []).map((x) => (
              <div key={x.id} className="arr" style={{ borderTop: "1px solid var(--line)", padding: "8px 0" }}>
                <div><b>{money(x.amount)}</b> <span className="sm mute">· {x.hotel} · {fmtDay(x.paid_on)} · {x.months === 12 ? "1 year" : x.months === 1 ? "1 month" : `${x.months} months`}{x.note ? ` · ${x.note}` : ""}</span></div>
                <HoldButton className="btn sm sec" disabled={act.busy} onConfirm={() => removePay(x.id, x.hotel)}>Remove</HoldButton>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="card" style={{ marginBottom: 16 }}>
        <b>Alerts</b>
        {rows && dueToday.length + late.length + lastMonth.length === 0 && <p className="sm mute" style={{ margin: "6px 0 0" }}>Nothing needs attention today.</p>}
        {dueToday.length > 0 && (<><div className="sm" style={{ marginTop: 10, fontWeight: 700, color: "var(--amberText)" }}>Due today ({dueToday.length})</div>{dueToday.map((h) => alertRow(h, "due today"))}</>)}
        {late.length > 0 && (<><div className="sm" style={{ marginTop: 10, fontWeight: 700, color: "var(--red)" }}>Overdue ({late.length})</div>{late.map((h) => alertRow(h, `${-(h.days_left as number)} ${-(h.days_left as number) === 1 ? "day" : "days"} late${h.state === "read_only" ? ", on hold" : ""}`))}</>)}
        {lastMonth.length > 0 && (<><div className="sm" style={{ marginTop: 10, fontWeight: 700 }}>In the last month of their plan ({lastMonth.length})</div>{lastMonth.map((h) => alertRow(h, `${h.days_left} ${h.days_left === 1 ? "day" : "days"} left, ends ${fmtDay(h.valid_until as string)}`))}</>)}
      </div>
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="arr"><div><b>TTLock connection</b><div className="sm mute">Checks that the HMS can reach our TTLock account (phone keys). It only reads the list of locks; it cannot open, add or change anything.</div></div><button className="btn" disabled={tt.busy} onClick={testTtlock}>{tt.busy ? "Testing…" : "Test TTLock connection"}</button></div>
        {tt.error && <div className="sm" style={{ marginTop: 8, color: "var(--bad, #b3261e)" }}>{tt.error}</div>}
        {ttRes && <div className="sm" style={{ marginTop: 8, fontWeight: 600, color: ttRes.ok ? "var(--ok, #1b7a3a)" : "var(--bad, #b3261e)" }}>{ttRes.message}</div>}
        {ttRes?.ok && ttRes.locks && ttRes.locks.length > 0 && <div className="sm mute" style={{ marginTop: 4 }}>{ttRes.locks.map((l) => l.name + (l.battery != null ? ` (battery ${l.battery}%)` : "")).join(", ")}</div>}
        <PhoneLocksAdmin api={api} hotels={rows ?? []} accountLocks={ttRes} />
        <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--line)" }}>
          <b>Send a test phone key</b>
          <div className="sm mute">Sends a real key for a limited time to another TTLock account (not the one that owns the lock). It then shows in that account's TTLock app.</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8, alignItems: "center" }}>
            <input style={{ flex: "1 1 220px" }} placeholder="Email or phone of the TTLock account" value={ttTo} onChange={(e) => setTtTo(e.target.value)} />
            {ttRes?.locks && ttRes.locks.length > 1 && <select value={ttLock} onChange={(e) => setTtLock(e.target.value)}><option value="">Pick a lock</option>{ttRes.locks.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>}
            <select value={ttHours} onChange={(e) => setTtHours(e.target.value)}>{[1, 2, 6, 24].map((h) => <option key={h} value={h}>{h} {h === 1 ? "hour" : "hours"}</option>)}</select>
            <button className="btn" disabled={ttSend.busy || ttTo.trim().length < 3} onClick={sendTtKey}>{ttSend.busy ? "Sending…" : "Send key"}</button>
          </div>
          {ttSend.error && <div className="sm" style={{ marginTop: 8, color: "var(--bad, #b3261e)" }}>{ttSend.error}</div>}
          {ttSendRes && <div className="sm" style={{ marginTop: 8, fontWeight: 600, color: ttSendRes.ok ? "var(--ok, #1b7a3a)" : "var(--bad, #b3261e)" }}>{ttSendRes.message}</div>}
        </div>
        <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--line)" }}>
          <b>Send a test card</b>
          <div className="sm mute">Adds one RFID card to a lock through the gateway, for a limited time. The gateway must be online and in the same TTLock account as the lock. Type the card's number with digits only.</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8, alignItems: "center" }}>
            <input style={{ flex: "1 1 220px" }} inputMode="numeric" placeholder="Card number (digits only)" value={cardNo} onChange={(e) => setCardNo(e.target.value)} />
            {(cardRes?.locks ?? ttRes?.locks ?? []).length > 1 && <select value={cardLock} onChange={(e) => setCardLock(e.target.value)}><option value="">Pick a lock</option>{(cardRes?.locks ?? ttRes?.locks ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>}
            <input style={{ flex: "0 1 150px" }} inputMode="numeric" placeholder="Lock number (if asked)" value={cardLockTxt} onChange={(e) => setCardLockTxt(e.target.value)} />
            <select value={cardHours} onChange={(e) => setCardHours(e.target.value)}>{[1, 2, 6, 24].map((h) => <option key={h} value={h}>{h} {h === 1 ? "hour" : "hours"}</option>)}</select>
            <button className="btn" disabled={cardAct.busy || cardNo.trim().length < 4} onClick={addTestCard}>{cardAct.busy ? "Working…" : "Add card"}</button>
            {cardSaved && <button className="btn sec" disabled={cardAct.busy} onClick={removeTestCard}>Remove this card</button>}
          </div>
          {cardAct.error && <div className="sm" style={{ marginTop: 8, color: "var(--bad, #b3261e)" }}>{cardAct.error}</div>}
          {cardRes && <div className="sm" style={{ marginTop: 8, fontWeight: 600, color: cardRes.ok ? "var(--ok, #1b7a3a)" : "var(--bad, #b3261e)" }}>{cardRes.message}</div>}
        </div>
      </div>
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="arr"><div><b>Channex connection</b><div className="sm mute">Checks that the HMS can reach our Channex account (online booking sites). It only reads; it changes nothing at Channex or at any hotel.</div></div><button className="btn" disabled={chx.busy} onClick={testChannex}>{chx.busy ? "Testing…" : "Test Channex connection"}</button></div>
        {chx.error && <div className="sm" style={{ marginTop: 8, color: "var(--bad, #b3261e)" }}>{chx.error}</div>}
        {chxRes && <div className="sm" style={{ marginTop: 8, fontWeight: 600, color: chxRes.ok ? "var(--ok, #1b7a3a)" : "var(--bad, #b3261e)" }}>{chxRes.message}</div>}
        {chxRes?.ok && chxRes.properties && chxRes.properties.length > 0 && <div className="sm mute" style={{ marginTop: 4 }}>{chxRes.properties.join(", ")}</div>}
        <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--line)" }}>
          <div className="arr"><div><b>Rooms and prices sent to Channex</b><div className="sm mute">Free rooms and prices go out by themselves every couple of minutes after a change, and everything is refreshed once a day. This button sends right now.</div></div><button className="btn sec" disabled={runAct.busy} onClick={runNow}>{runAct.busy ? "Sending…" : "Send to Channex now"}</button></div>
          {runAct.error && <div className="sm" style={{ marginTop: 8, color: "var(--bad, #b3261e)" }}>{runAct.error}</div>}
          {runRes && <div className="sm" style={{ marginTop: 8, fontWeight: 600, color: runRes.ok ? "var(--ok, #1b7a3a)" : "var(--bad, #b3261e)" }}>{runRes.message}</div>}
          {sync && sync.length > 0 && (
            <div style={{ marginTop: 8 }}>
              {sync.map((s) => (
                <div key={s.hotel_id} className="sm" style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "3px 0" }}>
                  <span>{s.name}</span>
                  <span className={s.last_error ? "" : "mute"} style={s.last_error ? { color: "var(--bad, #b3261e)" } : undefined}>
                    {s.last_error ? `Problem: ${s.last_error}` : s.last_ok_at ? `Sent ${new Date(s.last_ok_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}${s.pending ? ", changes waiting" : ""}` : "Not sent yet"}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
        <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--line)" }}>
          <b>Bookings from the booking sites</b>
          <div className="sm mute">New, changed and cancelled bookings are fetched every 10 minutes (or when you press the button above) and appear as reservations without a room number. {bk ? `${bk.received} brought in so far.` : ""}</div>
          {bk?.last_poll_at && <div className="sm mute" style={{ marginTop: 4 }}>Last checked {new Date(bk.last_poll_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}.</div>}
          {bk?.last_error && <div className="sm" style={{ marginTop: 4, color: "var(--bad, #b3261e)" }}>Problem: {bk.last_error}</div>}
          {bk && bk.recent.length > 0 && (
            <div style={{ marginTop: 8 }}>
              {bk.recent.map((x, i) => (
                <div key={i} className="sm" style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "3px 0" }}>
                  <span>{x.site ?? "Site"} {x.code ?? ""} · {x.status ?? ""} · {x.hotel ?? ""}</span>
                  <span className="mute">{x.result}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      <BackupCard api={api} />
      <LookAndFeel api={api} />
      <div className="card" style={{ marginBottom: 16 }}>
        {!adding && <div className="arr"><div><b>New hotel</b><div className="sm mute">Enter the hotel's name and details and the owner's login. The hotel shows in the list below straight away. The owner signs in, chooses their own password and only says how many rooms there are.</div></div><button className="btn" onClick={() => setAdding(true)}>Add hotel</button></div>}
        {adding && (
          <div style={{ maxWidth: 640 }}>
            <h3 style={{ marginTop: 0 }}>Add a hotel</h3>
            <div className="field"><label className="f" htmlFor="nh-hname">Hotel name</label><input id="nh-hname" value={nwHotel.name} onChange={(e) => setNwHotel({ ...nwHotel, name: e.target.value })} /></div>
            <div className="row">
              <div className="field"><label className="f" htmlFor="nh-hcity">City</label><input id="nh-hcity" value={nwHotel.city} onChange={(e) => setNwHotel({ ...nwHotel, city: e.target.value })} /></div>
            <div className="field"><label className="f" htmlFor="nh-hgst">GSTIN (optional)</label><input id="nh-hgst" maxLength={15} value={nwHotel.gstin} onChange={(e) => setNwHotel({ ...nwHotel, gstin: e.target.value.toUpperCase() })} placeholder="15 characters" /></div>
            </div>
            <div className="field"><label className="f" htmlFor="nh-name">Owner's name</label><input id="nh-name" value={nw.name} onChange={(e) => setNw({ ...nw, name: e.target.value })} /></div>
            <div className="row">
              <div className="field"><label className="f" htmlFor="nh-email">Owner's email</label><input id="nh-email" type="email" autoComplete="off" value={nw.email} onChange={(e) => setNw({ ...nw, email: e.target.value })} /></div>
              <div className="field"><label className="f" htmlFor="nh-pw">Temporary password</label><PasswordInput id="nh-pw" value={nw.password} onChange={(v) => setNw({ ...nw, password: v })} placeholder="At least 8 characters" /></div>
            </div>
            <div className="field"><label className="f" htmlFor="nh-phone">Owner's WhatsApp number (optional, only used to send the invitation)</label><input id="nh-phone" inputMode="tel" autoComplete="off" value={nw.phone} onChange={(e) => setNw({ ...nw, phone: e.target.value })} placeholder="10-digit mobile number" /></div>
            <div className="row">
              <div className="field"><label className="f" htmlFor="nh-sn">Sales executive's name</label><input id="nh-sn" value={nwTeam.sales_name} onChange={(e) => setNwTeam({ ...nwTeam, sales_name: e.target.value })} /></div>
              <div className="field"><label className="f" htmlFor="nh-sp">Sales executive's WhatsApp number</label><input id="nh-sp" inputMode="tel" value={nwTeam.sales_phone} onChange={(e) => setNwTeam({ ...nwTeam, sales_phone: e.target.value })} placeholder="10-digit mobile number" /></div>
            </div>
            <div className="row">
              <div className="field"><label className="f" htmlFor="nh-vn">Service executive's name</label><input id="nh-vn" value={nwTeam.service_name} onChange={(e) => setNwTeam({ ...nwTeam, service_name: e.target.value })} /></div>
              <div className="field"><label className="f" htmlFor="nh-vp">Service executive's WhatsApp number</label><input id="nh-vp" inputMode="tel" value={nwTeam.service_phone} onChange={(e) => setNwTeam({ ...nwTeam, service_phone: e.target.value })} placeholder="10-digit mobile number" /></div>
            </div>
            <p className="sm mute" style={{ marginBottom: 14 }}>Problem reports from this hotel go to its service executive, and card reorders and referrals go to its sales executive. You can change them later. After the login is made you can send the link, email and this password by WhatsApp or email. They will be asked to choose their own password at first sign-in.</p>
            {addAct.error && <div className="banner" role="alert">{addAct.error}</div>}
            {taken && taken.email === nw.email.trim() && (
              <div className="card" style={{ margin: "10px 0" }}>
                <p style={{ marginTop: 0 }}><b>{taken.email}</b> is on the staff of <b>{taken.hotel}</b>.</p>
                <p className="sm mute">You can take this login off that hotel's staff entirely. The login keeps working and keeps its password, and it can then be the owner of this new hotel. If it was {taken.hotel}'s only owner, that hotel is left without one until you add another.</p>
                <HoldButton className="btn sm" disabled={addAct.busy} onConfirm={() => addAct.run(async () => {
                  const was = await api.adminReleaseLogin(taken.id);
                  setTaken(null); addAct.setError(""); toast(`Taken off ${was}. Press Add hotel to go on.`); await load();
                })}>Remove it from {taken.hotel}'s staff</HoldButton>
              </div>
            )}
            <ActionButton busy={addAct.busy} onClick={addOwner}>{addAct.busy ? "Adding…" : "Add hotel"}</ActionButton>
            <button className="btn sec" style={{ marginLeft: 8 }} onClick={() => { setAdding(false); addAct.setError(""); }}>Cancel</button>
          </div>
        )}
      </div>
      {loadError && <div className="banner" role="alert">{loadError} <button className="btn sm sec" onClick={load}>Try again</button></div>}
      {act.error && open === null && <div className="banner" role="alert">{act.error}</div>}
      <div className="card">
        <div className="row" style={{ maxWidth: 820 }}>
          <div className="field" style={{ flex: 2 }}>
            <label className="f" htmlFor="pl-q">Search hotels</label>
            <input id="pl-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Hotel, city, owner or email" autoComplete="off" />
          </div>
          <div className="field">
            <label className="f" htmlFor="pl-sort">Sort by</label>
            <select id="pl-sort" value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
              <option value="name">Name (A to Z)</option>
              <option value="soonest">Paid until: soonest first</option>
              <option value="latest">Paid until: latest first</option>
              <option value="rooms_hi">Most rooms</option>
              <option value="rooms_lo">Fewest rooms</option>
            </select>
          </div>
          <div className="field">
            <label className="f" htmlFor="pl-only">Show</label>
            <select id="pl-only" value={only} onChange={(e) => setOnly(e.target.value)}>
              <option value="all">All hotels</option>
              <option value="paid">Paid up</option>
              <option value="soon">Due soon</option>
              <option value="late">Overdue</option>
              <option value="hold">On hold</option>
            </select>
          </div>
        </div>
        {rows && rows.length === 0 && <p className="mute">No hotels yet.</p>}
        {rows && rows.length > 0 && shown.length === 0 && <p className="mute">No hotel matches that.</p>}
        {shown.map((h) => {
          const w = STATE_WORD[h.state];
          return (
            <div key={h.hotel_id} style={{ borderTop: "1px solid var(--line)", padding: "12px 0" }}>
              <div className="arr" style={{ flexWrap: "wrap" }}>
                <div style={{ flex: "1 1 300px", minWidth: 0 }}>
                  <b>{h.name}</b> <span className="chip st-inhouse" style={{ marginLeft: 6 }}>{h.rooms} rooms</span> <span className={"chip " + w.cls} style={{ marginLeft: 6 }}>{w.label}</span>
                  <span className="chip st-arriving" style={{ marginLeft: 6, whiteSpace: "normal" }}>{[h.plan_code, moduleRows(h.features ?? []).filter((r) => r.on).map((r) => r.key === "hls" ? "HLS" : r.key === "hms" ? "HMS" : r.label.replace(/ \(.*\)/, "")).join(" + ")].filter(Boolean).join(" · ")}</span>
                  <div className="sm mute">
                    {[h.city, h.owner_name && `Owner ${h.owner_name}`, h.owner_email].filter(Boolean).join(" · ") || "No owner yet"}
                    {" · "}{h.status === "suspended" || h.status === "cancelled" ? "On hold" : h.valid_until ? `Paid until ${fmtDay(h.valid_until)}${h.days_left != null ? (h.days_left >= 0 ? ` (${h.days_left} days left)` : ` (${-h.days_left} days late)`) : ""}` : "No due date set"}
                    {h.monthly != null ? ` · ₹${h.monthly.toLocaleString("en-IN")} a year` : ""}
                  </div>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6, flex: "none" }}>
                  <button className="btn sm" disabled={act.busy} onClick={() => startPay(h)}>{payFor === h.hotel_id ? "Cancel" : "Record payment"}</button>
                  <button className="btn sm sec" onClick={() => edit(h)}>{open === h.hotel_id ? "Close" : "Details"}</button>
                  {h.status === "suspended" || h.status === "cancelled"
                    ? <button className="btn sm sec" disabled={act.busy} onClick={() => resume(h)}>Switch on</button>
                    : <button className="btn sm sec" disabled={act.busy} onClick={() => stop(h)}>Put on hold</button>}
                </div>
              </div>
              {payFor === h.hotel_id && (
                <div style={{ maxWidth: 640, marginTop: 12 }}>
                  <div className="row">
                    <div className="field"><label className="f" htmlFor={"pp-amt-" + h.hotel_id}>Amount received (₹)</label><input id={"pp-amt-" + h.hotel_id} inputMode="decimal" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} /></div>
                    <div className="field"><label className="f" htmlFor={"pp-mo-" + h.hotel_id}>Pays for</label>
                      <select id={"pp-mo-" + h.hotel_id} value={pay.months} onChange={(e) => setPay({ ...pay, months: e.target.value })}>
                        <option value="12">1 year</option><option value="6">6 months</option><option value="3">3 months</option><option value="1">1 month</option><option value="24">2 years</option>
                      </select>
                    </div>
                  </div>
                  <div className="row">
                    <div className="field"><label className="f" htmlFor={"pp-on-" + h.hotel_id}>Received on</label><input id={"pp-on-" + h.hotel_id} type="date" value={pay.paid_on} onChange={(e) => setPay({ ...pay, paid_on: e.target.value })} /></div>
                    <div className="field"><label className="f" htmlFor={"pp-note-" + h.hotel_id}>Note (optional)</label><input id={"pp-note-" + h.hotel_id} value={pay.note} onChange={(e) => setPay({ ...pay, note: e.target.value })} placeholder="UPI, bank transfer, cheque no." /></div>
                  </div>
                  <p className="sm mute" style={{ marginBottom: 12 }}>The paid-until date moves forward by that time, from its current end or from today if it has passed. A message you wrote for them is cleared.</p>
                  {act.error && <div className="banner" role="alert">{act.error}</div>}
                  <button className="btn" disabled={act.busy} onClick={() => recordPay(h)}>Record payment</button>
                </div>
              )}
              {open === h.hotel_id && d && (
                <div style={{ maxWidth: 640, marginTop: 12 }}>
                  <div className="row">
                    <div className="field"><label className="f" htmlFor={"pl-until-" + h.hotel_id}>Paid until (last covered day)</label><input id={"pl-until-" + h.hotel_id} type="date" value={d.valid_until} onChange={(e) => { setDaysTxt(null); setD({ ...d, valid_until: e.target.value }); }} /></div>
                    <div className="field"><label className="f" htmlFor={"pl-days-" + h.hotel_id}>Or days from today</label><input id={"pl-days-" + h.hotel_id} inputMode="numeric" value={daysTxt ?? (d.valid_until ? String(Math.max(0, nightsBetween(todayIn(), d.valid_until))) : "")} onChange={(e) => { const t = e.target.value.replace(/\D/g, "").slice(0, 4); setDaysTxt(t); if (t) setD({ ...d, valid_until: addDays(todayIn(), Number(t)) }); }} /></div>
                    <div className="field"><label className="f" htmlFor={"pl-grace-" + h.hotel_id}>Extra days before it stops</label><input id={"pl-grace-" + h.hotel_id} inputMode="numeric" value={d.grace_days} onChange={(e) => setD({ ...d, grace_days: e.target.value })} /></div>
                  </div>
                  <div className="field"><label className="f" htmlFor={"pl-msg-" + h.hotel_id}>Message on their screen (optional)</label><input id={"pl-msg-" + h.hotel_id} value={d.message} onChange={(e) => setD({ ...d, message: e.target.value })} placeholder="For example: Your account is on hold. Please call ..." /></div>
                  {act.error && <div className="banner" role="alert">{act.error}</div>}
                  <button className="btn" disabled={act.busy} onClick={() => save(h)}>Save</button>
                  <div className="pfeat">
                    <b>Plan and features</b>
                    <div className="field" style={{ marginTop: 8 }}><label className="f" htmlFor={"pl-plan-" + h.hotel_id}>Plan name (what you sold them)</label>
                      <input id={"pl-plan-" + h.hotel_id} value={plan} onChange={(e) => setPlan(e.target.value)} placeholder="Basic, Plus, Advanced" /></div>
                    <div className="sm mute" style={{ marginBottom: 6 }}>Modules switched on</div>
                    <div className="pfrow"><Switch checked disabled onChange={() => {}}>HLS: key cards, rooms and service <span className="sm mute">(always on)</span></Switch></div>
                    {(() => { const m = modulesOf(feats); const set = (patch: Partial<typeof m>) => setFeats(featuresOf({ ...m, ...patch }));
                      return <>
                        <div className="pfrow"><Switch checked={m.hms} onChange={(on) => set({ hms: on })}>HMS: reservations, billing, reports <span className="sm mute">(HLS stays on)</span></Switch></div>
                        <div className="pfrow"><Switch checked={m.restaurant} disabled={!m.hms} onChange={(on) => set({ restaurant: on })}>Restaurant {!m.hms && <span className="sm mute">(needs HMS)</span>}</Switch></div>
                        <div className="pfrow"><Switch checked={m.banquet} disabled={!m.hms} onChange={(on) => set({ banquet: on })}>Banquet {!m.hms && <span className="sm mute">(needs HMS)</span>}</Switch></div>
                        <div className="pfrow"><Switch checked={m.phoneKeys} onChange={(on) => set({ phoneKeys: on })}>Phone keys (Bluetooth locks)</Switch></div>
                        {m.phoneKeys && <p className="sm mute" style={{ margin: "4px 0 0" }}>With Phone keys on, guest key cards and the Card desk are switched off for this hotel. Staff cards stay.</p>}
                      </>; })()}
                    <p className="sm mute" style={{ margin: "8px 0" }}>Switching a feature off keeps its old records readable; only new entries stop.</p>
                    <button className="btn sec" disabled={act.busy} onClick={() => saveFeatures(h)}>Save plan and features</button>
                  </div>
                  <div className="pfeat">
                    <b>OFORTT AMC</b>
                    <p className="sm mute" style={{ margin: "6px 0 8px" }}>Switch on for hotels under AMC. Their Service tab then shows all the AMC perks: lock care reminders, video-call support, yearly report and free months for referrals.</p>
                    {!amc ? <div className="sm mute">Loading…</div> : (
                      <>
                        <div className="pfrow"><Switch checked={amc.live} disabled={amcAct.busy} onChange={(on) => saveAmc(h, { ...amc, live: on })}>AMC perks switched on</Switch></div>
                        <div className="field" style={{ marginTop: 8 }}><label className="f" htmlFor={"pl-amc-" + h.hotel_id}>AMC covered till (optional)</label>
                          <input id={"pl-amc-" + h.hotel_id} type="date" value={amc.until} onChange={(e) => setAmc({ ...amc, until: e.target.value })} /></div>
                        <button className="btn sm sec" disabled={amcAct.busy} onClick={() => saveAmc(h, amc)}>Save AMC date</button>
                        <div className="field" style={{ marginTop: 12 }}><label className="f" htmlFor={"pl-code-" + h.hotel_id}>AMC code (made automatically when AMC is first switched on)</label>
                          <input id={"pl-code-" + h.hotel_id} value={amc.code} placeholder="Switch AMC on to make one" onChange={(e) => setAmc({ ...amc, code: e.target.value })} />
                          <div className="sm mute" style={{ marginTop: 4 }}>This code is in every problem report the hotel sends on WhatsApp. Check it against the message to know the sender is under AMC.</div></div>
                        <button className="btn sm sec" disabled={amcAct.busy || !amc.code.trim()} onClick={() => saveCode(h, amc.code)}>Save code</button>
                        <div style={{ marginTop: 16 }}><b>Sales and service executives</b>
                          <div className="sm mute" style={{ margin: "4px 0 8px" }}>The hotel's problems go to its service executive on WhatsApp. Card reorders and referrals go to its sales executive. Leave a number empty to use the OFORT office number.</div>
                          <div className="row">
                            <div className="field"><label className="f" htmlFor={"pl-sn-" + h.hotel_id}>Sales executive's name</label><input id={"pl-sn-" + h.hotel_id} value={amc.team.sales_name} onChange={(e) => setAmc({ ...amc, team: { ...amc.team, sales_name: e.target.value } })} /></div>
                            <div className="field"><label className="f" htmlFor={"pl-sp-" + h.hotel_id}>Sales WhatsApp number</label><input id={"pl-sp-" + h.hotel_id} inputMode="tel" value={amc.team.sales_phone} onChange={(e) => setAmc({ ...amc, team: { ...amc.team, sales_phone: e.target.value } })} /></div>
                          </div>
                          <div className="row">
                            <div className="field"><label className="f" htmlFor={"pl-vn-" + h.hotel_id}>Service executive's name</label><input id={"pl-vn-" + h.hotel_id} value={amc.team.service_name} onChange={(e) => setAmc({ ...amc, team: { ...amc.team, service_name: e.target.value } })} /></div>
                            <div className="field"><label className="f" htmlFor={"pl-vp-" + h.hotel_id}>Service WhatsApp number</label><input id={"pl-vp-" + h.hotel_id} inputMode="tel" value={amc.team.service_phone} onChange={(e) => setAmc({ ...amc, team: { ...amc.team, service_phone: e.target.value } })} /></div>
                          </div>
                          <button className="btn sm sec" disabled={amcAct.busy} onClick={() => saveTeam(h, amc.team)}>Save executives</button>
                        </div>
                      </>
                    )}
                    {amcAct.error && <div className="sm" style={{ marginTop: 8, color: "var(--bad, #b3261e)" }}>{amcAct.error}</div>}
                  </div>
                  <div style={{ marginTop: 18, paddingTop: 14, borderTop: "1px solid var(--line)" }}>
                    <b>Online booking sites (Channex)</b>
                    <p className="sm mute" style={{ margin: "6px 0 8px" }}>Creates this hotel, its room types and a rate plan for each at Channex. Safe to press again: it only fills what is missing. It sends no prices or availability yet.</p>
                    <button className="btn sm sec" disabled={connectAct.busy} onClick={() => connectChannex(h.hotel_id)}>{connectAct.busy ? "Connecting…" : "Connect to Channex"}</button>
                    {connectAct.error && <div className="sm" style={{ marginTop: 8, color: "var(--bad, #b3261e)" }}>{connectAct.error}</div>}
                    {connectRes && connectRes.id === h.hotel_id && <div className="sm" style={{ marginTop: 8, fontWeight: 600, color: connectRes.ok ? "var(--ok, #1b7a3a)" : "var(--bad, #b3261e)" }}>{connectRes.message}</div>}
                  </div>
                  {h.owner_user_id && (
                    <div style={{ marginTop: 18, paddingTop: 14, borderTop: "1px solid var(--line)" }}>
                      <label className="f" htmlFor={"pl-pw-" + h.hotel_id}>Reset the owner's password ({h.owner_email ?? h.owner_name})</label>
                      <PasswordInput id={"pl-pw-" + h.hotel_id} value={pw} onChange={setPw} placeholder="New password, at least 8 characters" />
                      <p className="sm mute" style={{ margin: "8px 0" }}>The owner is signed out everywhere. Tell them the new password yourself.</p>
                      <button className="btn sm sec" disabled={act.busy || pw.length < 8} onClick={() => resetOwner(h)}>Set new password</button>
                    </div>
                  )}
                  <div style={{ marginTop: 18, paddingTop: 14, borderTop: "1px solid var(--line)" }}>
                    <b style={{ color: "var(--bad, #b3261e)" }}>Delete this hotel</b>
                    <p className="sm mute" style={{ margin: "6px 0 8px" }}>Removes {h.name} for good: its rooms, guests, bookings, bills, keys and staff access. This cannot be undone. The owner's login is kept. If the hotel is only behind on payment, use "Put on hold" instead.</p>
                    <label className="f" htmlFor={"pl-del-" + h.hotel_id}>Type the hotel's name to confirm</label>
                    <input id={"pl-del-" + h.hotel_id} value={delName} onChange={(e) => setDelName(e.target.value)} placeholder={h.name} autoComplete="off" style={{ maxWidth: 360 }} />
                    <div style={{ marginTop: 8 }}>
                      <button className="btn sm red" disabled={act.busy || delName.trim() !== h.name.trim()} onClick={() => deleteHotel(h)}>Delete {h.name} for good</button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}

/** Switch each look-and-feel effect on or off for every hotel. Anything not listed here stays on. */
export function LookAndFeel({ api }: { api: DataApi }) {
  const { saved, setSaved } = useFx();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const reduced = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const set = async (k: FxKey, on: boolean) => {
    const before = saved;
    setSaved({ ...saved, [k]: on }); setBusy(true); setErr("");
    try { setSaved(parseFx(await api.adminSetUiEffect(k, on))); }
    catch (e) { setSaved(before); setErr((e as Error).message); }
    finally { setBusy(false); }
  };
  const all = async (on: boolean) => { for (const k of FX_KEYS) if (saved[k] !== on) await set(k, on); };
  const onCount = FX_KEYS.filter((k) => saved[k]).length;
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="arr" style={{ borderBottom: 0, paddingTop: 0 }}>
        <div><b>Look and feel</b><div className="sm mute">Small animations that make the HMS feel finished. {onCount} of {FX_KEYS.length} are on, for every hotel. A device set to "reduce motion" never shows them.</div></div>
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn sm sec" disabled={busy || onCount === FX_KEYS.length} onClick={() => all(true)}>All on</button>
          <button className="btn sm sec" disabled={busy || onCount === 0} onClick={() => all(false)}>All off</button>
        </div>
      </div>
      {reduced && <p className="sm mute" style={{ margin: "0 0 8px" }}>This device is set to reduce motion, so you will not see them here. Hotels on other devices still do.</p>}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(300px,1fr))", gap: "10px 24px" }}>
        {FX_KEYS.map((k) => (
          <div key={k}>
            <Switch checked={saved[k]} disabled={busy} onChange={(on) => set(k, on)}><b>{FX_INFO[k].label}</b></Switch>
            <div className="sm mute" style={{ margin: "2px 0 0 54px" }}>{FX_INFO[k].blurb}</div>
          </div>
        ))}
      </div>
      {err && <div className="err" role="alert">{err}</div>}
    </div>
  );
}
