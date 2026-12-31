// Guest wifi: the part the gateway (router) talks to. Pure helpers and one handler that takes the database call as a parameter,
// so it can be tested without a network. index.ts supplies the real call.

export type WifiRpc = (fn: string, args: Record<string, unknown>) => Promise<any>;

const headers = { "content-type": "application/json", "cache-control": "no-store" };
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers });
/** A value placed inside the page script: "<" is written as \u003c so nothing can close the script early. */
const js = (v: string) => JSON.stringify(v).replace(/</g, "\\u003c");
const e = (t: string) => t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Reads the login from JSON or from a plain form post (many gateways send forms). Accepts the usual field names. */
export async function readCreds(request: Request): Promise<{ user: string; secret: string; code: string }> {
  let b: Record<string, unknown> = {};
  const type = request.headers.get("content-type") ?? "";
  try {
    if (type.includes("application/x-www-form-urlencoded")) b = Object.fromEntries(new URLSearchParams(await request.text()));
    else b = await request.json();
  } catch { b = {}; }
  const pick = (...names: string[]) => { for (const n of names) { const v = b[n]; if (typeof v === "string" || typeof v === "number") return String(v); } return ""; };
  return { user: pick("user", "username", "room", "User-Name").slice(0, 60), secret: pick("password", "secret", "surname", "pass", "User-Password").slice(0, 80), code: pick("code").slice(0, 40) };
}

/** What the gateway gets back. 200 lets the guest in; anything else keeps them out. */
export function answer(r: any, withSecret = false): Response {
  if (r?.ok === true) {
    const out: Record<string, unknown> = { ok: true, kind: r.kind, user: r.user, name: r.name, until: r.until, max_devices: r.max_devices };
    if (withSecret) out.secret = r.secret;
    return json(200, out);
  }
  const reason = String(r?.reason ?? "no_match");
  if (reason === "locked") return json(429, { ok: false, reason: "locked", message: "Too many wrong tries. Please wait 15 minutes or ask the front desk." });
  if (reason === "bad_key") return json(401, { ok: false, reason: "bad_key" });
  if (reason === "off") return json(503, { ok: false, reason: "off", message: "Guest wifi login is not switched on." });
  return json(401, { ok: false, reason: "no_match" });
}

