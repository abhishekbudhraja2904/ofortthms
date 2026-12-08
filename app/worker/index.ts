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

export async function handleApi(request: Request, env: Env): Promise<Response> {
  const path = new URL(request.url).pathname;
  if (path === "/api/channex/test") {
    if (request.method !== "POST") return json(405, { ok: false, message: "Use POST." });
    if (!(await callerIsPlatformAdmin(request, env))) return json(403, { ok: false, message: "Only the platform owner can do this." });
    return channexTest(env);
  }
  return json(404, { ok: false, message: "Not found." });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (new URL(request.url).pathname.startsWith("/api/")) return handleApi(request, env);
    return env.ASSETS.fetch(request);
  },
};
