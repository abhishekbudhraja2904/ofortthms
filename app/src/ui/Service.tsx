import React, { useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { DataApi } from "../data/api.ts";
import {
  CHECK_ITEMS, COMMON_PROBLEMS, GUIDES, PRODUCTS, batteryInfo, cardsLow, checkRequest, checksInfo, healthScore, openRequests, parseRooms,
  amcActive, amcLine, requestMessage, teamHello, teamNumber, todayIST, whatsappLink, yearlyReport, type ServiceRequest, type ServiceState,
} from "../domain/service.ts";
import { HotelCtx, useAction, useIsOffline, useToast } from "./kit.tsx";

const dayText = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const whenText = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

/** Loads the Service record and saves changes to it. Every Service page uses this. */
function useService(api: DataApi) {
  const offline = useIsOffline();
  const toast = useToast();
  const { busy, error, setError, run } = useAction();
  const [state, setState] = useState<ServiceState | null>(null);
  const [loadError, setLoadError] = useState("");
  const load = useCallback(async () => { try { setState(await api.getServiceState()); setLoadError(""); } catch (e) { setLoadError((e as Error).message); } }, [api]);
  useEffect(() => { load(); }, [load]);
  /** Applies a change, saves it, and shows the saved version. */
  const change = async (fn: (s: ServiceState) => void, message?: string) => {
    if (!state) return false;
    const next: ServiceState = JSON.parse(JSON.stringify(state)); fn(next);
    const ok = await run(async () => { await api.saveServiceState(next); return true; });
    if (ok) { setState(next); if (message) toast(message); }
    return !!ok;
  };
  const today = todayIST();
  return { state, offline, busy, error, setError, loadError, load, change, today };
}

function Head({ title, sub, offline, loadError, load, error }: { title: string; sub: string; offline: boolean; loadError: string; load: () => void; error: string }) {
  return (
    <>
      <div className="top"><div><h1>{title}</h1><p className="mute">{sub}</p></div></div>
      {offline && <div className="banner">This page needs the internet.</div>}
      {loadError && <div className="banner" role="alert">{loadError} <button className="btn sm sec" onClick={load}>Try again</button></div>}
      {error && <div className="banner bad" role="alert">{error}</div>}
    </>
  );
}

const STEPS: { key: ServiceRequest["status"]; label: string }[] = [{ key: "received", label: "Received" }, { key: "being_fixed", label: "Being fixed" }, { key: "solved", label: "Solved" }];
function Steps({ status }: { status: ServiceRequest["status"] }) {
  const at = STEPS.findIndex((s) => s.key === status);
  return <div className="svc-steps" aria-label={"Status: " + STEPS[at].label}>{STEPS.map((s, i) => <div key={s.key} className={"svc-step" + (i <= at ? " on" : "")}><i />{s.label}</div>)}</div>;
}

/** The OFORTT free AMC status, shown at the top of the Service pages. OFORTT switches it on; the hotel only sees it. */
const AMC_PERKS = [
  "Problem reports and video-call support, fixed without a visit",
  "Battery change reminders for every room",
  "3-monthly lock check reminders",
  "Card stock alert when your key cards run low",
  "Lock health score and room register",
  "Yearly lock care report",
  "1 free month for every hotel you refer",
];
function AmcCard({ s }: { s: ServiceState }) {
  if (!s.amc.live) return (
    <div className="card svc-amc"><div><b>OFORTT AMC</b><div className="mute">Not switched on for your hotel. Ask your OFORTT contact about AMC to get lock care reminders, the yearly report and more.</div></div></div>
  );
  return (
    <div className="card svc-amc live">
      <div style={{ flex: 1 }}>
        <b>OFORTT AMC is active</b><div className="mute">{s.amc.until ? `Covered till ${dayText(s.amc.until)}. ` : ""}Your AMC covers:</div>
        <ul style={{ margin: "8px 0 0", paddingLeft: 18 }}>{AMC_PERKS.map((p) => <li key={p}>{p}</li>)}</ul>
      </div>
      <span className="chip st-ready">Active</span>
    </div>
  );
}
/** true when the hotel's AMC is on, false when off, null while loading. Pages show the perks only when it is on. */
function useAmcOn(api: DataApi): boolean | null {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => { api.getServiceState().then((x) => setOn(!!x.amc.live)).catch(() => setOn(null)); }, [api]);
  return on;
}
function AmcLocked({ api, title }: { api: DataApi; title: string }) {
  const { state, offline, error, loadError, load } = useService(api);
  return (<><Head title={title} sub="Part of OFORTT AMC." offline={offline} loadError={loadError} load={load} error={error} />{state && <AmcCard s={state} />}</>);
}

