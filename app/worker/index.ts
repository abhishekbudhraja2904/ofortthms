// The small server piece that sits next to the HMS on Cloudflare.
// It exists so the Channex key never reaches the browser: the key is a Cloudflare secret (CHANNEX_API_KEY),
// the browser asks this Worker, and the Worker asks Channex. Everything that is not /api/... goes to the app files as before.

import { backupTick, backupStatus, backupPart, type Bucket as BackupBucket } from "./backup.ts";
import { Limiter, VALUES_PER_REQUEST, changes, chunk, desired, waitSeconds, type JobHotel } from "./ari.ts";
import { slimRevision } from "./bookings.ts";
import { handleWifi } from "./wifi.ts";
import { noticeJson, sendOne, type PushDevice, type PushKeys } from "./push.ts";
import { seal, unseal } from "./secretbox.ts";
import { STAFF_CHUNK, STAFF_CHUNK_ADMIN, ttAddCard, ttDeleteCard, cleanCardNumber, ttDeleteChunk, ttDeleteEkey, ttLockList, ttLockRecords, ttToken, ttSendEkey, ttSendKey, ttSendStaffChunk, type TtEnv } from "./ttlock.ts";

export interface Env extends TtEnv {
  ASSETS: { fetch(request: Request): Promise<Response> };
  /** Secret. Set in Cloudflare, never in the app or the repo. */
  CHANNEX_API_KEY?: string;
  /** Staging until Channex has certified us, then the live address. */
  CHANNEX_BASE_URL?: string;
  /** Our own Supabase project; used to check who is asking. */
  SUPABASE_URL?: string;
  /** Secret. The public Supabase key, so the scheduled job can call the database. */
  SUPABASE_ANON_KEY?: string;
  /** Secret. Made once in the SQL editor with channex_new_job_token(); lets the scheduled job ask which hotels are due. */
  CHANNEX_JOB_TOKEN?: string;
  /** Push notifications. The two keys are made once with tools/vapid-keys.mjs; the private one is a secret and is never pasted anywhere else. */
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  /** Who is sending, as a web address or mailto:. The push services want a way to reach us. */
  VAPID_SUBJECT?: string;
  /** Secret. Made once in the SQL editor with push_new_job_token(). */
  PUSH_JOB_TOKEN?: string;
  /** Secret. A long random text that Channex sends in the X-Channex-Webhook-Secret header, so only Channex can wake the booking pick-up. */
  CHANNEX_WEBHOOK_SECRET?: string;
  /** The weekly copy is stored here (a Cloudflare R2 bucket). Until it is connected, the copy simply does not run. */
  BACKUP_BUCKET?: BackupBucket;
  /** Secret. Made once in the SQL editor with backup_new_job_token(). */
  BACKUP_JOB_TOKEN?: string;
  /** Secret. Long random text; the copy is scrambled with it. Without it the files are stored as plain text. Keep a copy of it somewhere safe: without it the files cannot be opened. */
  BACKUP_KEY?: string;
}

/** No call to another service may wait longer than this; a stuck one fails and the person sees a clear message instead of a hang. */
const TIMEOUT_MS = 15000;

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
/** For the room-card routes: front desk staff see "the lock system", not the name of the supplier. */
const jsonPlain = (status: number, body: { message?: string } & Record<string, unknown>): Response =>
  json(status, typeof body.message === "string" ? { ...body, message: body.message.replace(/TT ?Lock/gi, "the lock system").replace(/the lock system app/gi, "the lock system") } : body);

/** True only when the caller is signed in to our Supabase as the platform owner. Supabase itself checks the login. */
/** Calls one of our database functions as the signed-in person, so the database decides what they may do. */
export async function callerRpc(request: Request, env: Env, fn: string, args: Record<string, unknown>): Promise<{ ok: true; data: any } | { ok: false; message: string }> {
  const auth = request.headers.get("authorization") ?? "";
  const apikey = request.headers.get("apikey") ?? "";
  if (!auth.startsWith("Bearer ") || !apikey || !env.SUPABASE_URL) return { ok: false, message: "Please sign in again." };
  try {
    const r = await fetch(env.SUPABASE_URL.replace(/\/$/, "") + "/rest/v1/rpc/" + fn, { method: "POST", headers: { authorization: auth, apikey, "content-type": "application/json" }, body: JSON.stringify(args), signal: AbortSignal.timeout(TIMEOUT_MS) });
    let j: any = null;
    try { j = await r.json(); } catch { /* no body */ }
    if (!r.ok) return { ok: false, message: String(j?.message ?? "Not allowed.").replace(/^not allowed:?\s*/i, "Not allowed. ").slice(0, 200) };
    return { ok: true, data: j };
  } catch { return { ok: false, message: "Could not reach the database. Try again." }; }
}

