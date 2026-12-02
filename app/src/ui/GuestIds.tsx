// Stage 1.9: an ID record for every guest, Indian or foreign. The ID is kept for the hotel's own retention period
// after check-out and then cleared (by the manager, on this page).
import React, { useCallback, useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { GuestIdInput, GuestIdStatusRow, GuestIdType, IdSettings } from "../domain/types.ts";
import { useAction, useIsOffline, useToast } from "./kit.tsx";

export const ID_TYPES: Array<{ value: GuestIdType; label: string }> = [
  { value: "aadhaar", label: "Aadhaar" },
  { value: "passport", label: "Passport" },
  { value: "driving_licence", label: "Driving licence" },
  { value: "voter_id", label: "Voter ID" },
  { value: "other", label: "Other ID" },
];
export const idLabel = (t: GuestIdType | null | undefined) => ID_TYPES.find((x) => x.value === t)?.label ?? "ID";

export interface IdDraft { type: GuestIdType | ""; number: string; foreign: boolean; nationality: string }
export const emptyId = (): IdDraft => ({ type: "", number: "", foreign: false, nationality: "" });
export const idComplete = (d: IdDraft) => d.type !== "" && d.number.trim() !== "";
export const toInput = (d: IdDraft): GuestIdInput => ({ id_type: d.type as GuestIdType, id_number: d.number.trim(), is_foreign: d.foreign, nationality: d.foreign ? d.nationality.trim() || null : null });

/** The ID fields, shared by the check-in window and this page. */
export function IdFields({ value, onChange, idp }: { value: IdDraft; onChange: (d: IdDraft) => void; idp: string }) {
  const set = (p: Partial<IdDraft>) => onChange({ ...value, ...p });
  return (
    <>
      <div className="row">
        <div className="field">
          <label className="f" htmlFor={idp + "-type"}>ID proof</label>
          <select id={idp + "-type"} value={value.type} onChange={(e) => set({ type: e.target.value as GuestIdType | "" })}>
            <option value="">Choose</option>
            {ID_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </div>
        <div className="field">
          <label className="f" htmlFor={idp + "-num"}>ID number</label>
          <input id={idp + "-num"} value={value.number} onChange={(e) => set({ number: e.target.value })} autoComplete="off" />
        </div>
      </div>
      <div className="field">
        <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <input type="checkbox" style={{ width: "auto" }} checked={value.foreign} onChange={(e) => set({ foreign: e.target.checked, type: e.target.checked && value.type === "" ? "passport" : value.type })} />
          Foreign guest
        </label>
        {value.foreign && (
          <div style={{ marginTop: 8 }}>
            <label className="f" htmlFor={idp + "-nat"}>Nationality</label>
            <input id={idp + "-nat"} value={value.nationality} onChange={(e) => set({ nationality: e.target.value })} />
          </div>
        )}
      </div>
    </>
  );
}

export function GuestIdsPage({ api }: { api: DataApi }) {
  const offline = useIsOffline();
  const toast = useToast();
  const act = useAction();
  const [rows, setRows] = useState<GuestIdStatusRow[]>([]);
  const [settings, setSettings] = useState<IdSettings | null>(null);
  const [days, setDays] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [draft, setDraft] = useState<IdDraft>(emptyId());
  const [loadError, setLoadError] = useState("");

  const load = useCallback(async () => {
    try {
      const [r, s] = await Promise.all([api.listGuestIdStatus(), api.getIdSettings()]);
      setRows(r); setSettings(s); setDays(String(s.retention_days)); setLoadError("");
    } catch (e) { setLoadError((e as Error).message); }
  }, [api]);
  useEffect(() => { load(); }, [load]);

  const missing = rows.filter((r) => !r.has_id).length;

  const startEdit = async (r: GuestIdStatusRow) => {
    setOpen(r.guest_id); act.setError("");
    try {
      const g = await api.getGuestId(r.guest_id);
      setDraft({ type: g.id_type ?? "", number: g.id_number ?? "", foreign: g.is_foreign, nationality: g.nationality ?? "" });
    } catch { setDraft(emptyId()); }
  };
  const save = (r: GuestIdStatusRow) => act.run(async () => {
    if (!idComplete(draft)) throw new Error("Choose the ID type and type the ID number.");
    await api.saveGuestId(r.guest_id, toInput(draft));
    setOpen(null); toast("ID saved"); await load();
  });
  const saveDays = () => act.run(async () => {
    await api.setIdRetentionDays(Number(days)); toast("Saved"); await load();
  });
  const purge = () => act.run(async () => {
    if (!window.confirm("Clear the ID details of every guest past the retention date? This cannot be undone. The guest records stay.")) return;
    const n = await api.purgeExpiredIds(); toast(n === 1 ? "1 guest's ID cleared" : `${n} guests' IDs cleared`); await load();
  });

  return (
    <>
      <div className="top"><div><h1>Guest IDs</h1><p className="mute">Every guest needs an ID record, Indian or foreign. The ID is kept for a set time after check-out, then cleared.</p></div></div>
      {offline && <div className="banner">Guest IDs need the internet. Any ID not taken at check-in can be added here once the connection is back.</div>}
      {loadError && <div className="banner" role="alert">{loadError} <button className="btn sm sec" onClick={load}>Try again</button></div>}

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Guests in house</h3>
        {rows.length === 0 && <p className="mute">No guests in house.</p>}
        {missing > 0 && <p className="sm" style={{ color: "var(--red)" }}>{missing} {missing === 1 ? "guest has" : "guests have"} no ID on file.</p>}
        {rows.map((r) => (
          <div key={r.stay_id} style={{ borderTop: "1px solid var(--line)", padding: "10px 0" }}>
            <div className="arr">
              <div><b>Room {r.room}</b> · {r.guest_name} <span className="sm mute">· {r.has_id ? `${idLabel(r.id_type)} on file` : "no ID yet"}</span></div>
              <button className="btn sm sec" disabled={offline} onClick={() => (open === r.guest_id ? setOpen(null) : startEdit(r))}>{r.has_id ? "Change" : "Add ID"}</button>
            </div>
            {open === r.guest_id && (
              <div style={{ maxWidth: 520, marginTop: 10 }}>
                <IdFields idp={"gi-" + r.stay_id} value={draft} onChange={setDraft} />
                {act.error && <div className="banner" role="alert">{act.error}</div>}
                <button className="btn" disabled={act.busy} onClick={() => save(r)}>Save ID</button>
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h3 style={{ marginTop: 0 }}>How long IDs are kept</h3>
        <p className="sm mute">Counted from the check-out day. The right period is the hotel's decision. The starting value of 180 days is only a default, so please confirm it for your hotel.</p>
        {settings && (
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <label className="sm" htmlFor="gi-days">Keep for (days)</label>
            <input id="gi-days" inputMode="numeric" style={{ width: 100 }} value={days} onChange={(e) => setDays(e.target.value)} />
            <button className="btn sm sec" disabled={act.busy || offline || Number(days) === settings.retention_days} onClick={saveDays}>Save (owner only)</button>
          </div>
        )}
        {settings && (
          <div style={{ marginTop: 14 }}>
            <p className="sm">{settings.expired === 0 ? "No ID is past its retention date." : `${settings.expired} ${settings.expired === 1 ? "guest's ID is" : "guests' IDs are"} past the retention date.`}</p>
            <button className="btn sm" disabled={act.busy || offline || settings.expired === 0} onClick={purge}>Clear expired IDs</button>
          </div>
        )}
        {!open && act.error && <div className="banner" role="alert" style={{ marginTop: 10 }}>{act.error}</div>}
      </div>
    </>
  );
}