// ─────────────────────────── Report a problem ───────────────────────────
export function ServiceRequestsPage({ api }: { api: DataApi }) {
  const { state, offline, busy, error, setError, loadError, load, change } = useService(api);
  const hotel = useContext(HotelCtx);
  const [f, setF] = useState({ product: PRODUCTS[0] as string, rooms: "", title: "", detail: "" });
  const [justSent, setJustSent] = useState<ServiceRequest | null>(null);
  const hotelName = hotel?.name ?? "our hotel";
  const today = todayIST();
  const covered = state ? amcActive(state, today) : true;
  const msg = (r: ServiceRequest) => requestMessage(hotelName, r, teamHello(state, "service"), state ? amcLine(state, today) : "");
  const toService = (text: string) => whatsappLink(text, teamNumber(state, "service"));

  const send = async () => {
    if (state && !amcActive(state, today)) return setError("Your hotel is not under AMC, so problems cannot be reported from here. Please contact your OFORTT sales executive.");
    const problem = checkRequest(f);
    if (problem) return setError(problem);
    const rec: ServiceRequest = { id: "svc-" + Date.now().toString(36), product: f.product, rooms: f.rooms.trim(), title: f.title.trim(), detail: f.detail.trim(), status: "received", created_at: new Date().toISOString(), solved_at: null, video_sent: false };
    // Open the WhatsApp tab straight away, while the tap still counts (browsers block tabs opened later), then point it at the message once the problem is saved.
    let wa: Window | null = null;
    try { wa = window.open("", "_blank"); } catch { /* blocked: the buttons below still work */ }
    if (await change((s) => { s.requests.unshift(rec); }, "Problem reported")) {
      setJustSent(rec); setF({ product: f.product, rooms: "", title: "", detail: "" });
      if (wa) { try { wa.location.href = toService(msg(rec)); } catch { wa.close(); } }
    } else if (wa) wa.close();
  };
  const markVideo = (id: string) => change((s) => { const r = s.requests.find((x) => x.id === id); if (r) r.video_sent = true; });
  const solve = (id: string) => change((s) => { const r = s.requests.find((x) => x.id === id); if (r) { r.status = "solved"; r.solved_at = new Date().toISOString(); } }, "Marked as solved");

  const open = state ? openRequests(state) : [];
  const solved = state ? state.requests.filter((r) => r.status === "solved") : [];
  const Buttons = ({ r }: { r: ServiceRequest }) => (
    <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
      <a className="btn sm" href={toService(msg(r))} target="_blank" rel="noreferrer" onClick={() => markVideo(r.id)}>Send video on WhatsApp</a>
      <a className="btn sm green" href={toService(`${teamHello(state, "service")}, ${hotelName} here. ${state ? amcLine(state, today) + ". " : ""}We need a video call about: ${r.title}${r.rooms ? " (rooms " + r.rooms + ")" : ""}.`)} target="_blank" rel="noreferrer">Video call</a>
    </div>
  );

  return (
    <>
      <Head title="Service" sub="Something wrong with a lock or the encoder? Most problems are fixed on a video call, so there is no waiting for a visit." offline={offline} loadError={loadError} load={load} error={error} />
      {state && <AmcCard s={state} />}

      {state && !covered && (
        <div className="card svc-due">
          <b>Your hotel is not under AMC</b>
          <p className="mute" style={{ margin: "6px 0 10px" }}>Problem reports are for hotels under OFORTT AMC. To get AMC, or to renew it, contact your OFORTT sales executive{state.team.sales?.name ? `, ${state.team.sales.name}` : ""}.</p>
          <a className="btn green sm" href={whatsappLink(`${teamHello(state, "sales")}, ${hotelName} would like to know about OFORTT AMC.`, teamNumber(state, "sales"))} target="_blank" rel="noreferrer">Message your sales executive</a>
        </div>
      )}
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Report a problem</h3>
        <div className="row">
          <div className="field"><label className="f" htmlFor="sv-prod">Which product</label>
            <select id="sv-prod" value={f.product} onChange={(e) => setF({ ...f, product: e.target.value })}>{PRODUCTS.map((p) => <option key={p}>{p}</option>)}</select></div>
          <div className="field"><label className="f" htmlFor="sv-rooms">Rooms (optional)</label><input id="sv-rooms" value={f.rooms} placeholder="203 or 101, 102" onChange={(e) => setF({ ...f, rooms: e.target.value })} /></div>
        </div>
        <div className="field"><label className="f">What is wrong</label>
          <div className="svc-pick">{COMMON_PROBLEMS.map((p) => <button key={p} type="button" className={"tog" + (f.title === p ? " on" : "")} aria-pressed={f.title === p} onClick={() => setF({ ...f, title: p === "Something else" ? "" : p })}>{p}</button>)}</div>
          {!COMMON_PROBLEMS.slice(0, 4).includes(f.title as never) && <input aria-label="Describe the problem" value={f.title} placeholder="Describe the problem in a few words" onChange={(e) => setF({ ...f, title: e.target.value })} style={{ marginTop: 8 }} />}
        </div>
        <div className="field"><label className="f" htmlFor="sv-detail">More detail (optional)</label><input id="sv-detail" value={f.detail} onChange={(e) => setF({ ...f, detail: e.target.value })} /></div>
        <button className="btn" disabled={busy || offline || !state || !covered} onClick={send}>{busy ? "Saving…" : "Report this problem"}</button>
        {justSent && (
          <div className="banner" role="status" style={{ marginTop: 12 }}>
            <b>Reported.</b> WhatsApp should have opened with your message to OFORTT. Press Send there, and add a short video of the problem. If it did not open, use the buttons below.
            <div style={{ marginTop: 8 }}><Buttons r={justSent} /></div>
          </div>
        )}
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Open</h3>
        {state && open.length === 0 && <p className="mute">Nothing open. Everything is working.</p>}
        {open.map((r) => (
          <div key={r.id} className="svc-req">
            <div className="svc-reqtop"><div><b>{r.title}</b><div className="mute">{r.product}{r.rooms ? ` · Rooms ${r.rooms}` : ""} · {whenText(r.created_at)}</div></div><span className="chip st-cleaning">{r.status === "being_fixed" ? "Being fixed" : "Received"}</span></div>
            <Steps status={r.status} />
            <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <Buttons r={r} />
              <button className="btn sm sec" disabled={busy || offline} onClick={() => solve(r.id)}>It is working now</button>
              {r.video_sent && <span className="mute">Video sent to OFORTT</span>}
            </div>
          </div>
        ))}
      </div>

      {solved.length > 0 && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Solved</h3>
          {solved.map((r) => (
            <div key={r.id} className="svc-req"><div className="svc-reqtop"><div><b>{r.title}</b><div className="mute">{r.product}{r.rooms ? ` · Rooms ${r.rooms}` : ""} · solved {r.solved_at ? whenText(r.solved_at) : ""}</div></div><span className="chip st-ready">Solved</span></div><Steps status="solved" /></div>
          ))}
        </div>
      )}
    </>
  );
}

