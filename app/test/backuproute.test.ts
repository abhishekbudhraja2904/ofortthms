// /api/backup/part and /api/backup/status: platform owner only, work without a storage bucket, and never show the token or the key.
import assert from "node:assert/strict";
import worker, { setWaiter, type Env } from "../worker/index.ts";
setWaiter(async () => {});
const t = async (name: string, f: () => unknown | Promise<unknown>) => {
  try { await f(); console.log("ok  ", name); } catch (e) { console.log("FAIL", name, "\n   ", (e as Error).message); process.exitCode = 1; }
};
const env = (over: Partial<Env> = {}): Env => ({ ASSETS: { fetch: async () => new Response("app") }, SUPABASE_URL: "https://example.supabase.co", SUPABASE_ANON_KEY: "anon", BACKUP_JOB_TOKEN: "tok-secret-value", ...over } as Env);
const post = (path: string, body: unknown = {}) => new Request("https://hms.test" + path, { method: "POST", headers: { authorization: "Bearer jwt", apikey: "anon", "content-type": "application/json" }, body: JSON.stringify(body) });
const seen: string[] = [];
const net = (admin: boolean) => { seen.length = 0; globalThis.fetch = (async (input: any, init?: any) => {
  const url = String(input?.url ?? input); seen.push(url + " " + String(init?.body ?? ""));
  if (url.includes("am_platform_admin")) return new Response(JSON.stringify(admin), { status: 200 });
  if (url.includes("backup_tables")) return new Response(JSON.stringify([{ name: "guests", rows: 1 }]), { status: 200 });
  if (url.includes("backup_chunk")) return new Response(JSON.stringify({ rows: [{ id: 1 }], next: "(0,1)", done: true }), { status: 200 });
  throw new Error("unexpected " + url);
}) as any; };

await t("only the platform owner can download", async () => {
  net(false);
  const r = await worker.fetch(post("/api/backup/part", { list: true }), env());
  assert.equal(r.status, 403);
  assert.ok(!seen.some((s) => s.includes("backup_tables")), "the database was not asked");
});
await t("the table list and a page come back without any storage bucket", async () => {
  net(true);
  const a: any = await (await worker.fetch(post("/api/backup/part", { list: true }), env())).json();
  assert.deepEqual(a.tables, ["guests"]); assert.equal(a.encrypted, false);
  const b: any = await (await worker.fetch(post("/api/backup/part", { table: "guests", after: null }), env())).json();
  assert.equal(b.done, true); assert.deepEqual(JSON.parse(b.line), { t: "guests", rows: [{ id: 1 }] });
  assert.ok(!JSON.stringify(a) .includes("tok-secret-value") && !JSON.stringify(b).includes("tok-secret-value"));
});
await t("with BACKUP_KEY the page is scrambled", async () => {
  net(true);
  const b: any = await (await worker.fetch(post("/api/backup/part", { table: "guests" }), env({ BACKUP_KEY: "k".repeat(40) }))).json();
  assert.ok(b.line.startsWith("enc:")); assert.ok(!b.line.includes("guests"));
});
await t("without the token it says what is missing", async () => {
  net(true);
  const b: any = await (await worker.fetch(post("/api/backup/part", { list: true }), env({ BACKUP_JOB_TOKEN: undefined }))).json();
  assert.equal(b.ok, false); assert.match(b.message, /BACKUP_JOB_TOKEN/);
});
await t("status says a download is ready even with no bucket, and shows no secrets", async () => {
  net(true);
  const b: any = await (await worker.fetch(post("/api/backup/status"), env({ BACKUP_KEY: "k".repeat(40) }))).json();
  assert.equal(b.ok, true); assert.equal(b.configured, false); assert.equal(b.downloadReady, true); assert.equal(b.encrypted, true);
  assert.ok(!JSON.stringify(b).includes("tok-secret-value") && !JSON.stringify(b).includes("kkkkkkkk"));
});
