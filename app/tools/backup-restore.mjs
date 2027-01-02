// Turns a downloaded weekly backup back into SQL you can run on a fresh database.
//   From a file downloaded from the Platform page:
//     node tools/backup-restore.mjs --file "OFORT HMS backup 2027-01-10.backup" [--key <BACKUP_KEY>] [--supabase] --out restore.sql
//   From the weekly copy in Cloudflare storage:
//     node tools/backup-restore.mjs --dir <folder that holds the run folders> --run 2027-01-04 [--key <BACKUP_KEY>] [--supabase] --out restore.sql
// 1. Make a new Supabase project and apply every file in supabase/migrations, in order (they make the empty tables).
// 2. Download the run folder (backups/<run>/ from your R2 bucket) to your computer.
// 3. Run this tool, then run restore.sql on the new database (SQL editor or psql).
// Rows already there are left alone (on conflict do nothing), so running it twice is safe.
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { webcrypto } from "node:crypto";

const a = process.argv.slice(2), arg = (n) => { const i = a.indexOf("--" + n); return i >= 0 ? a[i + 1] : undefined; };
const dir = arg("dir"), run = arg("run"), file = arg("file"), key = arg("key"), out = arg("out") || "restore.sql", supabase = a.includes("--supabase");
if (!file && (!dir || !run)) { console.error('Usage: node tools/backup-restore.mjs --file <downloaded backup> | --dir <folder> --run <YYYY-MM-DD>  [--key <BACKUP_KEY>] [--supabase] --out restore.sql'); process.exit(2); }

const enc = new TextEncoder();
let aes = null;
async function unscramble(bytes) {
  aes ??= await webcrypto.subtle.importKey("raw", await webcrypto.subtle.digest("SHA-256", enc.encode(key)), "AES-GCM", false, ["decrypt"]);
  try { return new TextDecoder().decode(await webcrypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(0, 12) }, aes, bytes.subarray(12))); }
  catch { console.error("A piece would not open: the key is wrong, or the file is damaged."); process.exit(3); }
}
const needKey = () => { if (!key) { console.error("These files are scrambled. Give the key with --key (the BACKUP_KEY from Cloudflare)."); process.exit(2); } };

// Both sources become the same thing: a list of { table, rows }.
const pages = []; let label;
if (file) {
  const lines = readFileSync(file, "utf8").split("\n").filter(Boolean);
  const head = JSON.parse(lines[0]);
  if (head.format !== "ofort-backup-1") { console.error("This does not look like an OFORT HMS backup file."); process.exit(2); }
  if (!JSON.parse(lines[lines.length - 1]).end) { console.error("The file is cut short (no end marker). Download it again."); process.exit(2); }
  label = file;
  for (const l of lines.slice(1, -1)) {
    let text = l;
    if (l.startsWith("enc:")) { needKey(); text = await unscramble(Buffer.from(l.slice(4), "base64")); }
    const p = JSON.parse(text); pages.push({ table: p.t, rows: p.rows });
  }
} else {
  const base = join(dir, run);
  if (!existsSync(join(base, "manifest.json"))) { console.error(`No manifest.json in ${base}. Is that the right folder, and did the copy finish?`); process.exit(2); }
  const manifest = JSON.parse(readFileSync(join(base, "manifest.json"), "utf8"));
  if (manifest.encrypted) needKey();
  label = run;
  for (const table of manifest.tables) {
    const tdir = join(base, table);
    if (!existsSync(tdir)) continue;
    for (const f of readdirSync(tdir).sort()) {
      const buf = readFileSync(join(tdir, f));
      const text = manifest.encrypted ? await unscramble(buf) : buf.toString("utf8");
      pages.push({ table, rows: text.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) });
    }
  }
}

const lit = (json) => { let tag = "bk"; while (json.includes("$" + tag + "$")) tag += "x"; return `$${tag}$${json}$${tag}$`; };
const q = (t) => '"' + t.replace(/"/g, '""') + '"';
const tables = new Set(pages.map((p) => p.table));
const sql = [`-- Restore of backup ${label}: ${tables.size} tables, ${pages.reduce((n, p) => n + p.rows.length, 0)} rows.`, "begin;", "set session_replication_role = replica;"];
let rows = 0;
for (const { table, rows: list } of pages) {
  if (!list.length) continue;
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
sql.push("set session_replication_role = origin;", "commit;", "");
writeFileSync(out, sql.join("\n"));
console.log(`Wrote ${out}: ${rows} rows from ${tables.size} tables.${supabase ? "" : " (Logins are restored as id and email only; people use 'Forgot password'. Add --supabase for a real Supabase project.)"}`);
