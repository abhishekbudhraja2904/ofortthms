// The public demo's extras: a welcome card, a step-by-step tour that points at the real buttons, a "things to try"
// list and a Reset button. It only looks at the page and clicks menu items; the app itself is unchanged.
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { MAKER } from "../branding.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const txt = (e: Element) => (e.textContent ?? "").replace(/\s+/g, " ").trim();
const buttons = (root: ParentNode = document) => [...root.querySelectorAll<HTMLButtonElement>("button")];

/** Opens a menu entry (unless it is already open) and then, if asked, one of the tabs under the search bar. */
async function navTo(label: string, tab?: string) {
  const b = buttons(document.querySelector("nav.nav") ?? document).find((x) => txt(x).startsWith(label));
  if (b && !b.classList.contains("on")) { b.click(); await sleep(450); }
  if (tab) {
    const t = buttons(document).find((x) => x.closest(".pagetabs") && txt(x) === tab);
    if (t && t.getAttribute("aria-selected") !== "true" && !t.classList.contains("on")) { t.click(); await sleep(450); }
  }
}
const btn = (text: string, exact = false) => buttons(document).find((b) => (exact ? txt(b) === text : txt(b).startsWith(text))) ?? null;
/** The first real block of the page: not the search bar, the tabs or a banner. */
const content = () => [...document.querySelectorAll<HTMLElement>(".main > *")].find((e) => !e.matches(".srch, .pagetabs, .banner, [role=alert]") && e.getBoundingClientRect().height > 40) ?? null;

/** A box that is not one element: lets the highlight cover several blocks of the page together. */
interface Box { box: () => { left: number; top: number; width: number; height: number; right: number; bottom: number } }
type Target = Element | Box;
const isBox = (t: Target): t is Box => "box" in t;
const rectOf = (t: Target) => (isBox(t) ? t.box() : t.getBoundingClientRect());
const pageTop = (): Box | null => {
  const kids = [...document.querySelectorAll<HTMLElement>(".main > *")].filter((e) => !e.matches(".srch, .pagetabs, .banner, [role=alert]") && e.getBoundingClientRect().height > 40).slice(0, 2);
  if (!kids.length) return null;
  return { box: () => {
    const rs = kids.map((k) => k.getBoundingClientRect());
    const left = Math.min(...rs.map((r) => r.left)), right = Math.max(...rs.map((r) => r.right)), top = Math.min(...rs.map((r) => r.top));
    const bottom = Math.min(Math.max(...rs.map((r) => r.bottom)), window.innerHeight - 90);
    return { left, right, top, bottom, width: right - left, height: Math.max(bottom - top, 60) };
  } };
};

interface Step { nav?: string; tab?: string; find?: () => Target | null; title: string; body: string; click?: boolean; prep?: () => void; end?: boolean }

