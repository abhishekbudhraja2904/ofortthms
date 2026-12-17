// Keeps a hotel's TTLock password safe at rest. AES-GCM with a key made from the Cloudflare secret TTLOCK_CRYPT_KEY.
// The database stores only the result of seal(); without the Cloudflare secret it cannot be read back.

const enc = new TextEncoder();
const b64 = (u: Uint8Array): string => { let s = ""; for (const b of u) s += String.fromCharCode(b); return btoa(s); };
const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function keyOf(secret: string): Promise<CryptoKey> {
  const raw = await crypto.subtle.digest("SHA-256", enc.encode("ofortt-ttlock-v1:" + secret));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function seal(secret: string, plain: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keyOf(secret), enc.encode(plain)));
  return "v1:" + b64(iv) + ":" + b64(ct);
}

/** Returns null when the text was not sealed with this secret (wrong key, damaged, or not ours). */
export async function unseal(secret: string, sealed: string): Promise<string | null> {
  const m = /^v1:([A-Za-z0-9+/=]+):([A-Za-z0-9+/=]+)$/.exec(sealed);
  if (!m) return null;
  try {
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(m[1]) }, await keyOf(secret), unb64(m[2]));
    return new TextDecoder().decode(pt);
  } catch { return null; }
}
