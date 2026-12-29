// Guest profile: what the hotel remembers about a returning guest, shown where staff need it.
//  - GuestProfileModal: everything about one guest, to read and change.
//  - GuestCard: a short summary for check-in, with the suggestions for this stay.
//  - GuestBadges: small chips for lists (returning, VIP, open issue).
//  - PrepList: tasks for housekeeping or the restaurant to get ready before a guest arrives.
import React, { useCallback, useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { Day, GuestVisit } from "../domain/types.ts";
import { todayIn } from "../domain/availability.ts";
import { DIET_LABEL, KIND_LABEL, TEAM_LABEL, emptyProfile, markBadges, prefLines, prepSuggestions, stayStats, suggestForStay, type GuestMark, type GuestNote, type GuestProfile, type NoteKind, type PrepTask, type Team, type Tip } from "../domain/guestProfile.ts";
import { Modal, fmtDay, useIsOffline, useToast } from "./kit.tsx";

const rs = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
const TONE = { good: "#1E8E4E", watch: "#B26A00", act: "#C23B3B" } as const;
const STATUS_WORD: Record<string, string> = { booked: "Booked", checked_in: "In house", checked_out: "Stayed", cancelled: "Cancelled", no_show: "Did not arrive" };
const line: React.CSSProperties = { borderTop: "1px solid var(--line, #B0C1DD)" };

export interface StayRef { reservation_id: string; check_in: Day; check_out: Day }

export function GuestBadges({ mark }: { mark: GuestMark | undefined }) {
  const b = markBadges(mark);
  if (!b.length) return null;
  return <>{b.map((x) => <span key={x.text} className="chip" style={{ marginLeft: 6, background: "transparent", border: `1px solid ${TONE[x.tone]}`, color: TONE[x.tone], fontSize: 11.5, padding: "1px 8px" }}>{x.text}</span>)}</>;
}

function useGuest(api: DataApi, guestId: string) {
  const [data, setData] = useState<{ profile: GuestProfile; notes: GuestNote[]; visits: GuestVisit[] } | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { const [p, v] = await Promise.all([api.getGuestProfile(guestId), api.getGuestHistory(guestId)]); setData({ profile: p.profile, notes: p.notes, visits: v }); setError(""); }
    catch (e) { setError((e as Error).message || "Could not load the guest."); }
  }, [api, guestId]);
  useEffect(() => { load(); }, [load]);
  return { data, error, reload: load };
}

/** The booking whose dates the suggestions are for: the one given, else the next one coming, else today. */
function stayFor(visits: GuestVisit[], today: Day, given?: StayRef): { check_in: Day; check_out: Day; reservation_id: string | null } {
  if (given) return given;
  const next = visits.filter((v) => (v.status === "booked" || v.status === "checked_in") && v.check_out >= today).sort((a, b) => a.check_in.localeCompare(b.check_in))[0];
  return next ? { check_in: next.check_in, check_out: next.check_out, reservation_id: next.reservation_id } : { check_in: today, check_out: today, reservation_id: null };
}

function TipList({ tips }: { tips: Tip[] }) {
  return <>{tips.map((t, i) => <div key={i} style={{ padding: "8px 0", ...(i ? line : {}) }}>
    <div style={{ fontWeight: 600, color: TONE[t.tone] }}>{t.title}</div><div className="sm mute">{t.detail}</div>
  </div>)}</>;
}

