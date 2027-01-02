// The platform owner's view of the weekly copy: is it connected, when did it last finish, is one running, and a button to start one now.
import React, { useCallback, useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { BackupInfo } from "../domain/types.ts";
import { useAction, useToast } from "./kit.tsx";

const mb = (n: number) => (n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + " KB" : (n / 1024 / 1024).toFixed(1) + " MB");

export function BackupCard({ api }: { api: DataApi }) {
  const [info, setInfo] = useState<BackupInfo | null>(null);
  const toast = useToast();
  const { busy, error, run } = useAction();
  const load = useCallback(async () => { try { setInfo(await api.backupInfo()); } catch { setInfo(null); } }, [api]);
  useEffect(() => { void load(); const i = setInterval(load, 30000); return () => clearInterval(i); }, [load]);
  const start = () => run(async () => { const r = await api.backupRunNow(); toast(r.message || "Started."); await load(); });
  if (!info) return null;
  const last = info.runs[0];
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="arr">
        <div>
          <b>Weekly backup of all hotels</b>
          <div className="sm mute">A full copy of every hotel's records is saved every Sunday night in your own Cloudflare storage, outside Supabase. The last 8 weeks are kept.</div>
        </div>
        {info.configured && <button className="btn sec" disabled={busy || info.running} onClick={start}>{info.running ? "Running…" : "Back up now"}</button>}
      </div>
      {!info.configured && <p className="sm" style={{ marginTop: 10 }}>{info.message || "Not connected yet."}</p>}
      {info.configured && (
        <div className="sm" style={{ marginTop: 10 }}>
          {info.progress && <div>In progress: {info.progress.done} of {info.progress.total} tables copied.{info.progress.error ? <span style={{ color: "#B3261E" }}> Trouble: {info.progress.error}. It tries again by itself.</span> : null}</div>}
          {last ? <div>Last finished copy: <b>{last.run}</b>, {last.files} files, {mb(last.bytes)}{last.encrypted ? ", scrambled with your backup key" : ", not scrambled (no BACKUP_KEY set)"}.</div>
                : !info.progress && <div>No copy has finished yet. The first one starts by itself within a few minutes.</div>}
          {info.runs.length > 1 && <div className="mute">Earlier: {info.runs.slice(1).map((r) => r.run).join(", ")}</div>}
        </div>
      )}
      {error && <div className="err" role="alert">{error}</div>}
    </div>
  );
}