const STEPS: Step[] = [
  { nav: "Today", find: pageTop, title: "Today: the hotel on one page", body: "Who is arriving and leaving, how many rooms are in use, the money collected, and what needs attention. This is where an owner or manager starts the morning." },
  { nav: "Front desk", tab: "Rooms", find: () => document.querySelector(".rack"), title: "Every room at a glance", body: "Each tile is a room: ready, staying, arriving or being cleaned. Click a room to see what can be done with it." },
  { nav: "Front desk", tab: "Tape chart", find: () => document.querySelector(".tp-grid"), title: "Every room, every day", body: "Bookings laid out across the days, with the number of free rooms counted under each date." },
  { nav: "Keys and cards", find: pageTop, title: "Check-in and room keys", body: "Check guests in and make their room keys here. The OFORT key encoder plugs into this screen. In this demo a pretend encoder is used, so you can try it." },
  { nav: "Guests", tab: "Form C", find: pageTop, title: "Foreign guests and Form C", body: "The details of foreign guests are gathered here for Form C." },
  { nav: "Housekeeping", tab: "Cleaning", find: pageTop, title: "Cleaning jobs", body: "When a guest checks out, the room goes on the cleaning list. Housekeeping ticks it off when it is ready." },
  { nav: "Restaurant", tab: "Orders", find: () => document.querySelector(".rt-tables"), title: "Restaurant: start from the table map", body: "A free table is a dashed tile. A busy table shows the amount and how long the order has been open." },
  { nav: "Restaurant", tab: "Orders", find: () => buttons(document).find((b) => /^T\d+, free/.test(b.getAttribute("aria-label") ?? "")) ?? null, click: true, title: "Try it: tap a free table", body: "This opens an order for that table." },
  { nav: "Restaurant", tab: "Orders", find: () => document.querySelector(".rdish:not([disabled])"), title: "Add a few dishes", body: "Click a dish for each one the guest orders, then press Next." },
  { nav: "Restaurant", tab: "Orders", find: () => btn("Send to kitchen"), click: true, title: "Send it to the kitchen", body: "One tap puts the dishes on the bill and makes a numbered kitchen ticket. Stock is used up for dishes that have stock linked." },
  { find: () => document.querySelector(".ov .modal, .ov > div"), title: "The kitchen ticket", body: "Print it or copy it for the kitchen. Each ticket has its own number for the day. Press Next when you have looked." },
  { nav: "Restaurant", tab: "Orders", prep: () => { btn("Done", true)?.click(); }, find: () => btn("Discount", true), title: "Discounts, under control", body: "Pick a ready-made offer such as WELCOME10. Any other discount needs the owner or a manager and a written reason, and every discount is recorded." },
  { nav: "Restaurant", tab: "Stock", find: pageTop, title: "Restaurant stock", body: "Link a dish to what one serving uses and the stock goes down as dishes are sent to the kitchen. Low items are flagged." },
  { nav: "Restaurant", tab: "Sales", find: pageTop, title: "Restaurant sales", body: "Sales, how guests paid, best sellers and every discount given, for today, yesterday, a week or a month." },
  { nav: "Billing", tab: "Bills", find: pageTop, title: "Bills and GST invoices", body: "Every guest's bill in one place, with GST invoices you can print." },
  { nav: "Day close and cash", tab: "Day close", find: pageTop, title: "Close the day", body: "At night, check the day's money. Cash handover and approvals are in the tabs beside it." },
  { nav: "Guests", tab: "Guests", find: pageTop, title: "Guest profiles", body: "Open a guest's Profile to see their food and room preferences, special days, feedback from last time and stay history. The returning guests are marked, and the HMS suggests what to prepare." },
  { nav: "Keys and cards", tab: "Lock report", find: pageTop, title: "Lock report", body: "Door opening history, battery levels, cards and phone keys given, and any alerts, for every smart lock. You can download it." },
  { nav: "Revenue", tab: "Rate suggestions", find: pageTop, title: "Revenue: rate suggestions", body: "For each night and room type the HMS suggests a rate, says why, and the owner accepts it with one tap. It uses how full you are, the day of the week, events and nearby hotels." },
  { nav: "Revenue", tab: "Revenue report", find: pageTop, title: "Revenue report", body: "Revenue by booking channel, commission, performance against the period before, and plain suggestions on what to do." },
  { nav: "Billing", tab: "Tally export", find: pageTop, title: "Export to Tally", body: "Download your sales and payments as one file your accountant imports into Tally. Pick a date range and set the ledger names once." },
  { nav: "People", tab: "Employees", find: pageTop, title: "People", body: "Everyone who works at the hotel, with their job, their papers on file and a warning before a paper runs out. Link a person's HMS login so they can clock in themselves." },
  { nav: "People", tab: "Roster", find: pageTop, title: "Roster", body: "Plan the week: pick a shift or a week-off in each box and it saves. It warns you if someone is rostered on a day they have approved leave, and copies last week with one press." },
  { nav: "People", tab: "Attendance", find: pageTop, title: "Attendance", body: "Staff clock in and out from their own phone. You see the month at a glance, who was late, who was absent and the overtime, and you can fix any day. Download it as a sheet for salary." },
  { nav: "People", tab: "Leave", find: pageTop, title: "Leave", body: "Requests wait for you to approve or decline, with each person's balance of casual, sick and earned leave. Week-offs are not counted as leave days." },
  { nav: "People", tab: "Payroll", find: pageTop, title: "Payroll", body: "Pick a month and the HMS works out everyone's pay from attendance and leave: lost-pay days, overtime, provident fund, ESI and advance recoveries. Add a bonus, finalise, then download the bank file. Only the owner sees this." },
  { nav: "People", tab: "Pay details", find: pageTop, title: "Pay details", body: "Each person's salary, bank account and which deductions apply, plus the payroll rates. The rates are settings because the law changes." },
  { nav: "People", tab: "Performance", find: pageTop, title: "Performance", body: "Rate each person one to five on punctuality, quality, attitude and teamwork once a month, and see the last six months." },
  { nav: "People", tab: "Hiring", find: pageTop, title: "Hiring", body: "Job openings with the people who applied. Move each one from applied to interview, offer and joined." },
  { nav: "People", tab: "Letters", find: pageTop, title: "Letters", body: "Offer, appointment, experience and relieving letters, ready to print or save as PDF." },
  { nav: "My work", find: pageTop, title: "My work", body: "What each staff member sees: their shift today, a Clock in button, their week, their leave balance and a form to ask for leave." },
  { nav: "Reports", find: pageTop, title: "Reports for the owner", body: "How the hotel is doing, in numbers you can print or save." },
  { find: () => null, end: true, title: "That is the tour", body: "Everything you saw works on real hotel data too. You are now free to click around. Nothing here is saved, and Reset puts it all back." },
];

