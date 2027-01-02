// Save and restore for real: copies a seeded local database to files with the Worker's own code, then rebuilds a second database from the files and compares every table.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, readdirSync, statSync, rmSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { backupTick, backupPart } from "../../app/worker/backup.ts";
import { buildBackupFile } from "../../app/src/domain/backupDownload.ts";

const SOCK = "/tmp/hms-bench-sock", PORT = "54330", ROOT = "/tmp/rt/bucket", KEY = process.env.KEY || undefined;
const psql = (db, args) => execFileSync("psql", ["-h", SOCK, "-p", PORT, "-U", "postgres", "-d", db, "-At", "-q", "-v", "ON_ERROR_STOP=1", ...args], { encoding: "utf8", maxBuffer: 1 << 30 });
rmSync(ROOT, { recursive: true, force: true }); mkdirSync(ROOT, { recursive: true });
const token = psql("hms", ["-c", "select backup_new_job_token()"]).trim();
const lit = (v) => v === null || v === undefined ? "null" : "'" + String(v).replace(/'/g, "''") + "'";
const rpc = async (fn, a) => {
  const args = fn === "backup_tables" ? `${lit(a.p_token)}` : `${lit(a.p_token)}, ${lit(a.p_table)}, ${lit(a.p_after)}, ${a.p_limit}`;
  return JSON.parse(psql("hms", ["-c", `select ${fn}(${args})`]));
};
const bucket = {
  async get(k) { const f = join(ROOT, k); return existsSync(f) ? { text: async () => readFileSync(f, "utf8") } : null; },
  async put(k, v) { const f = join(ROOT, k); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, v); },
  async list({ prefix = "", delimiter }) {
    const all = []; const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); statSync(p).isDirectory() ? walk(p) : all.push(p.slice(ROOT.length + 1)); } }; walk(ROOT);
    const keys = all.filter((k) => k.startsWith(prefix)).sort();
    if (!delimiter) return { objects: keys.map((key) => ({ key })), truncated: false };
    const pre = new Set(); const objs = [];
    for (const k of keys) { const rest = k.slice(prefix.length), i = rest.indexOf(delimiter); if (i >= 0) pre.add(prefix + rest.slice(0, i + 1)); else objs.push({ key: k }); }
    return { objects: objs, delimitedPrefixes: [...pre], truncated: false };
  },
  async delete(keys) { for (const k of [].concat(keys)) rmSync(join(ROOT, k), { force: true }); },
};
const FILE = process.env.MODE === "file";
let run = "";
if (FILE) {
  const f = await buildBackupFile({ backupPart: (p) => backupPart({ BACKUP_JOB_TOKEN: token, BACKUP_KEY: KEY }, p, rpc) });
  writeFileSync("/tmp/rt/backup.file", f.text);
  console.log(`downloaded file: ${f.tables} tables, ${(f.text.length / 1024 / 1024).toFixed(1)} MB${f.encrypted ? ", scrambled" : ""}`);
} else {
  let r; do { r = await backupTick({ bucket, rpc, token, key: KEY, now: () => Date.now(), budgetMs: 60000, pageRows: 500 }, true); if (r.status === "error") throw new Error(r.message); } while (r.status !== "finished");
  console.log(r.message);
  run = r.state.run;
}
// a fresh database with the same empty tables
psql("postgres", ["-c", "drop database if exists hms_restore"]); psql("postgres", ["-c", "create database hms_restore"]);
const stub = readFileSync(join(import.meta.dirname, "../tests/00_supabase_stub.sql"), "utf8").split("\n").filter((l) => !/^create role /.test(l)).join("\n");
writeFileSync("/tmp/rt/stub.sql", stub);
for (const f of ["/tmp/rt/stub.sql", ...readdirSync(join(import.meta.dirname, "../migrations")).sort().map((n) => join(import.meta.dirname, "../migrations", n))]) psql("hms_restore", ["-f", f, "-o", "/dev/null"]);
execFileSync("node", [join(import.meta.dirname, "../../app/tools/backup-restore.mjs"), ...(FILE ? ["--file", "/tmp/rt/backup.file"] : ["--dir", join(ROOT, "backups"), "--run", run]), ...(KEY ? ["--key", KEY] : []), "--out", "/tmp/rt/restore.sql"], { stdio: "inherit" });
psql("hms_restore", ["-f", "/tmp/rt/restore.sql", "-o", "/dev/null"]);
// compare every table
const tables = (FILE ? JSON.parse(readFileSync("/tmp/rt/backup.file", "utf8").split("\n")[0]).tables : JSON.parse(readFileSync(join(ROOT, "backups", run, "manifest.json"), "utf8")).tables).filter((t) => t !== "auth_users");
let bad = 0, total = 0;
for (const t of tables) {
  const q = `select count(*) || ':' || coalesce(md5(string_agg(to_jsonb(x)::text, '' order by to_jsonb(x)::text)), '') from public."${t}" x`;
  const a = psql("hms", ["-c", q]).trim(), b = psql("hms_restore", ["-c", q]).trim();
  total += Number(a.split(":")[0]);
  if (a !== b) { bad++; console.log("DIFFERENT:", t, a, b); }
}
const ua = psql("hms", ["-c", "select count(*) from auth.users"]).trim(), ub = psql("hms_restore", ["-c", "select count(*) from auth.users"]).trim();
if (ua !== ub) { bad++; console.log("DIFFERENT: logins", ua, ub); }
console.log(bad ? `FAILED: ${bad} tables differ` : `ROUND TRIP OK: ${tables.length} tables, ${total} rows, ${ua} logins, identical after restore${KEY ? " (scrambled files)" : ""}`);
process.exit(bad ? 1 : 0);
