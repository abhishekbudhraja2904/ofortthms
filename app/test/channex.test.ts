// The Channex server piece (app/worker/index.ts): only the platform owner may use it, the key is never shown, errors are plain.
import assert from "node:assert/strict";
import worker, { type Env } from "../worker/index.ts";

const t = async (name: string, f: () => unknown | Promise<unknown>) => {
  try { await f(); console.log("ok  ", name); } catch (e) { console.log("FAIL", name, "\n   ", (e as Error).message); process.exitCode = 1; }
};

const KEY = "secret-key-123";
const env = (over: Partial<Env> = {}): Env => ({
  ASSETS: { fetch: async () => new Response("app file") },
  CHANNEX_API_KEY: KEY,
  CHANNEX_BASE_URL: "https://staging.channex.io/api/v1",
  SUPABASE_URL: "https://example.supabase.co",
  ...over,
});
const req = (path = "/api/channex/test", init: RequestInit = {}) =>
  new Request("https://hms.test" + path, { method: "POST", headers: { authorization: "Bearer user-jwt", apikey: "anon" }, ...init });

/** Pretends to be Supabase (is the caller the platform owner?) and Channex. */
function fakeNet(opts: { admin?: boolean; channex?: () => Response | Promise<Response> }) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input?.url ?? input);
    const headers: Record<string, string> = {};
    new Headers(init?.headers ?? {}).forEach((v, k) => { headers[k] = v; });
    calls.push({ url, headers });
    if (url.includes("/rest/v1/rpc/am_platform_admin")) return new Response(JSON.stringify(!!opts.admin), { status: 200 });
    if (url.includes("channex.io")) return opts.channex ? opts.channex() : new Response(JSON.stringify({ data: [] }), { status: 200 });
    throw new Error("unexpected call " + url);
  }) as any;
  return calls;
}

await t("files that are not /api/ still come from the app", async () => {
  const r = await worker.fetch(new Request("https://hms.test/index.html"), env());
  assert.equal(await r.text(), "app file");
});

await t("someone who is not the platform owner is refused and Channex is never called", async () => {
  const calls = fakeNet({ admin: false });
  const r = await worker.fetch(req(), env());
  assert.equal(r.status, 403);
  assert.ok(!calls.some((c) => c.url.includes("channex.io")));
});

await t("no login at all is refused", async () => {
  fakeNet({ admin: true });
  const r = await worker.fetch(new Request("https://hms.test/api/channex/test", { method: "POST" }), env());
  assert.equal(r.status, 403);
});

await t("the owner gets the property names, and the key goes to Channex but never back to the browser", async () => {
  const calls = fakeNet({ admin: true, channex: () => new Response(JSON.stringify({ data: [{ id: "1", attributes: { title: "Moonshine Alaska" } }] }), { status: 200 }) });
  const r = await worker.fetch(req(), env());
  const text = await r.text();
  const body = JSON.parse(text);
  assert.equal(body.ok, true);
  assert.deepEqual(body.properties, ["Moonshine Alaska"]);
  assert.match(body.message, /test account/);
  assert.ok(!text.includes(KEY));
  const cx = calls.find((c) => c.url.includes("channex.io"))!;
  assert.equal(cx.headers["user-api-key"], KEY);
  assert.ok(cx.url.startsWith("https://staging.channex.io/api/v1/properties"));
});

await t("a missing key says what to do", async () => {
  fakeNet({ admin: true });
  const body = await (await worker.fetch(req(), env({ CHANNEX_API_KEY: undefined }))).json() as any;
  assert.equal(body.ok, false);
  assert.match(body.message, /CHANNEX_API_KEY/);
});

await t("a refused key is explained in plain words", async () => {
  fakeNet({ admin: true, channex: () => new Response("{}", { status: 401 }) });
  const text = await (await worker.fetch(req(), env())).text();
  const body = JSON.parse(text);
  assert.equal(body.ok, false);
  assert.match(body.message, /refused the key/);
  assert.ok(!text.includes(KEY));
});

await t("Channex being unreachable is reported, not thrown", async () => {
  fakeNet({ admin: true, channex: () => { throw new Error("network down"); } });
  const body = await (await worker.fetch(req(), env())).json() as any;
  assert.equal(body.ok, false);
  assert.match(body.message, /Could not reach Channex/);
});

await t("only POST works and other /api/ paths are not found", async () => {
  fakeNet({ admin: true });
  assert.equal((await worker.fetch(req("/api/channex/test", { method: "GET" }), env())).status, 405);
  assert.equal((await worker.fetch(req("/api/other"), env())).status, 404);
});
