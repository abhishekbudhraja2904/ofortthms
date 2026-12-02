// Stage 1.8: day close. Count the cash, freeze the day's money, keep the figures. The owner can reopen a day, with a reason.
import React, { useCallback, useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { DayClose } from "../domain/types.ts";
import type { ReportData } from "../domain/report.ts";
import type { Day } from "../domain/types.ts";
import { todayIn } from "../domain/availability.ts";
import { money } from "./Billing.tsx";
import { fmtDay, Modal, useAction, useIsOffline, useToast } from "./kit.tsx";

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

export function DayClosePage({ api }: { api: DataApi }) {
  const offline = useIsOffline();
  const toast = useToast();
  const today = todayIn();
  const [day, setDay] = useState<Day>(today);
  const [closes, setCloses] = useState<DayClose[]>([]);
  const [rep, setRep] = useState<ReportData | null>(null);
  const [counted, setCounted] = useState("");
  const [openingF, setOpeningF] = useState("");
  const [petty, setPetty] = useState("");
  const [note, setNote] = useState("");
  const [reopen, setReopen] = useState<DayClose | null>(null);
  const [reason, setReason] = useState("");
  const [loadError, setLoadError] = useState("");
  const act = useAction();

  const load = useCallback(async () => {
    try {
      const [c, r] = await Promise.all([api.listDayCloses(60), api.getReport(day, day)]);
      setCloses(c); setRep(r); setLoadError("");
    } catch (e) { setLoadError((e as Error).message); }
  }, [api, day]);
  useEffect(() => { load(); }, [load]);

  const closed = closes.find((c) => c.business_date === day);
  const cashTaken = rep?.collected.by_mode.find((m) => m.mode === "cash")?.amount ?? 0;
  const num = (v: string) => (v.trim() === "" ? 0 : Number(v));
  const openingNum = num(openingF), pettyNum = num(petty);
  const extrasOk = !Number.isNaN(openingNum) && !Number.isNaN(pettyNum) && openingNum >= 0 && pettyNum >= 0;
  const cashExpected = Math.round((cashTaken + (extrasOk ? openingNum - pettyNum : 0)) * 100) / 100;
  const prevClose = closes.filter((c) => c.business_date < day)[0];
  const countedNum = counted.trim() === "" ? null : Number(counted);
  const diff = countedNum === null || Number.isNaN(countedNum) ? null : Math.round((countedNum - cashExpected) * 100) / 100;

  const doClose = () => act.run(async () => {
    if (countedNum === null || Number.isNaN(countedNum) || countedNum < 0) throw new Error("Type the cash you counted (0 if none).");
    if (!extrasOk) throw new Error("The opening float and petty cash must be 0 or more.");
    await api.closeDay({ business_date: day, counted_cash: countedNum, opening_float: openingNum, petty_cash: pettyNum, note: note.trim() || undefined });
    setCounted(""); setNote(""); setOpeningF(""); setPetty(""); toast("Day closed");
    await load();
  });

  const doReopen = () => act.run(async () => {
    if (!reopen) return;
    await api.reopenDay(reopen.business_date, reason);
    setReopen(null); setReason(""); toast("Day reopened");
    await load();
  });

  return (
    <>
      <div className="top"><div><h1>Day close</h1><p className="mute">Count the cash, then close the day. Payments, invoices and extra charges for a closed day cannot be changed. Dates are India time.</p></div></div>

      {offline && <div className="banner">Day close needs the internet. It will work again once the connection is back.</div>}
      {loadError && <div className="banner" role="alert">{loadError} <button className="btn sm sec" onClick={load}>Try again</button></div>}

      <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 16 }}>
        <label className="sm mute" htmlFor="dc-day">Day</label>
        <input id="dc-day" type="date" style={{ width: 160 }} value={day} max={today} onChange={(e) => e.target.value && setDay(e.target.value)} />
      </div>

      {closed ? (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>{fmtDay(day)} is closed</h3>
          <p className="sm mute">Closed on {new Date(closed.closed_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</p>
          <Figures c={closed} />
          <div style={{ marginTop: 12 }}><button className="btn sec sm" disabled={offline} onClick={() => setReopen(closed)}>Reopen this day (owner only)</button></div>
        </div>
      ) : rep && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>{fmtDay(day)}{day === today ? " (today)" : ""}: not closed yet</h3>
          {rep.collected.by_mode.length === 0 && <p className="mute">No payments on this day.</p>}
          {rep.collected.by_mode.map((m) => <div className="sumrow" key={m.mode}><span>{cap(m.mode)}</span><span>{money(m.amount)}</span></div>)}
          <div className="sumrow t"><span>Total collected</span><span>{money(rep.collected.net)}</span></div>
          <div className="sumrow"><span>GST invoices issued</span><span>{rep.invoices.count} ({money(rep.invoices.total)})</span></div>
          <div className="sumrow"><span>Still owed by guests in house</span><span>{money(rep.dues.total)}</span></div>
          <hr />
          <div className="sumrow"><span>Cash taken in, minus refunds</span><span>{money(cashTaken)}</span></div>
          <div className="sumrow"><span>Cash the system expects in the drawer</span><span>{money(cashExpected)}</span></div>
          <p className="sm mute">Opening float plus cash taken in, minus refunds and petty cash paid out.</p>
          <div style={{ display: "grid", gap: 8, maxWidth: 380 }}>
            <label className="sm" htmlFor="dc-open">Opening float: cash in the drawer at the start of the day (₹)</label>
            <input id="dc-open" inputMode="decimal" value={openingF} onChange={(e) => setOpeningF(e.target.value)} placeholder="0" />
            {prevClose && <div className="sm mute">On {fmtDay(prevClose.business_date)} you counted {money(prevClose.summary.counted_cash)}. If that stayed in the drawer, it is today's float.</div>}
            <label className="sm" htmlFor="dc-petty">Petty cash paid out of the drawer today (₹)</label>
            <input id="dc-petty" inputMode="decimal" value={petty} onChange={(e) => setPetty(e.target.value)} placeholder="0" />
            <label className="sm" htmlFor="dc-cash">Cash you counted (₹)</label>
            <input id="dc-cash" inputMode="decimal" value={counted} onChange={(e) => setCounted(e.target.value)} placeholder="0" />
            {diff !== null && <div className={diff === 0 ? "sm mute" : "sm"} style={diff === 0 ? undefined : { color: "var(--red)" }}>
              {diff === 0 ? "Matches." : diff < 0 ? `Cash is short by ${money(-diff)}.` : `Cash is over by ${money(diff)}.`}</div>}
            <label className="sm" htmlFor="dc-note">Note (optional)</label>
            <input id="dc-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: 500 given to the cook, bill in the drawer" />
            {act.error && <div className="banner" role="alert">{act.error}</div>}
            <button className="btn" disabled={act.busy || offline || diff === null} onClick={doClose}>Close {fmtDay(day)}</button>
          </div>
        </div>
      )}

      <div className="card" style={{ marginTop: 16 }}>
        <h3 style={{ marginTop: 0 }}>Closed days</h3>
        {closes.length === 0 && <p className="mute">No day has been closed yet.</p>}
        {closes.map((c) => (
          <div className="arr" key={c.business_date}>
            <div><b>{fmtDay(c.business_date)}</b> <span className="sm mute">· collected {money(c.summary.net)} · cash {c.summary.difference === 0 ? "matched" : c.summary.difference < 0 ? `short ${money(-c.summary.difference)}` : `over ${money(c.summary.difference)}`}</span></div>
            <button className="btn sm sec" onClick={() => setDay(c.business_date)}>View</button>
          </div>
        ))}
      </div>

      {reopen && (
        <Modal title={`Reopen ${fmtDay(reopen.business_date)}`} onClose={() => { setReopen(null); setReason(""); }}>
          <p className="sm">Only the owner can do this. The reason is saved in the audit log with the old figures.</p>
          <label className="sm" htmlFor="dc-reason">Reason</label>
          <input id="dc-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          {act.error && <div className="banner" role="alert">{act.error}</div>}
          <div style={{ marginTop: 12 }}><button className="btn" disabled={act.busy || !reason.trim()} onClick={doReopen}>Reopen day</button></div>
        </Modal>
      )}
    </>
  );
}

function Figures({ c }: { c: DayClose }) {
  const s = c.summary;
  return (
    <>
      {s.by_mode.map((m) => <div className="sumrow" key={m.mode}><span>{cap(m.mode)}</span><span>{money(m.amount)}</span></div>)}
      <div className="sumrow t"><span>Total collected</span><span>{money(s.net)}</span></div>
      <div className="sumrow"><span>GST invoices issued</span><span>{s.invoices.count} ({money(s.invoices.total)})</span></div>
      <div className="sumrow"><span>Owed by guests in house at close</span><span>{money(s.dues_at_close)}</span></div>
      <hr />
      {(s.opening_float ?? 0) > 0 && <div className="sumrow"><span>Opening float</span><span>{money(s.opening_float!)}</span></div>}
      {(s.petty_cash ?? 0) > 0 && <div className="sumrow"><span>Petty cash paid out</span><span>{money(s.petty_cash!)}</span></div>}
      <div className="sumrow"><span>Cash expected</span><span>{money(s.expected_cash)}</span></div>
      <div className="sumrow"><span>Cash counted</span><span>{money(s.counted_cash)}</span></div>
      <div className="sumrow t"><span>{s.difference === 0 ? "Matched" : s.difference < 0 ? "Short" : "Over"}</span><span>{money(Math.abs(s.difference))}</span></div>
      {s.note && <p className="sm mute">Note: {s.note}</p>}
    </>
  );
}
