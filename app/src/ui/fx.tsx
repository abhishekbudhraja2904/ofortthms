// The look-and-feel effects. The platform owner switches each one on or off for every hotel (Platform page, "Look and feel").
// Everything here is plain CSS plus a few small helpers: no animation library. A device that asks for less motion gets none of it.
// This file must not import kit.tsx (kit.tsx imports it).
import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { DataApi } from "../data/api.ts";
import { allOn, effectiveFx, fxAttr, holdProgress, magnetOffset, parseFx, tiltFrom } from "../domain/fx.ts";
import type { FxFlags } from "../domain/fx.ts";

const CACHE = "ofort.fx";
const readCache = (): FxFlags => { try { return parseFx(JSON.parse(localStorage.getItem(CACHE) || "null")); } catch { return allOn(); } };
const writeCache = (f: FxFlags) => { try { localStorage.setItem(CACHE, JSON.stringify(f)); } catch { /* storage blocked */ } };

const none = effectiveFx(allOn(), true);
interface FxValue { saved: FxFlags; on: FxFlags; setSaved: (f: FxFlags) => void }
/** Without a provider (a test page, a print view) no effect runs. */
export const FxCtx = createContext<FxValue>({ saved: allOn(), on: none, setSaved: () => {} });
export const useFx = () => useContext(FxCtx);

// Where the person last pressed, so a pop-up can open out of that spot.
let pointer: { x: number; y: number; t: number } | null = null;
export const lastPointer = (maxAgeMs = 4000): { x: number; y: number } | null => (pointer && Date.now() - pointer.t < maxAgeMs ? pointer : null);

const canHover = () => typeof matchMedia !== "undefined" && matchMedia("(hover: hover) and (pointer: fine)").matches;

