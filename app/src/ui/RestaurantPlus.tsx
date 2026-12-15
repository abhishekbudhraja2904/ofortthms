// Restaurant plus screens: table map, kitchen ticket, discount, split and merge, stock, sales report, tables and offers setup.
import React, { useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { DishStock, MenuItem, RestaurantBill, RestaurantBillDetail, RestaurantOffer, RestaurantReport, RestaurantTable, StockItem, StockReason } from "../domain/types.ts";
import { todayIn } from "../domain/availability.ts";
import { agoText, fmtQty, kotText, minutesSince, periodDates, stockState, type Period, type TableTile } from "../domain/restaurantplus.ts";
import { HotelCtx, Modal, useAction, useToast } from "./kit.tsx";
import { money } from "./Billing.tsx";
import { Sheet } from "./CheckIn.tsx";

// ─────────────────────────── table map ───────────────────────────
export function TableMap({ tiles, curId, busy, onFree, onBusy }: { tiles: TableTile[]; curId: string | null; busy: boolean; onFree: (t: TableTile) => void; onBusy: (b: RestaurantBill) => void }) {
  return (
    <div className="rt-tables" role="group" aria-label="Tables">
      {tiles.map((t) => {
        const b = t.bill;
        return (
          <button key={t.id} className={"rt-tbl " + (b ? "busy" : "free") + (b && curId === b.id ? " sel" : "")} disabled={busy && !b} aria-pressed={!!b && curId === b.id}
            onClick={() => (b ? onBusy(b) : onFree(t))} aria-label={b ? `${t.name}, order open, ${money(b.total)}` : `${t.name}, free. Start an order`}>
            <b>{t.name}</b>
            {b ? <><span className="amt">{money(b.total)}</span><span className="sub">{agoText(minutesSince(b.created_at))}</span></>
               : <><span className="amt free">Free</span><span className="sub">{t.seats ? `${t.seats} seats` : " "}</span></>}
          </button>
        );
      })}
    </div>
  );
}

// ─────────────────────────── kitchen ticket ───────────────────────────
export interface KotShow { no: number; label: string; lines: { name: string; qty: number }[]; note: string | null; at: Date }
export function KotView({ kot, onClose }: { kot: KotShow; onClose: () => void }) {
  const toast = useToast();
  const hotel = useContext(HotelCtx)?.name ?? "Kitchen";
  const text = kotText(hotel, kot.label, kot.no, kot.lines, kot.note, kot.at);
  return (
    <Modal title={`Kitchen ticket #${kot.no}`} onClose={onClose}>
      <div className="print-area kot">
        <div className="kot-h"><b>{kot.label}</b><span>#{kot.no} · {kot.at.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })}</span></div>
        {kot.lines.map((l, i) => <div key={i} className="kot-l"><span className="q">{l.qty}</span><span>{l.name}</span></div>)}
        {kot.note && <div className="kot-n">Note: {kot.note}</div>}
      </div>
      <div style={{ display: "flex", gap: 8, marginTop: 14, flexWrap: "wrap" }}>
        <button className="btn" onClick={() => window.print()}>Print ticket</button>
        <button className="btn sec" onClick={() => navigator.clipboard?.writeText(text).then(() => toast("Ticket copied"), () => toast("Could not copy."))}>Copy text</button>
        <button className="btn sec" onClick={onClose}>Done</button>
      </div>
    </Modal>
  );
}

// ─────────────────────────── discount ───────────────────────────
export function DiscountSheet({ api, bill, offers, canFree, onClose, onDone }: { api: DataApi; bill: RestaurantBillDetail; offers: RestaurantOffer[]; canFree: boolean; onClose: () => void; onDone: () => void }) {
  const { busy, error, run } = useAction();
  const [pick, setPick] = useState<string>("");
  const [kind, setKind] = useState<"percent" | "flat">("percent");
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const gross = bill.charges.filter((c) => !c.voided && c.category !== "discount").reduce((a, c) => a + c.amount, 0);
  const active = offers.filter((o) => o.active);
  const free = pick === "free";
  const go = () => run(async () => {
    if (!pick) throw new Error("Pick an offer" + (canFree ? " or “Other discount”." : "."));
    if (free) {
      const v = Number(value);
      if (!(v > 0)) throw new Error("Enter the discount.");
      if (kind === "percent" ? v >= 100 : v >= gross) throw new Error(kind === "percent" ? "A discount must be less than 100%." : `The discount must be less than the bill (${money(gross)}).`);
      if (reason.trim().length < 3) throw new Error("Write the reason, for example “Regular guest”.");
      await api.applyRestaurantDiscount(bill.id, { kind, value: v, reason: reason.trim() });
    } else await api.applyRestaurantDiscount(bill.id, { offer_id: pick });
    onDone();
  });
  const label = (o: RestaurantOffer) => `${o.code} · ${o.kind === "percent" ? o.value + "% off" : money(o.value) + " off"}`;
  return (
    <Sheet title={"Discount · " + bill.label} onClose={onClose} foot={<button className="btn" disabled={busy || !pick} onClick={go}>Apply discount</button>}>
      <p className="mute sm" style={{ marginTop: 0 }}>Taken off the bill before GST, so GST is charged on the lower amount. Every discount is recorded with who gave it.</p>
      <div className="shlbl">Offers</div>
      <div className="hkchips">
        {active.length === 0 && <span className="mute sm">No offers yet. The owner adds them in Setup, Offers.</span>}
        {active.map((o) => <button key={o.id} className={"hkchip" + (pick === o.id ? " on" : "")} aria-pressed={pick === o.id} onClick={() => setPick(o.id)}>{label(o)}</button>)}
        {canFree && <button className={"hkchip" + (free ? " on" : "")} aria-pressed={free} onClick={() => setPick("free")}>Other discount</button>}
      </div>
      {free && (
        <>
          <div className="hkchips"><button className={"hkchip" + (kind === "percent" ? " on" : "")} onClick={() => setKind("percent")}>Percent (%)</button><button className={"hkchip" + (kind === "flat" ? " on" : "")} onClick={() => setKind("flat")}>Rupees (₹)</button></div>
          <div className="field"><label className="f" htmlFor="dc-v">{kind === "percent" ? "Discount (%)" : "Discount (₹, before GST)"}</label><input id="dc-v" className="inp" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} autoFocus /></div>
          <div className="field"><label className="f" htmlFor="dc-r">Reason</label><input id="dc-r" className="inp" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Regular guest" /></div>
        </>
      )}
      {error && <div className="banner" role="alert">{error}</div>}
    </Sheet>
  );
}

