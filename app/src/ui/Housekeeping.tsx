// Stage 1.5: housekeeping. Big buttons, one room per card, made to be used on a phone.
import React, { useCallback, useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { HkTask } from "../domain/types.ts";
import { useAction, useToast } from "./kit.tsx";

const time = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

export function HousekeepingPage({ api, onChanged }: { api: DataApi; onChanged?: () => void }) {
  const toast = useToast();
  const { busy, error, setError, run } = useAction();
  const [tasks, setTasks] = useState<HkTask[] | null>(null);
  const [loadError, setLoadError] = useState("");

  const load = useCallback(async () => {
    try { setTasks(await api.listHousekeeping()); setLoadError(""); } catch (e) { setLoadError((e as Error).message); }
  }, [api]);
  useEffect(() => { load(); }, [load]);

  if (loadError) return <div className="banner" role="alert">{loadError} <button className="btn sm sec" onClick={load}>Try again</button></div>;
  if (!tasks) return <p className="mute">Loading…</p>;

  const todo = tasks.filter((t) => t.status !== "done");
  const done = tasks.filter((t) => t.status === "done");

  const start = async (t: HkTask) => {
    const ok = await run(async () => { await api.hkStart(t.id); return true; });
    if (ok) { toast(`Cleaning started in room ${t.room_number}`); await load(); onChanged?.(); }
  };
  const finish = async (t: HkTask) => {
    const ok = await run(async () => { await api.hkFinish(t.id); return true; });
    if (ok) { toast(`Room ${t.room_number} is ready`); await load(); onChanged?.(); }
  };

  return (
    <>
      <div className="top"><div><h1>Housekeeping</h1><p className="mute">{todo.length === 0 ? "No rooms waiting to be cleaned." : `${todo.length} room${todo.length === 1 ? "" : "s"} to clean.`}</p></div></div>
      {error && <div className="banner" role="alert" onClick={() => setError("")}>{error}</div>}
      <div style={{ display: "grid", gap: 12 }}>
        {todo.map((t) => (
          <div className="card" key={t.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
            <div>
              <div style={{ fontSize: 24, fontWeight: 700 }}>Room {t.room_number}</div>
              <div className="sm mute">{t.type_name} · {t.floor === 0 ? "Ground floor" : "Floor " + t.floor}{t.note ? " · " + t.note : ""}</div>
              {t.status === "in_progress" && <span className="chip st-cleaning" style={{ marginTop: 6, display: "inline-block" }}>Being cleaned</span>}
            </div>
            {t.status === "todo"
              ? <button className="btn" style={{ minWidth: 150, padding: "14px 20px" }} disabled={busy} onClick={() => start(t)}>Start cleaning</button>
              : <button className="btn green" style={{ minWidth: 150, padding: "14px 20px" }} disabled={busy} onClick={() => finish(t)}>Mark ready</button>}
          </div>
        ))}
      </div>
      {done.length > 0 && (
        <>
          <h3 style={{ margin: "26px 0 10px" }}>Cleaned in the last 24 hours</h3>
          <div className="card">
            {done.map((t) => (
              <div className="arr" key={t.id}><div><b>Room {t.room_number}</b> <span className="sm mute">· {t.type_name}</span></div><span className="sm mute">{t.done_at ? time(t.done_at) : ""}</span></div>
            ))}
          </div>
        </>
      )}
    </>
  );
}