/* ---------------- the short card ---------------- */
export function GuestCard({ api, guestId, stay, name }: { api: DataApi; guestId: string; stay?: StayRef; name: string }) {
  const { data, error } = useGuest(api, guestId);
  const [open, setOpen] = useState(false);
  const today = todayIn();
  if (error || !data) return null;
  const s = stayFor(data.visits, today, stay);
  const stats = stayStats(data.visits.filter((v) => !(stay && v.reservation_id === stay.reservation_id)));
  const lines = prefLines(data.profile);
  const tips = suggestForStay({ profile: data.profile, notes: data.notes, visits: data.visits, checkIn: s.check_in, checkOut: s.check_out, today });
  if (stats.stays === 0 && !lines.length && !data.notes.some((n) => n.kind !== "prep") && !data.profile.vip && !data.profile.occasions.length && !data.profile.companions) return <div className="sm mute" style={{ margin: "6px 0" }}>First time with us. <button className="linkbtn" onClick={() => setOpen(true)}>Add notes about {name}</button>{open && <GuestProfileModal api={api} guestId={guestId} name={name} stay={stay} onClose={() => setOpen(false)} />}</div>;
  return <div className="card" style={{ margin: "8px 0", padding: 12, borderColor: data.profile.vip ? "#C9A227" : undefined }}>
    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <strong>{stats.stays > 0 ? `Returning guest · ${stats.stays} ${stats.stays === 1 ? "stay" : "stays"}` : "Guest notes"}</strong>
      {data.profile.vip && <span className="chip" style={{ background: "#C9A227", color: "#241A00" }}>VIP</span>}
      {stats.lastVisit && <span className="sm mute">last stay {fmtDay(stats.lastVisit)}</span>}
      <button className="btn sm sec" style={{ marginLeft: "auto" }} onClick={() => setOpen(true)}>Open profile</button>
    </div>
    {lines.length > 0 && <div className="sm" style={{ marginTop: 6 }}>{lines.join(" · ")}</div>}
    {tips.length > 0 && <div style={{ marginTop: 6 }}><TipList tips={tips.slice(0, 3)} />{tips.length > 3 && <div className="sm mute">and {tips.length - 3} more in the profile</div>}</div>}
    {open && <GuestProfileModal api={api} guestId={guestId} name={name} stay={stay} onClose={() => setOpen(false)} />}
  </div>;
}

