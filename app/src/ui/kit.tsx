import type { Pricing } from "../domain/pricing.ts";
import { createPortal } from "react-dom";
import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { lastPointer, useFx } from "./fx.tsx";
import type { BoardStatus } from "../domain/types.ts";

export const STATUS: Record<BoardStatus, { label: string; chip: string; cls: string }> = {
  ready: { label: "Ready", chip: "st-ready", cls: "s-ready" },
  in_house: { label: "In house", chip: "st-inhouse", cls: "s-inhouse" },
  arriving: { label: "Arriving today", chip: "st-arriving", cls: "s-arriving" },
  cleaning: { label: "Cleaning", chip: "st-cleaning", cls: "s-cleaning" },
  out_of_order: { label: "Out of order", chip: "st-ooo", cls: "s-ooo" },
};

export function Chip({ status }: { status: BoardStatus }) {
  const s = STATUS[status];
  return <span className={"chip " + s.chip}>{s.label}</span>;
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const mdRef = useRef<HTMLDivElement>(null);
  const { on: fx } = useFx();
  // With "Origin-aware pop-ups" the window opens out of the spot that was pressed.
  useLayoutEffect(() => {
    const el = mdRef.current, o = lastPointer();
    if (!fx.origin_menu || !el || !o) return;
    const r = el.getBoundingClientRect();
    el.style.transformOrigin = `${Math.max(0, Math.min(r.width, o.x - r.left))}px ${Math.max(0, Math.min(r.height, o.y - r.top))}px`;
    el.classList.add("origin");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  const box = (
    <div className="ov" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="md" role="dialog" aria-label={title} ref={mdRef}>
        <h3>{title}</h3>
        {children}
      </div>
    </div>
  );
  // Drawn on the page itself, so no card or header it is opened from can paint over it.
  return typeof document === "undefined" ? box : createPortal(box, document.body);
}

/** True while this PC has no internet. Screens use it to word things honestly (e.g. "provisional bill"). */
export const OfflineCtx = createContext(false);
export const useIsOffline = () => useContext(OfflineCtx);
/** The signed-in hotel, so invoices can print its name, address and GSTIN. */
export const HotelCtx = createContext<{ name: string; city?: string | null; address?: string | null; phone?: string | null; gstin?: string | null; pricing?: Pricing; checkout_time?: string; overdue_grace_min?: number } | null>(null);

const ToastCtx = createContext<(msg: string) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [msg, setMsg] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const show = useCallback((m: string) => {
    setMsg(m);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMsg(null), 3200);
  }, []);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {msg && <div className="toast" role="status">{msg}</div>}
    </ToastCtx.Provider>
  );
}

/** Run an async action, show its error as a message instead of crashing. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = useCallback(async <T,>(f: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true); setError("");
    try { return await f(); }
    catch (e) { setError((e as Error).message || "Something went wrong."); return undefined; }
    finally { setBusy(false); }
  }, []);
  return { busy, error, setError, run };
}

export const fmtDay = (d: string) =>
  new Date(d + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

/** A password box with a Show / Hide button, so the person can check what they typed. */
export function PasswordInput({ id, value, onChange, autoComplete, placeholder }: { id: string; value: string; onChange: (v: string) => void; autoComplete?: string; placeholder?: string }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="pw">
      <input id={id} type={shown ? "text" : "password"} value={value} onChange={(e) => onChange(e.target.value)} autoComplete={autoComplete ?? "off"} placeholder={placeholder} />
      <button type="button" className="pwbtn" onClick={() => setShown(!shown)} aria-pressed={shown} aria-label={shown ? "Hide password" : "Show password"}>{shown ? "Hide" : "Show"}</button>
    </div>
  );
}

/** Plan name and extra features of this hotel (restaurant, banquet). Null until known. */
export const FeaturesCtx = createContext<import("../domain/types.ts").HotelFeatures | null>(null);


/** A screen with nothing to list yet: says what it is for and gives the next step, instead of a bare "none". */
export function Empty({ title, hint, action }: { title: string; hint?: string; action?: { label: string; onClick: () => void } }) {
  return (
    <div className="empty" role="status">
      <b>{title}</b>
      {hint && <p className="mute sm">{hint}</p>}
      {action && <button className="btn sm" onClick={action.onClick}>{action.label}</button>}
    </div>
  );
}
