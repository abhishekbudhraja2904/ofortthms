import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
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
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="ov" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="md" role="dialog" aria-label={title}>
        <h3>{title}</h3>
        {children}
      </div>
    </div>
  );
}

/** True while this PC has no internet. Screens use it to word things honestly (e.g. "provisional bill"). */
export const OfflineCtx = createContext(false);
export const useIsOffline = () => useContext(OfflineCtx);
/** The signed-in hotel, so invoices can print its name, address and GSTIN. */
export const HotelCtx = createContext<{ name: string; city?: string | null; address?: string | null; phone?: string | null; gstin?: string | null } | null>(null);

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
