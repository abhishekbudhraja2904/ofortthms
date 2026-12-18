// Notifications: turn them on for this phone or PC, and (owner and manager) choose which jobs hear about what.
import { useCallback, useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { PushRules, StaffRole } from "../domain/types.ts";
import { PUSH_EVENTS, PUSH_JOBS, keyToBytes, pushState, toggleJob, type PushState } from "../domain/push.ts";
import { Modal, useAction, useToast } from "./kit.tsx";
import { Switch } from "./fx.tsx";

const ua = () => (typeof navigator === "undefined" ? "" : navigator.userAgent);
const standalone = () => { try { return window.matchMedia("(display-mode: standalone)").matches || (navigator as any).standalone === true; } catch { return false; } };

async function currentSub(): Promise<PushSubscription | null> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return null;
  try { const reg = await navigator.serviceWorker.ready; return await reg.pushManager.getSubscription(); } catch { return null; }
}

async function readState(api: DataApi): Promise<PushState> {
  const sub = await currentSub();
  let known = false;
  if (sub) { try { known = await api.pushDeviceKnown(sub.endpoint); } catch { known = false; } }
  return pushState({
    hasSw: "serviceWorker" in navigator, hasPush: "PushManager" in window, hasNotification: "Notification" in window,
    isIos: /iphone|ipad|ipod/i.test(ua()), standalone: standalone(),
    permission: "Notification" in window ? (Notification.permission as "default" | "granted" | "denied") : "default", subscribed: !!sub && known,
  });
}

export function NotificationsModal({ api, role, onClose }: { api: DataApi; role: StaffRole | null; onClose: () => void }) {
  const toast = useToast();
  const act = useAction();
  const [state, setState] = useState<PushState | null>(null);
  const [rules, setRules] = useState<PushRules | null>(null);
  const canRules = role === null || role === "owner" || role === "manager";
  const refresh = useCallback(() => { readState(api).then(setState).catch(() => setState("unsupported")); }, [api]);
  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => { if (canRules) api.getPushRules().then(setRules).catch(() => setRules(null)); }, [api, canRules]);

  const turnOn = () => act.run(async () => {
    const perm = await Notification.requestPermission();
    if (perm !== "granted") { refresh(); throw new Error("Notifications are blocked for this site. Allow them in the browser's site settings, then try again."); }
    const r = await fetch("/api/push/key").then((x) => x.json()).catch(() => null);
    if (!r?.ok) throw new Error(r?.message ?? "Could not reach the server. Try again.");
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(r.key) as BufferSource }));
    const j = sub.toJSON();
    if (!j.endpoint || !j.keys?.p256dh || !j.keys?.auth) throw new Error("This browser did not give the details notifications need.");
    await api.pushDeviceSave({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth });
    toast("Notifications are on for this device");
    refresh();
  });
  const turnOff = () => act.run(async () => {
    const sub = await currentSub();
    if (sub) { try { await api.pushDeviceRemove(sub.endpoint); } finally { await sub.unsubscribe().catch(() => false); } }
    toast("Notifications are off for this device");
    refresh();
  });
  const sendTest = () => act.run(async () => { await api.pushTest(); toast("A test is on its way. It can take up to 2 minutes."); });
  const setJob = (ev: (typeof PUSH_EVENTS)[number]["key"], job: StaffRole, on: boolean) => {
    if (!rules) return;
    const next = toggleJob(rules, ev, job, on);
    setRules(next);
    act.run(async () => { setRules(await api.savePushRules({ [ev]: next[ev] })); });
  };

  return (
    <Modal title="Notifications" onClose={onClose}>
      <div className="arr" style={{ borderBottom: 0, paddingTop: 0 }}>
        <div><b>This device</b>
          <div className="sm mute">
            {state === "ios-install" ? "On an iPhone or iPad, first open this app from the Home Screen: in Safari tap Share, then Add to Home Screen."
              : state === "unsupported" ? "This browser cannot receive notifications. Try Chrome or Edge, or the app on the Home Screen."
              : state === "blocked" ? "Notifications are blocked for this site. Allow them in the browser's site settings, then come back."
              : state === "on" ? "You will be told about the events below that are set for your job."
              : "Get a notice on this device when something needs you."}
          </div></div>
        {(state === "off" || state === "on") && <Switch checked={state === "on"} disabled={act.busy} onChange={(on) => (on ? turnOn() : turnOff())}>{state === "on" ? "On" : "Off"}</Switch>}
      </div>
      {state === "on" && <div style={{ margin: "6px 0 10px" }}><button className="btn sec sm" onClick={sendTest} disabled={act.busy}>Send me a test</button></div>}
      {canRules && rules && (
        <>
          <b className="sm">Who is told what</b>
          <p className="sm mute" style={{ margin: "2px 0 8px" }}>Tick the jobs that should hear about each event. Only people who turned notifications on get them, and not for what they did themselves.</p>
          {PUSH_EVENTS.map((ev) => (
            <fieldset key={ev.key} style={{ border: 0, padding: 0, margin: "0 0 10px" }}>
              <legend style={{ fontWeight: 600, padding: 0 }}>{ev.label}</legend>
              <div className="sm mute" style={{ marginBottom: 4 }}>{ev.hint}</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px" }}>
                {PUSH_JOBS.map((j) => (
                  <label key={j.key} style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <input type="checkbox" checked={(rules[ev.key] ?? []).includes(j.key)} disabled={act.busy} onChange={(e) => setJob(ev.key, j.key, e.target.checked)} />{j.label}
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
        </>
      )}
      {act.error && <div className="banner" role="alert" style={{ marginTop: 8 }}>{act.error}</div>}
      <p className="sm mute" style={{ margin: "8px 0 0" }}>Notices can arrive up to 2 minutes late. They are a nudge, not an alarm.</p>
      <div className="foot"><button className="btn" onClick={onClose}>Done</button></div>
    </Modal>
  );
}