// ─────────────────────────── Lock care: AMC, batteries, checks, card stock ───────────────────────────
function LockCarePageInner({ api }: { api: DataApi }) {
  const { state, offline, busy, error, loadError, load, change, today } = useService(api);
  const hotel = useContext(HotelCtx);
  const [roomsText, setRoomsText] = useState("");
  const [cardForm, setCardForm] = useState<{ qty: string; low: string } | null>(null);
  const [rooms, setRooms] = useState<string[]>([]);
  useEffect(() => { api.listRoomBoard().then((r) => setRooms(r.map((x) => x.number))).catch(() => setRooms([])); }, [api]);

  const info = useMemo(() => (state ? { b: batteryInfo(state, today), c: checksInfo(state, today), h: healthScore(state, today) } : null), [state, today]);
  const tick = (room: string) => change((s) => { const r = s.battery_rooms.find((x) => x.room === room); if (r) r.changed_at = r.changed_at && r.changed_at >= (info?.b.round_start ?? "") ? null : today; });
  const addRooms = (list: string[]) => change((s) => { for (const n of list) if (!s.battery_rooms.some((r) => r.room === n)) s.battery_rooms.push({ room: n, changed_at: null }); }, "Rooms added").then((ok) => { if (ok) setRoomsText(""); });
  const doCheck = (kind: string) => info && change((s) => { const k = `${info.c.round}:${kind}`; s.checks_done = s.checks_done.includes(k) ? s.checks_done.filter((x) => x !== k) : [...s.checks_done, k]; });

  return (
    <>
      <Head title="Lock care" sub="Small checks, done on time, keep your locks working and your guests out of the corridor." offline={offline} loadError={loadError} load={load} error={error} />
      {state && info && (
        <>
          <AmcCard s={state} />
          <div className="card svc-health">
            <div className="svc-score"><b>{info.h.score}</b><span>/100</span><div className="mute">Lock health score</div></div>
            <div className="svc-parts">{info.h.parts.map((p) => <div key={p.label}><div className="svc-partrow"><span>{p.label}</span><span className="mute">{p.note}</span></div><div className="svc-bar"><i style={{ width: `${(100 * p.pts) / p.max}%` }} /></div></div>)}</div>
          </div>

          {!state.installed_on && (
            <div className="card"><h3 style={{ marginTop: 0 }}>When were your locks installed?</h3>
              <p className="mute">Reminders to change batteries (every 8 months) and check keys and bolts (every 3 months) count from this day.</p>
              <div className="row"><div className="field"><input type="date" aria-label="Installation date" max={today} onChange={(e) => e.target.value && change((s) => { s.installed_on = e.target.value; }, "Saved")} /></div></div></div>
          )}

          <div className={"card" + (info.b.due_now ? " svc-due" : "")}>
            <div className="svc-reqtop"><div><h3 style={{ margin: 0 }}>Change the lock batteries</h3>
              <p className="mute" style={{ margin: "4px 0 0" }}>{info.b.active ? `${info.b.done} of ${info.b.total} rooms done since ${dayText(info.b.round_start!)}. Every ${8} months, change the batteries in every lock together so no guest gets locked out. Next round ${dayText(info.b.next_due!)}.` : "Add your installation date above to start the reminders."}</p></div>
              {info.b.due_now && <span className="chip st-ooo">Due now</span>}</div>
            {info.b.total === 0 && <div style={{ marginTop: 10 }}><button className="btn sm" disabled={busy || offline || rooms.length === 0} onClick={() => addRooms(rooms)}>Add all my hotel rooms</button></div>}
            <div className="svc-rooms">{info.b.rooms.map((r) => <button key={r.room} className={"tog" + (r.done ? " on" : "")} aria-pressed={r.done} disabled={busy || offline} onClick={() => tick(r.room)}>{r.done ? "✓ " : ""}{r.room}</button>)}</div>
            <div className="row" style={{ marginTop: 10, alignItems: "flex-end" }}>
              <div className="field"><label className="f" htmlFor="lc-rooms">Add rooms</label><input id="lc-rooms" value={roomsText} placeholder="101-120, 201, Reception" onChange={(e) => setRoomsText(e.target.value)} /></div>
              <div style={{ flex: "none" }}><button className="btn sec" style={{ marginBottom: 14 }} disabled={busy || offline || !roomsText.trim()} onClick={() => addRooms(parseRooms(roomsText))}>Add</button></div>
            </div>
          </div>

          <div className={"card" + (info.c.due_now ? " svc-due" : "")}>
            <div className="svc-reqtop"><div><h3 style={{ margin: 0 }}>Your 3-monthly lock check</h3><p className="mute" style={{ margin: "4px 0 0" }}>{info.c.active ? `Next check ${dayText(info.c.next_due!)}.` : "Add your installation date to start the reminders."}</p></div>{info.c.due_now && <span className="chip st-ooo">Due now</span>}</div>
            {info.c.items.map((i) => <div key={i.kind} className="svc-check"><div><b>{i.label}</b><div className="mute">{i.text}</div></div><button className={"btn sm" + (i.done ? " sec" : "")} disabled={busy || offline} onClick={() => doCheck(i.kind)}>{i.done ? "Done ✓" : "Done"}</button></div>)}
          </div>

          <div className={"card" + (cardsLow(state) && state.cards.qty >= 0 ? " svc-due" : "")}>
            <div className="svc-reqtop"><div><h3 style={{ margin: 0 }}>Blank card stock</h3><p className="mute" style={{ margin: "4px 0 0" }}>{state.cards.qty} cards in stock. Count them now and then and update the number. You are warned when stock gets low.</p></div>{cardsLow(state) && <span className="chip st-ooo">Running low</span>}</div>
            <div className="row" style={{ alignItems: "flex-end" }}>
              <div className="field"><label className="f" htmlFor="cs-qty">Cards in stock</label><input id="cs-qty" type="number" min={0} value={cardForm?.qty ?? String(state.cards.qty)} onChange={(e) => setCardForm({ qty: e.target.value, low: cardForm?.low ?? String(state.cards.low_at) })} /></div>
              <div className="field"><label className="f" htmlFor="cs-low">Warn me when it is at or below</label><input id="cs-low" type="number" min={0} value={cardForm?.low ?? String(state.cards.low_at)} onChange={(e) => setCardForm({ qty: cardForm?.qty ?? String(state.cards.qty), low: e.target.value })} /></div>
              <div style={{ flex: "none" }}><button className="btn" style={{ marginBottom: 14 }} disabled={busy || offline || !cardForm} onClick={async () => { if (cardForm && await change((s) => { s.cards = { qty: Math.max(0, Math.floor(Number(cardForm.qty) || 0)), low_at: Math.max(0, Math.floor(Number(cardForm.low) || 0)) }; }, "Saved")) setCardForm(null); }}>Save</button></div>
            </div>
            <a className="btn green sm" href={whatsappLink(`${teamHello(state, "sales")}, ${hotel?.name ?? "our hotel"} would like to reorder blank RFID guest cards.`, teamNumber(state, "sales"))} target="_blank" rel="noreferrer">Reorder cards on WhatsApp</a>
          </div>
        </>
      )}
    </>
  );
}

