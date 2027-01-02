// The platform owner's backups: download a full copy to this computer (and do it by itself when it is 8 days old),
// plus the optional automatic copy to Cloudflare storage.
import React, { useCallback, useEffect, useRef, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { BackupInfo } from "../domain/types.ts";
import { backupDue, backupFileName, buildBackupFile, BACKUP_EVERY_DAYS } from "../domain/backupDownload.ts";
import { downloadText } from "./download.ts";
import { useAction, useToast } from "./kit.tsx";

const mb = (n: number) => (n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + " KB" : (n / 1024 / 1024).toFixed(1) + " MB");
const LAST = "ofort.backup.download.last";
const TRIED = "ofort.backup.download.tried";
const read = (k: string): number | null => { try { const v = localStorage.getItem(k); return v ? Number(v) : null; } catch { return null; } };
const write = (k: string, v: number) => { try { localStorage.setItem(k, String(v)); } catch { /* private window */ } };

export function BackupCard({ api }: { api: DataApi }) {
  const [info, setInfo] = useState<BackupInfo | null>(null);
  const [last, setLast] = useState<number | null>(read(LAST));
  const [prog, setProg] = useState<{ done: number; total: number } | null>(null);
  const [note, setNote] = useState("");
  const toast = useToast();
  const copy = useAction();
  const dl = useAction();
  const autoStarted = useRef(false);
  const load = useCallback(async () => { try { setInfo(await api.backupInfo()); } catch { setInfo(null); } }, [api]);
  useEffect(() => { void load(); const i = setInterval(load, 30000); return () => clearInterval(i); }, [load]);

  const download = useCallback(() => dl.run(async () => {
    setNote(""); setProg({ done: 0, total: 1 });
    try {
      const f = await buildBackupFile(api, (done, total) => setProg({ done, total }));
      downloadText(backupFileName(Date.now(), f.encrypted), f.text, "application/octet-stream");
      const now = Date.now(); write(LAST, now); setLast(now);
      setNote(`Saved: ${f.tables} tables, ${mb(f.text.length)}${f.encrypted ? ", scrambled with your backup key" : ", not scrambled (no BACKUP_KEY set in Cloudflare)"}. Keep it somewhere safe, not only in Downloads.`);
      toast("Backup downloaded.");
    } finally { setProg(null); }
  }), [api, dl, toast]);

  // When the last download is 8 days old or more, start one by itself when this page is opened (at most once every 6 hours, so a failure does not repeat).
  useEffect(() => {
    if (!info?.downloadReady || autoStarted.current) return;
    const now = Date.now(), tried = read(TRIED);
    if (!backupDue(read(LAST), now) || (tried !== null && now - tried < 6 * 3600000)) return;
    autoStarted.current = true; write(TRIED, now); void download();
  }, [info, download]);

  const start = () => copy.run(async () => { const r = await api.backupRunNow(); toast(r.message || "Started."); await load(); });
  if (!info) return null;
  const due = backupDue(last, Date.now());
  const lastRun = info.runs[0];
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="arr">
        <div>
          <b>Backup of all hotels</b>
          <div className="sm mute">One file with every hotel's records, saved to this computer. It starts by itself when you open this page and the last one is {BACKUP_EVERY_DAYS} days old.</div>
        </div>
        {info.downloadReady && <button className="btn" disabled={dl.busy} onClick={download}>{dl.busy ? "Preparing…" : "Download full backup"}</button>}
      </div>
      {!info.downloadReady && <p className="sm" style={{ marginTop: 10 }}>Not set up yet: Cloudflare needs the secret BACKUP_JOB_TOKEN (made in the SQL editor with select backup_new_job_token();).</p>}
      {info.downloadReady && (
        <div className="sm" style={{ marginTop: 10 }}>
          {prog && <div>Copying: {prog.done} of {prog.total} tables…</div>}
          <div>{last ? <>Last download on this computer: <b>{new Date(last).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</b>{due ? <span style={{ color: "#B3261E" }}> — due now</span> : null}</> : <span style={{ color: "#B3261E" }}>No download from this computer yet.</span>}</div>
          {note && <div>{note}</div>}
          {!info.encrypted && <div className="mute">Tip: set BACKUP_KEY (long random text) in Cloudflare so the file is scrambled. Keep a copy of the key; the file cannot be opened without it.</div>}
        </div>
      )}
      {dl.error && <div className="err" role="alert">{dl.error}</div>}
      {info.configured && (
        <div className="sm" style={{ marginTop: 12, paddingTop: 10, borderTop: "1px solid var(--line, #0002)" }}>
          <div className="arr">
            <div>
              <b>Automatic copy in Cloudflare storage</b>
              {info.progress && <div>In progress: {info.progress.done} of {info.progress.total} tables.{info.progress.error ? <span style={{ color: "#B3261E" }}> Trouble: {info.progress.error}.</span> : null}</div>}
              {lastRun ? <div>Last: <b>{lastRun.run}</b>, {lastRun.files} files, {mb(lastRun.bytes)}.</div> : <div className="mute">No copy has finished yet.</div>}
            </div>
            <button className="btn sec" disabled={copy.busy || info.running} onClick={start}>{info.running ? "Running…" : "Back up now"}</button>
          </div>
          {copy.error && <div className="err" role="alert">{copy.error}</div>}
        </div>
      )}
    </div>
  );
}
