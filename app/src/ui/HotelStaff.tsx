// Level 1: the hotel's own details (printed on invoices) and the people who can sign in.
import React, { useCallback, useContext, useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { Hotel, StaffMember, StaffRole } from "../domain/types.ts";
import { FeaturesCtx, Modal, PasswordInput, useAction, useIsOffline, useToast } from "./kit.tsx";
import { FEATURES } from "../domain/types.ts";
import { HoldButton } from "./fx.tsx";

export const ROLES: Array<{ value: StaffRole; label: string; what: string }> = [
  { value: "owner", label: "Owner", what: "Everything, including hotel details and staff." },
  { value: "manager", label: "Manager", what: "Everything except changing hotel details and staff." },
  { value: "front_desk", label: "Front desk", what: "Bookings, check-in and check-out, keys, bills and guests." },
  { value: "housekeeping", label: "Housekeeping", what: "Only the room cleaning list." },
  { value: "accountant", label: "Accountant", what: "Bills, invoices, day close and reports." },
];
export const roleLabel = (r: string) => ROLES.find((x) => x.value === r)?.label ?? r;

export function HotelStaffPage({ api, canEdit, onHotelChanged, goHelp }: { api: DataApi; canEdit: boolean; onHotelChanged: () => void; goHelp?: () => void }) {
  const feats = useContext(FeaturesCtx);
  const offline = useIsOffline();
  const toast = useToast();
  const hot = useAction();
  const add = useAction();
  const row = useAction();
  const [hotel, setHotel] = useState<Hotel | null>(null);
  const [f, setF] = useState({ name: "", city: "", address: "", phone: "", gstin: "", checkin_time: "14:00", checkout_time: "12:00", overdue_grace_min: 30 });
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [loadError, setLoadError] = useState("");
  const [n, setN] = useState({ name: "", email: "", password: "", role: "front_desk" as StaffRole });
  const [editing, setEditing] = useState<string | null>(null);
  const [ed, setEd] = useState({ name: "", role: "front_desk" as StaffRole });
  const [addOpen, setAddOpen] = useState(false);
  const [resetFor, setResetFor] = useState<string | null>(null);
  const [newPw, setNewPw] = useState("");

  const load = useCallback(async () => {
    try {
      const [h, s] = await Promise.all([api.getHotel(), api.listStaff()]);
      if (h) { setHotel(h); setF({ name: h.name, city: h.city ?? "", address: h.address ?? "", phone: h.phone ?? "", gstin: h.gstin ?? "", checkin_time: h.checkin_time, checkout_time: h.checkout_time, overdue_grace_min: h.overdue_grace_min ?? 30 }); }
      setStaff(s); setLoadError("");
    } catch (e) { setLoadError((e as Error).message); }
  }, [api]);
  useEffect(() => { load(); }, [load]);

  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  const saveHotel = () => hot.run(async () => { await api.updateHotel(f); toast("Hotel details saved"); await load(); onHotelChanged(); });
  const addStaff = () => add.run(async () => {
    await api.addStaff(n);
    toast(`${n.name.trim()} can now sign in`); setN({ name: "", email: "", password: "", role: "front_desk" }); setAddOpen(false); await load();
  });
  const startEdit = (m: StaffMember) => { setEditing(m.user_id); setEd({ name: m.name, role: m.role }); row.setError(""); };
  const saveEdit = (m: StaffMember) => row.run(async () => { await api.updateStaff(m.user_id, { name: ed.name, role: ed.role, active: m.active }); setEditing(null); toast("Saved"); await load(); });
  const doReset = (m: StaffMember) => row.run(async () => {
    await api.resetPassword(m.user_id, newPw);
    toast(`${m.name}'s password is changed. They are signed out and must use the new one.`); setResetFor(null); setNewPw("");
  });
  const remove = (m: StaffMember) => row.run(async () => {
    if (!window.confirm(`Remove ${m.name} from the hotel? They will no longer be able to see anything. Their past work stays in the records. You can add them again later.`)) return;
    await api.removeStaff(m.user_id); toast(`${m.name} removed`); setEditing(null); setResetFor(null); await load();
  });
  const setLocks = (allow: boolean) => hot.run(async () => { await api.setManagersSetLocks(allow); toast(allow ? "Managers can now enter lock numbers" : "Only you can enter lock numbers"); await load(); onHotelChanged(); });
  const setApprovals = (on: boolean) => hot.run(async () => { await api.setApprovalsRequired(on); toast(on ? "Staff now need your approval" : "Approvals are off"); await load(); onHotelChanged(); });
  const toggle = (m: StaffMember) => row.run(async () => {
    if (m.active && !window.confirm(`Switch off ${m.name}? They will not be able to use the system until you switch them back on.`)) return;
    await api.updateStaff(m.user_id, { name: m.name, role: m.role, active: !m.active }); toast(m.active ? "Switched off" : "Switched on"); await load();
  });

  return (
    <>
      <div className="top"><div><h1>Hotel and staff</h1><p className="mute">The hotel's details appear on every invoice. Staff sign in with their own email and password.</p></div></div>
      {offline && <div className="banner">This page needs the internet.</div>}
      {loadError && <div className="banner" role="alert">{loadError} <button className="btn sm sec" onClick={load}>Try again</button></div>}

      {feats && (
        <div className="card" style={{ marginBottom: 14 }}>
          <h3 style={{ marginTop: 0 }}>Your plan{feats.plan_code ? ": " + feats.plan_code : ""}</h3>
          <div className="planrow"><span className="planon">✓</span> Rooms, bills and keys</div>
          {FEATURES.map((f) => feats.features.includes(f.key)
            ? <div key={f.key} className="planrow"><span className="planon">✓</span> {f.label}</div>
            : <div key={f.key} className="planrow mute"><span className="planoff" aria-hidden="true">🔒</span> {f.label} <span className="sm">(not in your plan)</span></div>)}
          {FEATURES.some((f) => !feats.features.includes(f.key)) && (
            <p className="sm mute" style={{ margin: "8px 0 0" }}>Ask OFORT to add these. {goHelp && <button className="linkbtn" onClick={goHelp}>Help and support</button>}</p>
          )}
        </div>
      )}

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Hotel details</h3>
        {!canEdit && <p className="sm mute">Only the owner can change these.</p>}
        <div className="row">
          <div className="field"><label className="f" htmlFor="hs-name">Hotel name</label><input id="hs-name" value={f.name} disabled={!canEdit} onChange={(e) => set({ name: e.target.value })} /></div>
          <div className="field"><label className="f" htmlFor="hs-city">City</label><input id="hs-city" value={f.city} disabled={!canEdit} onChange={(e) => set({ city: e.target.value })} /></div>
        </div>
        <div className="field"><label className="f" htmlFor="hs-addr">Address</label><input id="hs-addr" value={f.address} disabled={!canEdit} onChange={(e) => set({ address: e.target.value })} placeholder="Street, area, PIN code" /></div>
        <div className="row">
          <div className="field"><label className="f" htmlFor="hs-phone">Phone</label><input id="hs-phone" value={f.phone} disabled={!canEdit} onChange={(e) => set({ phone: e.target.value })} /></div>
          <div className="field"><label className="f" htmlFor="hs-gst">GSTIN</label><input id="hs-gst" value={f.gstin} disabled={!canEdit} maxLength={15} onChange={(e) => set({ gstin: e.target.value.toUpperCase() })} placeholder="15 letters and digits" /></div>
        </div>
        <div className="row">
          <div className="field"><label className="f" htmlFor="hs-in">Check-in time</label><input id="hs-in" type="time" value={f.checkin_time} disabled={!canEdit} onChange={(e) => set({ checkin_time: e.target.value })} /></div>
          <div className="field"><label className="f" htmlFor="hs-out">Check-out time</label><input id="hs-out" type="time" value={f.checkout_time} disabled={!canEdit} onChange={(e) => set({ checkout_time: e.target.value })} /></div>
          <div className="field"><label className="f" htmlFor="hs-grace">Overdue after (minutes)</label><input id="hs-grace" type="number" min={0} max={240} step={5} value={f.overdue_grace_min} disabled={!canEdit} onChange={(e) => set({ overdue_grace_min: Math.round(Number(e.target.value) || 0) })} title="How long after check-out time a guest still in the room shows as overdue on the reception home" /></div>
        </div>
        {hot.error && <div className="banner" role="alert">{hot.error}</div>}
        {canEdit && <button className="btn" disabled={hot.busy || offline || !hotel} onClick={saveHotel}>Save hotel details</button>}
        {canEdit && hotel && (
          <label style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 16 }}>
            <input type="checkbox" style={{ width: "auto" }} disabled={hot.busy || offline} checked={!!hotel.managers_set_locks} onChange={(e) => setLocks(e.target.checked)} />
            Let managers enter lock numbers (you can always; nobody else can)
          </label>
        )}
        {canEdit && hotel && (
          <label style={{ display: "flex", gap: 8, alignItems: "flex-start", marginTop: 12 }}>
            <input type="checkbox" style={{ width: "auto", marginTop: 4 }} disabled={hot.busy || offline} checked={hotel.approvals_required !== false} onChange={(e) => setApprovals(e.target.checked)} />
            <span>Staff need my approval to void a charge, give a refund or issue a credit note (you can always do these yourself). Requests appear on your Today page and under Approvals.</span>
          </label>
        )}
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <div className="arr" style={{ marginBottom: 6 }}>
          <h3 style={{ margin: 0 }}>Staff</h3>
          {canEdit && <button className="btn sm" disabled={offline} onClick={() => { setAddOpen(true); add.setError(""); }}>Add staff</button>}
        </div>
        {staff.length === 0 && !loadError && <p className="mute">No staff yet.</p>}
        {row.error && <div className="banner" role="alert">{row.error}</div>}
        {staff.map((m) => (
          <div key={m.user_id} style={{ borderTop: "1px solid var(--line)", padding: "10px 0", opacity: m.active ? 1 : 0.6 }}>
            <div className="arr">
              <div><b>{m.name}</b> <span className="sm mute">· {roleLabel(m.role)}{m.email ? ` · ${m.email}` : ""}{m.active ? "" : " · switched off"}</span></div>
              {canEdit && (
                <div style={{ display: "flex", gap: 6 }}>
                  <button className="btn sm sec" disabled={offline} onClick={() => (editing === m.user_id ? setEditing(null) : startEdit(m))}>Change</button>
                  <button className="btn sm sec" disabled={offline} onClick={() => { setResetFor(resetFor === m.user_id ? null : m.user_id); setNewPw(""); row.setError(""); }}>Reset password</button>
                  <button className="btn sm sec" disabled={offline || row.busy} onClick={() => toggle(m)}>{m.active ? "Switch off" : "Switch on"}</button>
                  <HoldButton className="btn sm red" disabled={offline || row.busy} onConfirm={() => remove(m)}>Remove</HoldButton>
                </div>
              )}
            </div>
            {resetFor === m.user_id && (
              <div style={{ maxWidth: 420, marginTop: 10 }}>
                <label className="f" htmlFor={"rp-" + m.user_id}>New password for {m.name}</label>
                <PasswordInput id={"rp-" + m.user_id} value={newPw} onChange={setNewPw} placeholder="At least 8 characters" />
                <p className="sm mute" style={{ margin: "8px 0" }}>They will be signed out everywhere. Tell them the new password yourself.</p>
                <button className="btn sm" disabled={row.busy} onClick={() => doReset(m)}>Set new password</button>
              </div>
            )}
            {editing === m.user_id && (
              <div style={{ maxWidth: 520, marginTop: 10 }}>
                <div className="row">
                  <div className="field"><label className="f" htmlFor={"ed-n-" + m.user_id}>Name</label><input id={"ed-n-" + m.user_id} value={ed.name} onChange={(e) => setEd({ ...ed, name: e.target.value })} /></div>
                  <div className="field"><label className="f" htmlFor={"ed-r-" + m.user_id}>Job</label>
                    <select id={"ed-r-" + m.user_id} value={ed.role} onChange={(e) => setEd({ ...ed, role: e.target.value as StaffRole })}>{ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</select>
                  </div>
                </div>
                <button className="btn sm" disabled={row.busy} onClick={() => saveEdit(m)}>Save</button>
              </div>
            )}
          </div>
        ))}
      </div>

      {canEdit && addOpen && (
        <Modal title="Add a staff member" onClose={() => setAddOpen(false)}>
          <p className="sm mute" style={{ marginBottom: 12 }}>Give them the email and temporary password yourself. Each person should use their own login, never a shared one.</p>
          <div className="row">
            <div className="field"><label className="f" htmlFor="ns-name">Name</label><input id="ns-name" value={n.name} onChange={(e) => setN({ ...n, name: e.target.value })} /></div>
            <div className="field"><label className="f" htmlFor="ns-role">Job</label>
              <select id="ns-role" value={n.role} onChange={(e) => setN({ ...n, role: e.target.value as StaffRole })}>{ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</select>
            </div>
          </div>
          <div className="row">
            <div className="field"><label className="f" htmlFor="ns-email">Email</label><input id="ns-email" type="email" autoComplete="off" value={n.email} onChange={(e) => setN({ ...n, email: e.target.value })} /></div>
            <div className="field"><label className="f" htmlFor="ns-pw">Temporary password</label><PasswordInput id="ns-pw" value={n.password} onChange={(v) => setN({ ...n, password: v })} placeholder="At least 8 characters" /></div>
          </div>
          <p className="sm mute" style={{ marginBottom: 14 }}>{ROLES.find((r) => r.value === n.role)?.what}</p>
          {add.error && <div className="banner" role="alert">{add.error}</div>}
          <button className="btn" disabled={add.busy || offline} onClick={addStaff}>{add.busy ? "Adding…" : "Add staff member"}</button>
          <button className="btn sec" style={{ marginLeft: 8 }} onClick={() => setAddOpen(false)}>Cancel</button>
        </Modal>
      )}
    </>
  );
}
