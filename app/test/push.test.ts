// Web push: the encryption must match the example in RFC 8291 Appendix A exactly, and our signed header must verify.
import assert from "node:assert/strict";
import { b64uToBytes, bytesToB64u, encryptPayload, noticeJson, sendOne, vapidHeader } from "../worker/push.ts";

const t = async (name: string, f: () => unknown | Promise<unknown>) => {
  try { await f(); console.log("ok  ", name); } catch (e) { console.log("FAIL", name, "\n   ", (e as Error).message); process.exitCode = 1; }
};

// RFC 8291 Appendix A
const plaintext = "V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24";
const asPublic = "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8";
const asPrivate = "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw";
const uaPublic = "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4";
const authSecret = "BTBZMqHH6r4Tts7J_aSIgg";
const salt = "DGv6ra1nlYgDCS1FRnbzlw";
const cipher = "8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ";

await t("encryption matches the RFC 8291 example byte for byte", async () => {
  const body = await encryptPayload(uaPublic, authSecret, b64uToBytes(plaintext), { salt: b64uToBytes(salt), publicKey: asPublic, privateKey: asPrivate });
  const expected = new Uint8Array([...b64uToBytes(salt), 0, 0, 0x10, 0, 65, ...b64uToBytes(asPublic), ...b64uToBytes(cipher)]);
  assert.equal(bytesToB64u(body), bytesToB64u(expected));
});

await t("a normal message is a different, longer random body each time", async () => {
  const kp = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const pub = bytesToB64u(new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey)));
  const a = await encryptPayload(pub, authSecret, noticeJson({ title: "New booking request", body: "Asha", go: "bookreq" }));
  const b = await encryptPayload(pub, authSecret, noticeJson({ title: "New booking request", body: "Asha", go: "bookreq" }));
  assert.notEqual(bytesToB64u(a), bytesToB64u(b));
  assert.equal(a[20], 65); // header: salt 16 + size 4, then the key length
});

await t("the signed header verifies with the public key", async () => {
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
  const keys = { publicKey: bytesToB64u(raw), privateKey: String(jwk.d), subject: "mailto:test@example.com" };
  const h = await vapidHeader(keys, "https://fcm.googleapis.com/fcm/send/abc", 1_800_000_000);
  const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(h)!;
  assert.equal(m[4], keys.publicKey);
  const claims = JSON.parse(new TextDecoder().decode(b64uToBytes(m[2]!)));
  assert.equal(claims.aud, "https://fcm.googleapis.com"); assert.equal(claims.sub, keys.subject); assert.equal(claims.exp, 1_800_000_000 + 12 * 3600);
  const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, kp.publicKey, b64uToBytes(m[3]!), new TextEncoder().encode(m[1] + "." + m[2]));
  assert.ok(ok);
});

await t("sending: sent, gone (404/410) and failed are told apart", async () => {
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const keys = { publicKey: bytesToB64u(new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey))), privateKey: String((await crypto.subtle.exportKey("jwk", kp.privateKey)).d), subject: "mailto:t@example.com" };
  const dk = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const dev = { id: "d1", endpoint: "https://push.example.com/x", p256dh: bytesToB64u(new Uint8Array(await crypto.subtle.exportKey("raw", dk.publicKey))), auth: authSecret };
  const seen: any[] = [];
  const mk = (status: number) => (async (_u: any, init: any) => { seen.push(init); return new Response(null, { status }); }) as typeof fetch;
  assert.equal((await sendOne(keys, dev, noticeJson({ title: "x", body: null, go: null }), mk(201))).state, "sent");
  assert.equal((await sendOne(keys, dev, noticeJson({ title: "x", body: null, go: null }), mk(410))).state, "gone");
  assert.equal((await sendOne(keys, dev, noticeJson({ title: "x", body: null, go: null }), mk(404))).state, "gone");
  assert.equal((await sendOne(keys, dev, noticeJson({ title: "x", body: null, go: null }), mk(503))).state, "failed");
  assert.equal((await sendOne(keys, dev, noticeJson({ title: "x", body: null, go: null }), (async () => { throw new Error("offline"); }) as typeof fetch)).state, "failed");
  assert.equal(seen[0].headers["content-encoding"], "aes128gcm");
  assert.ok(String(seen[0].headers.authorization).startsWith("vapid t="));
  assert.equal((await sendOne(keys, { ...dev, p256dh: "short" }, noticeJson({ title: "x", body: null, go: null }), mk(201))).state, "failed");
});