// ─────────────────────────── split and merge ───────────────────────────
export function SplitSheet({ api, bill, onClose, onDone }: { api: DataApi; bill: RestaurantBillDetail; onClose: () => void; onDone: (newId: string, label: string) => void }) {
  const { busy, error, run } = useAction();
  const lines = bill.charges.filter((c) => !c.voided);
  const [sel, setSel] = useState<string[]>([]);
  const [label, setLabel] = useState(bill.label + " – guest 2");
  const sum = lines.filter((c) => sel.includes(c.id)).reduce((a, c) => a + c.amount * (1 + c.gst_rate / 100), 0);
  const go = () => run(async () => {
    if (sel.length === 0) throw new Error("Tick the items that move to the new bill.");
    if (sel.length === lines.length) throw new Error("Leave at least one item on this bill.");
    const id = await api.splitRestaurantBill(bill.id, sel, label.trim() || undefined);
    onDone(id, label.trim() || bill.label + " (split)");
  });
  return (
    <Sheet title={"Split · " + bill.label} onClose={onClose} foot={<button className="btn" disabled={busy || sel.length === 0} onClick={go}>Move {sel.length || ""} {sel.length === 1 ? "item" : "items"} to a new bill</button>}>
      <p className="mute sm" style={{ marginTop: 0 }}>Tick what the other guest ordered. They get their own bill and pay separately.</p>
      {lines.map((c) => (
        <label key={c.id} className="rt-pick">
          <input type="checkbox" checked={sel.includes(c.id)} onChange={(e) => setSel((s) => (e.target.checked ? [...s, c.id] : s.filter((x) => x !== c.id)))} />
          <span>{c.description}</span><span>{money(c.amount)}</span>
        </label>
      ))}
      <div className="field" style={{ marginTop: 14 }}><label className="f" htmlFor="sp-l">Name of the new bill</label><input id="sp-l" className="inp" value={label} onChange={(e) => setLabel(e.target.value)} /></div>
      {sel.length > 0 && <p className="sm">New bill will be about <b>{money(Math.round(sum * 100) / 100)}</b> with GST.</p>}
      {error && <div className="banner" role="alert">{error}</div>}
    </Sheet>
  );
}