// ─────────────────────────── Guides and training ───────────────────────────
export function ServiceGuidesPage({ api }: { api: DataApi }) {
  const { state } = useService(api);
  const [open, setOpen] = useState<string | null>(null);
  const block = (kind: "fix" | "training", head: string) => (
    <div className="card"><h3 style={{ marginTop: 0 }}>{head}</h3>
      {GUIDES.filter((g) => g.kind === kind).map((g) => (
        <div key={g.id} className="svc-guide"><button className="svc-guidehead" aria-expanded={open === g.id} onClick={() => setOpen(open === g.id ? null : g.id)}><b>{g.title}</b><span>{open === g.id ? "−" : "+"}</span></button>
          {open === g.id && <div className="svc-guidebody">{g.body.split("\n").map((l, i) => <div key={i}>{l}</div>)}</div>}</div>
      ))}
    </div>
  );
  return (
    <>
      <div className="top"><div><h1>Guides and training</h1><p className="mute">Fix common problems step by step, and train new front desk staff. OFORTT adds more over time.</p></div></div>
      {block("fix", "Fix a common problem")}
      {block("training", "Front desk training")}
      <div className="card"><div className="row" style={{ gap: 8, flexWrap: "wrap" }}><span className="mute" style={{ alignSelf: "center" }}>Still stuck?</span><a className="btn sm green" href={whatsappLink(`${teamHello(state, "service")}, we need help.`, teamNumber(state, "service"))} target="_blank" rel="noreferrer">Ask on WhatsApp</a></div></div>
    </>
  );
}

