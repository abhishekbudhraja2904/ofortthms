// The Worker side of "a hotel connects its own TTLock account": the password is sealed before it is stored,
// the sealed text is never shown back, and keys are sent with the hotel's own login, not the shared one.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
// Cloudflare can do MD5 in Web Crypto, Node cannot: give the test the same ability.
const origDigest = crypto.subtle.digest.bind(crypto.subtle);
(crypto.subtle as any).digest = (alg: any, data: any) => (String(alg).toUpperCase() === "MD5" ? Promise.resolve(new Uint8Array(createHash("md5").update(Buffer.from(data)).digest()).buffer) : origDigest(alg, data));
import { handleApi, type Env } from "../worker/index.ts";
import { md5hex } from "../worker/ttlock.ts";
import { seal } from "../worker/secretbox.ts";

const env: Env = { ASSETS: { fetch: async () => new Response("") }, SUPABASE_URL: "https://db.test", TTLOCK_CLIENT_ID: "cid", TTLOCK_CLIENT_SECRET: "csec", TTLOCK_USERNAME: "shared@oforts.test", TTLOCK_PASSWORD: "sharedpass", TTLOCK_CRYPT_KEY: "crypt-key-for-tests" };
const call = (path: string, body: unknown = {}) => handleApi(new Request("https://hms.test" + path, { method: "POST", headers: { authorization: "Bearer t", apikey: "k", "content-type": "application/json" }, body: JSON.stringify(body) }), env).then((r) => r.json() as Promise<any>);

let stored: { username: string; secret_enc: string } | null = null;
const tokenLogins: { username: string; password: string }[] = [];
const rpcs: { fn: string; args: any }[] = [];
let accountLocks = [{ lockId: 1001, lockAlias: "101", electricQuantity: 90 }, { lockId: 1002, lockAlias: "102", electricQuantity: 80 }];
const real = globalThis.fetch;
globalThis.fetch = (async (input: any, init?: any) => {
  const url = String(input), body = init?.body ? String(init.body) : "";
  const J = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
  if (url.startsWith("https://db.test/rest/v1/rpc/")) {
    const fn = url.split("/rpc/")[1]; const args = JSON.parse(body || "{}"); rpcs.push({ fn, args });
    if (fn === "ttlock_account_get") return J(stored);
    if (fn === "ttlock_account_status") return J({ connected: !!stored, username: stored?.username ?? null });
    if (fn === "ttlock_account_save") { stored = { username: args.p_username, secret_enc: args.p_secret_enc }; return J(null); }
    if (fn === "ttlock_account_sync_locks") return J(args.p_locks.length);
    if (fn === "ttlock_account_remove") { stored = null; return J(null); }
    if (fn === "my_ttlock_ids") return J([1001, 1002]);
    if (fn === "phone_key_prepare") return J({ lock_id: 1001, room: "101", start_ms: 1000, end_ms: 9999999999999 });
    if (fn === "phone_key_record") return J("rec");
    return J({ message: "unknown " + fn }, 400);
  }
  if (url.endsWith("/oauth2/token")) { const p = new URLSearchParams(body); tokenLogins.push({ username: p.get("username")!, password: p.get("password")! }); return J({ access_token: "tok" }); }
  if (url.endsWith("/v3/lock/list")) return J({ list: accountLocks });
  if (url.endsWith("/v3/key/send")) return J({ errcode: 0, keyId: 77 });
  return J({ errcode: 1, errmsg: "unexpected " + url });
}) as typeof fetch;

try {
  // connecting: login is tested, then stored sealed
  let r = await call("/api/ttlock/account-connect", { username: "hotel@own.test", password: "Own#Pass1" });
  assert.equal(r.ok, true); assert.match(r.message, /2 locks found/);
  assert.equal(tokenLogins.at(-1)!.username, "hotel@own.test", "the hotel's own login was tested");
  assert.equal(tokenLogins.at(-1)!.password, await md5hex("Own#Pass1"));
  assert.ok(stored && stored.secret_enc.startsWith("v1:") && !stored.secret_enc.includes("Own#Pass1"), "only sealed text is stored");
  assert.deepEqual(rpcs.find((x) => x.fn === "ttlock_account_sync_locks")!.args.p_locks.map((l: any) => l.id), [1001, 1002], "the account's locks were synced");
  assert.ok(!JSON.stringify(r).includes("Own#Pass1") && !JSON.stringify(r).includes("v1:"), "the answer never contains the password");

  // a guest key now goes out through the hotel's own login
  tokenLogins.length = 0;
  r = await call("/api/ttlock/issue", { stay_id: "s1", receiver: "guest@x.test" });
  assert.equal(r.ok, true);
  assert.equal(tokenLogins.at(-1)!.username, "hotel@own.test", "keys use the hotel's own account");
  assert.equal(tokenLogins.at(-1)!.password, await md5hex("Own#Pass1"), "with its decrypted password");

  // the lock list comes from the hotel's own account
  r = await call("/api/ttlock/locks");
  assert.equal(r.ok, true); assert.equal(r.locks.length, 2);

  // a login TTLock refuses is not stored
  const before = stored;
  globalThis.fetch = (async (input: any) => String(input).endsWith("/oauth2/token") ? new Response(JSON.stringify({ errcode: 10011, errmsg: "bad" })) : new Response("{}")) as typeof fetch;
  r = await call("/api/ttlock/account-connect", { username: "x@y.test", password: "wrong" });
  assert.equal(r.ok, false); assert.equal(stored, before, "nothing was saved");
  globalThis.fetch = real;
} finally { globalThis.fetch = real; }

// without the encryption secret, nothing is stored
const noKey = { ...env, TTLOCK_CRYPT_KEY: undefined };
const r2: any = await (await handleApi(new Request("https://hms.test/api/ttlock/account-connect", { method: "POST", headers: { authorization: "Bearer t", apikey: "k" }, body: JSON.stringify({ username: "a@b.test", password: "p" }) }), noKey)).json();
assert.equal(r2.ok, false); assert.match(r2.message, /TTLOCK_CRYPT_KEY/);
assert.ok((await seal("k", "x")).length > 0);
console.log("ttaccount: ok");