export function MergeSheet({ api, bill, others, onClose, onDone }: { api: DataApi; bill: RestaurantBillDetail; others: RestaurantBill[]; onClose: () => void; onDone: (intoId: string, label: string) => void }) {
  const { busy, error, run } = useAction();
  const [into, setInto] = useState("");
  const target = others.find((o) => o.id === into);
  const go = () => run(async () => { if (!target) throw new Error("Pick the bill to merge into."); await api.mergeRestaurantBills(bill.id, target.id); onDone(target.id, target.label); });
  return (
    <Sheet title={"Merge · " + bill.label} onClose={onClose} foot={<button className="btn" disabled={busy || !into} onClick={go}>{target ? `Move everything to ${target.label}` : "Merge"}</button>}>
      <p className="mute sm" style={{ marginTop: 0 }}>Everything on <b>{bill.label}</b> moves onto the bill you pick, and this bill is closed. Use it when two tables pay together.</p>
      {others.length === 0 ? <p className="mute">There is no other open bill to merge into.</p> : (
        <div className="hkchips">{others.map((o) => <button key={o.id} className={"hkchip" + (into === o.id ? " on" : "")} aria-pressed={into === o.id} onClick={() => setInto(o.id)}>{o.label} · {money(o.total)}</button>)}</div>
      )}
      {error && <div className="banner" role="alert">{error}</div>}
    </Sheet>
  );
}

// ─────────────────────────── stock ───────────────────────────
const REASON_LABEL: Record<StockReason, string> = { received: "Received", wasted: "Wasted or used", count: "Counted" };