export function FxProvider({ api, children }: { api: DataApi; children: React.ReactNode }) {
  const [saved, setSavedState] = useState<FxFlags>(readCache);
  const [reduced, setReduced] = useState(() => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    if (typeof matchMedia === "undefined") return;
    const mq = matchMedia("(prefers-reduced-motion: reduce)");
    const h = () => setReduced(mq.matches);
    mq.addEventListener?.("change", h);
    return () => mq.removeEventListener?.("change", h);
  }, []);
  const setSaved = useCallback((f: FxFlags) => { setSavedState(f); writeCache(f); }, []);
  useEffect(() => {
    let dead = false;
    api.getUiEffects().then((r) => { if (!dead) setSaved(parseFx(r)); }).catch(() => { /* offline: the last saved setting stays */ });
    return () => { dead = true; };
  }, [api, setSaved]);

  const on = useMemo(() => effectiveFx(saved, reduced), [saved, reduced]);
  useEffect(() => {
    document.documentElement.setAttribute("data-fx", fxAttr(on));
    return () => document.documentElement.removeAttribute("data-fx");
  }, [on]);

  // Where the last press was (cheap, so it always runs).
  useEffect(() => {
    const d = (e: PointerEvent) => { pointer = { x: e.clientX, y: e.clientY, t: Date.now() }; };
    document.addEventListener("pointerdown", d, true);
    return () => document.removeEventListener("pointerdown", d, true);
  }, []);

  // Magnetic buttons: big buttons lean towards a nearby mouse pointer.
  useEffect(() => {
    if (!on.magnetic || !canHover()) return;
    const applied = new Map<HTMLElement, { x: number; y: number }>();
    let raf = 0, px = -9999, py = -9999;
    const tick = () => {
      raf = 0;
      document.querySelectorAll<HTMLElement>(".btn:not(.sm):not([disabled]):not(.hold)").forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.bottom < -60 || r.top > innerHeight + 60) return;
        // The box measured now includes the lean already applied, so take that off first.
        const was = applied.get(el) ?? { x: 0, y: 0 };
        const o = magnetOffset({ left: r.left - was.x, top: r.top - was.y, width: r.width, height: r.height }, px, py);
        if (o.x === 0 && o.y === 0) { if (applied.has(el)) { el.style.translate = ""; applied.delete(el); } return; }
        el.style.translate = `${o.x.toFixed(1)}px ${o.y.toFixed(1)}px`; applied.set(el, o);
      });
    };
    const move = (e: PointerEvent) => { if (e.pointerType !== "mouse") return; px = e.clientX; py = e.clientY; if (!raf) raf = requestAnimationFrame(tick); };
    const leave = () => { px = py = -9999; if (!raf) raf = requestAnimationFrame(tick); };
    document.addEventListener("pointermove", move, { passive: true });
    document.documentElement.addEventListener("mouseleave", leave);
    return () => {
      document.removeEventListener("pointermove", move); document.documentElement.removeEventListener("mouseleave", leave);
      if (raf) cancelAnimationFrame(raf);
      applied.forEach((_, el) => { el.style.translate = ""; });
    };
  }, [on.magnetic]);

  // Velocity tilt: a card leans a few degrees when the mouse sweeps quickly over it, then settles. The tilt is only on while moving.
  useEffect(() => {
    if (!on.velocity_tilt || !canHover()) return;
    let lx = 0, ly = 0, lt = 0, vx = 0, vy = 0, idle = 0;
    const settle = () => document.querySelectorAll<HTMLElement>(".card.tilting").forEach((c) => c.classList.remove("tilting"));
    const move = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      const now = performance.now(), dt = Math.max(1, now - lt);
      if (lt) { vx = vx * 0.6 + ((e.clientX - lx) / dt) * 0.4; vy = vy * 0.6 + ((e.clientY - ly) / dt) * 0.4; }
      lx = e.clientX; ly = e.clientY; lt = now;
      const card = (e.target as Element | null)?.closest?.(".card") as HTMLElement | null;
      if (!card) return;
      // Never while someone is typing in that card.
      const a = document.activeElement as HTMLElement | null;
      if (a && card.contains(a) && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)) return;
      const t = tiltFrom(vx, vy);
      if (Math.abs(t.rx) < 0.15 && Math.abs(t.ry) < 0.15) return;
      card.style.setProperty("--rx", t.rx.toFixed(2) + "deg"); card.style.setProperty("--ry", t.ry.toFixed(2) + "deg");
      card.classList.add("tilting");
      clearTimeout(idle); idle = window.setTimeout(settle, 120);
    };
    document.addEventListener("pointermove", move, { passive: true });
    return () => { document.removeEventListener("pointermove", move); clearTimeout(idle); settle(); };
  }, [on.velocity_tilt]);

  const value = useMemo(() => ({ saved, on, setSaved }), [saved, on, setSaved]);
  return <FxCtx.Provider value={value}>{children}</FxCtx.Provider>;
}

/** An on/off switch. With "Toggle squash" the knob stretches as it slides (pure CSS, see styles.css). */
export function Switch({ checked, onChange, disabled, children, title }: { checked: boolean; onChange: (on: boolean) => void; disabled?: boolean; children?: React.ReactNode; title?: string }) {
  return (
    <label className={"sw" + (disabled ? " off" : "")} title={title}>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="swt" aria-hidden="true"><span className="swk" /></span>
      {children !== undefined && <span className="swl">{children}</span>}
    </label>
  );
}

/** For delete and cancel buttons: press and hold until it fills, and it acts. Keyboard: hold Space or Enter.
 *  With the effect off (or for a screen reader's click), it asks you to tap twice instead. */
