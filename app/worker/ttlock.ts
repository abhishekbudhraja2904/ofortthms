// TTLock connection. Same idea as Channex: the secrets live in Cloudflare, the browser asks the Worker, the Worker asks TTLock.
// This first piece only READS (which locks are in our TTLock account). It cannot open, add, delete or change anything.

export interface TtEnv {
  /** Secret. From the TTLock open platform, after the application was approved. */
  TTLOCK_CLIENT_ID?: string;
  /** Secret. Same place. */
  TTLOCK_CLIENT_SECRET?: string;
  /** Secret. The login of the normal TTLock phone-app account that owns the locks (not the developer login). */
  TTLOCK_USERNAME?: string;
  /** Secret. The password of that same phone-app account. */
  TTLOCK_PASSWORD?: string;
  TTLOCK_BASE_URL?: string;
  /** Secret. A long random text you make yourself. It locks the TTLock passwords hotels save in the HMS. Never paste it anywhere. */
  TTLOCK_CRYPT_KEY?: string;
}

export interface TtDeps { fetch: typeof fetch; md5: (text: string) => Promise<string> }

export const TT_BASE = "https://api.sciener.com";

/** TTLock wants the password as 32 lower-case hex characters of its MD5. Cloudflare Workers can do MD5 in Web Crypto. */
export async function md5hex(text: string): Promise<string> {
  const d = await crypto.subtle.digest("MD5", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const real: TtDeps = { fetch: (...a) => fetch(...a), md5: md5hex };

export interface TtLockRow { id: number; name: string; battery: number | null }
export interface TtResult { ok: boolean; message: string; locks?: TtLockRow[] }

export function missingSecrets(env: TtEnv): string[] {
  const need: [keyof TtEnv, string][] = [["TTLOCK_CLIENT_ID", "TTLOCK_CLIENT_ID"], ["TTLOCK_CLIENT_SECRET", "TTLOCK_CLIENT_SECRET"], ["TTLOCK_USERNAME", "TTLOCK_USERNAME"], ["TTLOCK_PASSWORD", "TTLOCK_PASSWORD"]];
  return need.filter(([k]) => !env[k]).map(([, n]) => n);
}

const form = (o: Record<string, string | number>) => new URLSearchParams(Object.entries(o).map(([k, v]) => [k, String(v)])).toString();
const base = (env: TtEnv) => (env.TTLOCK_BASE_URL ?? TT_BASE).replace(/\/$/, "");

async function post(deps: TtDeps, url: string, body: Record<string, string | number>): Promise<any | null> {
  let r: Response;
  try { r = await deps.fetch(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: form(body), signal: AbortSignal.timeout(15000) }); } catch { return null; }
  try { return await r.json(); } catch { return null; }
}

/** Signs in as the hotel's TTLock phone-app account and returns an access token. Never put the secrets in the message. */
export async function ttToken(env: TtEnv, deps: TtDeps = real): Promise<{ ok: true; token: string } | { ok: false; message: string }> {
  const miss = missingSecrets(env);
  if (miss.length) return { ok: false, message: `Not set up yet. Add these secrets in Cloudflare, then deploy: ${miss.join(", ")}.` };
  const j = await post(deps, base(env) + "/oauth2/token", {
    client_id: env.TTLOCK_CLIENT_ID!, client_secret: env.TTLOCK_CLIENT_SECRET!,
    username: env.TTLOCK_USERNAME!, password: await deps.md5(env.TTLOCK_PASSWORD!),
  });
  if (!j) return { ok: false, message: "Could not reach TTLock. Try again in a minute." };
  if (typeof j.access_token === "string" && j.access_token) return { ok: true, token: j.access_token };
  const code = Number(j.errcode ?? 0);
  if (code === 10003 || code === 10004 || code === 10011) return { ok: false, message: "TTLock did not accept the client ID or secret. Check that both were copied in full from the approved application." };
  if (code === 10007 || code === 10010 || code === 10002 || String(j.error ?? "").includes("invalid")) return { ok: false, message: "TTLock did not accept the phone-app username or password. Use the login of the TTLock phone app, not the developer login. If the app login is an email, try the email exactly as typed in the app, or the phone number instead." + (code ? ` (TTLock code ${code})` : "") };
  return { ok: false, message: `TTLock refused the sign-in${code ? ` (code ${code})` : ""}${j.errmsg ? `: ${String(j.errmsg).slice(0, 120)}` : ""}.` };
}

export interface TtSendInput { receiver: string; lockId?: number; hours: number }

/** Sends one time-limited phone key (eKey) from our TTLock account to another TTLock account. This one CHANGES things: the receiver gets a key. */
export async function ttSendKey(env: TtEnv, input: TtSendInput, deps: TtDeps = real, now: number = Date.now()): Promise<TtResult> {
  const receiver = String(input.receiver ?? "").trim();
  const hours = Number(input.hours);
  if (receiver.length < 3 || receiver.length > 100) return { ok: false, message: "Type the email or phone number of the TTLock account that should get the key." };
  if (!Number.isFinite(hours) || hours < 1 || hours > 72) return { ok: false, message: "The key can last between 1 and 72 hours." };
  const t = await ttToken(env, deps);
  if (!t.ok) return { ok: false, message: t.message };
  let lockId = Number(input.lockId ?? 0);
  if (!lockId) {
    const l = await ttLockList(env, deps, now);
    if (!l.ok) return l;
    if (!l.locks || l.locks.length !== 1) return { ok: false, message: "There is more than one lock in the account. Pick which lock first." };
    lockId = l.locks[0].id;
  }
  const j = await post(deps, base(env) + "/v3/key/send", {
    clientId: env.TTLOCK_CLIENT_ID!, accessToken: t.token, lockId, receiverUsername: receiver,
    keyName: "HMS test key", startDate: now, endDate: now + Math.round(hours * 3600000), remarks: "Sent from the HMS", date: now,
  });
  if (!j) return { ok: false, message: "Could not reach TTLock. Nothing was sent. Try again in a minute." };
  if (j.errcode) return { ok: false, message: `TTLock did not send the key (code ${Number(j.errcode)})${j.errmsg ? `: ${String(j.errmsg).slice(0, 120)}` : ""}. Check the receiver is a different TTLock account from the one that owns the lock.` };
  return { ok: true, message: `Key sent to ${receiver} for ${hours} ${hours === 1 ? "hour" : "hours"}. It should show in their TTLock app within a few seconds.` };
}

export interface TtEkey { lockId: number; receiver: string; startMs: number; endMs: number; keyName: string }

/** Sends one time-limited phone key. Returns TTLock's key id so it can be removed later. */
export async function ttSendEkey(env: TtEnv, k: TtEkey, deps: TtDeps = real, now: number = Date.now(), token?: string): Promise<{ ok: true; keyId: number } | { ok: false; message: string }> {
  const t = token ? { ok: true as const, token } : await ttToken(env, deps);
  if (!t.ok) return { ok: false, message: t.message };
  const j = await post(deps, base(env) + "/v3/key/send", {
    clientId: env.TTLOCK_CLIENT_ID!, accessToken: t.token, lockId: k.lockId, receiverUsername: k.receiver,
    keyName: k.keyName.slice(0, 40), startDate: k.startMs, endDate: k.endMs, remarks: "Sent from the HMS", date: now,
  });
  if (!j) return { ok: false, message: "Could not reach TTLock. Nothing was sent. Try again in a minute." };
  if (j.errcode) return { ok: false, message: `TTLock did not send the key (code ${Number(j.errcode)})${j.errmsg ? `: ${String(j.errmsg).slice(0, 120)}` : ""}. Check that the guest's TTLock account (email or phone) is typed exactly as they registered it.` };
  const keyId = Number(j.keyId);
  if (!Number.isFinite(keyId) || keyId <= 0) return { ok: false, message: "TTLock answered without a key number, so the key was not recorded. Ask the guest to check their TTLock app, then try again." };
  return { ok: true, keyId };
}

/** Takes a phone key back. */
export async function ttDeleteEkey(env: TtEnv, keyId: number, deps: TtDeps = real, now: number = Date.now(), token?: string): Promise<{ ok: boolean; message: string }> {
  const t = token ? { ok: true as const, token } : await ttToken(env, deps);
  if (!t.ok) return { ok: false, message: t.message };
  const j = await post(deps, base(env) + "/v3/key/delete", { clientId: env.TTLOCK_CLIENT_ID!, accessToken: t.token, keyId, date: now });
  if (!j) return { ok: false, message: "Could not reach TTLock." };
  if (j.errcode) return { ok: false, message: `TTLock did not remove the key (code ${Number(j.errcode)})${j.errmsg ? `: ${String(j.errmsg).slice(0, 120)}` : ""}.` };
  return { ok: true, message: "Removed." };
}

/** Gives an existing key administrator rights on its lock (TTLock "authorized admin"). Used to try to open a locked deadbolt. */
export async function ttAuthorizeEkey(env: TtEnv, lockId: number, keyId: number, deps: TtDeps = real, now: number = Date.now(), token?: string): Promise<{ ok: boolean; message: string }> {
  const t = token ? { ok: true as const, token } : await ttToken(env, deps);
  if (!t.ok) return { ok: false, message: t.message };
  const j = await post(deps, base(env) + "/v3/key/authorize", { clientId: env.TTLOCK_CLIENT_ID!, accessToken: t.token, lockId, keyId, date: now });
  if (!j) return { ok: false, message: "Could not reach TTLock." };
  if (j.errcode) return { ok: false, message: `TTLock did not give admin rights (code ${Number(j.errcode)})${j.errmsg ? `: ${String(j.errmsg).slice(0, 120)}` : ""}.` };
  return { ok: true, message: "Authorized." };
}

export interface TtCard { lockId: number; cardNumber: string; cardName: string; startMs: number; endMs: number }

/** A card number as TTLock shows it: digits only, 4 to 20 of them. */
export function cleanCardNumber(raw: unknown): string | null {
  const n = String(raw ?? "").replace(/[\s-]/g, "");
  return /^[0-9]{4,20}$/.test(n) ? n : null;
}

/** Adds an IC card to a lock through the gateway (addType 2), so no phone has to stand next to the door. Returns TTLock's card id for removing it later. */
export async function ttAddCard(env: TtEnv, c: TtCard, deps: TtDeps = real, now: number = Date.now(), token?: string): Promise<{ ok: true; cardId: number } | { ok: false; message: string }> {
  const number = cleanCardNumber(c.cardNumber);
  if (!number) return { ok: false, message: "Type the card number using digits only (4 to 20 digits)." };
  if (!(c.lockId > 0)) return { ok: false, message: "Pick which lock the card is for." };
  if (!(c.endMs > c.startMs)) return { ok: false, message: "The card must end after it starts." };
  const t = token ? { ok: true as const, token } : await ttToken(env, deps);
  if (!t.ok) return { ok: false, message: t.message };
  const j = await post(deps, base(env) + "/v3/identityCard/addForReversedCardNumber", {
    clientId: env.TTLOCK_CLIENT_ID!, accessToken: t.token, lockId: c.lockId, cardNumber: number, cardName: c.cardName.slice(0, 40),
    startDate: c.startMs, endDate: c.endMs, addType: 2, date: now,
  });
  if (!j) return { ok: false, message: "Could not reach TTLock. Nothing was added. Try again in a minute." };
  if (j.errcode) return { ok: false, message: `TTLock did not add the card (code ${Number(j.errcode)})${j.errmsg ? `: ${String(j.errmsg).slice(0, 120)}` : ""}. The gateway must be online and in the same TTLock account as the lock.` };
  const cardId = Number(j.cardId);
  if (!Number.isFinite(cardId) || cardId <= 0) return { ok: false, message: "TTLock answered without a card number, so the card was not recorded. Check the lock's card list in the TTLock app, then try again." };
  return { ok: true, cardId };
}

/** Takes a card off a lock through the gateway (deleteType 2). */
export async function ttDeleteCard(env: TtEnv, lockId: number, cardId: number, deps: TtDeps = real, now: number = Date.now(), token?: string): Promise<{ ok: boolean; message: string }> {
  if (!(lockId > 0) || !(cardId > 0)) return { ok: false, message: "Which card? Add one first." };
  const t = token ? { ok: true as const, token } : await ttToken(env, deps);
  if (!t.ok) return { ok: false, message: t.message };
  const j = await post(deps, base(env) + "/v3/identityCard/delete", { clientId: env.TTLOCK_CLIENT_ID!, accessToken: t.token, lockId, cardId, deleteType: 2, date: now });
  if (!j) return { ok: false, message: "Could not reach TTLock." };
  if (Number(j.errcode) === -1021) return { ok: true, message: "That card was already gone from the lock." };   // deleted in the TTLock app already: nothing left to remove
  if (j.errcode) return { ok: false, message: `TTLock did not remove the card (code ${Number(j.errcode)})${j.errmsg ? `: ${String(j.errmsg).slice(0, 120)}` : ""}.` };
  return { ok: true, message: "Card removed from the lock." };
}

/** One chunk of a staff key: sends a key for each lock in the slice, signing in to TTLock once. Stops at the first failure so nothing is half-hidden. */
export const STAFF_CHUNK = 25;
/** With admin rights each lock needs two calls, so a chunk is smaller to stay inside the Worker's call limit. */
export const STAFF_CHUNK_ADMIN = 12;
export interface StaffChunk { sent: { lock: number; key: number }[]; failed: number; message: string }
export async function ttSendStaffChunk(env: TtEnv, locks: number[], who: { receiver: string; keyName: string; startMs: number; endMs: number; deadbolt?: boolean }, deps: TtDeps = real, now: number = Date.now()): Promise<StaffChunk> {
  const t = await ttToken(env, deps);
  if (!t.ok) return { sent: [], failed: locks.length, message: t.message };
  const sent: { lock: number; key: number }[] = [];
  for (const lock of locks) {
    const r = await ttSendEkey(env, { lockId: lock, receiver: who.receiver, startMs: who.startMs, endMs: who.endMs, keyName: who.keyName }, deps, now, t.token);
    if (!r.ok) return { sent, failed: locks.length - sent.length, message: r.message };
    sent.push({ lock, key: r.keyId });                     // recorded even if the admin step below fails, so it can be removed
    if (who.deadbolt) {
      const a = await ttAuthorizeEkey(env, lock, r.keyId, deps, now, t.token);
      if (!a.ok) return { sent, failed: locks.length - sent.length + 1, message: "The key was sent but could not be made an admin key. " + a.message };
    }
  }
  return { sent, failed: 0, message: "ok" };
}

/** One chunk of removals. Returns which database rows were taken back and the first problem, if any. */
export async function ttDeleteChunk(env: TtEnv, items: { id: string; key_id: number }[], deps: TtDeps = real, now: number = Date.now()): Promise<{ doneIds: string[]; failed: number; message: string }> {
  const t = await ttToken(env, deps);
  if (!t.ok) return { doneIds: [], failed: items.length, message: t.message };
  const doneIds: string[] = []; let failed = 0; let message = "";
  for (const it of items) {
    const r = await ttDeleteEkey(env, Number(it.key_id), deps, now, t.token);
    if (r.ok) doneIds.push(it.id); else { failed++; message = message || r.message; }
  }
  return { doneIds, failed, message };
}

/** Lists the locks in the account. Read only. */
export async function ttLockList(env: TtEnv, deps: TtDeps = real, now: number = Date.now()): Promise<TtResult> {
  const t = await ttToken(env, deps);
  if (!t.ok) return { ok: false, message: t.message };
  const j = await post(deps, base(env) + "/v3/lock/list", { clientId: env.TTLOCK_CLIENT_ID!, accessToken: t.token, pageNo: 1, pageSize: 100, date: now });
  if (!j) return { ok: false, message: "Could not reach TTLock. Try again in a minute." };
  if (j.errcode) return { ok: false, message: `TTLock answered with an error (code ${Number(j.errcode)})${j.errmsg ? `: ${String(j.errmsg).slice(0, 120)}` : ""}.` };
  const list: any[] = Array.isArray(j.list) ? j.list : [];
  const locks: TtLockRow[] = list.map((x) => ({
    id: Number(x.lockId),
    name: String(x.lockAlias ?? x.lockName ?? x.lockId),
    battery: typeof x.electricQuantity === "number" ? x.electricQuantity : null,
  }));
  return { ok: true, locks, message: locks.length === 0 ? "Connected to TTLock. There are no locks in this account yet." : `Connected to TTLock. ${locks.length} ${locks.length === 1 ? "lock" : "locks"} in the account.` };
}

export interface TtRecord { lockId: number; type: number; ok: boolean; who: string; number: string; at: number }
/** The door history of one lock for a period (newest page first as TTLock returns it). Read only. `total` is how many TTLock holds for the period. */
export async function ttLockRecords(env: TtEnv, lockId: number, startMs: number, endMs: number, pages: number, deps: TtDeps = real, now: number = Date.now(), token?: string): Promise<{ ok: true; records: TtRecord[]; total: number } | { ok: false; message: string }> {
  if (!(lockId > 0)) return { ok: false, message: "Which lock?" };
  const t = token ? { ok: true as const, token } : await ttToken(env, deps);
  if (!t.ok) return { ok: false, message: t.message };
  const out: TtRecord[] = []; let total = 0;
  for (let p = 1; p <= Math.max(1, Math.min(pages, 10)); p++) {
    const j = await post(deps, base(env) + "/v3/lockRecord/list", { clientId: env.TTLOCK_CLIENT_ID!, accessToken: t.token, lockId, startDate: startMs, endDate: endMs, pageNo: p, pageSize: 100, date: now });
    if (!j) return { ok: false, message: "Could not reach TTLock." };
    if (j.errcode) return { ok: false, message: `TTLock did not give the door history (code ${Number(j.errcode)})${j.errmsg ? `: ${String(j.errmsg).slice(0, 120)}` : ""}.` };
    const list: any[] = Array.isArray(j.list) ? j.list : [];
    total = Number(j.total) || total;
    for (const x of list) out.push({ lockId, type: Number(x.recordType), ok: Number(x.success) === 1, who: String(x.username ?? ""), number: String(x.keyboardPwd ?? ""), at: Number(x.lockDate) || Number(x.serverDate) || 0 });
    if (list.length < 100 || out.length >= total) break;
  }
  return { ok: true, records: out, total };
}