export function StockPage({ api }: { api: DataApi }) {
  const toast = useToast();
  const { busy, error, setError, run } = useAction();
  const [items, setItems] = useState<StockItem[] | null>(null);
  const [edit, setEdit] = useState<{ id?: string; name: string; unit: string; low: string; active: boolean } | null>(null);
  const [adj, setAdj] = useState<{ item: StockItem; reason: StockReason } | null>(null);
  const load = useCallback(() => api.listStock().then(setItems).catch((e) => setError((e as Error).message)), [api, setError]);
  useEffect(() => { load(); }, [load]);
  const list = items ?? [];
  const attention = list.filter((i) => i.active && stockState(i) !== "ok");
  const saveItem = () => run(async () => {
    if (!edit) return;
    if (!edit.name.trim()) throw new Error("Enter the item's name.");
    const low = edit.low.trim() === "" ? 0 : Number(edit.low);
    if (!(low >= 0)) throw new Error("Enter the low-stock level as a number.");
    await api.saveStockItem({ id: edit.id, name: edit.name, unit: edit.unit, low_at: low, active: edit.active });
    toast(edit.id ? "Saved" : "Item added"); setEdit(null); await load();
  });
  const del = (i: StockItem) => { if (window.confirm(`Remove “${i.name}” from stock?`)) run(async () => { await api.deleteStockItem(i.id); setEdit(null); await load(); }); };
  return (
    <div>
      <div className="rt-head">
        <div><h2>Stock</h2><p className="mute sm">What the kitchen has. Dishes use it up when they are sent to the kitchen, if you link them in Setup, Dishes.</p></div>
        <button className="btn" onClick={() => { setEdit({ name: "", unit: "kg", low: "", active: true }); setError(""); }}>+ Add item</button>
      </div>
      {attention.length > 0 && <div className="banner" role="status"><b>{attention.length} {attention.length === 1 ? "item needs" : "items need"} buying:</b> {attention.map((i) => i.name).join(", ")}.</div>}
      {error && !edit && !adj && <div className="banner" role="alert">{error}</div>}
      <section className="card">
        {items === null && <p className="mute">Loading…</p>}
        {items && list.length === 0 && <p className="mute">No stock items yet. Press “+ Add item”, for example Paneer in kg.</p>}
        {list.map((i) => {
          const st = stockState(i);
          return (
            <div key={i.id} className={"rt-stock" + (i.active ? "" : " off")}>
              <div className="nm"><b>{i.name}</b>{!i.active && <span className="mute sm"> · not in use</span>}</div>
              <div className="qty"><b>{fmtQty(i.on_hand)}</b> <span className="mute">{i.unit}</span> {st === "out" && <span className="chip st-ooo">Out</span>}{st === "low" && <span className="chip st-cleaning">Low</span>}</div>
              <div className="acts">
                <button className="btn sm" onClick={() => { setAdj({ item: i, reason: "received" }); setError(""); }}>+ Received</button>
                <button className="btn sec sm" onClick={() => { setAdj({ item: i, reason: "wasted" }); setError(""); }}>Wasted</button>
                <button className="btn sec sm" onClick={() => { setAdj({ item: i, reason: "count" }); setError(""); }}>Count</button>
                <button className="btn sec sm" onClick={() => { setEdit({ id: i.id, name: i.name, unit: i.unit, low: i.low_at ? String(i.low_at) : "", active: i.active }); setError(""); }}>Edit</button>
              </div>
            </div>
          );
        })}
      </section>
      {edit && (
        <Sheet title={edit.id ? "Edit stock item" : "Add a stock item"} onClose={() => setEdit(null)} foot={<button className="btn" disabled={busy} onClick={saveItem}>Save</button>}>
          <div className="field"><label className="f" htmlFor="si-n">Name</label><input id="si-n" className="inp" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} autoFocus /></div>
          <div className="row">
            <div className="field"><label className="f" htmlFor="si-u">Counted in</label><input id="si-u" className="inp" value={edit.unit} onChange={(e) => setEdit({ ...edit, unit: e.target.value })} placeholder="kg, litre, pcs" /></div>
            <div className="field"><label className="f" htmlFor="si-l">Warn me at or below</label><input id="si-l" className="inp" inputMode="decimal" value={edit.low} onChange={(e) => setEdit({ ...edit, low: e.target.value })} placeholder="2" /></div>
          </div>
          <label className="sm" style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> In use</label>
          {!edit.id && <p className="mute sm">After saving, press “+ Received” to add what you have now.</p>}
          {error && <div className="banner" role="alert">{error}</div>}
          {edit.id && <button className="linkbtn" style={{ marginTop: 14 }} disabled={busy} onClick={() => del(items!.find((x) => x.id === edit.id)!)}>Remove this item</button>}
        </Sheet>
      )}
      {adj && <AdjustSheet api={api} item={adj.item} reason={adj.reason} onClose={() => setAdj(null)} onDone={async (n) => { toast(`${adj.item.name}: ${fmtQty(n)} ${adj.item.unit} in stock`); setAdj(null); await load(); }} />}
    </div>
  );
}

