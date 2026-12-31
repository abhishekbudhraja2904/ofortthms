// Guest wifi: switch it on, connect the router, see who can log in, make visitor vouchers.
import React, { useCallback, useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import { portalUrl, wifiCardHtml, type WifiData } from "../domain/wifi.ts";
import { useAction, useIsOffline, useToast } from "./kit.tsx";
import { ActionButton, Loading } from "./fx.tsx";

const when = (iso: string) => { const d = new Date(iso); return isNaN(+d) ? "" : d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }); };
const openWindow = (html: string) => { const w = window.open("", "_blank"); if (w) { w.document.write(html); w.document.close(); } };

export function WifiPage({ api, hotelName, canAdmin }: { api: DataApi; hotelName: string; canAdmin: boolean }) {
  const offline = useIsOffline(); const toast = useToast(); const { busy, error, run } = useAction();
  const [d, setD] = useState<WifiData | null>(null); const [err, setErr] = useState("");
  const [f, setF] = useState<{ enabled: boolean; mode: "surname" | "code"; max_devices: string; grace_hours: string; login_url: string; welcome: string } | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [v, setV] = useState({ label: "", hours: "24", username: "", secret: "" }); const [made, setMade] = useState<{ username: string; secret: string; label: string } | null>(null);
  const [t, setT] = useState({ user: "", secret: "" }); const [tr, setTr] = useState<{ ok: boolean; message: string } | null>(null);
  const load = useCallback(async () => {
    try { const x = await api.getWifi(); setD(x); setErr(""); setF((cur) => cur ?? { enabled: x.settings.enabled, mode: x.settings.mode, max_devices: String(x.settings.max_devices), grace_hours: String(x.settings.grace_hours), login_url: x.settings.login_url, welcome: x.settings.welcome }); }
    catch (e) { setErr((e as Error).message || "Could not load guest wifi."); }
  }, [api]);
  useEffect(() => { void load(); }, [load]);
  if (!d || !f) return <>{(offline || err) && <div className="banner bad" role="alert">{err || "This page needs the internet."}</div>}{!err && <Loading />}</>;
  const url = portalUrl(window.location.origin, d.settings.portal_code);
  const copy = (text: string, what: string) => navigator.clipboard?.writeText(text).then(() => toast(what + " copied"), () => toast("Could not copy. Select the text and copy it."));
  const secretOf = (g: WifiData["guests"][number]) => d.settings.mode === "code" ? g.code : g.surname;
  const save = () => run(async () => { await api.saveWifiSettings({ enabled: f.enabled, mode: f.mode, max_devices: +f.max_devices || 3, grace_hours: +f.grace_hours || 0, login_url: f.login_url.trim(), welcome: f.welcome.trim() }); await load(); toast("Saved"); });
  const makeKey = () => run(async () => { if (d.settings.has_key && !window.confirm("Make a new key? The router stops working until you give it the new one.")) return; setKey(await api.newWifiKey()); await load(); });
  const addV = () => run(async () => { const r = await api.addWifiVoucher({ label: v.label, hours: Math.round((+v.hours || 0)), username: v.username || undefined, secret: v.secret || undefined }); setMade({ ...r, label: v.label }); setV({ label: "", hours: "24", username: "", secret: "" }); await load(); });
  const test = () => run(async () => { setTr(await api.testWifiLogin(t.user, t.secret)); await load(); });
  const live = d.vouchers.filter((x) => !x.revoked && new Date(x.expires_at) > new Date());
  const past = d.vouchers.filter((x) => !live.includes(x));
  return <>
    <div className="top"><div><h1>Guest wifi</h1><p className="mute">Guests log in with their room number and {d.settings.mode === "code" ? "a short wifi code from the front desk" : "their surname"}. It stops working at check-out.</p></div></div>
    {(offline || err || error) && <div className="banner bad" role="alert">{err || error || "This page needs the internet."}</div>}

    {canAdmin && <div className="card" style={{ marginBottom: 14 }}>
      <b>Settings</b>
      <div style={{ display: "flex", gap: 14, flexWrap: "wrap", margin: "10px 0" }}>
        <label className="sm" style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} /> Guest wifi login is on</label></div>
      <div className="row">
        <div className="field"><label className="f" htmlFor="wf-m">Guests log in with</label><select id="wf-m" value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value as "surname" | "code" })}><option value="surname">Room number and surname</option><option value="code">Room number and a wifi code</option></select>
          <div className="sm mute">A surname is easy to guess for someone who knows the room. A code is safer: the front desk reads it off this page.</div></div>
        <div className="field"><label className="f" htmlFor="wf-d">Devices per room</label><input id="wf-d" inputMode="numeric" value={f.max_devices} onChange={(e) => setF({ ...f, max_devices: e.target.value })} /></div>
        <div className="field"><label className="f" htmlFor="wf-g">Extra hours after check-out time</label><input id="wf-g" inputMode="numeric" value={f.grace_hours} onChange={(e) => setF({ ...f, grace_hours: e.target.value })} /></div></div>
      <div className="field"><label className="f" htmlFor="wf-w">Message on the login page</label><input id="wf-w" maxLength={300} value={f.welcome} placeholder="Welcome! Log in with your room number and surname." onChange={(e) => setF({ ...f, welcome: e.target.value })} /></div>
      <ActionButton busy={busy} disabled={offline} onClick={save}>Save settings</ActionButton>
    </div>}

    {canAdmin && <div className="card" style={{ marginBottom: 14 }}>
      <b>Connect your wifi router</b>
      <p className="sm mute" style={{ margin: "4px 0 8px" }}>Your router or wifi gateway has to be able to ask a web address whether a guest may log in (most business routers and wifi systems can). Give your wifi technician the details below.</p>
      <div className="field"><label className="f">Guest login page</label>
        {url ? <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}><code style={{ wordBreak: "break-all" }}>{url}</code><button className="btn sm sec" onClick={() => copy(url, "Address")}>Copy</button></div> : <div className="sm mute">Save the settings first to get the address.</div>}
        <div className="sm mute">Send guests here from the router's login screen. They type their room and {d.settings.mode === "code" ? "wifi code" : "surname"}. If you fill in the router's own login address in the settings above, the page passes them on to it after they are checked.</div></div>
      <div className="field"><label className="f">Key for the router</label>
        {key ? <div><code style={{ wordBreak: "break-all", display: "block", padding: 8, background: "#f4f1ea", borderRadius: 8 }}>{key}</code><div style={{ display: "flex", gap: 8, marginTop: 6 }}><button className="btn sm sec" onClick={() => copy(key, "Key")}>Copy key</button></div>
          <div className="sm" style={{ color: "#a3261b", marginTop: 6 }}>Copy it now. It is shown only this once. Give it only to the person who sets up the router.</div></div>
          : <div className="sm mute">{d.settings.has_key ? "A key is set. It cannot be shown again." : "No key yet."}</div>}
        <div style={{ marginTop: 8 }}><ActionButton className="btn sm sec" busy={busy} disabled={offline} onClick={makeKey}>{d.settings.has_key ? "Make a new key" : "Make a key"}</ActionButton></div></div>
      <details><summary className="sm" style={{ cursor: "pointer" }}>Details for the wifi technician</summary>
        <div className="sm" style={{ marginTop: 8, lineHeight: 1.6 }}>
          <p><b>Ask each time.</b> Send <code>POST {window.location.origin}/api/wifi/check</code> with the header <code>x-wifi-key: (the key)</code> and the body <code>{`{"room":"101","surname":"Sharma"}`}</code> (a form post with <code>username</code> and <code>password</code> also works). Answer 200 means let them in; 401 means no; 429 means too many wrong tries. The 200 answer includes <code>until</code> (when access ends) and <code>max_devices</code>. Works with FreeRADIUS (REST module), MikroTik, pfSense, UniFi, Omada, Meraki and Cambium through their external login or RADIUS bridge.</p>
          <p><b>Load a list instead.</b> <code>GET {window.location.origin}/api/wifi/list</code> with the same header returns everyone who may log in now as <code>user,password,until,name,kind</code>. The password is in lower case, so make the router ignore capital letters. Load it every minute or two.</p>
          <p>Wrong tries are limited: 8 on one room from one device, 20 from one device, in 15 minutes.</p></div></details>
    </div>}

    <div className="card" style={{ marginBottom: 14 }}>
      <b>Check it works</b>
      <div className="row" style={{ alignItems: "flex-end" }}>
        <div className="field"><label className="f" htmlFor="wf-tu">Room number</label><input id="wf-tu" value={t.user} onChange={(e) => setT({ ...t, user: e.target.value })} /></div>
        <div className="field"><label className="f" htmlFor="wf-ts">{d.settings.mode === "code" ? "Wifi code" : "Surname"}</label><input id="wf-ts" value={t.secret} onChange={(e) => setT({ ...t, secret: e.target.value })} /></div>
        <div className="field"><ActionButton className="btn sec" busy={busy} disabled={offline || !t.user || !t.secret} onClick={test}>Try login</ActionButton></div></div>
      {tr && <div className={tr.ok ? "banner" : "banner bad"} role="status" style={{ marginTop: 8 }}>{tr.message}</div>}
    </div>

    <div className="card" style={{ marginBottom: 14 }}>
      <b>In the hotel now ({d.guests.length})</b>
      {d.guests.length === 0 ? <p className="sm mute">Nobody is checked in.</p> : <div className="mx"><table><thead><tr><th>Room</th><th>Guest</th><th>{d.settings.mode === "code" ? "Wifi code" : "Surname to type"}</th><th>Works until</th><th></th></tr></thead><tbody>
        {d.guests.map((g) => <tr key={g.reservation_id}><td><b>{g.room}</b></td><td>{g.guest}</td><td><code>{secretOf(g)}</code></td><td className="sm">{when(g.until)}</td>
          <td style={{ textAlign: "right" }}><button className="btn sm sec" onClick={() => openWindow(wifiCardHtml(hotelName, g, d.settings.mode, url))}>Print card</button></td></tr>)}</tbody></table></div>}
    </div>

    <div className="card" style={{ marginBottom: 14 }}>
      <b>Visitors and events</b>
      <p className="sm mute" style={{ margin: "4px 0 8px" }}>For a wedding hall, a meeting, a visitor or a staff member. Each voucher has its own name and secret and stops at the time you set.</p>
      <div className="row" style={{ alignItems: "flex-end" }}>
        <div className="field"><label className="f" htmlFor="wv-l">Name</label><input id="wv-l" placeholder="Wedding hall" value={v.label} onChange={(e) => setV({ ...v, label: e.target.value })} /></div>
        <div className="field"><label className="f" htmlFor="wv-h">Lasts (hours)</label><input id="wv-h" inputMode="numeric" value={v.hours} onChange={(e) => setV({ ...v, hours: e.target.value })} /></div>
        <div className="field"><label className="f" htmlFor="wv-u">User name (optional)</label><input id="wv-u" value={v.username} onChange={(e) => setV({ ...v, username: e.target.value })} /></div>
        <div className="field"><label className="f" htmlFor="wv-s">Secret (optional)</label><input id="wv-s" value={v.secret} onChange={(e) => setV({ ...v, secret: e.target.value })} /></div>
        <div className="field"><ActionButton busy={busy} disabled={offline || !v.label.trim()} onClick={addV}>Make voucher</ActionButton></div></div>
      {made && <div className="banner" role="status" style={{ marginTop: 8 }}>{made.label}: user <b>{made.username}</b>, secret <b>{made.secret}</b> <button className="btn sm sec" style={{ marginLeft: 8 }} onClick={() => copy(`Wifi user: ${made.username}\nSecret: ${made.secret}`, "Voucher")}>Copy</button></div>}
      {live.length > 0 && <div className="mx" style={{ marginTop: 10 }}><table><thead><tr><th>Name</th><th>User</th><th>Secret</th><th>Stops</th><th></th></tr></thead><tbody>
        {live.map((x) => <tr key={x.id}><td>{x.label}</td><td><code>{x.username}</code></td><td><code>{x.secret}</code></td><td className="sm">{when(x.expires_at)}</td>
          <td style={{ textAlign: "right" }}><button className="btn sm sec" disabled={busy || offline} onClick={() => run(async () => { await api.revokeWifiVoucher(x.id); await load(); })}>Cancel</button></td></tr>)}</tbody></table></div>}
      {past.length > 0 && <p className="sm mute" style={{ marginTop: 8 }}>Ended recently: {past.map((x) => `${x.label}${x.revoked ? " (cancelled)" : ""}`).join(", ")}</p>}
    </div>

    <div className="card">
      <b>Recent login tries</b>
      {d.attempts.length === 0 ? <p className="sm mute">None yet.</p> : <div className="mx"><table><thead><tr><th>When</th><th>Room or voucher</th><th>Result</th></tr></thead><tbody>
        {d.attempts.slice(0, 20).map((a, i) => <tr key={i}><td className="sm">{when(a.at)}</td><td>{a.who}</td><td>{a.ok ? "Let in" : <span style={{ color: "#a3261b" }}>Wrong</span>}</td></tr>)}</tbody></table></div>}
      <p className="sm mute" style={{ marginTop: 6 }}>Many wrong tries on one room in a row means someone is guessing. After 8 they are locked out for 15 minutes.</p>
    </div>
  </>;
}
