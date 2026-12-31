// Guest wifi: the types the staff page uses, plus the same matching rule the database uses (so the demo behaves like the real thing).

export type WifiMode = "surname" | "code";
export interface WifiSettings { enabled: boolean; mode: WifiMode; max_devices: number; grace_hours: number; login_url: string; welcome: string; portal_code: string | null; has_key: boolean }
export interface WifiGuest { room: string; guest: string; surname: string; code: string; until: string; reservation_id: string }
export interface WifiVoucher { id: string; label: string; username: string; secret: string; expires_at: string; revoked: boolean; created_at: string }
export interface WifiAttempt { who: string; ok: boolean; at: string }
export interface WifiData { settings: WifiSettings; guests: WifiGuest[]; vouchers: WifiVoucher[]; attempts: WifiAttempt[] }

export const DEFAULT_WIFI: WifiSettings = { enabled: false, mode: "surname", max_devices: 3, grace_hours: 2, login_url: "", welcome: "", portal_code: null, has_key: false };

/** Lower case, letters and digits only. "D'Souza " and "dsouza" are the same. */
export const wifiNorm = (t: string): string => (t ?? "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
/** The last word of the name. */
export const surnameOf = (name: string): string => { const m = /(\S+)$/.exec((name ?? "").trim()); return m ? m[1] : ""; };
/** A short code for one stay (demo only; the live database makes its own from the booking). */
export function stayCode(resId: string): string {
  let h = 2166136261; for (let i = 0; i < resId.length; i++) { h ^= resId.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h.toString(36).toUpperCase().padStart(6, "0").slice(-6);
}

export type WifiResult = { ok: true; kind: "guest" | "voucher"; name: string; until: string } | { ok: false; reason: "no_match" | "off" | "locked" };

/** Does this room and secret let someone in right now? Same rule as the database. `recentFails` is how many wrong tries this room had in the last 15 minutes. */
export function checkLogin(data: WifiData, user: string, secret: string, now: Date, recentFails = 0): WifiResult {
  if (!data.settings.enabled) return { ok: false, reason: "off" };
  const u = wifiNorm(user), s = wifiNorm(secret);
  if (!u || !s) return { ok: false, reason: "no_match" };
  if (recentFails >= 8) return { ok: false, reason: "locked" };
  const g = data.guests.find((x) => wifiNorm(x.room) === u);
  if (g && now.getTime() < new Date(g.until).getTime()) {
    const good = data.settings.mode === "code" ? wifiNorm(g.code) === s : s === wifiNorm(g.surname) || s === wifiNorm(g.guest);
    if (good) return { ok: true, kind: "guest", name: g.guest.split(" ")[0], until: g.until };
  }
  const v = data.vouchers.find((x) => x.username === u && !x.revoked && new Date(x.expires_at).getTime() > now.getTime() && wifiNorm(x.secret) === s);
  if (v) return { ok: true, kind: "voucher", name: v.label, until: v.expires_at };
  return { ok: false, reason: "no_match" };
}

export function readWifi(raw: any): WifiData {
  const s = raw?.settings ?? {};
  return {
    settings: { enabled: !!s.enabled, mode: s.mode === "code" ? "code" : "surname", max_devices: Number(s.max_devices) || 3, grace_hours: Number.isFinite(Number(s.grace_hours)) ? Number(s.grace_hours) : 2, login_url: String(s.login_url ?? ""), welcome: String(s.welcome ?? ""), portal_code: s.portal_code ? String(s.portal_code) : null, has_key: !!s.has_key },
    guests: (Array.isArray(raw?.guests) ? raw.guests : []).map((g: any) => ({ room: String(g.room), guest: String(g.guest), surname: String(g.surname), code: String(g.code), until: String(g.until), reservation_id: String(g.reservation_id) })),
    vouchers: (Array.isArray(raw?.vouchers) ? raw.vouchers : []).map((v: any) => ({ id: String(v.id), label: String(v.label), username: String(v.username), secret: String(v.secret), expires_at: String(v.expires_at), revoked: !!v.revoked, created_at: String(v.created_at) })),
    attempts: (Array.isArray(raw?.attempts) ? raw.attempts : []).map((a: any) => ({ who: String(a.who), ok: !!a.ok, at: String(a.at) })),
  };
}

/** The address the guest page is served at. */
export const portalUrl = (origin: string, code: string | null): string => (code ? `${origin.replace(/\/$/, "")}/wifi/${code}` : "");

/** What the front desk gives a guest: a small printable card. Opens in a new window. */
export function wifiCardHtml(hotel: string, g: WifiGuest, mode: WifiMode, url: string): string {
  const e = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  const secret = mode === "code" ? `Wifi code <b>${e(g.code)}</b>` : `Surname <b>${e(g.surname)}</b>`;
  return `<!doctype html><meta charset=utf-8><title>Wifi ${e(g.room)}</title><style>body{font:16px system-ui,sans-serif;margin:0;padding:24px}.c{border:2px solid #111;border-radius:12px;padding:20px;max-width:340px}h1{margin:0 0 6px;font-size:20px}p{margin:6px 0}.m{color:#555;font-size:13px}</style>
<div class=c><h1>${e(hotel)}</h1><p>Guest wifi</p><p>Room <b>${e(g.room)}</b></p><p>${secret}</p>${url ? `<p class=m>If the login page does not open by itself, go to<br>${e(url)}</p>` : ""}<p class=m>Works until check-out.</p></div><script>window.print()</script>`;
}