function AdjustSheet({ api, item, reason: r0, onClose, onDone }: { api: DataApi; item: StockItem; reason: StockReason; onClose: () => void; onDone: (now: number) => void }) {
  const { busy, error, run } = useAction();
  const [reason, setReason] = useState<StockReason>(r0);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const go = () => run(async () => {
    const n = Number(amount);
    if (amount.trim() === "" || !(n >= 0) || (reason !== "count" && n === 0)) throw new Error(reason === "count" ? "Enter what is on the shelf now." : "Enter the amount.");
    onDone(await api.changeStock(item.id, n, reason, note.trim() || undefined));
  });
  return (
    <Sheet title={item.name} onClose={onClose} foot={<button className="btn" disabled={busy} onClick={go}>Save</button>}>
      <p style={{ marginTop: 0 }}>In stock now: <b>{fmtQty(item.on_hand)} {item.unit}</b></p>
      <div className="hkchips">{(["received", "wasted", "count"] as StockReason[]).map((k) => <button key={k} className={"hkchip" + (reason === k ? " on" : "")} aria-pressed={reason === k} onClick={() => setReason(k)}>{REASON_LABEL[k]}</button>)}</div>
      <div className="field"><label className="f" htmlFor="sa-a">{reason === "received" ? `How much came in (${item.unit})` : reason === "wasted" ? `How much was wasted or used (${item.unit})` : `Count on the shelf (${item.unit})`}</label>
        <input id="sa-a" className="inp" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus /></div>
      <div className="field"><label className="f" htmlFor="sa-n">Note (optional)</label><input id="sa-n" className="inp" value={note} onChange={(e) => setNote(e.target.value)} placeholder={reason === "received" ? "Supplier, bill number" : ""} /></div>
      {reason === "count" && <p className="mute sm">A count replaces the amount in stock with what you counted.</p>}
      {error && <div className="banner" role="alert">{error}</div>}
    </Sheet>
  );
}

// ─────────────────────────── sales report ───────────────────────────
const PERIODS: { key: Period; label: string }[] = [{ key: "today", label: "Today" }, { key: "yesterday", label: "Yesterday" }, { key: "week", label: "Last 7 days" }, { key: "month", label: "This month" }];

