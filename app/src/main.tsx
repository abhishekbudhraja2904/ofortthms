// Production entry: Supabase back end with a sign-in screen.
// Needs `npm install` (supabase-js) and SUPABASE_URL / SUPABASE_ANON_KEY at build time.
import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { createClient } from "@supabase/supabase-js";
import { createSupabaseApi, createSupabaseAuth, createSupabasePublicApi } from "./data/supabase.ts";
import { PublicBookPage, PublicCheckinPage, parsePublicRoute } from "./ui/Public.tsx";
import { OfflineApi, browserKV } from "./data/offline.ts";
import { fetchSnapshot } from "./data/snapshot.ts";
import { HttpLockProvider } from "../../lock/http-provider.ts";
import { App } from "./ui/App.tsx";
import { useAction, PasswordInput } from "./ui/kit.tsx";
import { MAKER } from "./branding.ts";

const sb = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!);
// A second, throwaway client (it never saves a sign-in) used only to create a new staff login.
const makeLoginClient = () => createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
const server = createSupabaseApi(sb, makeLoginClient);
const auth = createSupabaseAuth(sb, localStorage);

// Offline mode (Stage 1.7): the app talks to this wrapper. It passes calls to Supabase while the internet is
// up, and answers from a copy kept on this PC (and queues the changes) while it is down.
const ping = async () => {
  try {
    const r = await fetch(process.env.SUPABASE_URL + "/auth/v1/health", {
      headers: { apikey: process.env.SUPABASE_ANON_KEY! }, cache: "no-store",
      signal: typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(5000) : undefined,
    });
    return r.status < 500;
  } catch { return false; }
};
const offline = new OfflineApi({ server, fetchSnapshot: () => fetchSnapshot(sb), ping, store: browserKV });
const api = offline;

// The app itself is kept on this PC too, so it opens without internet (after one normal visit).
if ("serviceWorker" in navigator) window.addEventListener("load", () => { navigator.serviceWorker.register("sw.js").catch(() => {}); });

// The helper's pairing token is stored on this computer only (never in the cloud).
// Set once in the browser console: localStorage.setItem("ofortt.helperToken", "<token>")
const helperToken = (() => { try { return localStorage.getItem("ofortt.helperToken"); } catch { return null; } })();
const lock = helperToken ? new HttpLockProvider("http://127.0.0.1:8765", helperToken) : undefined;

function SignIn({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const { busy, error, run } = useAction();
  const go = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((await run(async () => { await auth.signIn(email, pw); return true; }))) onDone();
  };
  return (
    <div className="main" style={{ maxWidth: 420, margin: "10vh auto" }}>
      <form className="card" onSubmit={go}>
        <div className="logo" style={{ color: "#0A1F44", marginBottom: 16 }}>OFORTT<small>HMS</small></div>
        <div className="field"><label className="f" htmlFor="em">Email</label><input id="em" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" /></div>
        <div className="field"><label className="f" htmlFor="pw">Password</label><PasswordInput id="pw" value={pw} onChange={setPw} autoComplete="current-password" /></div>
        <div className="err" role="alert">{error}</div>
        <button className="btn" style={{ width: "100%" }} disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>
      <p className="sm mute" style={{ textAlign: "center", marginTop: 14 }}>Built and supported by <a href={MAKER.site} target="_blank" rel="noreferrer">{MAKER.name}</a>{MAKER.phone ? " · " + MAKER.phone : ""}</p>
    </div>
  );
}

function Root() {
  // a guest opening the booking or check-in link sees that page and never the sign-in or the app
  const [hash, setHash] = useState(location.hash);
  useEffect(() => { const h = () => setHash(location.hash); window.addEventListener("hashchange", h); return () => window.removeEventListener("hashchange", h); }, []);
  const pub = parsePublicRoute(hash);
  if (pub) { const papi = createSupabasePublicApi(sb); return pub.kind === "book" ? <PublicBookPage api={papi} slug={pub.key} /> : <PublicCheckinPage api={papi} token={pub.key} />; }
  return <Private />;
}

function Private() {
  const [user, setUser] = useState<{ email: string } | null | undefined>(undefined);
  useEffect(() => { auth.currentUser().then(setUser); }, []);
  useEffect(() => { if (user) void offline.start(); }, [user]);
  if (user === undefined) return <div className="main"><div className="spin" /></div>;
  if (!user) return <SignIn onDone={() => auth.currentUser().then(setUser)} />;
  return <App api={api} auth={auth} lock={lock} offline={offline} />;
}

createRoot(document.getElementById("root")!).render(<Root />);