/** The lock ids the caller's hotel may use, or null when the caller is not an owner/manager of a hotel with Phone keys. */
export async function callerTtlockIds(request: Request, env: Env): Promise<number[] | null> {
  const auth = request.headers.get("authorization") ?? "";
  const apikey = request.headers.get("apikey") ?? "";
  if (!auth.startsWith("Bearer ") || !apikey || !env.SUPABASE_URL) return null;
  try {
    const r = await fetch(env.SUPABASE_URL.replace(/\/$/, "") + "/rest/v1/rpc/my_ttlock_ids", { method: "POST", headers: { authorization: auth, apikey, "content-type": "application/json" }, body: "{}", signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!r.ok) return null;
    const j = await r.json();
    return Array.isArray(j) ? j.map(Number) : null;
  } catch { return null; }
}

/** The TTLock sign-in to use for this caller's hotel: the hotel's own account when it has connected one, otherwise our shared account. */
export async function hotelTtEnv(request: Request, env: Env): Promise<{ ok: true; env: Env; own: boolean } | { ok: false; message: string }> {
  const got = await callerRpc(request, env, "ttlock_account_get", {});
  if (!got.ok) return { ok: false, message: got.message };
  if (!got.data) return { ok: true, env, own: false };
  if (!env.TTLOCK_CRYPT_KEY) return { ok: false, message: "Not set up yet. Add the secret TTLOCK_CRYPT_KEY in Cloudflare, then deploy." };
  const pass = await unseal(env.TTLOCK_CRYPT_KEY, String(got.data.secret_enc ?? ""));
  if (pass === null) return { ok: false, message: "The saved TTLock login could not be read. Connect the TTLock account again." };
  return { ok: true, env: { ...env, TTLOCK_USERNAME: String(got.data.username), TTLOCK_PASSWORD: pass }, own: true };
}

export async function callerIsPlatformAdmin(request: Request, env: Env): Promise<boolean> {
  const auth = request.headers.get("authorization") ?? "";
  const apikey = request.headers.get("apikey") ?? "";
  if (!auth.startsWith("Bearer ") || !apikey || !env.SUPABASE_URL) return false;
  try {
    const r = await fetch(env.SUPABASE_URL.replace(/\/$/, "") + "/rest/v1/rpc/am_platform_admin", {
      method: "POST",
      headers: { authorization: auth, apikey, "content-type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!r.ok) return false;
    return (await r.json()) === true;
  } catch {
    return false;
  }
}

/** Reads the properties on our Channex account. Read only: it changes nothing at Channex. */
async function channexTest(env: Env): Promise<Response> {
  if (!env.CHANNEX_API_KEY) {
    return json(200, { ok: false, message: "The Channex key is not set yet. Add a secret named CHANNEX_API_KEY in Cloudflare, then deploy." });
  }
  const base = (env.CHANNEX_BASE_URL ?? "https://staging.channex.io/api/v1").replace(/\/$/, "");
  const where = base.includes("staging") ? "the Channex test account" : "the live Channex account";
  let r: Response;
  try {
    r = await fetch(base + "/properties?pagination[limit]=20", { headers: { "user-api-key": env.CHANNEX_API_KEY, accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    return json(200, { ok: false, message: "Could not reach Channex. Try again in a minute." });
  }
  if (r.status === 401 || r.status === 403) {
    return json(200, { ok: false, message: `Channex refused the key for ${where}. Check that the key was made on the same Channex site (test or live) and was copied in full.` });
  }
  if (!r.ok) return json(200, { ok: false, message: `Channex answered with an error (${r.status}).` });
  let body: any = null;
  try { body = await r.json(); } catch { /* handled below */ }
  const list: any[] = Array.isArray(body?.data) ? body.data : [];
  const properties = list.map((p) => String(p?.attributes?.title ?? p?.id ?? "")).filter(Boolean);
  return json(200, { ok: true, message: `Connected to ${where}. ${properties.length} propert${properties.length === 1 ? "y" : "ies"} found.`, properties });
}

/** One call to Channex. Never throws; the key goes only in the request header. */
async function channex(env: Env, method: string, path: string, body?: unknown): Promise<{ ok: boolean; status: number; json: any; retryAfter?: string | null }> {
  const base = (env.CHANNEX_BASE_URL ?? "https://staging.channex.io/api/v1").replace(/\/$/, "");
  try {
    const r = await fetch(base + path, {
      method,
      headers: { "user-api-key": env.CHANNEX_API_KEY ?? "", accept: "application/json", "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20000),   // never wait for Channex forever
    });
    let json: any = null;
    try { json = await r.json(); } catch { /* no body */ }
    return { ok: r.ok, status: r.status, json, retryAfter: r.headers.get("retry-after") };
  } catch {
    return { ok: false, status: 0, json: null };
  }
}

/** A short, safe sentence about why Channex said no. */
function why(r: { status: number; json: any }): string {
  if (r.status === 0) return "could not reach Channex";
  if (r.status === 401 || r.status === 403) return "Channex refused the key";
  const detail = r.json?.errors?.details ?? r.json?.errors ?? r.json?.message;
  const text = typeof detail === "string" ? detail : detail ? JSON.stringify(detail) : "";
  return `Channex said no (${r.status})${text ? ": " + text.slice(0, 200) : ""}`;
}

const idOf = (j: any): string | null => (j?.data?.attributes?.id ?? j?.data?.id ?? null) as string | null;

/**
 * Creates a hotel at Channex: the property, one Channex room type per HMS room type, and one rate plan per room type.
 * Anything already linked (an id is given) is left alone, so running it again only fills the gaps.
 * Prices are not sent here: a new rate plan starts at 0 and real prices go out with the availability and rates feed.
 * Body: what the database function channex_hotel_data returns. Answer: the ids to save with channex_link.
 */
async function syncHotel(request: Request, env: Env): Promise<Response> {
  if (!env.CHANNEX_API_KEY) return json(200, { ok: false, message: "The Channex key is not set yet.", room_types: [] });
  let input: any = null;
  try { input = await request.json(); } catch { /* handled below */ }
  const name = typeof input?.name === "string" ? input.name.trim() : "";
  const types: any[] = Array.isArray(input?.room_types) ? input.room_types : [];
  if (!name) return json(400, { ok: false, message: "The hotel name is missing.", room_types: [] });
  const timezone = typeof input?.timezone === "string" && input.timezone ? input.timezone : "Asia/Kolkata";

  const errors: string[] = [];
  let propertyId: string | null = typeof input?.property_id === "string" && input.property_id ? input.property_id : null;
  let created = 0;
  if (!propertyId) {
    const r = await channex(env, "POST", "/properties", { property: { title: name, currency: "INR", timezone, property_type: "hotel" } });
    propertyId = r.ok ? idOf(r.json) : null;
    if (!propertyId) return json(200, { ok: false, message: `Could not create the hotel at Channex: ${why(r)}.`, room_types: [] });
    created++;
  }

  const out: { id: string; channex_room_type_id: string | null; channex_rate_plan_id: string | null }[] = [];
  for (const t of types) {
    const id = String(t?.id ?? "");
    const title = String(t?.name ?? "").trim();
    let roomId: string | null = t?.channex_room_type_id || null;
    let rateId: string | null = t?.channex_rate_plan_id || null;
    const count = Number(t?.count ?? 0);
    const adults = Math.min(10, Math.max(1, Math.floor(Number(t?.max_adults ?? 2)) || 2));
    if (!id || !title) continue;
    if (!roomId) {
      if (!(count > 0)) { errors.push(`${title}: no rooms of this type yet, skipped`); out.push({ id, channex_room_type_id: null, channex_rate_plan_id: null }); continue; }
      const r = await channex(env, "POST", "/room_types", { room_type: { property_id: propertyId, title, count_of_rooms: count, occ_adults: adults, occ_children: 0, occ_infants: 0, default_occupancy: Math.min(2, adults), room_kind: "room" } });
      roomId = r.ok ? idOf(r.json) : null;
      if (roomId) created++; else errors.push(`${title}: ${why(r)}`);
    }
    if (roomId && !rateId) {
      const r = await channex(env, "POST", "/rate_plans", { rate_plan: { title: `${title} Standard`, property_id: propertyId, room_type_id: roomId, options: [{ occupancy: 2, is_primary: true, rate: 0 }], currency: "INR", sell_mode: "per_room", rate_mode: "manual" } });
      rateId = r.ok ? idOf(r.json) : null;
      if (rateId) created++; else errors.push(`${title} rate plan: ${why(r)}`);
    }
    out.push({ id, channex_room_type_id: roomId, channex_rate_plan_id: rateId });
  }
  const linked = out.filter((o) => o.channex_room_type_id && o.channex_rate_plan_id).length;
  const message = errors.length === 0
    ? `Connected. ${linked} room type${linked === 1 ? "" : "s"} ready at Channex${created === 0 ? " (nothing new was needed)" : ""}.`
    : `Partly connected: ${linked} of ${out.length} room types are ready. ${errors.join("; ")}.`;
  return json(200, { ok: errors.length === 0, message, property_id: propertyId, room_types: out });
}

/** Calls one of the job functions in our database. Throws a short error if it fails. */
async function jobRpc(env: Env, fn: string, args: Record<string, unknown>): Promise<any> {
  const key = env.SUPABASE_ANON_KEY ?? "";
  const r = await fetch((env.SUPABASE_URL ?? "").replace(/\/$/, "") + "/rest/v1/rpc/" + fn, {
    method: "POST",
    headers: { apikey: key, authorization: "Bearer " + key, "content-type": "application/json" },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!r.ok) {
    let detail = "";
    try { detail = String((await r.json())?.message ?? "").slice(0, 200); } catch { /* no detail */ }
    throw new Error(`database said ${r.status}${detail ? ": " + detail : ""}`);
  }
  const text = await r.text();
  return text ? JSON.parse(text) : null;
}

let napper = (ms: number) => new Promise<void>((res) => setTimeout(res, ms));
const nap = (ms: number) => napper(ms);
/** For tests only: replace the waiting, so a test does not really wait a minute. */
export function setWaiter(f: (ms: number) => Promise<void>): void { napper = f; }

/**
 * Sends values to Channex for one hotel. As many values as fit go in each request (500), the hotel's own limit of 10
 * requests a minute per kind is kept by the limiter, and when Channex says slow down (429) it waits as long as Channex asked, once.
 * Returns an error sentence, or null when Channex accepted everything.
 */
export async function sendValues(env: Env, limiter: Limiter, path: "/availability" | "/restrictions", values: unknown[]): Promise<string | null> {
  for (const part of chunk(values, VALUES_PER_REQUEST)) {
    if (!(await limiter.before(path))) return "Channex is busy (429); will try again";
    let r = await channex(env, "POST", path, { values: part });
    if (r.status === 429) {
      const secs = waitSeconds(r.retryAfter, r.json);
      if (!(await limiter.slowDown(secs))) return "Channex is busy (429); will try again";
      r = await channex(env, "POST", path, { values: part });
      if (r.status === 429) return "Channex is busy (429); will try again";
    }
    if (!r.ok) return why(r);
    // Channex answers 200 even when it rejects some values; the rejected ones are listed as warnings.
    const warnings = r.json?.meta?.warnings;
    if (Array.isArray(warnings) && warnings.length > 0) return `Channex rejected ${warnings.length} value${warnings.length === 1 ? "" : "s"}: ${JSON.stringify(warnings[0]).slice(0, 200)}`;
  }
  return null;
}

/** Tells Channex a room type's room count or adults changed. One request per room type (Channex has no bulk call for this). */
async function sendRoomTypes(env: Env, values: { channex_room_type_id: string; count_of_rooms?: number; occ_adults?: number }[]): Promise<string | null> {
  for (const v of values) {
    // Channex needs at least 1 for both; a hotel with no rooms of this type yet has nothing to tell it (free rooms will say 0).
    const room_type: Record<string, number> = {};
    if (v.count_of_rooms !== undefined && v.count_of_rooms >= 1) room_type.count_of_rooms = v.count_of_rooms;
    if (v.occ_adults !== undefined && v.occ_adults >= 1) room_type.occ_adults = v.occ_adults;
    if (Object.keys(room_type).length === 0) continue;
    let r = await channex(env, "PUT", `/room_types/${encodeURIComponent(v.channex_room_type_id)}`, { room_type });
    if (r.status === 429) { await nap(waitSeconds(r.retryAfter, r.json) * 1000); r = await channex(env, "PUT", `/room_types/${encodeURIComponent(v.channex_room_type_id)}`, { room_type }); }
    if (!r.ok) return why(r);
  }
  return null;
}

export interface JobResult { ok: boolean; message: string; hotels: number; failed: number }

/**
 * The scheduled job. Asks the database which linked hotels are due (something changed, or a full refresh is overdue),
 * works out free rooms and prices, sends only what changed, and reports back so the hotel is not sent twice.
 */
export async function runJob(env: Env): Promise<JobResult> {
  if (!env.CHANNEX_API_KEY || !env.CHANNEX_JOB_TOKEN || !env.SUPABASE_ANON_KEY || !env.SUPABASE_URL) {
    const missing = [!env.CHANNEX_API_KEY && "CHANNEX_API_KEY", !env.CHANNEX_JOB_TOKEN && "CHANNEX_JOB_TOKEN", !env.SUPABASE_ANON_KEY && "SUPABASE_ANON_KEY"].filter(Boolean).join(", ");
    return { ok: false, message: `Not set up yet. Missing in Cloudflare: ${missing || "SUPABASE_URL"}.`, hotels: 0, failed: 0 };
  }
  let due: JobHotel[];
  try {
    due = (await jobRpc(env, "channex_job_claim", { p_token: env.CHANNEX_JOB_TOKEN, p_limit: 4 })) ?? [];
  } catch (e) {
    return { ok: false, message: `Could not ask the database which hotels are due (${(e as Error).message}). Check CHANNEX_JOB_TOKEN and SUPABASE_ANON_KEY.`, hotels: 0, failed: 0 };
  }
  let failed = 0;
  const notes: string[] = [];
  let stop = false;
  let first = true;
  for (const h of due) {
    // Channex asks for a few seconds between hotels when everything is being sent.
    if (!first && h.full) await nap(5000);
    first = false;
    let error: string | null = null;
    let want = null as ReturnType<typeof desired> | null;
    if (stop) error = "Channex is busy; will try again";
    else {
      want = desired(h);
      const c = changes(h, want);
      const limiter = new Limiter(() => Date.now(), nap);
      // Room count and adults first (a new room must exist before it can be sold), then free rooms, then prices and stay rules.
      error = (await sendRoomTypes(env, c.roomTypes)) ?? (await sendValues(env, limiter, "/availability", c.availability)) ?? (await sendValues(env, limiter, "/restrictions", c.restrictions));
      if (error && error.includes("(429)")) stop = true;
    }
    try {
      await jobRpc(env, "channex_job_done", { p_token: env.CHANNEX_JOB_TOKEN, p_hotel: h.hotel_id, p_seq: h.seq, p_full: h.full, p_snapshot: error ? null : want, p_error: error });
    } catch (e) {
      error = error ?? `could not save the result (${(e as Error).message})`;
    }
    if (error) { failed++; notes.push(`${h.name}: ${error}`); }
  }
  const sent = due.length - failed;
  const message = due.length === 0 ? "Nothing to send: every connected hotel is up to date." : failed === 0 ? `Sent ${sent} hotel${sent === 1 ? "" : "s"}.` : `Sent ${sent}, failed ${failed}. ${notes.join("; ")}`;
  return { ok: failed === 0, message, hotels: due.length, failed };
}


export interface PollResult { ok: boolean; message: string; received: number; failed: number }

/**
 * Brings in bookings from the booking sites. Asks Channex for every booking message not yet confirmed (one call for all hotels),
 * hands each to the database, and confirms it to Channex only after it is saved. A message that cannot be saved is left
 * unconfirmed, so Channex sends it again, and later messages about the same booking wait so they are never applied out of order.
 */
export async function pollBookings(env: Env): Promise<PollResult> {
  if (!env.CHANNEX_API_KEY || !env.CHANNEX_JOB_TOKEN || !env.SUPABASE_ANON_KEY || !env.SUPABASE_URL) {
    const missing = [!env.CHANNEX_API_KEY && "CHANNEX_API_KEY", !env.CHANNEX_JOB_TOKEN && "CHANNEX_JOB_TOKEN", !env.SUPABASE_ANON_KEY && "SUPABASE_ANON_KEY"].filter(Boolean).join(", ");
    return { ok: false, message: `Not set up yet. Missing in Cloudflare: ${missing || "SUPABASE_URL"}.`, received: 0, failed: 0 };
  }
  let received = 0, failed = 0;
  const notes: string[] = [];
  const blocked = new Set<string>();
  let fatal: string | null = null;
  for (let page = 0; page < 4; page++) {
    const r = await channex(env, "GET", "/booking_revisions/feed?order[inserted_at]=asc&pagination[limit]=25");
    if (r.status === 429) { fatal = "Channex is busy (429); will try again"; break; }
    if (!r.ok) { fatal = why(r); break; }
    const list: any[] = Array.isArray(r.json?.data) ? r.json.data : [];
    if (list.length === 0) break;
    let progress = 0;
    for (const item of list) {
      const rev = slimRevision(item);
      if (!rev) { failed++; notes.push("a booking message could not be read"); continue; }
      const label = `${rev.ota_name ?? "Booking"} ${rev.ota_reservation_code ?? rev.booking_id}`;
      if (blocked.has(rev.property_id + "/" + rev.booking_id)) continue;
      try {
        await jobRpc(env, "channex_apply_revision", { p_token: env.CHANNEX_JOB_TOKEN, p_rev: rev });
      } catch (e) {
        failed++; blocked.add(rev.property_id + "/" + rev.booking_id); notes.push(`${label}: ${(e as Error).message}`);
        continue;
      }
      const ack = await channex(env, "POST", `/booking_revisions/${encodeURIComponent(rev.id)}/ack`);
      if (!ack.ok) { failed++; blocked.add(rev.property_id + "/" + rev.booking_id); notes.push(`${label}: saved, but could not confirm to Channex (${why(ack)})`); continue; }
      received++; progress++;
    }
    if (progress === 0) break;
  }
  const error = fatal ?? (failed > 0 ? notes.slice(0, 3).join("; ") : null);
  try {
    await jobRpc(env, "channex_bookings_report", { p_token: env.CHANNEX_JOB_TOKEN, p_received: received, p_error: error });
  } catch (e) {
    if (!fatal) notes.push(`could not save the result (${(e as Error).message})`);
  }
  const message = fatal ? fatal : failed > 0 ? `Brought in ${received}, ${failed} failed. ${notes.slice(0, 3).join("; ")}` : received === 0 ? "No new bookings." : `Brought in ${received} booking message${received === 1 ? "" : "s"}.`;
  return { ok: !fatal && failed === 0, message, received, failed };
}

/** Compares two texts in the same time whatever they hold, so the secret cannot be guessed one letter at a time. */
export function sameSecret(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/**
 * Channex calls this the moment a booking is made, changed or cancelled. It only wakes the pick-up; it trusts nothing in the message
 * (the booking itself is fetched from Channex with our own key). Answers quickly with 200 so Channex does not retry.
 * The message must carry the secret in X-Channex-Webhook-Secret.
 */
export async function channexWebhook(request: Request, env: Env, ctx?: { waitUntil(p: Promise<unknown>): void }): Promise<Response> {
  if (request.method !== "POST") return json(405, { ok: false });
  const want = env.CHANNEX_WEBHOOK_SECRET ?? "";
  if (want.length < 20) return json(503, { ok: false, message: "The webhook secret is not set yet." });
  if (!sameSecret(request.headers.get("x-channex-webhook-secret") ?? "", want)) return json(401, { ok: false });
  const pick = async () => { const b = await pollBookings(env); if (!b.ok) console.log("channex webhook pick-up:", b.message); };
  if (ctx) ctx.waitUntil(pick()); else await pick();
  return json(200, { ok: true });
}

export async function handleApi(request: Request, env: Env): Promise<Response> {
  const path = new URL(request.url).pathname;
  if (path === "/api/channex/test") {
    if (request.method !== "POST") return json(405, { ok: false, message: "Use POST." });
    if (!(await callerIsPlatformAdmin(request, env))) return json(403, { ok: false, message: "Only the platform owner can do this." });
    return channexTest(env);
  }
  if (path === "/api/ttlock/test") {
    if (request.method !== "POST") return json(405, { ok: false, message: "Use POST." });
    if (!(await callerIsPlatformAdmin(request, env))) return json(403, { ok: false, message: "Only the platform owner can do this." });
    return json(200, await ttLockList(env));
  }
  if (path === "/api/ttlock/account-connect") {
    if (request.method !== "POST") return json(405, { ok: false, message: "Use POST." });
    let b: any = {}; try { b = await request.json(); } catch { /* checked below */ }
    const username = String(b?.username ?? "").trim(), password = String(b?.password ?? "");
    if (username.length < 3 || username.length > 100) return json(200, { ok: false, message: "Type the email or phone number you use to log in to the TTLock app." });
    if (password.length < 1 || password.length > 100) return json(200, { ok: false, message: "Type the password of that TTLock account." });
    if (!env.TTLOCK_CRYPT_KEY) return json(200, { ok: false, message: "Not set up yet. OFORT needs to add the secret TTLOCK_CRYPT_KEY in Cloudflare, then deploy." });
    const who = await callerRpc(request, env, "ttlock_account_status", {});
    if (!who.ok) return json(200, { ok: false, message: who.message });
    const probe = await ttLockList({ ...env, TTLOCK_USERNAME: username, TTLOCK_PASSWORD: password });
    if (!probe.ok) return json(200, { ok: false, message: probe.message });
    const saved = await callerRpc(request, env, "ttlock_account_save", { p_username: username, p_secret_enc: await seal(env.TTLOCK_CRYPT_KEY, password) });
    if (!saved.ok) return json(200, { ok: false, message: saved.message });
    const sync = await callerRpc(request, env, "ttlock_account_sync_locks", { p_locks: (probe.locks ?? []).map((l) => ({ id: l.id, name: l.name })) });
    if (!sync.ok) return json(200, { ok: false, message: "Connected, but the lock list could not be saved. " + sync.message });
    const n = (probe.locks ?? []).length;
    return json(200, { ok: true, message: n === 0 ? "Connected. This account has no locks yet. Add your locks in the TTLock app, then press Refresh locks." : `Connected. ${n} ${n === 1 ? "lock" : "locks"} found in this account.` });
  }
  if (path === "/api/ttlock/account-remove") {
    if (request.method !== "POST") return json(405, { ok: false, message: "Use POST." });
    const r = await callerRpc(request, env, "ttlock_account_remove", {});
    return json(200, r.ok ? { ok: true, message: "Disconnected. The saved TTLock login was deleted." } : { ok: false, message: r.message });
  }
  if (path === "/api/ttlock/locks") {
    if (request.method !== "POST") return json(405, { ok: false, message: "Use POST." });
    const mine = await callerTtlockIds(request, env);
    if (mine === null) return json(403, { ok: false, message: "Phone keys are not switched on for your hotel, or you are not an owner or manager." });
    const te = await hotelTtEnv(request, env);
    if (!te.ok) return json(200, { ok: false, message: te.message });
    if (!te.own && mine.length === 0) return json(200, { ok: true, message: "No locks have been given to your hotel yet. Ask OFORT to add them, or connect your own TTLock account.", locks: [] });
    const all = await ttLockList(te.env);
    if (!all.ok) return json(200, { ok: false, message: all.message });
    if (te.own) {
      // The hotel's own account: every lock in it is the hotel's. Keep our list of them the same.
      const sync = await callerRpc(request, env, "ttlock_account_sync_locks", { p_locks: (all.locks ?? []).map((l) => ({ id: l.id, name: l.name })) });
      if (!sync.ok) return json(200, { ok: false, message: sync.message });
      const own = all.locks ?? [];
      return json(200, { ok: true, message: `${own.length} ${own.length === 1 ? "lock" : "locks"} in your TTLock account.`, locks: own });
    }
    const own = (all.locks ?? []).filter((l) => mine.includes(l.id));
    return json(200, { ok: true, message: `${own.length} ${own.length === 1 ? "lock" : "locks"} for your hotel.`, locks: own });
  }
  if (path === "/api/ttlock/issue") {
    if (request.method !== "POST") return json(405, { ok: false, message: "Use POST." });
    const te = await hotelTtEnv(request, env);
    if (!te.ok) return json(200, { ok: false, message: te.message });
    let b: any = {}; try { b = await request.json(); } catch { /* checked below */ }
    const stay = String(b?.stay_id ?? ""), receiver = String(b?.receiver ?? "").trim();
    if (!stay || receiver.length < 3 || receiver.length > 100) return json(200, { ok: false, message: "Type the email or phone number the guest used for their TTLock account." });
    const prep = await callerRpc(request, env, "phone_key_prepare", { p_stay: stay });
    if (!prep.ok) return json(200, { ok: false, message: prep.message });
    const { lock_id, room, start_ms, end_ms } = prep.data;
    const sent = await ttSendEkey(te.env, { lockId: Number(lock_id), receiver, startMs: Number(start_ms), endMs: Number(end_ms), keyName: "Room " + room });
    if (!sent.ok) return json(200, { ok: false, message: sent.message });
    const rec = await callerRpc(request, env, "phone_key_record", { p_stay: stay, p_lock: Number(lock_id), p_key: sent.keyId, p_receiver: receiver, p_end_ms: Number(end_ms) });
    if (!rec.ok) {
      await ttDeleteEkey(te.env, sent.keyId);       // never leave a key out there that we have no record of
      return json(200, { ok: false, message: "The key could not be recorded, so it was taken back. " + rec.message });
    }
    return json(200, { ok: true, message: `Phone key sent to ${receiver} for room ${room}. It works until check-out.` });
  }
  if (path === "/api/ttlock/remove") {
    if (request.method !== "POST") return json(405, { ok: false, message: "Use POST." });
    const te = await hotelTtEnv(request, env);
    if (!te.ok) return json(200, { ok: false, message: te.message });
    let b: any = {}; try { b = await request.json(); } catch { /* checked below */ }
    const stay = String(b?.stay_id ?? "");
    if (!stay) return json(200, { ok: false, message: "No stay given." });
    const list = await callerRpc(request, env, "phone_keys_to_remove", { p_stay: stay });
    if (!list.ok) return json(200, { ok: false, message: list.message });
    const keys: { id: string; key_id: number }[] = Array.isArray(list.data) ? list.data : [];
    if (keys.length === 0) return json(200, { ok: true, message: "No phone keys to remove.", removed: 0, failed: 0 });
    let removed = 0, failed = 0, why = "";
    for (const k of keys) {
      const d = await ttDeleteEkey(te.env, Number(k.key_id));
      if (d.ok) { const m = await callerRpc(request, env, "phone_key_mark_removed", { p_id: k.id }); if (m.ok) removed++; else { failed++; why = m.message; } }
      else { failed++; why = d.message; }
    }
    return json(200, { ok: failed === 0, removed, failed, message: failed === 0 ? `${removed} phone ${removed === 1 ? "key" : "keys"} removed.` : `${failed} phone ${failed === 1 ? "key" : "keys"} could not be removed. ${why}` });
  }
  if (path === "/api/ttlock/card-issue") {
    if (request.method !== "POST") return json(405, { ok: false, message: "Use POST." });
    const te = await hotelTtEnv(request, env);
    if (!te.ok) return jsonPlain(200, { ok: false, message: te.message });
    let b: any = {}; try { b = await request.json(); } catch { /* checked below */ }
    const stay = String(b?.stay_id ?? "");
    const number = cleanCardNumber(String(b?.card_number ?? ""));
    if (!stay) return jsonPlain(200, { ok: false, message: "No stay given." });
    if (!number) return jsonPlain(200, { ok: false, message: "Tap the card on the reader, or type its number (digits only)." });
    if (number.length > 12) return jsonPlain(200, { ok: false, message: "That is too long for one card. Two cards may have been tapped one after the other. Clear the box and tap just one card." });
    const prep = await callerRpc(request, env, "stay_card_prepare", { p_stay: stay });
    if (!prep.ok) return jsonPlain(200, { ok: false, message: prep.message });
    const { lock_id, room, start_ms, end_ms } = prep.data;
    const added = await ttAddCard(te.env, { lockId: Number(lock_id), cardNumber: number, cardName: "Room " + room, startMs: Number(start_ms), endMs: Number(end_ms) });
    if (!added.ok || !added.cardId) return jsonPlain(200, { ok: false, message: added.ok ? "TTLock did not confirm the card." : added.message });
    const rec = await callerRpc(request, env, "stay_card_record", { p_stay: stay, p_lock: Number(lock_id), p_card: added.cardId, p_number: number, p_end_ms: Number(end_ms) });
    if (!rec.ok) {
      await ttDeleteCard(te.env, Number(lock_id), added.cardId);      // never leave a card on a lock that we have no record of
      return jsonPlain(200, { ok: false, message: "The card could not be recorded, so it was taken off the lock. " + rec.message });
    }
    return jsonPlain(200, { ok: true, message: `Card added to room ${room}. It works until check-out.` });
  }
  if (path === "/api/ttlock/card-remove") {
    if (request.method !== "POST") return json(405, { ok: false, message: "Use POST." });
    const te = await hotelTtEnv(request, env);
    if (!te.ok) return jsonPlain(200, { ok: false, message: te.message });
    let b: any = {}; try { b = await request.json(); } catch { /* checked below */ }
    const stay = String(b?.stay_id ?? "");
    if (!stay) return jsonPlain(200, { ok: false, message: "No stay given." });
    const list = await callerRpc(request, env, "stay_cards_to_remove", { p_stay: stay });
    if (!list.ok) return jsonPlain(200, { ok: false, message: list.message });
    const cards: { id: string; card_id: number; lock_id: number }[] = Array.isArray(list.data) ? list.data : [];
    if (cards.length === 0) return jsonPlain(200, { ok: true, message: "No cards to remove.", removed: 0, failed: 0 });
    let removed = 0, failed = 0, why = "";
    for (const c of cards) {
      const d = await ttDeleteCard(te.env, Number(c.lock_id), Number(c.card_id));
      if (d.ok) { const m = await callerRpc(request, env, "stay_card_mark_removed", { p_id: c.id }); if (m.ok) removed++; else { failed++; why = m.message; } }
      else { failed++; why = d.message; }
    }
    return jsonPlain(200, { ok: failed === 0, removed, failed, message: failed === 0 ? `${removed} ${removed === 1 ? "card" : "cards"} removed from the lock.` : `${failed} ${failed === 1 ? "card" : "cards"} could not be removed. ${why}` });
  }
  if (path === "/api/ttlock/lock-report") {
    if (request.method !== "POST") return json(405, { ok: false, message: "Use POST." });
    let b: any = {}; try { b = await request.json(); } catch { /* defaults below */ }
    const days = Math.min(Math.max(Math.floor(Number(b?.days) || 7), 1), 30);
    const only = Number(b?.lock_id) > 0 ? Number(b.lock_id) : 0;
    const base = await callerRpc(request, env, "lock_report_base", { p_days: days });
    if (!base.ok) return jsonPlain(200, { ok: false, message: base.message });
    const rooms: { lock_id: number; room: string }[] = Array.isArray(base.data?.locks) ? base.data.locks : [];
    const te = await hotelTtEnv(request, env);
    if (!te.ok) return jsonPlain(200, { ok: true, message: te.message, locks: [], records: [], failed_locks: rooms.length, base: base.data, days });
    const list = await ttLockList(te.env);
    const battery = new Map<number, number | null>((list.ok ? list.locks ?? [] : []).map((l) => [l.id, l.battery]));
    const ids = rooms.map((r) => Number(r.lock_id)).filter((id) => !only || id === only).slice(0, 40);
    const tok = await ttToken(te.env);
    const now = Date.now(); const start = now - days * 86400000;
    const records: any[] = []; const cut: number[] = []; let failed = 0; let note = "";
    if (tok.ok) {
      for (const id of ids) {
        const r = await ttLockRecords(te.env, id, start, now, only ? 5 : 1, undefined, now, tok.token);
        if (!r.ok) { failed++; note = r.message; continue; }
        records.push(...r.records); if (r.total > r.records.length) cut.push(id);
      }
    } else { failed = ids.length; note = tok.message; }
    return jsonPlain(200, { ok: true, message: note, days, locks: rooms.map((r) => ({ lock_id: Number(r.lock_id), room: r.room, battery: battery.get(Number(r.lock_id)) ?? null, seen: battery.has(Number(r.lock_id)) })), records, cut, failed_locks: failed, base: base.data });
  }
  if (path === "/api/ttlock/staff-issue") {
    if (request.method !== "POST") return json(405, { ok: false, message: "Use POST." });
    const te = await hotelTtEnv(request, env);
    if (!te.ok) return json(200, { ok: false, message: te.message });
    let b: any = {}; try { b = await request.json(); } catch { /* checked below */ }
    const batch = String(b?.batch ?? ""), kind = String(b?.kind ?? ""), holder = String(b?.holder ?? "").trim(), receiver = String(b?.receiver ?? "").trim();
    const deadbolt = kind === "master" && b?.deadbolt === true;
    const chunk = deadbolt ? STAFF_CHUNK_ADMIN : STAFF_CHUNK;
    const days = Number(b?.days), offset = Math.max(0, Math.floor(Number(b?.offset ?? 0)));
    const floors: number[] = Array.isArray(b?.floors) ? b.floors.map(Number).filter((n: number) => Number.isInteger(n)) : [];
    if (!/^[0-9a-f-]{36}$/i.test(batch)) return json(200, { ok: false, message: "Something went wrong with the request. Reload and try again." });
    if (kind !== "master" && kind !== "housekeeping") return json(200, { ok: false, message: "Choose master or housekeeping." });
    if (holder.length < 1 || holder.length > 60) return json(200, { ok: false, message: "Type the staff member's name." });
    if (receiver.length < 3 || receiver.length > 100) return json(200, { ok: false, message: "Type the email or phone number of their TTLock account." });
    const prep = await callerRpc(request, env, "staff_key_prepare", { p_kind: kind, p_floors: kind === "housekeeping" ? floors : null, p_days: days });
    if (!prep.ok) return json(200, { ok: false, message: prep.message });
    const all: number[] = (prep.data.locks as unknown[]).map(Number);
    const slice = all.slice(offset, offset + chunk);
    if (slice.length === 0) return json(200, { ok: true, message: "Done.", sent: 0, total: all.length, next_offset: null });
    const r = await ttSendStaffChunk(te.env, slice, { receiver, keyName: kind === "master" ? "Master" : "Housekeeping", startMs: Number(prep.data.start_ms), endMs: Number(prep.data.end_ms), deadbolt });
    if (r.sent.length > 0) {
      const rec = await callerRpc(request, env, "staff_key_record_many", { p_batch: batch, p_kind: kind, p_holder: holder, p_receiver: receiver, p_floors: kind === "housekeeping" ? floors : null, p_end_ms: Number(prep.data.end_ms), p_items: r.sent, p_deadbolt: deadbolt });
      if (!rec.ok) {
        for (const s of r.sent) await ttDeleteEkey(te.env, s.key);   // never leave keys out there that we have no record of
        return json(200, { ok: false, message: "The keys could not be recorded, so they were taken back. " + rec.message });
      }
    }
    if (r.failed > 0) return json(200, { ok: false, message: `${r.sent.length} of ${slice.length} keys in this batch were sent, then TTLock refused: ${r.message} Use Remove on this person to take back the keys already sent, then try again.`, sent: r.sent.length, total: all.length, next_offset: null });
    const next = offset + chunk < all.length ? offset + chunk : null;
    return json(200, { ok: true, message: next === null ? `All ${all.length} ${all.length === 1 ? "key" : "keys"} sent to ${receiver}.` : "Sending…", sent: r.sent.length, total: all.length, next_offset: next });
  }
  if (path === "/api/ttlock/staff-remove") {
    if (request.method !== "POST") return json(405, { ok: false, message: "Use POST." });
    const te = await hotelTtEnv(request, env);
    if (!te.ok) return json(200, { ok: false, message: te.message });
    let b: any = {}; try { b = await request.json(); } catch { /* checked below */ }
    const batch = String(b?.batch ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(batch)) return json(200, { ok: false, message: "Something went wrong with the request. Reload and try again." });
    const list = await callerRpc(request, env, "staff_keys_to_remove", { p_batch: batch, p_limit: STAFF_CHUNK });
    if (!list.ok) return json(200, { ok: false, message: list.message });
    const items: { id: string; key_id: number }[] = Array.isArray(list.data?.items) ? list.data.items : [];
    const before = Number(list.data?.remaining ?? 0);
    if (items.length === 0) return json(200, { ok: true, message: "Nothing left to remove.", removed: 0, remaining: 0 });
    const r = await ttDeleteChunk(te.env, items);
    if (r.doneIds.length > 0) { const m = await callerRpc(request, env, "staff_key_mark_removed_many", { p_ids: r.doneIds }); if (!m.ok) return json(200, { ok: false, message: m.message, removed: 0, remaining: before }); }
    const remaining = before - r.doneIds.length;
    if (r.failed > 0) return json(200, { ok: false, message: `${r.failed} ${r.failed === 1 ? "key" : "keys"} could not be removed. ${r.message}`, removed: r.doneIds.length, remaining });
    return json(200, { ok: true, message: remaining === 0 ? "All keys removed." : "Removing…", removed: r.doneIds.length, remaining });
  }
  if (path === "/api/ttlock/send-test-key") {
    if (request.method !== "POST") return json(405, { ok: false, message: "Use POST." });
    if (!(await callerIsPlatformAdmin(request, env))) return json(403, { ok: false, message: "Only the platform owner can do this." });
    let b: any = {};
    try { b = await request.json(); } catch { /* handled by the checks */ }
    return json(200, await ttSendKey(env, { receiver: String(b?.receiver ?? ""), lockId: b?.lockId ? Number(b.lockId) : undefined, hours: Number(b?.hours ?? 2) }));
  }
  if (path === "/api/ttlock/test-card") {
    // Platform owner only: adds (or removes) one test IC card through the gateway, to prove the card route before the HMS uses it for guests.
    if (request.method !== "POST") return json(405, { ok: false, message: "Use POST." });
    if (!(await callerIsPlatformAdmin(request, env))) return json(403, { ok: false, message: "Only the platform owner can do this." });
    let b: any = {};
    try { b = await request.json(); } catch { /* handled by the checks */ }
    // Use the TTLock login saved for the platform owner's own hotel (Phone keys tab), else the shared one.
    const te = await hotelTtEnv(request, env);
    if (!te.ok) return json(200, { ok: false, message: te.message });
    const tenv = te.env;
    let lockId = Number(b?.lockId ?? 0);
    if (!lockId) {
      const l = await ttLockList(tenv);
      if (!l.ok) return json(200, { ok: false, message: l.message });
      if (!l.locks || l.locks.length === 0) return json(200, { ok: false, message: `The TTLock account ${te.own ? "saved in the Phone keys tab" : "the HMS is connected to"} has no locks in it. The lock and gateway must be added in that same TTLock account.` });
      if (l.locks.length !== 1) return json(200, { ok: false, message: "There is more than one lock in the account. Type the number of the lock you want in the Lock number box, then press Add card again. Locks: " + l.locks.map((x) => `${x.name} = ${x.id}`).join(" · "), locks: l.locks.map((x) => ({ id: x.id, name: x.name })) });
      lockId = l.locks[0].id;
    }
    if (b?.action === "remove") {
      const r = await ttDeleteCard(tenv, lockId, Number(b?.cardId ?? 0));
      return json(200, { ok: r.ok, message: r.message });
    }
    const hours = Number(b?.hours ?? 2);
    if (!Number.isFinite(hours) || hours < 1 || hours > 72) return json(200, { ok: false, message: "The card can last between 1 and 72 hours." });
    const now = Date.now();
    const r = await ttAddCard(tenv, { lockId, cardNumber: String(b?.cardNumber ?? ""), cardName: "HMS test card", startMs: now, endMs: now + Math.round(hours * 3600000) });
    return json(200, r.ok
      ? { ok: true, message: `Card added to the lock for ${hours} ${hours === 1 ? "hour" : "hours"}. Try it on the door now.`, cardId: r.cardId, lockId }
      : { ok: false, message: r.message });
  }
  if (path === "/api/push/key") {
    // The public half of the push key. Anyone may read it; it only lets a phone say "send my notices to this server".
    return env.VAPID_PUBLIC_KEY ? json(200, { ok: true, key: env.VAPID_PUBLIC_KEY }) : json(200, { ok: false, message: "Notifications are not switched on for this system yet." });
  }
  if (path === "/api/channex/sync-hotel") {
    if (request.method !== "POST") return json(405, { ok: false, message: "Use POST." });
    if (!(await callerIsPlatformAdmin(request, env))) return json(403, { ok: false, message: "Only the platform owner can do this." });
    return syncHotel(request, env);
  }
  if (path === "/api/backup/status") {
    if (!(await callerIsPlatformAdmin(request, env))) return json(403, { ok: false, message: "Only the platform owner can do this." });
    const downloadReady = !!env.BACKUP_JOB_TOKEN && !!env.SUPABASE_URL;
    if (!env.BACKUP_BUCKET) return json(200, { ok: true, configured: false, downloadReady, encrypted: !!env.BACKUP_KEY, running: false, current: null, runs: [], message: "The automatic copy to Cloudflare storage is not connected. You can still download a full backup to your computer." });
    return json(200, { ok: true, configured: !!env.BACKUP_JOB_TOKEN, downloadReady, encrypted: !!env.BACKUP_KEY, ...(await backupStatus(env.BACKUP_BUCKET)) });
  }
  if (path === "/api/backup/part") {
    // One small step of the download to the owner's computer: the list of tables, or one page of one table. Nothing is stored on the server.
    if (request.method !== "POST") return json(405, { ok: false, message: "Use POST." });
    if (!(await callerIsPlatformAdmin(request, env))) return json(403, { ok: false, message: "Only the platform owner can do this." });
    if (!env.BACKUP_JOB_TOKEN || !env.SUPABASE_URL) return json(200, { ok: false, message: "The backup is not set up yet. It needs the secret BACKUP_JOB_TOKEN in Cloudflare." });
    let body: any = {}; try { body = await request.json(); } catch { /* empty */ }
    try { return json(200, { ok: true, ...(await backupPart(env, body, (fn, args) => jobRpc(env, fn, args))) }); }
    catch (e) { return json(200, { ok: false, message: `The database refused the backup request (${(e as Error).message}). Check BACKUP_JOB_TOKEN.` }); }
  }
  if (path === "/api/backup/run") {
    if (request.method !== "POST") return json(405, { ok: false, message: "Use POST." });
    if (!(await callerIsPlatformAdmin(request, env))) return json(403, { ok: false, message: "Only the platform owner can do this." });
    const r = await runBackup(env, true);
    return json(200, { ok: r.status !== "error" && r.status !== "not-configured", status: r.status, message: r.message });
  }
  if (path === "/api/channex/run-now") {
    if (request.method !== "POST") return json(405, { ok: false, message: "Use POST." });
    if (!(await callerIsPlatformAdmin(request, env))) return json(403, { ok: false, message: "Only the platform owner can do this." });
    const [bookings, rooms] = await Promise.all([pollBookings(env), runJob(env)]);
    return json(200, { ok: bookings.ok && rooms.ok, message: `${rooms.message} Bookings: ${bookings.message}`, hotels: rooms.hotels, failed: rooms.failed + bookings.failed });
  }
  return json(404, { ok: false, message: "Not found." });
}

/**
 * Sends the notices that are waiting. Asks the database for them (with the devices each one is for), sends each, and tells the
 * database what is finished and which devices the phones have dropped. Does nothing until the push keys and token are set.
 */
export async function runPush(env: Env, fetcher: typeof fetch = fetch): Promise<{ ok: boolean; message: string; sent: number; failed: number }> {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY || !env.PUSH_JOB_TOKEN || !env.SUPABASE_ANON_KEY || !env.SUPABASE_URL) {
    const missing = [!env.VAPID_PUBLIC_KEY && "VAPID_PUBLIC_KEY", !env.VAPID_PRIVATE_KEY && "VAPID_PRIVATE_KEY", !env.PUSH_JOB_TOKEN && "PUSH_JOB_TOKEN", !env.SUPABASE_ANON_KEY && "SUPABASE_ANON_KEY"].filter(Boolean).join(", ");
    return { ok: false, message: `Push notifications are not set up yet. Missing in Cloudflare: ${missing}.`, sent: 0, failed: 0 };
  }
  const keys: PushKeys = { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT || "https://ofort.co.in" };
  let items: { id: number; title: string; body: string | null; go: string | null; devices: PushDevice[] }[];
  try { items = (await jobRpc(env, "push_job_claim", { p_token: env.PUSH_JOB_TOKEN, p_limit: 20 })) ?? []; }
  catch (e) { return { ok: false, message: `Could not ask the database for notices (${(e as Error).message}). Check PUSH_JOB_TOKEN.`, sent: 0, failed: 0 }; }
  const finished: number[] = []; const dead: string[] = []; let sent = 0; let failed = 0;
  for (const n of items) {
    const payload = noticeJson(n);
    const results = await Promise.all(n.devices.map((d) => sendOne(keys, d, payload, fetcher)));
    for (const r of results) { if (r.state === "gone") dead.push(r.id); if (r.state === "sent") sent++; if (r.state === "failed") failed++; }
    // finished when every device either got it or is gone; otherwise the database offers it again (up to 3 tries)
    if (results.every((r) => r.state !== "failed")) finished.push(n.id);
  }
  if (finished.length || dead.length) {
    try { await jobRpc(env, "push_job_done", { p_token: env.PUSH_JOB_TOKEN, p_ids: finished, p_dead: dead }); }
    catch (e) { return { ok: false, message: `Sent ${sent}, but could not tell the database (${(e as Error).message}).`, sent, failed }; }
  }
  return { ok: failed === 0, message: items.length === 0 ? "Nothing to send." : `Sent ${sent}${failed ? `, ${failed} could not be delivered and will be tried again` : ""}.`, sent, failed };
}

/** Does a little of the weekly copy. Quiet and harmless until the storage bucket and the token are set. */
export async function runBackup(env: Env, force = false): Promise<{ status: string; message: string }> {
  if (!env.BACKUP_BUCKET || !env.BACKUP_JOB_TOKEN || !env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) {
    const missing = [!env.BACKUP_BUCKET && "the R2 bucket BACKUP_BUCKET", !env.BACKUP_JOB_TOKEN && "BACKUP_JOB_TOKEN"].filter(Boolean).join(" and ");
    return { status: "not-configured", message: `The weekly backup is not set up yet. Missing in Cloudflare: ${missing || "SUPABASE_URL"}.` };
  }
  const r = await backupTick({ bucket: env.BACKUP_BUCKET, rpc: (fn, args) => jobRpc(env, fn, args), token: env.BACKUP_JOB_TOKEN, key: env.BACKUP_KEY || undefined, now: () => Date.now(), budgetMs: 20000 }, force);
  return { status: r.status, message: r.message };
}

export default {
  /** Runs on the schedule in wrangler.jsonc. */
  async scheduled(event: { scheduledTime?: number } | undefined, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<void> {
    // The schedule fires every 2 minutes. Prices and rooms go out every time; booking messages are fetched every 10 minutes.
    const minute = new Date(event?.scheduledTime ?? NaN).getUTCMinutes();
    const work = async () => {
      if (minute % 10 < 2) {
        const b = await pollBookings(env);
        if (!b.ok) console.log("channex bookings:", b.message);
      }
      const r = await runJob(env);
      if (!r.ok) console.log("channex job:", r.message);
    };
    const notices = async () => {
      const p = await runPush(env);
      if (!p.ok && p.sent + p.failed > 0) console.log("push:", p.message);
    };
    const copy = async () => {
      const r = await runBackup(env);
      if (r.status === "error") console.log("backup:", r.message);
    };
    ctx.waitUntil(notices());
    ctx.waitUntil(work());
    ctx.waitUntil(copy());
  },
  async fetch(request: Request, env: Env, ctx?: { waitUntil(p: Promise<unknown>): void }): Promise<Response> {
    const started = Date.now();
    const id = crypto.randomUUID().slice(0, 8);
    const path = new URL(request.url).pathname;
    const isApi = path.startsWith("/api/") || path.startsWith("/wifi/");
    // One JSON line per API call: when, what, how it ended. Never the query, headers or body (they can hold keys); a guest wifi page code is hidden too.
    const where = path.startsWith("/wifi/") ? "/wifi/:code" : path;
    let res: Response;
    try { res = await route(request, env, ctx); }
    catch (e) {
      console.error(JSON.stringify({ level: "error", id, method: request.method, path: where, message: String((e as Error)?.message ?? e).slice(0, 200) }));
      return json(500, { ok: false, message: "Something went wrong. If it keeps happening, tell support this code: " + id, request_id: id });
    }
    if (!isApi) return res;
    console.log(JSON.stringify({ level: "info", id, method: request.method, path: where, status: res.status, ms: Date.now() - started }));
    const h = new Headers(res.headers);
    h.set("x-request-id", id); h.set("x-content-type-options", "nosniff"); h.set("referrer-policy", "no-referrer");
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
  },
};

async function route(request: Request, env: Env, ctx?: { waitUntil(p: Promise<unknown>): void }): Promise<Response> {
  {
    const path = new URL(request.url).pathname;
    if (path === "/api/channex/webhook") return channexWebhook(request, env, ctx);
    if (path.startsWith("/api/wifi/") || path.startsWith("/wifi/")) {
      if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) return json(503, { ok: false, message: "Not set up yet." });
      const r = await handleWifi(request, (fn, args) => jobRpc(env, fn, args), request.headers.get("cf-connecting-ip"));
      if (r) return r;
    }
    if (path.startsWith("/api/")) return handleApi(request, env);
    return env.ASSETS.fetch(request);
  }
}
