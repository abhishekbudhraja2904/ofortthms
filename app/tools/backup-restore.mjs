// Turns a downloaded weekly backup back into SQL you can run on a fresh database.
//   node tools/backup-restore.mjs --dir <folder that holds the run folders> --run 2027-01-04 [--key <BACKUP_KEY>] [--supabase] --out restore.sql
// 1. Make a new Supabase project and apply every file in supabase/migrations, in order (they make the empty tables).
// 2. Download the run folder (backups/<run>/ from your R2 bucket) to your computer.
// 3. Run this tool, then run restore.sql on the new database (SQL editor or psql).
// Rows already there are left alone (on conflict do nothing), so running it twice is safe.
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { webcrypto } from "node:crypto";

const a = process.argv.slice(2), arg = (n) => { const i = a.indexOf("--" + n); return i >= 0 ? a[i + 1] : undefined; };
const dir = arg("dir"), run = arg("run"), key = arg("key"), out = arg("out") || "restore.sql", supabase = a.includes("--supabase");
if (!dir || !run) { console.error("Usage: node tools/backup-restore.mjs --dir <folder> --run <YYYY-MM-DD> [--key <BACKUP_KEY>] [--supabase] --out restore.sql"); process.exit(2); }
const base = join(dir, run);
if (!existsSync(join(base, "manifest.json"))) { console.error(`No manifest.json in ${base}. Is that the right folder, and did the copy finish?`); process.exit(2); }
const manifest = JSON.parse(readFileSync(join(base, "manifest.json"), "utf8"));
if (manifest.encrypted && !key) { console.error("These files are scrambled. Give the key with --key (the BACKUP_KEY from Cloudflare)."); process.exit(2); }

const enc = new TextEncoder();
async function open(buf) {
  if (!manifest.encrypted) return buf.toString("utf8");
  const k = await webcrypto.subtle.importKey("raw", await webcrypto.subtle.digest("SHA-256", enc.encode(key)), "AES-GCM", false, ["decrypt"]);
  try { return new TextDecoder().decode(await webcrypto.subtle.decrypt({ name: "AES-GCM", iv: buf.subarray(0, 12) }, k, buf.subarray(12))); }
  catch { console.error("A file would not open: the key is wrong, or the file is damaged."); process.exit(3); }
}
const lit = (json) => { let tag = "bk"; while (json.includes("$" + tag + "$")) tag += "x"; return `$${tag}$${json}$${tag}$`; };
const q = (t) => '"' + t.replace(/"/g, '""') + '"';

const sql = [`-- Restore of backup ${run}: ${manifest.tables.length} tables, ${Object.values(manifest.counts).reduce((x, y) => x + y, 0)} rows.`, "begin;", "set session_replication_role = replica;"];
let rows = 0;
for (const table of manifest.tables) {
  const tdir = join(base, table);
  if (!existsSync(tdir)) continue;
  for (const f of readdirSync(tdir).sort()) {
    const text = await open(readFileSync(join(tdir, f)));
    const list = text.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
    rows += list.length;
    const json = JSON.stringify(list);
    if (table === "auth_users") {
      sql.push(supabase
        ? `insert into auth.users (id, email, phone, created_at, aud, role) select id, email, phone, created_at, 'authenticated', 'authenticated' from jsonb_to_recordset(${lit(json)}::jsonb) as x(id uuid, email text, phone text, created_at timestamptz) on conflict do nothing;`
        : `insert into auth.users (id, email) select id, email from jsonb_to_recordset(${lit(json)}::jsonb) as x(id uuid, email text) on conflict do nothing;`);
    } else {
      sql.push(`insert into public.${q(table)} select * from jsonb_populate_recordset(null::public.${q(table)}, ${lit(json)}::jsonb) on conflict do nothing;`);
    }
  }
}
sql.push("set session_replication_role = origin;", "commit;", "");
writeFileSync(out, sql.join("\n"));
console.log(`Wrote ${out}: ${rows} rows from ${manifest.tables.length} tables.${supabase ? "" : " (Logins are restored as id and email only; people use 'Forgot password'. Add --supabase for a real Supabase project.)"}`);
