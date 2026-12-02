// Small picture-style building blocks: count-up numbers, a ring gauge, a donut, bars and columns.
// Pure SVG and CSS, no chart library. Motion is skipped for people who ask their system for less of it.
import React, { useEffect, useRef, useState } from "react";

const calm = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A number that counts up to its value when it appears or changes. */
export function CountUp({ value, format }: { value: number; format?: (n: number) => string }) {
  const [shown, setShown] = useState(calm() ? value : 0);
  const from = useRef(0);
  useEffect(() => {
    if (calm()) { setShown(value); return; }
    const start = performance.now(), a = from.current, ms = 700;
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / ms), e = 1 - Math.pow(1 - p, 3);
      const v = a + (value - a) * e;
      setShown(v); from.current = v;
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  const n = Math.round(shown);
  return <>{format ? format(n) : n}</>;
}

/** Flips to true one frame after mount so CSS transitions have something to animate from. */
function useGrown() {
  const [on, setOn] = useState(calm());
  useEffect(() => { const id = requestAnimationFrame(() => setOn(true)); return () => cancelAnimationFrame(id); }, []);
  return on;
}

export function Ring({ pct, label, sub, size = 150 }: { pct: number; label: string; sub?: string; size?: number }) {
  const on = useGrown(), r = 52, c = 2 * Math.PI * r, p = Math.max(0, Math.min(100, pct));
  return (
    <div className="ring" style={{ width: size, height: size }} role="img" aria-label={`${label} ${p}%`}>
      <svg viewBox="0 0 130 130">
        <circle cx="65" cy="65" r={r} className="ring-bg" />
        <circle cx="65" cy="65" r={r} className="ring-fg" strokeDasharray={c} strokeDashoffset={on ? c * (1 - p / 100) : c} transform="rotate(-90 65 65)" />
      </svg>
      <div className="ring-mid"><b><CountUp value={p} format={(n) => n + "%"} /></b><span>{label}</span>{sub && <small>{sub}</small>}</div>
    </div>
  );
}

export type Part = { label: string; value: number; color: string; shown?: string };

export function Donut({ parts, centre, size = 150 }: { parts: Part[]; centre?: string; size?: number }) {
  const on = useGrown(), r = 52, c = 2 * Math.PI * r, total = parts.reduce((s, x) => s + x.value, 0);
  let acc = 0;
  return (
    <div className="donut">
      <div className="ring" style={{ width: size, height: size }}>
        <svg viewBox="0 0 130 130">
          <circle cx="65" cy="65" r={r} className="ring-bg" />
          {total > 0 && parts.filter((x) => x.value > 0).map((x) => {
            const len = (x.value / total) * c, off = acc; acc += len;
            return <circle key={x.label} cx="65" cy="65" r={r} fill="none" stroke={x.color} strokeWidth="14" strokeDasharray={`${on ? Math.max(len - 2, 0) : 0} ${c}`} strokeDashoffset={-off} transform="rotate(-90 65 65)" style={{ transition: "stroke-dasharray .9s cubic-bezier(.2,.8,.2,1)" }} />;
          })}
        </svg>
        {centre && <div className="ring-mid"><b>{centre}</b></div>}
      </div>
      <ul className="legend">
        {parts.map((x) => <li key={x.label}><i style={{ background: x.color }} />{x.label}<b>{x.shown ?? x.value}</b></li>)}
      </ul>
    </div>
  );
}

export function HBars({ rows }: { rows: { label: string; value: number; shown: string; color?: string }[] }) {
  const on = useGrown(), max = Math.max(1, ...rows.map((x) => x.value));
  return (
    <div className="hbars">
      {rows.map((x, i) => (
        <div key={x.label} className="hb">
          <div className="hb-top"><span>{x.label}</span><b>{x.shown}</b></div>
          <div className="hb-track"><i style={{ width: on ? (x.value / max) * 100 + "%" : 0, background: x.color, transitionDelay: i * 80 + "ms" }} /></div>
        </div>
      ))}
    </div>
  );
}

export function Columns({ items, format }: { items: { label: string; value: number }[]; format: (n: number) => string }) {
  const on = useGrown(), max = Math.max(1, ...items.map((x) => x.value));
  return (
    <div className="cols" role="img" aria-label="Bar chart">
      {items.map((x, i) => (
        <div key={x.label + i} className="col" title={`${x.label}: ${format(x.value)}`}>
          <span className="col-v">{x.value > 0 ? format(x.value) : ""}</span>
          <div className="col-bar"><i style={{ height: on ? Math.max(x.value > 0 ? 4 : 0, (x.value / max) * 100) + "%" : 0, transitionDelay: i * 40 + "ms" }} /></div>
          <span className="col-l">{x.label}</span>
        </div>
      ))}
    </div>
  );
}