const TRY: { text: string; go: [string, string?] }[] = [
  { text: "Check a guest in: open Front desk, Rooms and click a room marked arriving", go: ["Front desk", "Rooms"] },
  { text: "Look at the tape chart and see the free rooms for each day", go: ["Front desk", "Tape chart"] },
  { text: "Start a restaurant order on a table and send it to the kitchen", go: ["Restaurant", "Orders"] },
  { text: "Give the bill a discount with an offer, then remove it", go: ["Restaurant", "Orders"] },
  { text: "Split a bill, or merge two tables onto one bill", go: ["Restaurant", "Orders"] },
  { text: "Watch the stock go down after a kitchen ticket", go: ["Restaurant", "Stock"] },
  { text: "See the restaurant sales report", go: ["Restaurant", "Sales"] },
  { text: "Look at a guest's bill and the GST invoice", go: ["Billing", "Bills"] },
  { text: "Open a returning guest's profile and read what they liked last time", go: ["Guests", "Guests"] },
  { text: "See the lock report: door history, batteries and alerts", go: ["Keys and cards", "Lock report"] },
  { text: "Look at the rate suggestions and accept one", go: ["Revenue", "Rate suggestions"] },
  { text: "Read the revenue report with its suggestions", go: ["Revenue", "Revenue report"] },
  { text: "Open the Tally export", go: ["Billing", "Tally export"] },
  { text: "Clock yourself in under My work, then ask for a day of leave", go: ["My work"] },
  { text: "Run payroll for last month, add a bonus and download the bank file", go: ["People", "Payroll"] },
  { text: "Move a job candidate from interview to offer", go: ["People", "Hiring"] },
  { text: "Approve a leave request and see the balance change", go: ["People", "Leave"] },
  { text: "Change someone's shift on the roster", go: ["People", "Roster"] },
  { text: "Fix a day on the attendance sheet and download it", go: ["People", "Attendance"] },
  { text: "Switch the small animations on or off and see the demo change", go: ["Look and feel"] },
  { text: "Switch to the dark theme (bottom of the menu)", go: ["Today"] },
];