/* ---------------- the full profile ---------------- */
export function GuestProfileModal({ api, guestId, name, stay, onClose }: { api: DataApi; guestId: string; name: string; stay?: StayRef; onClose: () => void }) {
  const { data, error, reload } = useGuest(api, guestId);
  const offline = useIsOffline();
  const toast = useToast();
  const today = todayIn();
  const [draft, setDraft] = useState<GuestProfile | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [kind, setKind] = useState<NoteKind>("feedback");
  const [text, setText] = useState("");
  const [occ, setOcc] = useState({ label: "", month: "1", day: "1" });
  const [picked, setPicked] = useState<Record<number, boolean>>({});
  const [custom, setCustom] = useState<{ team: Team; body: string }>({ team: "housekeeping", body: "" });
  const [resolveText, setResolveText] = useState<Record<string, string>>({});
  useEffect(() => { if (data && !draft) setDraft(data.profile); }, [data, draft]);

  const act = async (f: () => Promise<unknown>, msg?: string) => { setBusy(true); setErr(""); try { await f(); if (msg) toast(msg); await reload(); } catch (e) { setErr((e as Error).message || "Something went wrong."); } setBusy(false); };

  if (error) return <Modal title={`Guest: ${name}`} onClose={onClose}><div className="banner bad" role="alert">{error}</div></Modal>;
  if (!data || !draft) return <Modal title={`Guest: ${name}`} onClose={onClose}><div className="spin" /></Modal>;
  const s = stayFor(data.visits, today, stay);
  const tips = suggestForStay({ profile: data.profile, notes: data.notes, visits: data.visits, checkIn: s.check_in, checkOut: s.check_out, today });
  const st = stayStats(data.visits);
  const x = draft.prefs;
  const setP = (patch: Partial<typeof x>) => setDraft({ ...draft, prefs: { ...x, ...patch } });
  const dirty = JSON.stringify(draft) !== JSON.stringify(data.profile);
  const dis = busy || offline;
  const real = data.notes.filter((n) => n.kind !== "prep");
  const preps = data.notes.filter((n) => n.kind === "prep");
  const sug = prepSuggestions(data.profile);
  return <Modal title={`Guest: ${name}`} onClose={onClose}>
    {offline && <div className="banner">This needs the internet.</div>}
    {err && <div className="banner bad" role="alert">{err}</div>}
    <div style={{ display: "flex", gap: 14, flexWrap: "wrap", marginBottom: 8 }}>
      <div><b>{st.stays}</b> <span className="sm mute">{st.stays === 1 ? "stay" : "stays"}</span></div>
      <div><b>{st.nights}</b> <span className="sm mute">nights</span></div>
      <div><b>{rs(st.spend)}</b> <span className="sm mute">spent{st.stays ? `, ${rs(st.avgSpend)} a stay` : ""}</span></div>
      {st.favouriteRoom && <div className="sm mute">Usually room {st.favouriteRoom}</div>}
    </div>

    {tips.length > 0 && <div className="card" style={{ padding: 12, marginBottom: 10 }}><h4 style={{ margin: "0 0 4px" }}>For this stay{s.reservation_id ? ` (${fmtDay(s.check_in)} to ${fmtDay(s.check_out)})` : ""}</h4><TipList tips={tips} /></div>}

    <div className="card" style={{ padding: 12, marginBottom: 10 }}>
      <h4 style={{ margin: "0 0 6px" }}>Preferences</h4>
      <label style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8 }}><input type="checkbox" style={{ width: "auto" }} checked={draft.vip} onChange={(e) => setDraft({ ...draft, vip: e.target.checked })} /> VIP guest</label>
      <div className="row">
        <div className="field"><label className="f" htmlFor="gp-diet">Food</label><select id="gp-diet" value={x.diet ?? ""} onChange={(e) => setP({ diet: e.target.value as any })}><option value="">No preference</option>{Object.entries(DIET_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
        <div className="field"><label className="f" htmlFor="gp-all">Allergies</label><input id="gp-all" value={x.allergies ?? ""} placeholder="Peanuts, shellfish..." onChange={(e) => setP({ allergies: e.target.value })} /></div>
      </div>
      <div className="field"><label className="f" htmlFor="gp-food">Likes and dislikes (food)</label><input id="gp-food" value={x.food ?? ""} placeholder="Black tea at 7, no onion" onChange={(e) => setP({ food: e.target.value })} /></div>
      <div className="row">
        <div className="field"><label className="f" htmlFor="gp-floor">Floor</label><select id="gp-floor" value={x.floor ?? ""} onChange={(e) => setP({ floor: e.target.value as any })}><option value="">No preference</option><option value="high">High floor</option><option value="low">Low floor</option><option value="ground">Ground floor</option></select></div>
        <div className="field"><label className="f" htmlFor="gp-room">Favourite room</label><input id="gp-room" value={x.room ?? ""} placeholder="204" onChange={(e) => setP({ room: e.target.value })} /></div>
        <div className="field"><label className="f" htmlFor="gp-bed">Bed</label><input id="gp-bed" value={x.bed ?? ""} placeholder="King, firm mattress" onChange={(e) => setP({ bed: e.target.value })} /></div>
      </div>
      <div className="row">
        <div className="field"><label className="f" htmlFor="gp-pil">Pillows and linen</label><input id="gp-pil" value={x.pillows ?? ""} placeholder="2 extra pillows" onChange={(e) => setP({ pillows: e.target.value })} /></div>
        <div className="field"><label className="f" htmlFor="gp-temp">Room temperature</label><input id="gp-temp" value={x.temperature ?? ""} placeholder="22 degrees" onChange={(e) => setP({ temperature: e.target.value })} /></div>
        <div className="field"><label className="f" htmlFor="gp-wake">Wake-up time</label><input id="gp-wake" value={x.wake ?? ""} placeholder="6:30" onChange={(e) => setP({ wake: e.target.value })} /></div>
      </div>
      <div style={{ display: "flex", gap: 16, flexWrap: "wrap", margin: "4px 0 8px" }}>
        <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" style={{ width: "auto" }} checked={!!x.quiet} onChange={(e) => setP({ quiet: e.target.checked })} /> Likes a quiet room</label>
        <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" style={{ width: "auto" }} checked={!!x.lateCheckout} onChange={(e) => setP({ lateCheckout: e.target.checked })} /> Usually asks for late check-out</label>
      </div>
      <div className="field"><label className="f" htmlFor="gp-other">Anything else</label><input id="gp-other" value={x.other ?? ""} onChange={(e) => setP({ other: e.target.value })} /></div>
      <div className="field"><label className="f" htmlFor="gp-comp">Travels with</label><input id="gp-comp" value={draft.companions} placeholder="Wife, two children" onChange={(e) => setDraft({ ...draft, companions: e.target.value })} /></div>
      <div className="field"><span className="f">Special days</span>
        {draft.occasions.map((o, i) => <div key={i} style={{ display: "flex", gap: 8, alignItems: "center", padding: "3px 0" }}><span style={{ flex: 1 }}>{o.label} · {fmtDay("2000-" + o.date).replace(/ 2000$/, "")}</span><button className="btn sm sec" onClick={() => setDraft({ ...draft, occasions: draft.occasions.filter((_, j) => j !== i) })}>Remove</button></div>)}
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <input aria-label="Occasion" style={{ flex: 1, minWidth: 140 }} placeholder="Birthday, anniversary..." value={occ.label} onChange={(e) => setOcc({ ...occ, label: e.target.value })} />
          <select aria-label="Month" value={occ.month} onChange={(e) => setOcc({ ...occ, month: e.target.value })}>{["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"].map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select>
          <select aria-label="Day" value={occ.day} onChange={(e) => setOcc({ ...occ, day: e.target.value })}>{Array.from({ length: 31 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select>
          <button className="btn sm sec" onClick={() => { if (!occ.label.trim()) return; setDraft({ ...draft, occasions: [...draft.occasions, { label: occ.label.trim(), date: String(occ.month).padStart(2, "0") + "-" + String(occ.day).padStart(2, "0") }] }); setOcc({ ...occ, label: "" }); }}>Add</button>
        </div>
      </div>
      <button className="btn sm" disabled={dis || !dirty} onClick={() => act(async () => { await api.saveGuestProfile(guestId, draft); setDraft(null); }, "Profile saved")}>Save preferences</button>
    </div>

    {s.reservation_id && (sug.length > 0 || preps.length > 0) && <div className="card" style={{ padding: 12, marginBottom: 10 }}>
      <h4 style={{ margin: "0 0 4px" }}>Get ready for this stay</h4>
      <p className="sm mute" style={{ margin: "0 0 6px" }}>Tick what the teams should do before the guest arrives. Each one appears on that team's page until they tick it off.</p>
      {sug.map((t, i) => <label key={i} style={{ display: "flex", gap: 8, alignItems: "flex-start", padding: "3px 0" }}><input type="checkbox" style={{ width: "auto", marginTop: 3 }} checked={!!picked[i]} onChange={(e) => setPicked({ ...picked, [i]: e.target.checked })} /><span><b>{TEAM_LABEL[t.team]}:</b> {t.text}</span></label>)}
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
        <select aria-label="Team" value={custom.team} onChange={(e) => setCustom({ ...custom, team: e.target.value as Team })}>{(Object.keys(TEAM_LABEL) as Team[]).map((k) => <option key={k} value={k}>{TEAM_LABEL[k]}</option>)}</select>
        <input aria-label="Task" style={{ flex: 1, minWidth: 160 }} placeholder="Something else, for example a cake in the room" value={custom.body} onChange={(e) => setCustom({ ...custom, body: e.target.value })} />
      </div>
      <button className="btn sm" style={{ marginTop: 8 }} disabled={dis || (!Object.values(picked).some(Boolean) && !custom.body.trim())} onClick={() => act(async () => {
        for (const t of sug.filter((_, i) => picked[i])) await api.addGuestNote(guestId, { kind: "prep", body: t.text, reservation_id: s.reservation_id, team: t.team });
        if (custom.body.trim()) await api.addGuestNote(guestId, { kind: "prep", body: custom.body, reservation_id: s.reservation_id, team: custom.team });
        setPicked({}); setCustom({ ...custom, body: "" });
      }, "Tasks sent")}>Send tasks</button>
      {preps.filter((n) => n.reservation_id === s.reservation_id).length > 0 && <div style={{ marginTop: 8 }}>{preps.filter((n) => n.reservation_id === s.reservation_id).map((n) => <div key={n.id} className="sm" style={{ padding: "2px 0" }}>{n.done ? "✓" : "○"} {n.team ? TEAM_LABEL[n.team] : ""}: {n.body}</div>)}</div>}
    </div>}

    <div className="card" style={{ padding: 12, marginBottom: 10 }}>
      <h4 style={{ margin: "0 0 6px" }}>Feedback and notes</h4>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
        <select aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value as NoteKind)}>{(["feedback", "issue", "request", "praise", "note"] as NoteKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select>
        <input aria-label="Note" style={{ flex: 1, minWidth: 180 }} placeholder="What the guest said or asked for" value={text} onChange={(e) => setText(e.target.value)} />
        <button className="btn sm" disabled={dis || !text.trim()} onClick={() => act(async () => { await api.addGuestNote(guestId, { kind, body: text, reservation_id: s.reservation_id && stay ? s.reservation_id : null }); setText(""); }, "Note saved")}>Add</button>
      </div>
      {real.length === 0 && <p className="sm mute" style={{ margin: 0 }}>Nothing yet. Write down a complaint, a compliment or a request so the next stay goes better.</p>}
      {real.map((n, i) => <div key={n.id} style={{ padding: "8px 0", ...(i ? line : {}) }}>
        <div className="sm"><b style={{ color: n.kind === "issue" && !n.done ? TONE.act : n.kind === "praise" ? TONE.good : undefined }}>{KIND_LABEL[n.kind]}</b> <span className="mute">· {new Date(n.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}{n.by ? " · " + n.by : ""}</span>{(n.kind === "issue" || n.kind === "request" || n.kind === "feedback") && <span className="mute"> · {n.done ? "resolved" : "open"}</span>}</div>
        <div>{n.body}</div>
        {n.done && n.resolution && <div className="sm mute">Done: {n.resolution}</div>}
        {(n.kind === "issue" || n.kind === "request" || n.kind === "feedback") && (n.done
          ? <button className="btn sm sec" disabled={dis} onClick={() => act(() => api.setGuestNoteDone(n.id, false))}>Open again</button>
          : <div style={{ display: "flex", gap: 6, marginTop: 4, flexWrap: "wrap" }}><input aria-label="What was done" style={{ flex: 1, minWidth: 160 }} placeholder="What was done about it" value={resolveText[n.id] ?? ""} onChange={(e) => setResolveText({ ...resolveText, [n.id]: e.target.value })} /><button className="btn sm sec" disabled={dis} onClick={() => act(() => api.setGuestNoteDone(n.id, true, resolveText[n.id]), "Marked done")}>Mark done</button></div>)}
      </div>)}
    </div>

    <div className="card" style={{ padding: 12 }}>
      <h4 style={{ margin: "0 0 6px" }}>Stay history</h4>
      {data.visits.length === 0 ? <p className="sm mute" style={{ margin: 0 }}>No bookings yet.</p> : <table className="mx tl" style={{ width: "100%" }}><thead><tr><th>Dates</th><th>Room</th><th>Status</th><th>Total</th></tr></thead>
        <tbody>{data.visits.map((v) => <tr key={v.reservation_id}><td>{fmtDay(v.check_in)} – {fmtDay(v.check_out)}</td><td>{v.room_number ? `${v.room_number} · ` : ""}{v.type_name}</td><td>{STATUS_WORD[v.status] ?? v.status}</td><td>{v.total != null ? rs(v.total) : "–"}</td></tr>)}</tbody></table>}
    </div>
    <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 10 }}><button className="btn sec" onClick={onClose}>Close</button></div>
  </Modal>;
}

/* ---------------- tasks for a team ---------------- */
export function PrepList({ api, team }: { api: DataApi; team: Team }) {
  const [tasks, setTasks] = useState<PrepTask[] | null>(null);
  const [busy, setBusy] = useState("");
  const load = useCallback(() => { api.listPrepTasks(team).then(setTasks).catch(() => setTasks([])); }, [api, team]);
  useEffect(() => { load(); const t = setInterval(load, 60_000); return () => clearInterval(t); }, [load]);
  if (!tasks || tasks.length === 0) return null;
  return <div className="card" style={{ padding: 12, margin: "0 0 12px" }}>
    <h3 style={{ margin: "0 0 4px" }}>Get ready for guests</h3>
    <p className="sm mute" style={{ margin: "0 0 6px" }}>Things guests liked last time. Tick each one when it is done.</p>
    {tasks.map((t, i) => <label key={t.id} style={{ display: "flex", gap: 8, alignItems: "flex-start", padding: "6px 0", ...(i ? line : {}) }}>
      <input type="checkbox" style={{ width: "auto", marginTop: 3 }} disabled={busy === t.id} checked={false} onChange={async () => { setBusy(t.id); try { await api.setGuestNoteDone(t.id, true); } catch { /* shown again on the next load */ } setBusy(""); load(); }} />
      <span><b>{t.body}</b><div className="sm mute">{t.room ? `Room ${t.room} · ` : ""}{t.guest}{t.check_in ? ` · arrives ${fmtDay(t.check_in)}` : ""}</div></span>
    </label>)}
  </div>;
}
