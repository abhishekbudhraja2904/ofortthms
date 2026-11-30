// Production entry: Supabase back end with a sign-in screen.
// Needs `npm install` (supabase-js) and SUPABASE_URL / SUPABASE_ANON_KEY at build time.
import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { createClient } from "@supabase/supabase-js";
import { createSupabaseApi, createSupabaseAuth } from "./data/supabase.ts";
import { HttpLockProvider } from "../../lock/http-provider.ts";
import { App } from "./ui/App.tsx";
import { useAction } from "./ui/kit.tsx";

const sb = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!);
const api = createSupabaseApi(sb);
const auth = createSupabaseAuth(sb);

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
        <div className="field"><label className="f" htmlFor="pw">Password</label><input id="pw" type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" /></div>
        <div className="err" role="alert">{error}</div>
        <button className="btn" style={{ width: "100%" }} disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>
    </div>
  );
}

function Root() {
  const [user, setUser] = useState<{ email: string } | null | undefined>(undefined);
  useEffect(() => { auth.currentUser().then(setUser); }, []);
  if (user === undefined) return <div className="main"><div className="spin" /></div>;
  if (!user) return <SignIn onDone={() => auth.currentUser().then(setUser)} />;
  return <App api={api} auth={auth} lock={lock} />;
}

createRoot(document.getElementById("root")!).render(<Root />);
