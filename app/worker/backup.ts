// The weekly copy of everything. Every run of the scheduled job does a little of it: it asks the database for one page of one table
// (database function backup_chunk, 0068) and stores that page as a file in Cloudflare R2, then carries on next time from where it stopped.
// A run is finished when every table has been copied; the last eight weeks are kept. Files are scrambled (AES-256-GCM) when BACKUP_KEY is set.
// No network code here: the database call and the storage are handed in, so it is tested with stand-ins.

export interface R2Listing { objects: Array<{ key: string; size?: number }>; delimitedPrefixes?: string[]; truncated: boolean; cursor?: string }
export interface Bucket {
  get(key: string): Promise<{ text(): Promise<string> } | null>;
  put(key: string, value: string | Uint8Array): Promise<unknown>;
  list(o: { prefix?: string; delimiter?: string; cursor?: string; limit?: number }): Promise<R2Listing>;
  delete(keys: string | string[]): Promise<void>;
}
export interface BackupDeps {
  bucket: Bucket;
  rpc(fn: string, args: Record<string, unknown>): Promise<any>;
  token: string;
  /** Secret text the files are scrambled with. Without it they are stored as plain text. */
  key?: string;
  now(): number;
  /** How long one call may keep copying (ms). */
  budgetMs?: number;
  /** Rows per page. */
  pageRows?: number;
}
export interface BackupState {
  run: string; startedAt: string; updatedAt: string; finishedAt?: string; encrypted: boolean;
  tables: string[]; idx: number; after: string | null; seq: number; counts: Record<string, number>; files: number; bytes: number; error?: string;
}

export const KEEP_RUNS = 8;
export const STATE_KEY = "backups/state.json";
const DAY = 86400000;
const enc = new TextEncoder();

export const istDay = (ms: number) => new Date(ms + 5.5 * 3600000).toISOString().slice(0, 10);

async function aesKey(text: string, usage: KeyUsage[]): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", await crypto.subtle.digest("SHA-256", enc.encode(text)), "AES-GCM", false, usage);
}
/** 12 random bytes, then the scrambled text. */
export async function seal(text: string, key: string): Promise<Uint8Array> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(key, ["encrypt"]), enc.encode(text)));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
  return out;
}
export async function unseal(bytes: Uint8Array, key: string): Promise<string> {
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12) }, await aesKey(key, ["decrypt"]), bytes.slice(12)));
}

async function loadState(b: Bucket): Promise<BackupState | null> {
  const o = await b.get(STATE_KEY);
  if (!o) return null;
  try { return JSON.parse(await o.text()) as BackupState; } catch { return null; }
}
const saveState = (b: Bucket, s: BackupState) => b.put(STATE_KEY, JSON.stringify(s));

/** A finished run is followed by a new one on Sunday night (after 20:00 UTC, which is 1:30 am Monday in India), at least 6.5 days later; any time after 8 days. */
export function dueToStart(last: BackupState | null, nowMs: number): boolean {
  if (!last) return true;
  if (!last.finishedAt) return false;
  const since = nowMs - Date.parse(last.finishedAt);
  const d = new Date(nowMs);
  if (since >= 8 * DAY) return true;
  return since >= 6.5 * DAY && d.getUTCDay() === 0 && d.getUTCHours() >= 20;
}

async function newRun(d: BackupDeps): Promise<BackupState> {
  const list = (await d.rpc("backup_tables", { p_token: d.token })) as Array<{ name: string }>;
  const t = new Date(d.now()).toISOString();
  return { run: istDay(d.now()), startedAt: t, updatedAt: t, encrypted: !!d.key, tables: list.map((x) => x.name), idx: 0, after: null, seq: 0, counts: {}, files: 0, bytes: 0 };
}

export interface TickResult { status: "not-due" | "started" | "working" | "finished" | "error"; message: string; state?: BackupState }

