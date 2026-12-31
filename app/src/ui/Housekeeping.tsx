// W6: phone-first housekeeping. Rooms in order of need, one big button per room,
// and quick ways to report a problem or a found item from the room itself.
import { PrepList } from "./GuestProfile.tsx";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { BoardRoom, HkStaff, HkTask, StaffRole, TicketPriority } from "../domain/types.ts";
import { todayIn } from "../domain/availability.ts";
import { Empty, useAction, useToast } from "./kit.tsx";
import { Sheet } from "./CheckIn.tsx";
import { Loading } from "./fx.tsx";

const time = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const ME_KEY = "ofort-hk-me";
const remembered = () => { try { return localStorage.getItem(ME_KEY) || ""; } catch { return ""; } };
const remember = (id: string) => { try { localStorage.setItem(ME_KEY, id); } catch { /* private mode */ } };

type Need = { rank: number; label: string; tone: "red" | "amber" | "grey" | "plain" };

export function HousekeepingPage({ api, role, onChanged }: { api: DataApi; role?: StaffRole | null; onChanged?: () => void }) {
  const toast = useToast();
  const { busy, error, setError, run } = useAction();
  const isHk = role === "housekeeping";
  const [tasks, setTasks] = useState<HkTask[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [staff, setStaff] = useState<HkStaff[]>([]);
  const [me, setMe] = useState(remembered);
  const [view, setView] = useState<string>(isHk ? "mine" : "all");
  const [floor, setFloor] = useState<number | null>(null);
  const [arriving, setArriving] = useState<Map<string, string>>(new Map());
  const [board, setBoard] = useState<BoardRoom[]>([]);
  const [problem, setProblem] = useState<HkTask | null>(null);
  const [found, setFound] = useState<HkTask | null>(null);
  const [showDone, setShowDone] = useState(false);

  const load = useCallback(async () => {
    try { setTasks(await api.listHousekeeping()); setLoadError(""); } catch (e) { setLoadError((e as Error).message); }
    // Extra hints; the page works without them.
    const today = todayIn();
    api.listReservations({ arrivingOn: today }).then((rs) => {
      const m = new Map<string, string>();
      for (const r of rs) if (r.room_id) m.set(r.room_id, r.guest_name);
      setArriving(m);
    }).catch(() => {});
    api.listRoomBoard().then(setBoard).catch(() => {});
  }, [api]);
  useEffect(() => { load(); const t = setInterval(load, 60_000); return () => clearInterval(t); }, [load]);
  // The staff list needs the internet; without it the page still works, and "Mine" uses the last known person.
  useEffect(() => {
    api.listHousekeepers().then((s) => { setStaff(s); const mine = s.find((x) => x.me); if (mine) { setMe(mine.id); remember(mine.id); } }).catch(() => setStaff([]));
  }, [api]);

  const need = useCallback((t: HkTask): Need => {
    const room = board.find((b) => b.room_id === t.room_id);
    const guest = arriving.get(t.room_id);
    if (guest) return { rank: 0, label: "Guest arriving today", tone: "red" };
    if (room?.stay_id) return { rank: 2, label: "Stay-over", tone: "grey" };
    return { rank: 1, label: "Checked out " + time(t.created_at), tone: "plain" };
  }, [board, arriving]);

  const open = useMemo(() => (tasks ?? []).filter((t) => t.status !== "done"), [tasks]);
  const done = useMemo(() => (tasks ?? []).filter((t) => t.status === "done"), [tasks]);
  const mineOk = !!me;
  const effView = view === "mine" && !mineOk ? "all" : view;
  const pick = (t: HkTask) => effView === "all" ? true : effView === "mine" ? t.assigned_to === me : effView === "none" ? !t.assigned_to : t.assigned_to === effView;
  const floors = [...new Set(open.map((t) => t.floor))].sort((a, b) => a - b);
  const list = open.filter(pick).filter((t) => floor === null || t.floor === floor)
    .sort((a, b) => (a.status === "in_progress" ? -1 : 0) - (b.status === "in_progress" ? -1 : 0) || need(a).rank - need(b).rank || a.floor - b.floor || a.room_number.localeCompare(b.room_number, undefined, { numeric: true }));
  const myCount = open.filter((t) => t.assigned_to === me).length;
  const doneToday = done.filter((t) => t.done_at && todayIn() === new Date(t.done_at).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })).length;

  if (loadError) return <div className="banner" role="alert">{loadError} <button className="btn sm sec" onClick={load}>Try again</button></div>;
  if (!tasks) return <Loading />;

  const start = async (t: HkTask) => {
    // Shows the change at once; if the server refuses, the list goes back to how it was.
    const before = tasks;
    setTasks(before.map((x) => (x.id === t.id ? { ...x, status: "in_progress" as const } : x)));
    const ok = await run(async () => { await api.hkStart(t.id); return true; });
    if (ok) { toast(`Room ${t.room_number}: cleaning started`); await load(); onChanged?.(); } else setTasks(before);
  };
  const finish = async (t: HkTask) => {
    const before = tasks;
    setTasks(before.map((x) => (x.id === t.id ? { ...x, status: "done" as const, done_at: new Date().toISOString() } : x)));
    const ok = await run(async () => { await api.hkFinish(t.id); return true; });
    if (ok) { toast(`Room ${t.room_number} is ready`); await load(); onChanged?.(); } else setTasks(before);
  };
  const assign = async (t: HkTask, userId: string) => {
    const ok = await run(async () => { await api.hkAssign(t.id, userId || null); return true; });
    if (ok) { toast(userId ? `Room ${t.room_number} given to ${staff.find((s) => s.id === userId)?.name ?? "staff"}` : `Room ${t.room_number} is not given to anyone now`); await load(); }
  };
  const meName = staff.find((s) => s.id === me)?.name;

  return (
    <div className="hk">
      <PrepList api={api} team="housekeeping" />
      <div className="hktop">
        <h1>{effView === "mine" ? "My rooms" : "Housekeeping"}</h1>
        {meName && isHk && <span className="mute">{meName}</span>}
      </div>
      <p className="mute hksub">{list.length === 0 ? (open.length === 0 ? "All rooms are clean." : "Nothing to clean here.") : `${list.length} to clean`}{doneToday ? ` · ${doneToday} done today` : ""}</p>
      {error && <div className="banner" role="alert" onClick={() => setError("")}>{error}</div>}

      <div className="hkchips" role="group" aria-label="Which rooms">
        {mineOk && <button className={"hkchip" + (effView === "mine" ? " on" : "")} aria-pressed={effView === "mine"} onClick={() => setView("mine")}>Mine ({myCount})</button>}
        <button className={"hkchip" + (effView === "all" ? " on" : "")} aria-pressed={effView === "all"} onClick={() => setView("all")}>All ({open.length})</button>
        {!isHk && staff.length > 0 && <button className={"hkchip" + (effView === "none" ? " on" : "")} aria-pressed={effView === "none"} onClick={() => setView("none")}>Not given ({open.filter((t) => !t.assigned_to).length})</button>}
        {floors.length > 1 && floors.map((f) => (
          <button key={f} className={"hkchip" + (floor === f ? " on" : "")} aria-pressed={floor === f} onClick={() => setFloor(floor === f ? null : f)}>{f === 0 ? "Ground" : "Floor " + f}</button>
        ))}
      </div>

      <div className="hklist">
        {list.map((t) => {
          const n = need(t);
          const working = t.status === "in_progress";
          return (
            <div key={t.id} className={"hkcard" + (n.tone === "red" && !working ? " urgent" : "")}>
              <div className="hkhead">
                <span className="hkno">{t.room_number}</span>
                {working ? <span className="hktag amber">Being cleaned</span> : <span className={"hktag " + n.tone}>{n.label}</span>}
              </div>
              <div className="sm mute">{t.type_name} · {t.floor === 0 ? "Ground floor" : "Floor " + t.floor}{t.note && !/^guest checked out$/i.test(t.note) ? " · " + t.note : ""}</div>
              {!isHk && t.assigned_name && <div className="sm" style={{ marginTop: 2 }}>Given to <b>{t.assigned_name}</b></div>}
              {working
                ? <button className="btn green hkbig" disabled={busy} onClick={() => finish(t)}>Room is ready</button>
                : <button className={"btn hkbig" + (n.rank === 2 ? " sec" : " amber")} disabled={busy} onClick={() => start(t)}>Start cleaning</button>}
              <div className="hklinks">
                <button className="linkbtn" onClick={() => setProblem(t)}>Report a problem</button>
                <button className="linkbtn" onClick={() => setFound(t)}>Found something</button>
              </div>
              {!isHk && staff.length > 0 && (
                <select aria-label={`Give room ${t.room_number} to`} className="hkgive" value={t.assigned_to ?? ""} disabled={busy} onChange={(e) => assign(t, e.target.value)}>
                  <option value="">Not given to anyone</option>
                  {staff.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              )}
            </div>
          );
        })}
      </div>

      {done.length > 0 && (
        <div style={{ marginTop: 18 }}>
          <button className="linkbtn" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>{showDone ? "Hide" : "Show"} cleaned in the last 24 hours ({done.length})</button>
          {showDone && <div className="card" style={{ marginTop: 8 }}>
            {done.map((t) => (
              <div className="arr" key={t.id}><div><b>Room {t.room_number}</b> <span className="sm mute">· {t.type_name}{t.done_by_name ? ` · ${t.done_by_name}` : ""}</span></div><span className="sm mute">{t.done_at ? time(t.done_at) : ""}</span></div>
            ))}
          </div>}
        </div>
      )}
      {problem && <ProblemSheet api={api} task={problem} onClose={() => setProblem(null)} />}
      {found && <FoundSheet api={api} task={found} onClose={() => setFound(null)} />}
    </div>
  );
}