// ─────────────────────────── Room register ───────────────────────────
export function ServiceRoomsPage({ api }: { api: DataApi }) {
  const { state, offline, busy, error, loadError, load, change } = useService(api);
  const [edit, setEdit] = useState<string | null>(null);
  const [f, setF] = useState({ model: "", note: "" });
  const history = (room: string) => {
    const ev: { at: string; text: string }[] = [];
    for (const r of state?.requests ?? []) if (r.rooms.split(/[,\s]+/).includes(room)) ev.push({ at: r.created_at, text: `Problem: ${r.title} (${r.status === "solved" ? "solved" : "open"})` });
    const b = state?.battery_rooms.find((x) => x.room === room); if (b?.changed_at) ev.push({ at: b.changed_at, text: "Batteries changed" });
    return ev.sort((a, b) => b.at.localeCompare(a.at));
  };
  const rows = (state?.battery_rooms ?? []).map((r) => r.room).sort((a, b) => a.length - b.length || a.localeCompare(b, undefined, { numeric: true }));
  return (
    <>
      <Head title="Room register" sub="Each lock's history and notes in one place: problems, battery changes and anything your team wants to remember." offline={offline} loadError={loadError} load={load} error={error} />
      {state && rows.length === 0 && <div className="card"><p className="mute">No rooms yet. Add your rooms under Lock care first.</p></div>}
      <div className="card">
        {rows.map((room) => {
          const n = state!.room_notes[room]; const h = history(room);
          return (
            <div key={room} className="svc-req">
              <div className="svc-reqtop"><div><b>Room {room}</b><div className="mute">{n?.model ? n.model + " · " : ""}{n?.note || (h[0] ? h[0].text : "No history yet")}</div></div>
                <button className="btn sm sec" onClick={() => { setEdit(edit === room ? null : room); setF({ model: n?.model ?? "", note: n?.note ?? "" }); }}>{edit === room ? "Close" : "Notes"}</button></div>
              {edit === room && (
                <div style={{ marginTop: 8 }}>
                  <div className="row"><div className="field"><label className="f" htmlFor={"m" + room}>Lock model</label><input id={"m" + room} value={f.model} placeholder="OFORTT RFID L-200" onChange={(e) => setF({ ...f, model: e.target.value })} /></div>
                    <div className="field"><label className="f" htmlFor={"n" + room}>Note</label><input id={"n" + room} value={f.note} placeholder="Handle replaced in March" onChange={(e) => setF({ ...f, note: e.target.value })} /></div></div>
                  <button className="btn sm" disabled={busy || offline} onClick={async () => { if (await change((s) => { s.room_notes[room] = { model: f.model.trim(), note: f.note.trim() }; }, "Saved")) setEdit(null); }}>Save</button>
                  {h.map((e, i) => <div key={i} className="mute" style={{ marginTop: 4 }}>{whenText(e.at)} · {e.text}</div>)}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}

// ─────────────────────────── Yearly report ───────────────────────────
function ServiceYearlyPageInner({ api }: { api: DataApi }) {
  const { state, offline, error, loadError, load, today } = useService(api);
  const hotel = useContext(HotelCtx);
  const y = state ? yearlyReport(state, today) : null;
  const cell = (n: number, label: string) => <div className="svc-stat" key={label}><b>{n}</b><span>{label}</span></div>;
  return (
    <>
      <Head title="Yearly report" sub="A one page summary of how your locks were looked after this year." offline={offline} loadError={loadError} load={load} error={error} />
      {y && state && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>{hotel?.name ?? "Your hotel"}</h3>
          <p className="mute">{dayText(y.from)} to {dayText(y.to)}{state.amc.live && state.amc.until ? ` · AMC till ${dayText(state.amc.until)}` : ""}</p>
          <div className="svc-stats">{cell(y.reported, "Problems reported")}{cell(y.fixed, "Fixed")}{cell(y.batteries, "Batteries changed")}{cell(y.rooms, "Rooms registered")}{cell(y.checks, "Lock checks done")}{cell(y.health, "Health score")}</div>
          {y.referrals > 0 && <p className="mute">You referred {y.referrals} hotel{y.referrals === 1 ? "" : "s"} this year. Thank you!</p>}
          <button className="btn sec" onClick={() => window.print()}>Print or save as PDF</button>
        </div>
      )}
    </>
  );
}

// ─────────────────────────── Refer a hotel ───────────────────────────
function ServiceReferPageInner({ api }: { api: DataApi }) {
  const { state, offline, busy, error, setError, loadError, load, change } = useService(api);
  const hotel = useContext(HotelCtx);
  const [f, setF] = useState({ name: "", phone: "" });
  const send = async () => {
    const phone = f.phone.replace(/\D/g, "");
    if (!f.name.trim()) return setError("Enter the hotel or person's name.");
    if (phone.length !== 10) return setError("Enter a 10 digit mobile number.");
    const ok = await change((s) => { s.referrals.unshift({ id: "ref-" + Date.now().toString(36), name: f.name.trim(), phone, status: "sent", created_at: new Date().toISOString() }); }, "Sent");
    if (ok) { window.open(whatsappLink(`${teamHello(state, "sales")}, ${hotel?.name ?? "our hotel"} would like to refer ${f.name.trim()} (${phone}) for door locks.`, teamNumber(state, "sales")), "_blank", "noreferrer"); setF({ name: "", phone: "" }); }
  };
  return (
    <>
      <Head title="Refer a hotel" sub="Know a hotel or office that needs door locks? Share their details. When OFORTT confirms the referral, 1 free month is added to your AMC." offline={offline} loadError={loadError} load={load} error={error} />
      <div className="card">
        <div className="row"><div className="field"><label className="f" htmlFor="rf-name">Hotel or person's name</label><input id="rf-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
          <div className="field"><label className="f" htmlFor="rf-phone">Phone number</label><input id="rf-phone" inputMode="numeric" maxLength={10} placeholder="10 digit mobile number" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></div></div>
        <button className="btn" disabled={busy || offline || !state} onClick={send}>Send to OFORTT</button>
      </div>
      {state && state.referrals.length > 0 && <div className="card"><h3 style={{ marginTop: 0 }}>Your referrals</h3>{state.referrals.map((r) => <div key={r.id} className="svc-reqtop svc-req"><div><b>{r.name}</b><div className="mute">{whenText(r.created_at)}</div></div><span className={"chip " + (r.status === "approved" ? "st-ready" : "st-cleaning")}>{r.status === "approved" ? "1 month added" : "Sent"}</span></div>)}</div>}
    </>
  );
}

export function LockCarePage({ api }: { api: DataApi }) {
  const on = useAmcOn(api);
  return on === false ? <AmcLocked api={api} title="Lock care" /> : <LockCarePageInner api={api} />;
}

export function ServiceYearlyPage({ api }: { api: DataApi }) {
  const on = useAmcOn(api);
  return on === false ? <AmcLocked api={api} title="Yearly report" /> : <ServiceYearlyPageInner api={api} />;
}

export function ServiceReferPage({ api }: { api: DataApi }) {
  const on = useAmcOn(api);
  return on === false ? <AmcLocked api={api} title="Refer a hotel" /> : <ServiceReferPageInner api={api} />;
}