export function RestaurantReportPage({ api }: { api: DataApi }) {
  const today = useMemo(() => todayIn(), []);
  const [period, setPeriod] = useState<Period>("today");
  const [data, setData] = useState<RestaurantReport | null>(null);
  const [err, setErr] = useState("");
  const { from, to } = periodDates(period, today);
  useEffect(() => { setData(null); setErr(""); api.restaurantReport(from, to).then(setData).catch((e) => setErr((e as Error).message)); }, [api, from, to]);
  const total = data?.days.reduce((a, d) => a + d.total, 0) ?? 0;
  const bills = data?.days.reduce((a, d) => a + d.bills, 0) ?? 0;
  const disc = data?.discounts.reduce((a, d) => a + d.amount, 0) ?? 0;
  const maxQty = Math.max(1, ...(data?.top.map((t) => t.qty) ?? [1]));
  const fmtDay = (d: string) => new Date(d + "T00:00:00+05:30").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
  return (
    <div className="print-area rpt">
      <div className="rt-head">
        <div><h2>Restaurant sales</h2><p className="mute sm">Bills paid at the restaurant. Food charged to a room is on the room's bill instead.</p></div>
        <button className="btn sec" onClick={() => window.print()}>Print</button>
      </div>
      <div className="hkchips" role="group" aria-label="Period">{PERIODS.map((p) => <button key={p.key} className={"hkchip" + (period === p.key ? " on" : "")} aria-pressed={period === p.key} onClick={() => setPeriod(p.key)}>{p.label}</button>)}</div>
      {err && <div className="banner" role="alert">{err}</div>}
      {!data && !err && <p className="mute">Loading…</p>}
      {data && (
        <>
          <div className="rt-sum">
            <div><span>Sales (with GST)</span><b>{money(total)}</b></div>
            <div><span>Paid bills</span><b>{bills}</b></div>
            <div><span>Average bill</span><b>{bills ? money(Math.round(total / bills)) : "–"}</b></div>
            <div><span>Discounts given</span><b>{money(Math.round(disc * 100) / 100)}</b></div>
          </div>
          {bills === 0 && data.top.length === 0 && <p className="mute" style={{ marginTop: 14 }}>No restaurant bills in this period yet.</p>}
          {data.days.length > 0 && (
            <section className="card" style={{ marginTop: 14 }}>
              <h3>Day by day</h3>
              <table className="rt-tab"><thead><tr><th>Day</th><th className="r">Bills</th><th className="r">Before GST</th><th className="r">GST</th><th className="r">Total</th></tr></thead>
                <tbody>{data.days.map((d) => <tr key={d.day}><td>{fmtDay(d.day)}</td><td className="r">{d.bills}</td><td className="r">{money(d.taxable)}</td><td className="r">{money(d.tax)}</td><td className="r"><b>{money(d.total)}</b></td></tr>)}</tbody></table>
            </section>
          )}
          <div className="rt-two">
            {data.modes.length > 0 && (
              <section className="card"><h3>Paid by</h3>
                {data.modes.map((m) => <div key={m.mode} className="rt-kv"><span>{m.mode === "upi" ? "UPI" : m.mode[0].toUpperCase() + m.mode.slice(1)}</span><b>{money(m.amount)}</b></div>)}
              </section>
            )}
            {data.top.length > 0 && (
              <section className="card"><h3>Best sellers</h3><p className="mute sm">Dishes sent to the kitchen.</p>
                {data.top.map((t) => <div key={t.name} className="rt-bar"><div><span>{t.name}</span><b>{t.qty}</b></div><i style={{ width: Math.max(4, (t.qty / maxQty) * 100) + "%" }} /></div>)}
              </section>
            )}
          </div>
          {data.discounts.length > 0 && (
            <section className="card" style={{ marginTop: 14 }}>
              <h3>Discounts given</h3>
              <table className="rt-tab"><thead><tr><th>When</th><th>Bill</th><th>Discount</th><th>Given by</th><th className="r">Amount</th></tr></thead>
                <tbody>{data.discounts.map((d, i) => <tr key={i}><td>{new Date(d.at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })}</td><td>{d.bill}</td><td>{d.description.replace(/^Discount: /, "")}</td><td>{d.by || "–"}</td><td className="r">{money(d.amount)}</td></tr>)}</tbody></table>
            </section>
          )}
        </>
      )}
    </div>
  );
}