await t("a notice is kept short", () => {
  const n = JSON.parse(new TextDecoder().decode(noticeJson({ title: "T".repeat(200), body: "B".repeat(500), go: null })));
  assert.equal(n.title.length, 80); assert.equal(n.body.length, 160); assert.equal(n.go, "");
});

// The scheduled job end to end, with the database and the push service stood in for.
const { runPush } = await import("../worker/index.ts");
await t("runPush: sends, forgets gone devices, and reports back to the database", async () => {
  const { generateKeyPairSync } = await import("node:crypto");
  const k = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const pj: any = k.publicKey.export({ format: "jwk" }); const dj: any = k.privateKey.export({ format: "jwk" });
  const pub = bytesToB64u(new Uint8Array([4, ...Buffer.from(pj.x, "base64url"), ...Buffer.from(pj.y, "base64url")]));
  const dev = async (id: string, ep: string) => {
    const dk = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    return { id, endpoint: ep, p256dh: bytesToB64u(new Uint8Array(await crypto.subtle.exportKey("raw", dk.publicKey))), auth: authSecret };
  };
  const calls: { fn: string; args: any }[] = [];
  const real = globalThis.fetch;
  const notices = [{ id: 7, title: "New booking request", body: "Asha", go: "bookreq", devices: [await dev("a", "https://ok.example/1"), await dev("b", "https://gone.example/2")] }];
  globalThis.fetch = (async (url: any, init: any) => {
    const u = String(url);
    if (u.includes("/rest/v1/rpc/")) {
      const fn = u.split("/rpc/")[1]!; calls.push({ fn, args: JSON.parse(init.body) });
      return new Response(fn === "push_job_claim" ? JSON.stringify(notices) : "null", { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(null, { status: u.includes("gone.example") ? 410 : 201 });
  }) as typeof fetch;
  try {
    const env: any = { SUPABASE_URL: "https://db.example", SUPABASE_ANON_KEY: "anon", PUSH_JOB_TOKEN: "tok", VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: dj.d };
    const r = await runPush(env);
    assert.equal(r.ok, true); assert.equal(r.sent, 1);
    const done = calls.find((c) => c.fn === "push_job_done")!;
    assert.deepEqual(done.args.p_ids, [7]); assert.deepEqual(done.args.p_dead, ["b"]); assert.equal(done.args.p_token, "tok");
    // a failing push service leaves the notice for another try
    calls.length = 0;
    globalThis.fetch = (async (url: any, init: any) => {
      const u = String(url);
      if (u.includes("/rest/v1/rpc/")) { const fn = u.split("/rpc/")[1]!; calls.push({ fn, args: JSON.parse(init.body) }); return new Response(fn === "push_job_claim" ? JSON.stringify(notices) : "null", { status: 200 }); }
      return new Response(null, { status: 503 });
    }) as typeof fetch;
    const r2 = await runPush(env);
    assert.equal(r2.ok, false); assert.equal(r2.failed, 2);
    assert.equal(calls.some((c) => c.fn === "push_job_done"), false);
    // not set up: says what is missing and does nothing
    calls.length = 0;
    const r3 = await runPush({ SUPABASE_URL: "https://db.example", SUPABASE_ANON_KEY: "anon" } as any);
    assert.equal(r3.ok, false); assert.match(r3.message, /VAPID_PUBLIC_KEY.*VAPID_PRIVATE_KEY.*PUSH_JOB_TOKEN/); assert.equal(calls.length, 0);
  } finally { globalThis.fetch = real; }
});
console.log(process.exitCode ? "push: FAILED" : "push: ok");
