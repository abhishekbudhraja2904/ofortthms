// The small server piece that sits next to the HMS on Cloudflare.
// It exists so the Channex key never reaches the browser: the key is a Cloudflare secret (CHANNEX_API_KEY),
// the browser asks this Worker, and the Worker asks Channex. Everything that is not /api/... goes to the app files as before.

export interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  /** Secret. Set in Cloudflare, never in the app or the repo. */
  CHANNEX_API_KEY?: string;
  /** Staging until Channex has certified us, then the live address. */
  CHANNEX_BASE_URL?: string;
  /** Our own Supabase project; used to check who is asking. */
  SUPABASE_URL?: string;
}

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/** True only when the caller is signed in to our Supabase as the platform owner. Supabase itself checks the login. */
export async function callerIsPlatformAdmin(request: Request, env: Env): Promise<boolean> {
  const auth = request.headers.get("authorization") ?? "";
  const apikey = request.headers.get("apikey") ?? "";
  if (!auth.startsWith("Bearer ") || !apikey || !env.SUPABASE_URL) return false;
  try {
    const r = await fetch(env.SUPABASE_URL.replace(/\/$/, "") + "/rest/v1/rpc/am_platform_admin", {
      method: "POST",
      headers: { authorization: auth, apikey, "content-type": "application/json" },
      body: "{}",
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
    r = await fetch(base + "/properties?pagination[limit]=20", { headers: { "user-api-key": env.CHANNEX_API_KEY, accept: "application/json" } });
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
async function channex(env: Env, method: string, path: string, body?: unknown): Promise<{ ok: boolean; status: number; json: any }> {
  const base = (env.CHANNEX_BASE_URL ?? "https://staging.channex.io/api/v1").replace(/\/$/, "");
  try {
    const r = await fetch(base + path, {
      method,
      headers: { "user-api-key": env.CHANNEX_API_KEY ?? "", accept: "application/json", "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let json: any = null;
    try { json = await r.json(); } catch { /* no body */ }
    return { ok: r.ok, status: r.status, json };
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
    if (!id || !title) continue;
    if (!roomId) {
      if (!(count > 0)) { errors.push(`${title}: no rooms of this type yet, skipped`); out.push({ id, channex_room_type_id: null, channex_rate_plan_id: null }); continue; }
      const r = await channex(env, "POST", "/room_types", { room_type: { property_id: propertyId, title, count_of_rooms: count, occ_adults: 2, occ_children: 0, occ_infants: 0, default_occupancy: 2, room_kind: "room" } });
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

export async function handleApi(request: Request, env: Env): Promise<Response> {
  const path = new URL(request.url).pathname;
  if (path === "/api/channex/test") {
    if (request.method !== "POST") return json(405, { ok: false, message: "Use POST." });
    if (!(await callerIsPlatformAdmin(request, env))) return json(403, { ok: false, message: "Only the platform owner can do this." });
    return channexTest(env);
  }
  if (path === "/api/channex/sync-hotel") {
    if (request.method !== "POST") return json(405, { ok: false, message: "Use POST." });
    if (!(await callerIsPlatformAdmin(request, env))) return json(403, { ok: false, message: "Only the platform owner can do this." });
    return syncHotel(request, env);
  }
  return json(404, { ok: false, message: "Not found." });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (new URL(request.url).pathname.startsWith("/api/")) return handleApi(request, env);
    return env.ASSETS.fetch(request);
  },
};