// ─────────────────────────── setup: tables and offers ───────────────────────────
export function TablesSetup({ api }: { api: DataApi }) {
  const toast = useToast();
  const { busy, error, setError, run } = useAction();
  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [edit, setEdit] = useState<{ id?: string; name: string; seats: string; active: boolean; sort: number } | null>(null);
  const [many, setMany] = useState("");
  const load = useCallback(() => api.listRestaurantTables().then(setTables).catch((e) => setError((e as Error).message)), [api, setError]);
  useEffect(() => { load(); }, [load]);
  const save = () => run(async () => {
    if (!edit) return;
    const seats = edit.seats.trim() === "" ? null : Number(edit.seats);
    if (seats !== null && !(seats > 0)) throw new Error("Seats must be a number.");
    await api.saveRestaurantTable({ id: edit.id, name: edit.name, seats, active: edit.active, sort: edit.id ? edit.sort : tables.length });
    toast("Saved"); setEdit(null); await load();
  });
  const addMany = () => run(async () => {
    const n = Math.floor(Number(many));
    if (!(n >= 1 && n <= 60)) throw new Error("Enter how many tables, from 1 to 60.");
    let made = 0, next = 1;
    const have = new Set(tables.map((t) => t.name.toLowerCase()));
    for (let i = 0; i < n; i++) { while (have.has(("t" + next).toLowerCase())) next++; await api.saveRestaurantTable({ name: "T" + next, seats: 4, active: true, sort: tables.length + made }); have.add("t" + next); made++; }
    toast(`${made} tables added`); setMany(""); await load();
  });
  const del = (t: RestaurantTable) => { if (window.confirm(`Remove table “${t.name}”?`)) run(async () => { await api.deleteRestaurantTable(t.id); setEdit(null); await load(); }); };
  return (
    <section className="card">
      <div className="rt-head" style={{ marginBottom: 8 }}>
        <div><h3>Tables</h3><p className="mute sm">These make the table map on the Orders page. Each table can have one open order.</p></div>
        <button className="btn sm" onClick={() => { setEdit({ name: "", seats: "4", active: true, sort: 0 }); setError(""); }}>+ Add table</button>
      </div>
      {error && !edit && <div className="banner" role="alert">{error}</div>}
      {tables.length === 0 && (
        <div className="rt-quick"><label className="f" htmlFor="tb-m">Start quickly: how many tables do you have?</label>
          <div style={{ display: "flex", gap: 8 }}><input id="tb-m" className="inp" inputMode="numeric" value={many} onChange={(e) => setMany(e.target.value)} placeholder="10" style={{ maxWidth: 140 }} /><button className="btn" disabled={busy} onClick={addMany}>Add tables</button></div>
          <p className="mute sm">They are named T1, T2 and so on. You can rename them after.</p></div>
      )}
      <div className="rt-list">
        {tables.map((t) => (
          <div key={t.id} className="rt-row" style={{ opacity: t.active ? 1 : 0.55 }}>
            <b>{t.name}</b><span className="mute">{t.seats ? `${t.seats} seats` : "–"}{t.active ? "" : " · not in use"}</span>
            <button className="btn sec sm" onClick={() => { setEdit({ id: t.id, name: t.name, seats: t.seats ? String(t.seats) : "", active: t.active, sort: t.sort }); setError(""); }}>Edit</button>
          </div>
        ))}
      </div>
      {edit && (
        <Sheet title={edit.id ? "Edit table" : "Add a table"} onClose={() => setEdit(null)} foot={<button className="btn" disabled={busy} onClick={save}>Save</button>}>
          <div className="field"><label className="f" htmlFor="tb-n">Name</label><input id="tb-n" className="inp" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="T1 or Lawn 3" autoFocus /></div>
          <div className="field"><label className="f" htmlFor="tb-s">Seats</label><input id="tb-s" className="inp" inputMode="numeric" value={edit.seats} onChange={(e) => setEdit({ ...edit, seats: e.target.value })} /></div>
          <label className="sm" style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> In use</label>
          {error && <div className="banner" role="alert">{error}</div>}
          {edit.id && <button className="linkbtn" style={{ marginTop: 14 }} disabled={busy} onClick={() => del(tables.find((x) => x.id === edit.id)!)}>Remove this table</button>}
        </Sheet>
      )}
    </section>
  );
}