const PROBLEMS = ["Light", "AC", "Water", "TV", "Door lock", "Other"];

function ProblemSheet({ api, task, onClose }: { api: DataApi; task: HkTask; onClose: () => void }) {
  const toast = useToast();
  const [what, setWhat] = useState(""); const [words, setWords] = useState("");
  const [prio, setPrio] = useState<TicketPriority>("normal");
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  useEffect(() => setErr(""), [what, words]);
  const send = async () => {
    if (!what) return setErr("Tap what is wrong.");
    if (what === "Other" && !words.trim()) return setErr("Write a few words about the problem.");
    setBusy(true);
    try {
      await api.createTicket({ room_id: task.room_id, title: what === "Other" ? words.trim().slice(0, 60) : `${what}: ${words.trim() || "not working"}`, detail: words.trim() || undefined, priority: prio });
      toast(`Sent to the front desk: room ${task.room_number}`); onClose();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Sheet title={`Problem in ${task.room_number}`} onClose={onClose} foot={<>
      <div className="err" role="alert" style={{ margin: "0 0 8px" }}>{err}</div>
      <button className="btn hkbig" style={{ marginTop: 0 }} disabled={busy} onClick={send}>{busy ? "Sending…" : "Send to front desk"}</button></>}>
      <section className="shsec">
        <div className="shlbl">What is wrong?</div>
        <div className="hkgrid">
          {PROBLEMS.map((p) => <button key={p} type="button" className={"hkpick" + (what === p ? " on" : "")} aria-pressed={what === p} onClick={() => setWhat(p)}>{p}</button>)}
        </div>
        <div className="field" style={{ marginTop: 12 }}><label className="f" htmlFor="hp-words">A few words{what === "Other" ? "" : " (optional)"}</label>
          <input id="hp-words" value={words} onChange={(e) => setWords(e.target.value)} placeholder="Not cooling" /></div>
        <div className="hkchips" role="group" aria-label="How urgent" style={{ marginTop: 4 }}>
          <button type="button" className={"hkchip" + (prio === "normal" ? " on" : "")} aria-pressed={prio === "normal"} onClick={() => setPrio("normal")}>Can wait</button>
          <button type="button" className={"hkchip" + (prio === "urgent" ? " on red" : "")} aria-pressed={prio === "urgent"} onClick={() => setPrio("urgent")}>Room can't be sold</button>
        </div>
        {prio === "urgent" && <p className="sm mute">The front desk sees this as urgent and decides whether to block the room.</p>}
      </section>
    </Sheet>
  );
}

function FoundSheet({ api, task, onClose }: { api: DataApi; task: HkTask; onClose: () => void }) {
  const toast = useToast();
  const [item, setItem] = useState(""); const [where, setWhere] = useState("");
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const save = async () => {
    if (!item.trim()) return setErr("Write what you found.");
    setBusy(true); setErr("");
    try { await api.addLostItem({ item: item.trim(), found_where: `Room ${task.room_number}${where.trim() ? ", " + where.trim() : ""}` }); toast("Logged for the front desk"); onClose(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Sheet title={`Found in ${task.room_number}`} onClose={onClose} foot={<>
      <div className="err" role="alert" style={{ margin: "0 0 8px" }}>{err}</div>
      <button className="btn hkbig" style={{ marginTop: 0 }} disabled={busy} onClick={save}>{busy ? "Saving…" : "Log it"}</button></>}>
      <section className="shsec">
        <div className="field"><label className="f" htmlFor="hf-item">What did you find?</label><input id="hf-item" value={item} onChange={(e) => { setItem(e.target.value); setErr(""); }} placeholder="Black phone charger" /></div>
        <div className="field"><label className="f" htmlFor="hf-where">Where in the room (optional)</label><input id="hf-where" value={where} onChange={(e) => setWhere(e.target.value)} placeholder="Under the bed" /></div>
        <p className="sm mute">Hand the item to the front desk. They keep it and give it back.</p>
      </section>
    </Sheet>
  );
}