/** Does a little of the copy. Call it often; it stops when its time is up and carries on next time. `force` starts a new run even if one is not due. */
export async function backupTick(d: BackupDeps, force = false): Promise<TickResult> {
  let st = await loadState(d.bucket);
  let started = false;
  try {
    if (!st || (st.finishedAt && (force || dueToStart(st, d.now())))) { st = await newRun(d); started = true; await saveState(d.bucket, st); }
    if (!st || st.finishedAt) return { status: "not-due", message: "Nothing to do until the next weekly run.", state: st ?? undefined };
    const until = d.now() + (d.budgetMs ?? 20000), rows = d.pageRows ?? 1000;
    while (st.idx < st.tables.length && d.now() < until) {
      const table = st.tables[st.idx];
      const r = await d.rpc("backup_chunk", { p_token: d.token, p_table: table, p_after: st.after, p_limit: rows });
      const list = (r?.rows ?? []) as unknown[];
      if (list.length) {
        const text = list.map((x) => JSON.stringify(x)).join("\n") + "\n";
        const body = st.encrypted && d.key ? await seal(text, d.key) : text;
        await d.bucket.put(`backups/${st.run}/${table}/${String(st.seq).padStart(6, "0")}.ndjson${st.encrypted ? ".enc" : ""}`, body);
        st.counts[table] = (st.counts[table] ?? 0) + list.length; st.files++; st.bytes += typeof body === "string" ? body.length : body.length;
      }
      if (r?.done || !list.length) { st.idx++; st.after = null; st.seq = 0; } else { st.after = r.next; st.seq++; }
      st.updatedAt = new Date(d.now()).toISOString(); delete st.error;
      await saveState(d.bucket, st);
    }
    if (st.idx >= st.tables.length) {
      st.finishedAt = new Date(d.now()).toISOString(); st.updatedAt = st.finishedAt;
      await d.bucket.put(`backups/${st.run}/manifest.json`, JSON.stringify({ run: st.run, startedAt: st.startedAt, finishedAt: st.finishedAt, encrypted: st.encrypted, tables: st.tables, counts: st.counts, files: st.files, bytes: st.bytes }));
      await saveState(d.bucket, st);
      await prune(d.bucket, st.run);
      return { status: "finished", message: `Backup ${st.run} finished: ${st.files} files.`, state: st };
    }
    return { status: started ? "started" : "working", message: `Backup ${st.run}: ${st.idx} of ${st.tables.length} tables copied.`, state: st };
  } catch (e) {
    const message = String((e as Error)?.message ?? e).slice(0, 300);
    if (st) { st.error = message; try { await saveState(d.bucket, st); } catch { /* the next run will say */ } }
    return { status: "error", message, state: st ?? undefined };
  }
}

/** Keeps the newest KEEP_RUNS runs (and always the one just finished); the rest are deleted. */
export async function prune(b: Bucket, current: string): Promise<string[]> {
  const found: string[] = []; let cursor: string | undefined;
  do {
    const l = await b.list({ prefix: "backups/", delimiter: "/", cursor });
    for (const p of l.delimitedPrefixes ?? []) { const m = /^backups\/(\d{4}-\d{2}-\d{2})\/$/.exec(p); if (m) found.push(m[1]); }
    cursor = l.truncated ? l.cursor : undefined;
  } while (cursor);
  const keep = new Set(found.sort().reverse().slice(0, KEEP_RUNS)); keep.add(current);
  const gone = found.filter((r) => !keep.has(r));
  for (const run of gone) {
    let c: string | undefined;
    do {
      const l = await b.list({ prefix: `backups/${run}/`, cursor: c, limit: 1000 });
      if (l.objects.length) await b.delete(l.objects.map((o) => o.key));
      c = l.truncated ? l.cursor : undefined;
    } while (c);
  }
  return gone;
}

export interface BackupStatus { running: boolean; current: BackupState | null; runs: Array<{ run: string; finishedAt: string | null; files: number; bytes: number; encrypted: boolean }> }
/** What the platform owner sees: the run in progress (if any) and the finished ones. */
export async function backupStatus(b: Bucket): Promise<BackupStatus> {
  const st = await loadState(b);
  const names: string[] = []; let cursor: string | undefined;
  do {
    const l = await b.list({ prefix: "backups/", delimiter: "/", cursor });
    for (const p of l.delimitedPrefixes ?? []) { const m = /^backups\/(\d{4}-\d{2}-\d{2})\/$/.exec(p); if (m) names.push(m[1]); }
    cursor = l.truncated ? l.cursor : undefined;
  } while (cursor);
  const runs: BackupStatus["runs"] = [];
  for (const run of names.sort().reverse()) {
    const o = await b.get(`backups/${run}/manifest.json`);
    if (!o) continue;
    try { const m = JSON.parse(await o.text()); runs.push({ run, finishedAt: m.finishedAt ?? null, files: m.files ?? 0, bytes: m.bytes ?? 0, encrypted: !!m.encrypted }); } catch { /* skip a damaged manifest */ }
  }
  return { running: !!st && !st.finishedAt, current: st, runs };
}

/**
 * One step of "download a full backup to my computer". { list: true } gives the table names; { table, after } gives one page of
 * one table as a line of the file: plain JSON, or "enc:" + base64 of the scrambled JSON when BACKUP_KEY is set.
 */
export async function backupPart(env: { BACKUP_JOB_TOKEN?: string; BACKUP_KEY?: string; [k: string]: any }, body: { list?: boolean; table?: string; after?: string | null },
  rpc: (fn: string, args: Record<string, unknown>) => Promise<any>): Promise<{ tables?: string[]; encrypted?: boolean; line?: string; next?: string | null; done?: boolean }> {
  const token = env.BACKUP_JOB_TOKEN as string;
  if (body?.list) {
    const t = (await rpc("backup_tables", { p_token: token })) as Array<{ name: string }>;
    return { tables: t.map((x) => x.name), encrypted: !!env.BACKUP_KEY };
  }
  if (!body?.table) throw new Error("no table named");
  const c = await rpc("backup_chunk", { p_token: token, p_table: body.table, p_after: body.after ?? null, p_limit: 1000 });
  const json = JSON.stringify({ t: body.table, rows: c.rows });
  let line = json;
  if (env.BACKUP_KEY) { const bytes = await seal(json, env.BACKUP_KEY); let bin = ""; for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192)); line = "enc:" + btoa(bin); }
  return { line, next: c.next ?? null, done: !!c.done };
}
