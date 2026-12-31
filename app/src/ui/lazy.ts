import { lazy } from "react";

/** Loads a screen's code only when it is first opened, so the app starts with less to download.
 *  After an update the old code files are gone; the first failed load reloads the page once to pick up the new ones. */
export function lazyNamed<M extends Record<string, any>, K extends keyof M>(load: () => Promise<M>, name: K): M[K] {
  const L = lazy(() => load().then((m) => {
    try { sessionStorage.removeItem("ofortt.chunkreload"); } catch { /* storage blocked */ }
    return { default: m[name] };
  }).catch((e) => {
    let again = false;
    try { again = !!sessionStorage.getItem("ofortt.chunkreload"); if (!again) sessionStorage.setItem("ofortt.chunkreload", "1"); } catch { /* storage blocked */ }
    if (!again) { location.reload(); return new Promise<never>(() => {}); }
    throw e;
  }));
  return L as unknown as M[K];
}
