// The weekly copy: every row lands in a file exactly once, it carries on after an interruption, files are scrambled when a key is set,
// it starts on Sunday night, and only the newest eight runs are kept.
import assert from "node:assert/strict";
import { backupTick, backupStatus, dueToStart, prune, seal, unseal, istDay, KEEP_RUNS, type Bucket, type BackupDeps, type BackupState } from "../worker/backup.ts";

class FakeBucket implements Bucket {
  files = new Map<string, string | Uint8Array>();
  async get(key: string) { const v = this.files.get(key); return v === undefined ? null : { text: async () => (typeof v === "string" ? v : new TextDecoder().decode(v)) }; }
  async put(key: string, value: string | Uint8Array) { this.files.set(key, value); }
  async list(o: { prefix?: string; delimiter?: string; cursor?: string; limit?: number }) {
    const keys = [...this.files.keys()].filter((k) => k.startsWith(o.prefix ?? "")).sort();
    if (o.delimiter) {
      const pre = new Set<string>(), objs: string[] = [];
      for (const k of keys) { const rest = k.slice((o.prefix ?? "").length); const i = rest.indexOf(o.delimiter); if (i >= 0) pre.add((o.prefix ?? "") + rest.slice(0, i + 1)); else objs.push(k); }
      return { objects: objs.map((key) => ({ key })), delimitedPrefixes: [...pre].sort(), truncated: false };
    }
    const from = Number(o.cursor ?? 0), lim = o.limit ?? 3, slice = keys.slice(from, from + lim);
    return { objects: slice.map((key) => ({ key })), truncated: from + lim < keys.length, cursor: String(from + lim) };
  }
  async delete(keys: string | string[]) { for (const k of Array.isArray(keys) ? keys : [keys]) this.files.delete(k); }
}

const TABLES: Record<string, unknown[]> = {
  auth_users: [{ id: "u1", email: "a@x" }],
  guests: Array.from({ length: 2500 }, (_, i) => ({ id: "g" + i, name: "Guest " + i })),
  hotels: [{ id: "h1", name: "Secret Hotel Name" }],
  empty: [],
};
let calls = 0;
const rpc = async (fn: string, a: Record<string, unknown>) => {
  calls++;
  assert.equal(a.p_token, "tok", "the token is sent");
  if (fn === "backup_tables") return Object.keys(TABLES).map((name) => ({ name, rows: TABLES[name].length }));
  const all = TABLES[a.p_table as string]; const from = a.p_after ? Number(a.p_after) : 0, lim = a.p_limit as number;
  const rows = all.slice(from, from + lim);
  return { rows, next: String(from + rows.length), done: rows.length < lim };
};
const NOW = Date.parse("2027-01-03T21:00:00Z"); // a Sunday night
const deps = (b: Bucket, extra: Partial<BackupDeps> = {}): BackupDeps => ({ bucket: b, rpc, token: "tok", now: () => NOW, budgetMs: 1e9, ...extra });
const rowsBack = async (b: FakeBucket, run: string, table: string, key?: string) => {
  const out: unknown[] = [];
  for (const k of [...b.files.keys()].filter((k) => k.startsWith(`backups/${run}/${table}/`)).sort()) {
    const v = b.files.get(k)!; const text = typeof v === "string" ? v : await unseal(v, key!);
    out.push(...text.trim().split("\n").map((l) => JSON.parse(l)));
  }
  return out;
};

// 1. a whole run in one go
{
  const b = new FakeBucket();
  const r = await backupTick(deps(b));
  assert.equal(r.status, "finished", r.message);
  assert.equal(istDay(NOW), "2027-01-04", "the run is named by the Indian day");
  for (const t of Object.keys(TABLES)) assert.deepEqual(await rowsBack(b, "2027-01-04", t), TABLES[t], t + " came out whole, in order, once");
  const man = JSON.parse(await (await b.get("backups/2027-01-04/manifest.json"))!.text());
  assert.equal(man.counts.guests, 2500); assert.equal(man.files, 1 + 3 + 1); assert.equal(man.encrypted, false);
  assert.ok(!b.files.has("backups/2027-01-04/empty/000000.ndjson"), "an empty table writes no file");
  // 2. straight after: nothing to do
  const again = await backupTick(deps(b, { now: () => NOW + 3600000 }));
  assert.equal(again.status, "not-due");
  const s = await backupStatus(b);
  assert.equal(s.running, false); assert.equal(s.runs.length, 1); assert.equal(s.runs[0].run, "2027-01-04");
}