const CSS = `
.dm-dock{position:fixed;right:20px;top:24px;height:44px;box-sizing:border-box;z-index:40;display:flex;gap:6px;align-items:center;background:var(--navy);color:#fff;border-radius:14px;padding:6px 6px 6px 12px;box-shadow:0 8px 28px rgba(8,20,48,.35)}
.dm-dock span{font-size:12px;opacity:.8;margin-right:4px}
.dm-dock button{border:0;border-radius:9px;padding:7px 11px;font-weight:600;font-size:13px;background:rgba(255,255,255,.14);color:#fff}
.dm-dock button:hover{background:rgba(255,255,255,.26)}
.dm-dock button.hi{background:#86BE5E;color:#10200A}
.dm-ov{position:fixed;inset:0;z-index:90;background:rgba(8,20,48,.62);display:grid;place-items:center;padding:16px}
.dm-card{background:#fff;color:#0A1F44;border-radius:18px;max-width:460px;width:100%;padding:26px;box-shadow:0 20px 60px rgba(0,0,0,.4)}
.dm-card h2{font-family:'Space Grotesk',Inter,sans-serif;font-size:24px;margin:0 0 8px}
.dm-card p{margin:0 0 10px;line-height:1.5;color:#34476b}
.dm-card .dm-row{display:flex;flex-direction:column;gap:8px;margin-top:16px}
.dm-card .dm-b{border-radius:11px;padding:12px 16px;font-weight:600;font-size:15px;border:2px solid #1D5FD1;background:#1D5FD1;color:#fff}
.dm-card .dm-b.dm-s{background:#fff;color:#1D5FD1}
.dm-spot{position:fixed;z-index:85;pointer-events:none;border-radius:14px;box-shadow:0 0 0 4px #86BE5E,0 0 0 7px rgba(255,255,255,.9),0 0 28px 10px rgba(134,190,94,.75),0 0 0 9999px rgba(8,20,48,.66);transition:all .25s ease;animation:dm-pulse 1.6s ease-in-out infinite}@keyframes dm-pulse{50%{box-shadow:0 0 0 4px #86BE5E,0 0 0 7px rgba(255,255,255,.9),0 0 40px 18px rgba(134,190,94,.35),0 0 0 9999px rgba(8,20,48,.66)}}
.dm-dim{position:fixed;inset:0;z-index:85;pointer-events:none;background:rgba(8,20,48,.6)}
.dm-tip{position:fixed;z-index:95;width:min(350px,calc(100vw - 24px));background:#fff;color:#0A1F44;border-radius:14px;padding:16px 16px 12px;border:2px solid #86BE5E;box-shadow:0 0 0 4px rgba(134,190,94,.28),0 0 26px 8px rgba(134,190,94,.55),0 14px 44px rgba(0,0,0,.4);animation:dm-tipglow 2s ease-in-out infinite}@keyframes dm-tipglow{50%{box-shadow:0 0 0 7px rgba(134,190,94,.16),0 0 42px 14px rgba(134,190,94,.3),0 14px 44px rgba(0,0,0,.4)}}
.dm-tip .dm-n{font-size:12px;color:#5B6B86;font-weight:600;letter-spacing:.04em}
.dm-tip h3{font-family:'Space Grotesk',Inter,sans-serif;font-size:18px;margin:4px 0 6px}
.dm-tip p{margin:0;line-height:1.5;color:#34476b;font-size:14px}
.dm-tip .dm-hint{margin-top:8px;font-weight:600;color:#0A7D52;font-size:13px}
.dm-tip .dm-btns{display:flex;gap:8px;align-items:center;margin-top:12px}
.dm-tip .dm-btns button{border-radius:9px;padding:8px 14px;font-weight:600;font-size:14px;border:2px solid #1D5FD1;background:#1D5FD1;color:#fff}
.dm-tip .dm-btns button.dm-s{background:#fff;color:#1D5FD1}
.dm-tip .dm-btns .dm-x{margin-left:auto;border:0;background:none;color:#5B6B86;font-weight:500;font-size:13px;text-decoration:underline;padding:4px}
.dm-tip .dm-cta{margin-top:10px;padding:10px 12px;background:#F1F5FC;border-radius:10px;font-size:14px;line-height:1.6}
.dm-tip .dm-cta a{color:#1D5FD1;font-weight:600}
.dm-try{position:fixed;right:20px;top:76px;z-index:41;width:min(350px,calc(100vw - 28px));max-height:70vh;overflow:auto;background:#fff;color:#0A1F44;border-radius:14px;padding:14px 14px 8px;box-shadow:0 14px 44px rgba(0,0,0,.38)}
.dm-try h3{font-family:'Space Grotesk',Inter,sans-serif;font-size:17px;margin:0 0 2px}
.dm-try .dm-sub{font-size:13px;color:#5B6B86;margin:0 0 8px}
.dm-try li{display:flex;gap:8px;align-items:center;justify-content:space-between;padding:8px 0;border-top:1px solid var(--line, #B0C1DD);font-size:14px;line-height:1.35}
.dm-try ul{list-style:none;margin:0;padding:0}
.dm-try li button{flex:none;border-radius:8px;border:2px solid #1D5FD1;background:#fff;color:#1D5FD1;font-weight:600;font-size:13px;padding:5px 10px}
[data-theme=dark] .dm-card,[data-theme=dark] .dm-tip,[data-theme=dark] .dm-try{background:#1C2D52;color:#F2F5FB}
[data-theme=dark] .dm-tip{border-color:#9BE06A;box-shadow:0 0 0 4px rgba(155,224,106,.3),0 0 30px 10px rgba(155,224,106,.6),0 14px 44px rgba(0,0,0,.5)}
[data-theme=dark] .dm-card p,[data-theme=dark] .dm-tip p{color:#C8D3EA}
[data-theme=dark] .dm-tip .dm-n,[data-theme=dark] .dm-try .dm-sub,[data-theme=dark] .dm-tip .dm-btns .dm-x{color:#A5B1CC}
[data-theme=dark] .dm-tip .dm-cta{background:#14244A}
[data-theme=dark] .dm-try li{border-color:#2A3D66}
[data-theme=dark] .dm-card .dm-b.dm-s,[data-theme=dark] .dm-tip .dm-btns button.dm-s,[data-theme=dark] .dm-try li button{background:#1C2D52;color:#9CC7FF;border-color:#9CC7FF}
[data-theme=dark] .dm-tip .dm-hint{color:#6FD3A0}
[data-theme=dark] .dm-tip .dm-cta a{color:#9CC7FF}
@media (max-width:1100px){.dm-dock span{display:none}}
@media (max-width:700px){.dm-dock{top:auto;bottom:14px;height:auto;left:10px;right:10px;justify-content:space-between}.dm-try{top:auto;right:10px;bottom:66px}}
`;