export function OffersSetup({ api }: { api: DataApi }) {
  const toast = useToast();
  const { busy, error, setError, run } = useAction();
  const [offers, setOffers] = useState<RestaurantOffer[]>([]);
  const [edit, setEdit] = useState<{ id?: string; code: string; kind: "percent" | "flat"; value: string; active: boolean } | null>(null);
  const load = useCallback(() => api.listRestaurantOffers().then(setOffers).catch((e) => setError((e as Error).message)), [api, setError]);
  useEffect(() => { load(); }, [load]);
  const save = () => run(async () => {
    if (!edit) return;
    const v = Number(edit.value);
    if (!(v > 0)) throw new Error("Enter the discount.");
    await api.saveRestaurantOffer({ id: edit.id, code: edit.code, kind: edit.kind, value: v, active: edit.active });
    toast("Saved"); setEdit(null); await load();
  });
  const del = (o: RestaurantOffer) => { if (window.confirm(`Remove the offer “${o.code}”?`)) run(async () => { await api.deleteRestaurantOffer(o.id); setEdit(null); await load(); }); };
  return (
    <section className="card">
      <div className="rt-head" style={{ marginBottom: 8 }}>
        <div><h3>Offers</h3><p className="mute sm">Ready-made discounts. Front desk can use these. Only the owner and managers can give any other discount.</p></div>
        <button className="btn sm" onClick={() => { setEdit({ code: "", kind: "percent", value: "", active: true }); setError(""); }}>+ Add offer</button>
      </div>
      {error && !edit && <div className="banner" role="alert">{error}</div>}
      {offers.length === 0 && <p className="mute">No offers yet. For example “Regular guest, 10% off”.</p>}
      <div className="rt-list">
        {offers.map((o) => (
          <div key={o.id} className="rt-row" style={{ opacity: o.active ? 1 : 0.55 }}>
            <b>{o.code}</b><span className="mute">{o.kind === "percent" ? `${o.value}% off` : `${money(o.value)} off`}{o.active ? "" : " · not in use"}</span>
            <button className="btn sec sm" onClick={() => { setEdit({ id: o.id, code: o.code, kind: o.kind, value: String(o.value), active: o.active }); setError(""); }}>Edit</button>
          </div>
        ))}
      </div>
      {edit && (
        <Sheet title={edit.id ? "Edit offer" : "Add an offer"} onClose={() => setEdit(null)} foot={<button className="btn" disabled={busy} onClick={save}>Save</button>}>
          <div className="field"><label className="f" htmlFor="of-c">Name</label><input id="of-c" className="inp" value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value })} placeholder="Regular guest" autoFocus /></div>
          <div className="hkchips"><button className={"hkchip" + (edit.kind === "percent" ? " on" : "")} onClick={() => setEdit({ ...edit, kind: "percent" })}>Percent (%)</button><button className={"hkchip" + (edit.kind === "flat" ? " on" : "")} onClick={() => setEdit({ ...edit, kind: "flat" })}>Rupees (₹)</button></div>
          <div className="field"><label className="f" htmlFor="of-v">{edit.kind === "percent" ? "Discount (%)" : "Discount (₹, before GST)"}</label><input id="of-v" className="inp" inputMode="decimal" value={edit.value} onChange={(e) => setEdit({ ...edit, value: e.target.value })} /></div>
          <label className="sm" style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> In use</label>
          {error && <div className="banner" role="alert">{error}</div>}
          {edit.id && <button className="linkbtn" style={{ marginTop: 14 }} disabled={busy} onClick={() => del(offers.find((x) => x.id === edit.id)!)}>Remove this offer</button>}
        </Sheet>
      )}
    </section>
  );
}

/** What one serving of a dish uses, shown inside the dish editor. */
export function DishStockFields({ stock, values, onChange }: { stock: StockItem[]; values: Record<string, string>; onChange: (v: Record<string, string>) => void }) {
  const active = stock.filter((s) => s.active);
  if (active.length === 0) return <p className="mute sm" style={{ marginTop: 12 }}>Add items in the Stock tab to link what this dish uses.</p>;
  return (
    <div style={{ marginTop: 14 }}>
      <div className="shlbl">Stock used for one serving</div>
      <p className="mute sm" style={{ margin: "0 0 8px" }}>Leave blank for items this dish does not use.</p>
      {active.map((s) => (
        <div key={s.id} className="rt-use"><label htmlFor={"du-" + s.id}>{s.name}</label>
          <input id={"du-" + s.id} className="inp" inputMode="decimal" value={values[s.id] ?? ""} onChange={(e) => onChange({ ...values, [s.id]: e.target.value })} placeholder="0" /><span className="mute">{s.unit}</span></div>
      ))}
    </div>
  );
}
export const dishStockValues = (menuId: string | undefined, links: DishStock[]): Record<string, string> =>
  Object.fromEntries(links.filter((l) => l.menu_item_id === menuId).map((l) => [l.stock_item_id, String(l.qty)]));
export type { MenuItem };