// 3. an interruption: the time is up after every page, so it takes many calls, and the result is the same
{
  const b = new FakeBucket(); let t = NOW; let n = 0;
  const slow = deps(b, { now: () => (t += 10), budgetMs: 25 });
  let last; do { last = await backupTick(slow); n++; assert.ok(n < 100, "it finishes"); } while (last.status !== "finished");
  assert.ok(n > 2, "it needed several calls (" + n + ")");
  for (const tb of Object.keys(TABLES)) assert.deepEqual(await rowsBack(b, "2027-01-04", tb), TABLES[tb], tb + " is the same after interruptions");
}

// 4. a failure is remembered and the next call carries on
{
  const b = new FakeBucket(); let fail = true;
  const flaky = { ...deps(b), rpc: async (fn: string, a: Record<string, unknown>) => { if (fail && fn === "backup_chunk" && a.p_table === "guests" && a.p_after) { fail = false; throw new Error("database said 500"); } return rpc(fn, a); } };
  const r1 = await backupTick(flaky); assert.equal(r1.status, "error"); assert.match(r1.message, /500/);
  assert.match((await backupStatus(b)).current!.error!, /500/, "the error is shown");
  const r2 = await backupTick(flaky); assert.equal(r2.status, "finished");
  assert.deepEqual(await rowsBack(b, "2027-01-04", "guests"), TABLES.guests, "no page lost or doubled after the failure");
}

// 5. scrambled files
{
  const b = new FakeBucket();
  const r = await backupTick(deps(b, { key: "a very long secret text" }));
  assert.equal(r.status, "finished");
  const file = b.files.get("backups/2027-01-04/hotels/000000.ndjson.enc") as Uint8Array;
  assert.ok(file instanceof Uint8Array && !new TextDecoder().decode(file).includes("Secret Hotel"), "the file does not show the hotel name");
  assert.deepEqual(await rowsBack(b, "2027-01-04", "hotels", "a very long secret text"), TABLES.hotels, "the right key opens it");
  await assert.rejects(() => unseal(file, "another key"), "a wrong key does not");
  assert.equal(JSON.parse(await (await b.get("backups/2027-01-04/manifest.json"))!.text()).encrypted, true);
  assert.deepEqual(Array.from((await seal("x", "k")).slice(0, 12)).length, 12);
}

// 6. when a run starts
{
  const fin = (iso: string): BackupState => ({ run: "x", startedAt: iso, updatedAt: iso, finishedAt: iso, encrypted: false, tables: [], idx: 0, after: null, seq: 0, counts: {}, files: 0, bytes: 0 });
  assert.equal(dueToStart(null, NOW), true, "the first run starts straight away");
  assert.equal(dueToStart({ ...fin("2027-01-03T21:00:00Z"), finishedAt: undefined }, NOW + 1e9), false, "a run in progress is not restarted");
  assert.equal(dueToStart(fin("2027-01-03T21:00:00Z"), Date.parse("2027-01-10T21:00:00Z")), true, "a week later, Sunday night");
  assert.equal(dueToStart(fin("2027-01-03T21:00:00Z"), Date.parse("2027-01-10T10:00:00Z")), false, "Sunday morning is too early");
  assert.equal(dueToStart(fin("2027-01-03T21:00:00Z"), Date.parse("2027-01-08T21:00:00Z")), false, "a Friday night is not the time");
  assert.equal(dueToStart(fin("2027-01-03T21:00:00Z"), Date.parse("2027-01-12T09:00:00Z")), true, "after 8 days it catches up whatever the day");
}

// 7. only the newest eight runs are kept
{
  const b = new FakeBucket();
  const days = Array.from({ length: 11 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`);
  for (const d of days) for (let i = 0; i < 5; i++) await b.put(`backups/${d}/guests/00000${i}.ndjson`, "x");
  await b.put("backups/state.json", "{}");
  const gone = await prune(b, "2026-11-11");
  assert.deepEqual(gone.sort(), days.slice(0, 3), "the three oldest go");
  const left = new Set([...b.files.keys()].map((k) => k.split("/")[1]));
  assert.equal([...left].filter((x) => /^\d/.test(x)).length, KEEP_RUNS);
  assert.ok(b.files.has("backups/state.json"), "the progress note is never deleted");
  assert.ok(![...b.files.keys()].some((k) => k.includes("2026-11-01")), "files of deleted runs are gone, all of them");
}
console.log("backup: ok");
