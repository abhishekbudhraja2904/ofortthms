// The Worker's front door: every API answer carries a request id and safe headers; a crash gives a clean 500 with that id; logs hold no secrets.
import assert from "node:assert/strict";
import worker from "../worker/index.ts";

const logs: string[] = [];
const origLog = console.log, origErr = console.error;
console.log = (...a: unknown[]) => { logs.push(a.join(" ")); };
console.error = (...a: unknown[]) => { logs.push(a.join(" ")); };
const env: any = { ASSETS: { fetch: async () => new Response("page", { headers: { "content-type": "text/html" } }) } };

// an API answer has an id and safe headers
const r = await worker.fetch(new Request("https://h.example/api/nothing?secret=abc", { headers: { authorization: "Bearer topsecret" } }), env);
const id = r.headers.get("x-request-id");
assert.ok(id && id.length === 8, "request id present");
assert.equal(r.headers.get("x-content-type-options"), "nosniff");
// pages are passed through untouched
const page = await worker.fetch(new Request("https://h.example/"), env);
assert.equal(await page.text(), "page");
assert.equal(page.headers.get("x-request-id"), null);
// a crash gives a clean 500 carrying the id, and the log line has the id too
const boom: any = { ASSETS: { fetch: async () => { throw new Error("kaboom"); } } };
const crash = await worker.fetch(new Request("https://h.example/somepage"), boom);
assert.equal(crash.status, 500);
const body: any = await crash.json();
assert.match(body.message, new RegExp(body.request_id));
assert.ok(logs.some((l) => l.includes(body.request_id) && l.includes("kaboom")), "error is logged with its id");
// logs never hold the query string, headers or the guest wifi page code
await worker.fetch(new Request("https://h.example/wifi/ABCDEF12?token=zzz"), { ...env, SUPABASE_URL: "", SUPABASE_ANON_KEY: "" });
const all = logs.join("\n");
assert.ok(!all.includes("secret=abc") && !all.includes("topsecret") && !all.includes("ABCDEF12") && !all.includes("token=zzz"), "no secrets in logs");
// outside calls carry a time limit
import { ttToken } from "../worker/ttlock.ts";
let sawSignal = false;
await ttToken({ TTLOCK_CLIENT_ID: "c", TTLOCK_CLIENT_SECRET: "s", TTLOCK_USERNAME: "u", TTLOCK_PASSWORD: "p" } as any, { md5: async () => "x", fetch: (async (_u: unknown, init?: RequestInit) => { sawSignal = init?.signal instanceof AbortSignal; return { json: async () => ({}) } as Response; }) as unknown as typeof fetch });
assert.ok(sawSignal, "TTLock call has a time limit");
console.log = origLog; console.error = origErr;
console.log("worker entry: ok");