const csvCell = (v: unknown) => { const t = String(v ?? ""); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
/** One line per account: user,password,until,name,kind. For gateways that load a list. */
export function listCsv(accounts: { user: string; password: string; until: string; name: string; kind: string }[]): string {
  return "user,password,until,name,kind\n" + accounts.map((a) => [a.user, a.password, a.until, a.name, a.kind].map(csvCell).join(",")).join("\n") + (accounts.length ? "\n" : "");
}

const keyOf = (request: Request): string => {
  const h = request.headers.get("x-wifi-key") ?? "";
  if (h) return h;
  const a = request.headers.get("authorization") ?? "";
  return a.startsWith("Bearer ") ? a.slice(7) : "";
};

/** The page a guest sees. One small page, no outside files, works on a phone. */
export function portalPage(code: string, info: { name: string; welcome: string; mode: string; login_url: string }): string {
  const mode = info.mode === "code" ? "code" : "surname";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(info.name)} wifi</title>
<style>*{box-sizing:border-box}body{margin:0;font:16px system-ui,sans-serif;background:#f4f1ea;color:#1c1a17;display:grid;min-height:100vh;place-items:center;padding:16px}
main{background:#fff;border-radius:16px;padding:28px;max-width:400px;width:100%;box-shadow:0 6px 30px #0001}h1{font-size:22px;margin:0 0 4px}p{color:#5b564d;margin:6px 0 18px}
label{display:block;font-size:13px;font-weight:600;margin:12px 0 4px}input{width:100%;padding:12px;font-size:17px;border:1px solid #cfc8ba;border-radius:10px}
button{margin-top:18px;width:100%;padding:13px;font-size:17px;font-weight:700;border:0;border-radius:10px;background:#1c1a17;color:#fff}button[disabled]{opacity:.6}
.err{color:#a3261b;margin-top:12px;min-height:20px}.ok{color:#1d6b3b;font-weight:600}</style></head><body><main>
<h1>${e(info.name)}</h1><p>${e(info.welcome || "Welcome. Log in to use the guest wifi.")}</p>
<form id="f" autocomplete="off"><label for="u">Room number</label><input id="u" name="user" inputmode="text" required maxlength="40">
<label for="s">${mode === "code" ? "Wifi code (from the front desk)" : "Surname"}</label><input id="s" name="secret" required maxlength="60" autocapitalize="none">
<button id="b" type="submit">Connect</button><div class="err" id="m" role="alert"></div></form>
<form id="g" method="post" style="display:none"><input name="username" id="gu"><input name="password" id="gp"></form></main>
<script>
var CODE=${js(code)},GO=${js(info.login_url || "")};
document.getElementById("f").addEventListener("submit",async function(ev){ev.preventDefault();var b=document.getElementById("b"),m=document.getElementById("m");b.disabled=true;m.className="err";m.textContent="";
try{var r=await fetch("/api/wifi/portal",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({code:CODE,user:document.getElementById("u").value,password:document.getElementById("s").value})});
var j=await r.json().catch(function(){return{}});
if(r.ok&&j.ok){m.className="ok";m.textContent="Welcome"+(j.name?", "+j.name:"")+". Connecting...";if(GO){var g=document.getElementById("g");g.action=GO;document.getElementById("gu").value=j.user;document.getElementById("gp").value=j.secret||"";g.submit();}else{m.textContent="You are verified"+(j.name?", "+j.name:"")+". You can now use the internet.";}}
else{m.textContent=r.status===429?(j.message||"Too many tries. Please wait."):(j.message||"We could not find that room and name. Please check and try again, or ask the front desk.");b.disabled=false;}}
catch(x){m.textContent="No connection. Please try again.";b.disabled=false;}});
</script></body></html>`;
}

/**
 * Routes: POST /api/wifi/check (gateway, key), GET /api/wifi/list (gateway, key), POST /api/wifi/portal (guest page), GET /wifi/<code> (guest page).
 * Returns null for any other address.
 */
export async function handleWifi(request: Request, rpc: WifiRpc, ip: string | null): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  const fail = (_: unknown) => json(502, { ok: false, message: "Could not reach the database. Try again." });
  if (path === "/api/wifi/check") {
    if (request.method !== "POST") return json(405, { ok: false, message: "Use POST." });
    const key = keyOf(request); if (!key) return json(401, { ok: false, reason: "bad_key" });
    const c = await readCreds(request);
    try { return answer(await rpc("wifi_check_key", { p_key: key, p_user: c.user, p_secret: c.secret, p_ip: null })); } catch (x) { return fail(x); }
  }
  if (path === "/api/wifi/list") {
    if (request.method !== "GET") return json(405, { ok: false, message: "Use GET." });
    const key = keyOf(request); if (!key) return json(401, { ok: false, reason: "bad_key" });
    try {
      const r = await rpc("wifi_list_key", { p_key: key });
      if (r?.ok !== true) return answer(r);
      if (new URL(request.url).searchParams.get("format") === "json") return json(200, r);
      return new Response(listCsv(r.accounts ?? []), { status: 200, headers: { "content-type": "text/csv; charset=utf-8", "cache-control": "no-store" } });
    } catch (x) { return fail(x); }
  }
  if (path === "/api/wifi/portal") {
    if (request.method !== "POST") return json(405, { ok: false, message: "Use POST." });
    const c = await readCreds(request); if (!c.code) return json(404, { ok: false, reason: "off" });
    try { return answer(await rpc("wifi_check_portal", { p_code: c.code, p_user: c.user, p_secret: c.secret, p_ip: ip }), true); } catch (x) { return fail(x); }
  }
  const m = /^\/wifi\/([a-z0-9]{6,20})\/?$/.exec(path);
  if (m) {
    if (request.method !== "GET") return json(405, { ok: false, message: "Use GET." });
    try {
      const info = await rpc("wifi_portal_info", { p_code: m[1] });
      if (!info) return new Response("Guest wifi login is not available.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
      return new Response(portalPage(m[1], info), { status: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY", "referrer-policy": "no-referrer" } });
    } catch (x) { return fail(x); }
  }
  return null;
}
