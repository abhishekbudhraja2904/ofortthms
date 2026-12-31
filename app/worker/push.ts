// Web push (RFC 8030 + VAPID RFC 8292 + message encryption RFC 8291), using only the Web Crypto that Workers already have.
// Pure and testable: nothing here touches our database. The scheduled job in index.ts hands it devices and a message.

export interface PushDevice { id: string; endpoint: string; p256dh: string; auth: string }
export interface PushKeys { publicKey: string; privateKey: string; subject: string }
export type PushResult = { id: string; state: "sent" | "gone" | "failed"; status: number };

const enc = new TextEncoder();

export function b64uToBytes(s: string): Uint8Array {
  const t = s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4);
  const bin = atob(t);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export function bytesToB64u(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]!);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
const cat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", ikm as BufferSource, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: salt as BufferSource, info: info as BufferSource }, key, bytes * 8));
}

/** The private key as a Web Crypto key. The public key (65 bytes: 04 || x || y) gives the two halves the key format needs. */
async function importPrivate(publicKey: string, privateKey: string, usage: "sign" | "deriveBits"): Promise<CryptoKey> {
  const pub = b64uToBytes(publicKey);
  if (pub.length !== 65 || pub[0] !== 4) throw new Error("The public push key is not valid.");
  const jwk = { kty: "EC", crv: "P-256", x: bytesToB64u(pub.slice(1, 33)), y: bytesToB64u(pub.slice(33, 65)), d: privateKey };
  return crypto.subtle.importKey("jwk", jwk, { name: usage === "sign" ? "ECDSA" : "ECDH", namedCurve: "P-256" }, false, [usage]);
}

/** The Authorization header that proves to the push service that this is our server. */
export async function vapidHeader(keys: PushKeys, endpoint: string, nowSec: number): Promise<string> {
  const aud = new URL(endpoint).origin;
  const head = bytesToB64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const body = bytesToB64u(enc.encode(JSON.stringify({ aud, exp: nowSec + 12 * 3600, sub: keys.subject })));
  const key = await importPrivate(keys.publicKey, keys.privateKey, "sign");
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(head + "." + body) as BufferSource));
  return `vapid t=${head}.${body}.${bytesToB64u(sig)}, k=${keys.publicKey}`;
}

/** Encrypts one message for one device (RFC 8291, aes128gcm, a single record). `fixed` is only for the test with the RFC's own example. */
export async function encryptPayload(p256dh: string, auth: string, payload: Uint8Array, fixed?: { salt: Uint8Array; publicKey: string; privateKey: string }): Promise<Uint8Array> {
  const uaPublic = b64uToBytes(p256dh);
  const authSecret = b64uToBytes(auth);
  if (uaPublic.length !== 65 || authSecret.length < 8) throw new Error("This device's keys are not valid.");
  let asPublic: Uint8Array; let asPrivate: CryptoKey;
  if (fixed) {
    asPublic = b64uToBytes(fixed.publicKey); asPrivate = await importPrivate(fixed.publicKey, fixed.privateKey, "deriveBits");
  } else {
    const kp = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey)); asPrivate = kp.privateKey;
  }
  const uaKey = await crypto.subtle.importKey("raw", uaPublic as BufferSource, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, asPrivate, 256));
  const ikm = await hkdf(authSecret, ecdh, cat(enc.encode("WebPush: info\0"), uaPublic, asPublic), 32);
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const aes = await crypto.subtle.importKey("raw", cek as BufferSource, "AES-GCM", false, ["encrypt"]);
  const padded = cat(payload, new Uint8Array([2])); // 0x02 marks the last (only) record
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce as BufferSource }, aes, padded as BufferSource));
  const rs = new Uint8Array([0, 0, 0x10, 0]); // record size 4096
  return cat(salt, rs, new Uint8Array([asPublic.length]), asPublic, cipher);
}

/** What the phone shows. Kept short: the push services limit the size, and a notice is a nudge, not a report. */
export function noticeJson(n: { title: string; body: string | null; go: string | null }): Uint8Array {
  return enc.encode(JSON.stringify({ title: n.title.slice(0, 80), body: (n.body ?? "").slice(0, 160), go: n.go ?? "" }));
}

/** Sends one notice to one device. 404 and 410 mean the phone has dropped the subscription: the caller forgets the device. */
export async function sendOne(keys: PushKeys, d: PushDevice, payload: Uint8Array, fetcher: typeof fetch = fetch, nowSec = Math.floor(Date.now() / 1000)): Promise<PushResult> {
  try {
    const body = await encryptPayload(d.p256dh, d.auth, payload);
    const r = await fetcher(d.endpoint, {
      method: "POST",
      headers: { authorization: await vapidHeader(keys, d.endpoint, nowSec), "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: "3600", urgency: "normal" },
      body: body as BodyInit,
      signal: AbortSignal.timeout(15000),
    });
    if (r.status === 404 || r.status === 410) return { id: d.id, state: "gone", status: r.status };
    if (r.status >= 200 && r.status < 300) return { id: d.id, state: "sent", status: r.status };
    return { id: d.id, state: "failed", status: r.status };
  } catch {
    return { id: d.id, state: "failed", status: 0 };
  }
}