function Tour({ step, setStep, onClose, onRestart }: { step: number; setStep: (f: (n: number) => number) => void; onClose: () => void; onRestart: () => void }) {
  const s = STEPS[step];
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [pos, setPos] = useState({ left: 12, top: 12 });
  const tipRef = useRef<HTMLDivElement>(null);
  const target = useRef<Target | null>(null);

  const measure = () => {
    if (target.current && !isBox(target.current) && !document.contains(target.current)) target.current = s.find?.() ?? null;
    setRect(target.current ? (rectOf(target.current) as DOMRect) : null);
  };

  useEffect(() => {
    let dead = false; let off: (() => void) | undefined;
    target.current = null; setRect(null);
    (async () => {
      s.prep?.(); await sleep(80);
      if (s.nav) await navTo(s.nav, s.tab);
      for (let i = 0; i < 20 && !dead; i++) { const t = s.find?.() ?? null; if (t) { target.current = t; break; } if (!s.find) break; await sleep(150); }
      if (dead) return;
      const t = target.current;
      if (t) { if (isBox(t)) window.scrollTo(0, 0); else (t as HTMLElement).scrollIntoView({ block: t.getBoundingClientRect().height > window.innerHeight * 0.6 ? "start" : "center" }); await sleep(120); }
      measure();
      if (t && !isBox(t) && s.click) { const h = () => setTimeout(() => { if (!dead) setStep((n) => n + 1); }, 500); t.addEventListener("click", h, { once: true }); off = () => t.removeEventListener("click", h); }
    })();
    return () => { dead = true; off?.(); };
  }, [step]);

  useEffect(() => {
    const i = setInterval(measure, 250);
    window.addEventListener("resize", measure); window.addEventListener("scroll", measure, true);
    return () => { clearInterval(i); window.removeEventListener("resize", measure); window.removeEventListener("scroll", measure, true); };
  }, [step]);

  useLayoutEffect(() => {
    const tip = tipRef.current; if (!tip) return;
    const vw = window.innerWidth, vh = window.innerHeight, w = tip.offsetWidth, h = tip.offsetHeight, m = 12;
    const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
    if (vw < 700) { const mid = rect ? rect.top + rect.height / 2 : vh; setPos({ left: (vw - w) / 2, top: mid > vh / 2 ? m : vh - h - 66 }); return; }
    if (!rect) { setPos({ left: (vw - w) / 2, top: (vh - h) / 2 }); return; }
    if (rect.bottom + 14 + h <= vh - m) setPos({ left: clamp(rect.left, m, vw - w - m), top: rect.bottom + 14 });
    else if (rect.top - 14 - h >= m) setPos({ left: clamp(rect.left, m, vw - w - m), top: rect.top - 14 - h });
    else if (rect.right + 14 + w <= vw - m) setPos({ left: rect.right + 14, top: clamp(rect.top, m, vh - h - m) });
    else if (rect.left - 14 - w >= m) setPos({ left: rect.left - 14 - w, top: clamp(rect.top, m, vh - h - m) });
    else setPos({ left: vw - w - m, top: vh - h - 70 });
  }, [rect, step]);

  const last = step === STEPS.length - 1;
  return (
    <>
      {rect && rect.width > 0 ? <div className="dm-spot" style={{ left: rect.left - 6, top: rect.top - 6, width: rect.width + 12, height: rect.height + 12 }} /> : <div className="dm-dim" />}
      <div className="dm-tip" ref={tipRef} style={{ left: pos.left, top: pos.top }} role="dialog" aria-label="Guided tour">
        <div className="dm-n">STEP {step + 1} OF {STEPS.length}</div>
        <h3>{s.title}</h3>
        <p>{s.body}</p>
        {s.click && rect && <div className="dm-hint">Click the highlighted button to continue</div>}
        {s.end && <div className="dm-cta">Want this for your hotel? Talk to {MAKER.name}.<br />{MAKER.phone && <><a href={"tel:" + MAKER.phone.replace(/\s/g, "")}>{MAKER.phone}</a><br /></>}<a href={MAKER.site} target="_blank" rel="noreferrer">{MAKER.site.replace("https://", "")}</a></div>}
        <div className="dm-btns">
          {step > 0 && <button className="dm-s" onClick={() => setStep((n) => n - 1)}>Back</button>}
          {last ? <button onClick={onClose}>Explore on my own</button> : <button onClick={() => setStep((n) => n + 1)}>Next</button>}
          {last ? <button className="dm-s" onClick={onRestart}>Tour again</button> : <button className="dm-x" onClick={onClose}>End tour</button>}
        </div>
      </div>
    </>
  );
}

