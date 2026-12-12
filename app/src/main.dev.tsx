// Development entry: in-browser data, no server. Open dist/dev/index.html.
import React from "react";
import { createRoot } from "react-dom/client";
import { MemoryDataApi } from "./data/memory.ts";
import { DataError } from "./data/api.ts";
import type { DataApi } from "./data/api.ts";
import { MemoryKV, OfflineApi } from "./data/offline.ts";
import { MemoryLockProvider } from "../../lock/memory-provider.ts";
import { App } from "./ui/App.tsx";
import { PublicBookPage, PublicCheckinPage, parsePublicRoute } from "./ui/Public.tsx";

// The demo "server" is in-browser data that can be cut off with a button, to try offline mode (Stage 1.7).
const server = new MemoryDataApi({ seedDemoData: true });
const net = { down: false };
const cutOff = new Proxy(server, {
  get(target, key) {
    const v = (target as any)[key];
    if (typeof v !== "function") return v;
    return (...a: any[]) => (net.down ? Promise.reject(new DataError("OFFLINE", "down")) : v.apply(target, a));
  },
}) as unknown as DataApi;
const offline = new OfflineApi({
  server: cutOff, store: new MemoryKV(), ping: async () => !net.down,
  fetchSnapshot: async () => { if (net.down) throw new DataError("OFFLINE", "down"); return server.exportState(); },
});
const lock = new MemoryLockProvider();
(window as any).__lock = lock; // dev only: lock.encoderConnected = false, lock.failNextVerify = true

function Dev() {
  const [hash, setHash] = React.useState(location.hash);
  React.useEffect(() => { const h = () => setHash(location.hash); window.addEventListener("hashchange", h); return () => window.removeEventListener("hashchange", h); }, []);
  const pub = parsePublicRoute(hash);
  if (pub) return pub.kind === "book" ? <PublicBookPage api={server} slug={pub.key} /> : <PublicCheckinPage api={server} token={pub.key} />;
  return <DevApp />;
}

function DevApp() {
  const [down, setDown] = React.useState(false);
  React.useEffect(() => { void server.getHotel().then(() => offline.start()); }, []);
  const toggle = () => { net.down = !net.down; setDown(net.down); if (!net.down) void offline.syncNow(); else void offline.listRoomBoard(); };
  return <App api={offline} lock={lock} offline={offline} demo={{ down, toggle }} />;
}
(async () => {
  // the demo hotel is set up by the wizard on first open, as before; offline starts once it exists
  createRoot(document.getElementById("root")!).render(<Dev />);
})();
