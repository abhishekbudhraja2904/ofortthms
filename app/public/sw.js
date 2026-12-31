// Keeps the OFORTT HMS app files on this PC so the app opens without internet (Stage 1.7).
// Only this site's own files are kept. Anything from another address (the database, fonts) always goes to the network,
// and the app handles "no internet" for the data itself.
const CACHE = "ofortt-shell-__BUILD__";
// The build puts the list of every code file here (app.js and the files for screens loaded on first use).
const CODE = __CODE_FILES__;
const SHELL = ["./", "index.html", "app.css", "logo-navy.svg", "logo-dark.svg", ...CODE];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("ofortt-shell-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Saved copy first (so a slow or missing connection never blocks the screen), refreshed in the background for next time.
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  if (new URL(req.url).origin !== self.location.origin) return;
  if (new URL(req.url).pathname.startsWith("/downloads/")) return; // big files go straight to the browser, not into the saved copy
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: true });
    const fresh = fetch(req).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; }).catch(() => null);
    if (hit) { e.waitUntil(fresh); return hit; }
    const res = await fresh;
    if (res) return res;
    return req.mode === "navigate" ? ((await cache.match("index.html")) ?? Response.error()) : Response.error();
  })());
});

// Push notifications (Stage: notifications). The server sends a short JSON notice; this shows it, and a tap opens the app.
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: "OFORTT HMS", body: e.data ? e.data.text() : "" }; }
  e.waitUntil(self.registration.showNotification(d.title || "OFORTT HMS", { body: d.body || "", data: { go: d.go || "" } }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const go = (e.notification.data && e.notification.data.go) || "";
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (all.length > 0) { const c = all[0]; await c.focus(); c.postMessage({ type: "ofortt-go", go }); return; }
    await self.clients.openWindow("./" + (go ? "?go=" + encodeURIComponent(go) : ""));
  })());
});