export function HoldButton({ onConfirm, children, className = "btn sec sm", ms = 800, disabled, title }: { onConfirm: () => void; children: React.ReactNode; className?: string; ms?: number; disabled?: boolean; title?: string }) {
  const { on } = useFx();
  const [p, setP] = useState(0);
  const [armed, setArmed] = useState(false);
  const raf = useRef(0), start = useRef(0), fired = useRef(false);
  const confirm = useRef(onConfirm); confirm.current = onConfirm;
  const stop = () => { cancelAnimationFrame(raf.current); raf.current = 0; setP(0); };
  const step = (t: number) => {
    const pr = holdProgress(t - start.current, ms);
    setP(pr);
    if (pr >= 1) { raf.current = 0; if (!fired.current) { fired.current = true; confirm.current(); } setP(0); } else raf.current = requestAnimationFrame(step);
  };
  const begin = () => { if (disabled || raf.current) return; fired.current = false; start.current = performance.now(); raf.current = requestAnimationFrame(step); };
  const end = () => { if (raf.current) stop(); };
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  useEffect(() => { if (!armed) return; const t = setTimeout(() => setArmed(false), 3000); return () => clearTimeout(t); }, [armed]);
  const tapTwice = () => { if (armed) { setArmed(false); confirm.current(); } else setArmed(true); };

  if (!on.hold_confirm) {
    return <button type="button" className={className + (armed ? " armed" : "")} disabled={disabled} title={title} onClick={tapTwice}>{armed ? "Tap again to confirm" : children}</button>;
  }
  const key = (e: React.KeyboardEvent) => e.key === " " || e.key === "Enter";
  return (
    <button type="button" className={className + " hold" + (p > 0 ? " holding" : "")} style={{ ["--p" as string]: p }} disabled={disabled} title={title ?? "Press and hold to confirm"}
      onPointerDown={(e) => { if (e.button === 0) begin(); }} onPointerUp={end} onPointerLeave={end} onPointerCancel={end} onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => { if (key(e)) { e.preventDefault(); if (!e.repeat) begin(); } }} onKeyUp={(e) => { if (key(e)) { e.preventDefault(); end(); } }} onBlur={end}
      onClick={(e) => { if (e.detail === 0) tapTwice(); }}>
      <span className="holdl">{armed ? "Tap again to confirm" : children}</span>
      <span className="sr">Press and hold to confirm.</span>
    </button>
  );
}

/** A button that shows a moving progress bar while it works. Pass busy; the label is yours ("Saving…"). */
export function ActionButton({ busy, className = "btn", children, ...rest }: { busy?: boolean; className?: string } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "className">) {
  const { on } = useFx();
  const prog = !!busy && on.button_progress;
  return (
    <button type="button" {...rest} className={className + (prog ? " prog" : "")} disabled={busy || rest.disabled} aria-busy={busy || undefined}>
      {children}{prog && <span className="progbar" aria-hidden="true" />}
    </button>
  );
}

/** What a page shows while it loads: grey shapes that the real page replaces (and rises in over), or the word Loading. */
export function Loading({ label = "Loading…", rows = 4 }: { label?: string; rows?: number }) {
  const { on } = useFx();
  if (!on.skeleton) return <p className="mute">{label}</p>;
  return (
    <div className="skel" role="status" aria-label={label}>
      <div className="skl skt" />
      <div className="skl skp" />
      <div className="skstats"><div className="skl sks" /><div className="skl sks" /><div className="skl sks" /></div>
      <div className="skl skc" />
      {Array.from({ length: Math.max(0, rows - 3) }).map((_, i) => <div key={i} className="skl skr" />)}
    </div>
  );
}

/** A highlight that glides to the active item. Put the ref on the row of tabs or menu items; selector finds the active one. */
export function useGlide<T extends HTMLElement>(selector: string) {
  const ref = useRef<T>(null);
  const { on } = useFx();
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!on.pill_glide) { el.classList.remove("glide", "glide-ready"); return; }
    el.classList.add("glide");
    const place = () => {
      const a = el.querySelector<HTMLElement>(selector);
      if (!a) { el.style.setProperty("--gw", "0px"); return; }
      el.style.setProperty("--gx", a.offsetLeft + "px"); el.style.setProperty("--gy", a.offsetTop + "px");
      el.style.setProperty("--gw", a.offsetWidth + "px"); el.style.setProperty("--gh", a.offsetHeight + "px");
    };
    place();
    const raf = requestAnimationFrame(() => el.classList.add("glide-ready"));
    window.addEventListener("resize", place);
    (document as any).fonts?.ready?.then(place);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("resize", place); };
  });
  return ref;
}