export function DemoKit() {
  const [mode, setMode] = useState<"welcome" | "tour" | "idle">("welcome");
  const [step, setStep] = useState(0);
  const [tryOpen, setTryOpen] = useState(false);
  const busyMode = new URLSearchParams(location.search).has("busy");
  const start = () => { setStep(0); setTryOpen(false); setMode("tour"); };
  return (
    <>
      <style>{CSS}</style>
      {mode === "welcome" && (
        <div className="dm-ov">
          <div className="dm-card" role="dialog" aria-label="Welcome">
            <h2>Try OFORT HMS</h2>
            <p>This is the real hotel software, running a sample hotel with sample guests and bookings. Click anything you like. Nothing is saved, and Reset puts everything back.</p>
            <div className="dm-row">
              <button className="dm-b" onClick={start}>Take the guided tour (about 3 minutes)</button>
              <button className="dm-b dm-s" onClick={() => setMode("idle")}>Explore on my own</button>
              {busyMode
                ? <button className="dm-b dm-s" onClick={() => { location.search = ""; }}>Back to the small hotel</button>
                : <button className="dm-b dm-s" onClick={() => { location.search = "?busy=1"; }}>See a busy hotel (70 rooms, 800 bookings)</button>}
            </div>
          </div>
        </div>
      )}
      {mode === "tour" && <Tour step={step} setStep={setStep} onClose={() => setMode("idle")} onRestart={start} />}
      {tryOpen && mode !== "tour" && (
        <div className="dm-try">
          <h3>Things to try</h3>
          <p className="dm-sub">Press Go. The list closes and takes you to the right page; reopen it any time.</p>
          <ul>{TRY.map((t) => <li key={t.text}><span>{t.text}</span><button onClick={() => { setTryOpen(false); void navTo(t.go[0], t.go[1]); }}>Go</button></li>)}</ul>
        </div>
      )}
      {mode !== "welcome" && (
        <div className="dm-dock">
          <span>Demo · nothing is saved</span>
          <button className={mode === "tour" ? "" : "hi"} onClick={start}>Guided tour</button>
          <button onClick={() => setTryOpen((o) => !o)}>Things to try</button>
          <button onClick={() => location.reload()}>Reset</button>
        </div>
      )}
    </>
  );
}
