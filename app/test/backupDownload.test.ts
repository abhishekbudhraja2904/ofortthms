// "Download a full backup to my computer": the file holds every row once, is scrambled when a key is set, and the 8-day rule is right.
import assert from "node:assert/strict";
import { backupPart, unseal } from "../worker/backup.ts";
import { buildBackupFile, backupDue, backupFileName, BACKUP_EVERY_DAYS } from "../src/domain/backupDownload.ts";

const TABLES: Record<string, unknown[]> = {
  auth_users: [{ id: "u1", email: "a@x" }],
  guests: Array.from({ length: 2500 }, (_, i) => ({ id: "g" + i, name: "Guest " + i })),
  empty: [],
};
const rpc = async (fn: string, a: Record<string, unknown>) => {
  assert.equal(a.p_token, "tok");
  if (fn === "backup_tables") return Object.keys(TABLES).map((name) => ({ name, rows: TABLES[name].length }));
  const all = TABLES[a.p_table as string]; const from = a.p_after ? Number(a.p_after) : 0, lim = a.p_limit as number;
  const rows = all.slice(from, from + lim);
  return { rows, next: String(from + rows.length), done: rows.length < lim };
};
const source = (key?: string) => ({ backupPart: (p: any) => backupPart({ BACKUP_JOB_TOKEN: "tok", BACKUP_KEY: key }, p, rpc) });
let n = 0; const t = async (name: string, f: () => Promise<void> | void) => { await f(); console.log("ok  ", name); n++; };

await t("a plain file holds every row once, with a first line and an end line", async () => {
  const f = await buildBackupFile(source(), () => {}, Date.parse("2027-01-10T00:00:00Z"));
  const lines = f.text.trim().split("\n");
  assert.equal(JSON.parse(lines[0]).format, "ofort-backup-1");
  assert.equal(JSON.parse(lines[lines.length - 1]).end, true);
  const guests = lines.slice(1, -1).map((l) => JSON.parse(l)).filter((p) => p.t === "guests").flatMap((p) => p.rows);
  assert.equal(guests.length, 2500);
  assert.equal(new Set(guests.map((g: any) => g.id)).size, 2500);
  assert.equal(f.rows, 2501);
  assert.equal(f.tables, 3);
});
await t("with a key every line is scrambled and opens only with that key", async () => {
  const f = await buildBackupFile(source("a-long-test-key-1234567890"));
  assert.equal(f.encrypted, true);
  assert.ok(!f.text.includes("Guest 17"), "no readable data in the file");
  const lines = f.text.trim().split("\n").slice(1, -1);
  assert.ok(lines.every((l) => l.startsWith("enc:")));
  const bytes = Uint8Array.from(atob(lines[1].slice(4)), (c) => c.charCodeAt(0));
  assert.equal(JSON.parse(await unseal(bytes, "a-long-test-key-1234567890")).t, "guests");
  await assert.rejects(() => unseal(bytes, "the wrong key"));
});
await t("progress is reported and a wrong token stops the download", async () => {
  const seen: number[] = []; await buildBackupFile(source(), (d) => seen.push(d));
  assert.equal(seen[seen.length - 1], 3);
  const bad = { backupPart: (p: any) => backupPart({ BACKUP_JOB_TOKEN: "nope" }, p, rpc) };
  await assert.rejects(() => buildBackupFile(bad));
});
await t("a download is due at 8 days, or when there never was one", () => {
  const now = Date.parse("2027-01-20T10:00:00Z"), day = 86400000;
  assert.equal(BACKUP_EVERY_DAYS, 8);
  assert.equal(backupDue(null, now), true);
  assert.equal(backupDue(now - 7 * day, now), false);
  assert.equal(backupDue(now - 8 * day, now), true);
  assert.equal(backupDue(NaN, now), true);
});
await t("the file name carries the Indian date and the kind", () => {
  assert.equal(backupFileName(Date.parse("2027-01-10T20:00:00Z"), true), "OFORT HMS backup 2027-01-11.backup");
  assert.equal(backupFileName(Date.parse("2027-01-10T10:00:00Z"), false), "OFORT HMS backup 2027-01-10.ndjson");
});
console.log(`backupDownload: ${n} ok`);
