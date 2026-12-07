// Restaurant: menu, table/parcel/room bills, payment with its own GST invoice (RS series), or charge to a room.
import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { DataApi } from "../data/api.ts";
import type { BoardRoom, MenuItem, MenuItemInput, OrderType, PaymentMode, RestaurantBill, RestaurantBillDetail, StaffRole } from "../domain/types.ts";
import { todayIn } from "../domain/availability.ts";
import { Modal, useAction, useToast } from "./kit.tsx";
import { InvoiceView, money } from "./Billing.tsx";
import { Sheet } from "./CheckIn.tsx";

type Draft = { key: string; item: MenuItem; qty: number };
const TYPE_LABEL: Record<OrderType, string> = { dine_in: "Dine-in", parcel: "Parcel", room: "Room guest" };
const r2 = (n: number) => Math.round(n * 100) / 100;
const newKey = () => Math.random().toString(36).slice(2) + Date.now().toString(36);
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

export function RestaurantPage({ api, role }: { api: DataApi; role: StaffRole | null }) {
  const canMenu = role === null || role === "owner" || role === "manager";
  const [tab, setTab] = useState<"orders" | "menu">("orders");
  return (
    <div>
      <div className="pagetabs" role="tablist">
        <button role="tab" aria-selected={tab === "orders"} className={tab === "orders" ? "on" : ""} onClick={() => setTab("orders")}>Orders</button>
        {canMenu && <button role="tab" aria-selected={tab === "menu"} className={tab === "menu" ? "on" : ""} onClick={() => setTab("menu")}>Menu</button>}
      </div>
      {tab === "orders" ? <Orders api={api} /> : <MenuEditor api={api} />}
    </div>
  );
}

function Orders({ api }: { api: DataApi }) {
  const toast = useToast();
  const { busy, error, setError, run } = useAction();
  const [menu, setMenu] = useState<MenuItem[]>([]);
  const [open, setOpen] = useState<RestaurantBill[]>([]);
  const [today, setToday] = useState<RestaurantBill[]>([]);
  const [cur, setCur] = useState<string | null>(null);
  const [bill, setBill] = useState<RestaurantBillDetail | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft[]>>({});
  const [section, setSection] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [newOpen, setNewOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [roomOpen, setRoomOpen] = useState(false);
  const [printed, setPrinted] = useState<RestaurantBillDetail | null>(null);
  const [loadErr, setLoadErr] = useState("");

  const since = useMemo(() => new Date(todayIn() + "T00:00:00+05:30").toISOString(), []);
  const load = useCallback(async () => {
    try {
      const [m, o, t] = await Promise.all([api.listMenu(), api.listRestaurantBills({ open: true }), api.listRestaurantBills({ since })]);
      setMenu(m); setOpen(o); setToday(t); setLoadErr("");
    } catch (e) { setLoadErr((e as Error).message); }
  }, [api, since]);
  useEffect(() => { load(); }, [load]);
  const loadBill = useCallback(async (id: string | null) => {
    if (!id) { setBill(null); return; }
    try { setBill(await api.getRestaurantBill(id)); } catch (e) { setError((e as Error).message); }
  }, [api, setError]);
  useEffect(() => { loadBill(cur); }, [cur, loadBill]);

  const sections = useMemo(() => [...new Set(menu.map((m) => m.section))], [menu]);
  const shown = menu.filter((m) => (!section || m.section === section) && (!q.trim() || m.name.toLowerCase().includes(q.trim().toLowerCase())));
  const draft = cur ? drafts[cur] ?? [] : [];
  const setDraft = (f: (d: Draft[]) => Draft[]) => cur && setDrafts((all) => ({ ...all, [cur]: f(all[cur] ?? []) }));
  const add = (m: MenuItem) => {
    if (!cur) { setError("Start a bill first: press “+ New bill”."); return; }
    setError("");
    setDraft((d) => { const i = d.findIndex((x) => x.item.id === m.id); if (i < 0) return [...d, { key: newKey(), item: m, qty: 1 }]; const c = [...d]; c[i] = { ...c[i], qty: c[i].qty + 1 }; return c; });
  };
  const bump = (key: string, by: number) => setDraft((d) => d.map((x) => (x.key === key ? { ...x, qty: x.qty + by } : x)).filter((x) => x.qty > 0));

  const draftTaxable = r2(draft.reduce((a, d) => a + d.item.price * d.qty, 0));
  const draftTax = r2(draft.reduce((a, d) => a + d.item.price * d.qty * (d.item.gst_rate ?? 0) / 100, 0));
  const total = r2((bill?.total ?? 0) + draftTaxable + draftTax);
  const due = r2(total - (bill?.paid ?? 0));

  /** Saves the not-yet-saved dishes onto the bill. */
  const post = async () => {
    if (!cur || draft.length === 0) return;
    await api.addRestaurantItems(cur, draft.map((d) => ({ description: d.qty > 1 ? `${d.item.name} × ${d.qty}` : d.item.name, amount: r2(d.item.price * d.qty), gst_rate: d.item.gst_rate ?? 0, client_ref: d.key })));
    setDrafts((all) => ({ ...all, [cur]: [] }));
  };
  const keepOpen = () => run(async () => { await post(); toast("Saved on the bill"); await Promise.all([load(), loadBill(cur)]); });
  const remove = (chargeId: string, name: string) => {
    const reason = window.prompt(`Why remove “${name}”?`, "Ordered by mistake");
    if (!reason) return;
    run(async () => { await api.removeRestaurantItem(chargeId, reason); toast("Removed"); await Promise.all([load(), loadBill(cur)]); });
  };
  const closeEmpty = () => run(async () => { if (!cur) return; await api.closeEmptyRestaurantBill(cur); setCur(null); toast("Bill closed"); await load(); });
  const afterSettle = async () => { setCur(null); await load(); };

  const todayPaid = today.filter((b) => b.invoice_no);
  const todayTotal = r2(todayPaid.reduce((a, b) => a + b.total, 0));
  const hasPosted = !!bill && bill.charges.some((c) => !c.voided);

  return (
    <div className="rest">
      {loadErr && <div className="banner bad" role="alert">{loadErr}</div>}
      <div className="hkchips" role="group" aria-label="Open bills">
        {open.map((b) => (
          <button key={b.id} className={"hkchip" + (cur === b.id ? " on" : "")} aria-pressed={cur === b.id} onClick={() => { setCur(b.id); setError(""); }}>
            {b.label}{(drafts[b.id]?.length ?? 0) > 0 ? " •" : ""} <span className="mute" style={{ color: "inherit", opacity: 0.75 }}>{money(b.total)}</span>
          </button>
        ))}
        <button className="btn sm" onClick={() => setNewOpen(true)}>+ New bill</button>
        <span className="mute sm" style={{ marginLeft: "auto", alignSelf: "center" }}>Today: {todayPaid.length} paid bills · {money(todayTotal)}</span>
      </div>

      <div className="rgrid">
        <section className="card">
          <div className="hkchips" style={{ marginBottom: 10 }}>
            <button className={"hkchip" + (!section ? " on" : "")} onClick={() => setSection(null)}>All</button>
            {sections.map((s) => <button key={s} className={"hkchip" + (section === s ? " on" : "")} onClick={() => setSection(section === s ? null : s)}>{s}</button>)}
          </div>
          <input className="inp" placeholder="Search dishes" value={q} onChange={(e) => setQ(e.target.value)} style={{ marginBottom: 10 }} />
          {menu.length === 0 && <p className="mute">No dishes yet. The owner or manager adds them in the Menu tab.</p>}
          <div className="rmenu">
            {shown.map((m) => {
              const off = !m.available || m.gst_rate === null;
              return (
                <button key={m.id} className="rdish" disabled={off} onClick={() => add(m)} title={m.gst_rate === null ? "Set the GST rate in the Menu tab first" : undefined}>
                  <b>{m.name}</b>
                  <span>{money(m.price)}{off && <em> · {!m.available ? "Not available" : "GST not set"}</em>}</span>
                </button>
              );
            })}
          </div>
        </section>

        <section className="card rbill">
          {!cur || !bill ? (
            <p className="mute">Pick an open bill above, or press “+ New bill”.</p>
          ) : (
            <>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                <h3 style={{ margin: 0 }}>{bill.label}</h3>
                <span className="chip" style={{ background: "rgba(127,127,127,.18)", color: "inherit" }}>{TYPE_LABEL[bill.order_type]} · {time(bill.created_at)}</span>
              </div>
              <div className="rlines">
                {bill.charges.filter((c) => !c.voided).map((c) => (
                  <div key={c.id} className="rline">
                    <span>{c.description}</span><span>{money(c.amount)}</span>
                    <button className="srchx" aria-label={"Remove " + c.description} disabled={busy} onClick={() => remove(c.id, c.description)}>×</button>
                  </div>
                ))}
                {draft.map((d) => (
                  <div key={d.key} className="rline new">
                    <span>{d.item.name}</span>
                    <span className="rqty"><button onClick={() => bump(d.key, -1)} aria-label="One less">−</button>{d.qty}<button onClick={() => bump(d.key, 1)} aria-label="One more">+</button></span>
                    <span>{money(r2(d.item.price * d.qty))}</span>
                  </div>
                ))}
                {!hasPosted && draft.length === 0 && <p className="mute sm">Tap dishes on the left to add them.</p>}
              </div>
              {draft.length > 0 && <p className="sm" style={{ color: "var(--amberText)" }}>Dishes in yellow are not saved yet.</p>}
              <div className="rsum">
                <div><span>Before GST</span><span>{money(r2((bill.taxable) + draftTaxable))}</span></div>
                <div><span>GST</span><span>{money(r2(bill.tax + draftTax))}</span></div>
                {bill.paid > 0 && <div><span>Paid</span><span>{money(bill.paid)}</span></div>}
                <div className="big"><span>{bill.paid > 0 ? "Still to pay" : "Total"}</span><span>{money(due)}</span></div>
              </div>
              {error && <div className="banner" role="alert">{error}</div>}
              <div className="ractions">
                <button className="btn" disabled={busy || total === 0} onClick={() => run(async () => { await post(); await loadBill(cur); setPayOpen(true); })}>Take payment and print bill</button>
                {bill.paid === 0 && <button className="btn sec" disabled={busy || total === 0} onClick={() => run(async () => { await post(); await loadBill(cur); setRoomOpen(true); })}>{bill.order_type === "room" && bill.room ? `Charge to room ${bill.room}` : "Charge to a room"}</button>}
                <button className="btn sec" disabled={busy || draft.length === 0} onClick={keepOpen}>Keep open</button>
                {!hasPosted && draft.length === 0 && bill.paid === 0 && <button className="btn sec" disabled={busy} onClick={closeEmpty}>Close empty bill</button>}
              </div>
            </>
          )}
          {!cur && error && <div className="banner" role="alert">{error}</div>}
        </section>
      </div>

      {newOpen && <NewBill api={api} onClose={() => setNewOpen(false)} onMade={async (id) => { setNewOpen(false); await load(); setCur(id); setError(""); }} />}
      {payOpen && bill && <PayBill api={api} bill={bill} onClose={() => setPayOpen(false)} onDone={async (d) => { setPayOpen(false); if (d.invoice) setPrinted(d); else { await loadBill(cur); await load(); } }} />}
      {roomOpen && bill && <ToRoom api={api} bill={bill} onClose={() => setRoomOpen(false)} onDone={async (room) => { setRoomOpen(false); toast(`Added to room ${room}'s bill`); await afterSettle(); }} />}
      {printed?.invoice && (
        <Modal title={"Bill " + printed.invoice.invoice_no} onClose={() => { setPrinted(null); afterSettle(); }}>
          <InvoiceView inv={printed.invoice} />
          <div style={{ marginTop: 12, display: "flex", gap: 8 }}>
            <button className="btn" onClick={() => window.print()}>Print</button>
            <button className="btn sec" onClick={() => { setPrinted(null); afterSettle(); }}>Done</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function NewBill({ api, onClose, onMade }: { api: DataApi; onClose: () => void; onMade: (id: string) => void }) {
  const { busy, error, run } = useAction();
  const [type, setType] = useState<OrderType>("dine_in");
  const [label, setLabel] = useState("");
  const [stay, setStay] = useState("");
  const [rooms, setRooms] = useState<BoardRoom[]>([]);
  const [ref] = useState(newKey);
  useEffect(() => { api.listRoomBoard().then((b) => setRooms(b.filter((r) => r.stay_id))).catch(() => {}); }, [api]);
  const make = () => run(async () => {
    if (type === "room" && !stay) throw new Error("Pick the guest's room.");
    if (type === "dine_in" && !label.trim()) throw new Error("Enter the table, for example “Table 4”.");
    onMade(await api.openRestaurantBill({ order_type: type, label: label.trim() || undefined, for_stay: type === "room" ? stay : null, client_ref: ref }));
  });
  return (
    <Sheet title="New bill" onClose={onClose} foot={<button className="btn" disabled={busy} onClick={make}>Start bill</button>}>
      <div className="hkchips">
        {(["dine_in", "room", "parcel"] as OrderType[]).map((t) => <button key={t} className={"hkchip" + (type === t ? " on" : "")} onClick={() => setType(t)}>{TYPE_LABEL[t]}</button>)}
      </div>
      {type === "room" ? (
        <div className="field"><label className="f">Guest's room</label>
          {rooms.length === 0 ? <p className="mute">No guests are staying right now.</p> : (
            <div className="hkchips">{rooms.map((r) => <button key={r.room_id} className={"hkchip" + (stay === r.stay_id ? " on" : "")} onClick={() => setStay(r.stay_id!)}>{r.number} · {r.guest_name}</button>)}</div>
          )}
        </div>
      ) : (
        <div className="field"><label className="f" htmlFor="rb-l">{type === "dine_in" ? "Table" : "Name (optional)"}</label>
          <input id="rb-l" className="inp" value={label} onChange={(e) => setLabel(e.target.value)} placeholder={type === "dine_in" ? "Table 4" : "Parcel – Mr Sharma"} autoFocus /></div>
      )}
      {error && <div className="banner" role="alert">{error}</div>}
    </Sheet>
  );
}

function PayBill({ api, bill, onClose, onDone }: { api: DataApi; bill: RestaurantBillDetail; onClose: () => void; onDone: (d: RestaurantBillDetail) => void }) {
  const { busy, error, run } = useAction();
  const [mode, setMode] = useState<PaymentMode>("cash");
  const [amount, setAmount] = useState(String(bill.balance));
  const [ref, setRef] = useState("");
  const [company, setCompany] = useState(false);
  const [name, setName] = useState("");
  const [gstin, setGstin] = useState("");
  const [key] = useState(newKey);
  const pay = () => run(async () => {
    const amt = Number(amount);
    if (!(amt > 0)) throw new Error("Enter the amount received.");
    if (amt > bill.balance + 0.009) throw new Error(`That is more than the bill (${money(bill.balance)}).`);
    if (company && gstin.trim() && !/^[0-9A-Z]{15}$/.test(gstin.trim().toUpperCase())) throw new Error("A GSTIN has 15 letters and numbers.");
    await api.payRestaurantBill(bill.id, { mode, amount: amt, reference: ref || undefined, client_ref: key }, company ? { customerName: name, customerGstin: gstin.trim().toUpperCase() || undefined } : undefined);
    onDone(await api.getRestaurantBill(bill.id));
  });
  return (
    <Sheet title={"Payment · " + bill.label} onClose={onClose} foot={<button className="btn" disabled={busy} onClick={pay}>Receive {money(Number(amount) || 0)}</button>}>
      <p style={{ marginTop: 0 }}>To pay: <b>{money(bill.balance)}</b></p>
      <div className="hkchips">{(["cash", "upi", "card"] as PaymentMode[]).map((m) => <button key={m} className={"hkchip" + (mode === m ? " on" : "")} onClick={() => setMode(m)}>{m === "upi" ? "UPI" : m[0].toUpperCase() + m.slice(1)}</button>)}</div>
      <div className="field"><label className="f" htmlFor="rp-a">Amount received</label><input id="rp-a" className="inp" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
      {mode !== "cash" && <div className="field"><label className="f" htmlFor="rp-r">Reference (optional)</label><input id="rp-r" className="inp" value={ref} onChange={(e) => setRef(e.target.value)} /></div>}
      <label className="sm" style={{ display: "flex", gap: 8, alignItems: "center", margin: "8px 0" }}><input type="checkbox" checked={company} onChange={(e) => setCompany(e.target.checked)} /> Bill in a company's name (GST)</label>
      {company && <>
        <div className="field"><label className="f" htmlFor="rp-n">Company or customer name</label><input id="rp-n" className="inp" value={name} onChange={(e) => setName(e.target.value)} /></div>
        <div className="field"><label className="f" htmlFor="rp-g">GSTIN (optional)</label><input id="rp-g" className="inp" value={gstin} onChange={(e) => setGstin(e.target.value)} /></div>
      </>}
      <p className="mute sm">When the full amount is paid, the GST bill is made and opens for printing. A part payment keeps the bill open.</p>
      {error && <div className="banner" role="alert">{error}</div>}
    </Sheet>
  );
}

function ToRoom({ api, bill, onClose, onDone }: { api: DataApi; bill: RestaurantBillDetail; onClose: () => void; onDone: (room: string) => void }) {
  const { busy, error, run } = useAction();
  const [rooms, setRooms] = useState<BoardRoom[]>([]);
  const [stay, setStay] = useState(bill.for_stay ?? "");
  useEffect(() => { api.listRoomBoard().then((b) => setRooms(b.filter((r) => r.stay_id))).catch(() => {}); }, [api]);
  const room = rooms.find((r) => r.stay_id === stay);
  const go = () => run(async () => { if (!stay) throw new Error("Pick the room."); await api.restaurantToRoom(bill.id, stay); onDone(room?.number ?? bill.room ?? ""); });
  return (
    <Sheet title="Charge to a room" onClose={onClose} foot={<button className="btn" disabled={busy || !stay} onClick={go}>Add {money(bill.total)} to {room ? "room " + room.number : "the room"}</button>}>
      <p style={{ marginTop: 0 }}>The food moves to the room's bill and is paid at check-out. It is billed on the room's invoice, not as a separate restaurant bill.</p>
      {rooms.length === 0 ? <p className="mute">No guests are staying right now.</p> : (
        <div className="hkchips">{rooms.map((r) => <button key={r.room_id} className={"hkchip" + (stay === r.stay_id ? " on" : "")} onClick={() => setStay(r.stay_id!)}>{r.number} · {r.guest_name}</button>)}</div>
      )}
      {error && <div className="banner" role="alert">{error}</div>}
    </Sheet>
  );
}

const BLANK: MenuItemInput = { section: "", name: "", price: 0, gst_rate: null, available: true, sort: 0 };

function MenuEditor({ api }: { api: DataApi }) {
  const toast = useToast();
  const { busy, error, setError, run } = useAction();
  const [menu, setMenu] = useState<MenuItem[]>([]);
  const [edit, setEdit] = useState<MenuItemInput | null>(null);
  const [price, setPrice] = useState("");
  const [gst, setGst] = useState("");
  const load = useCallback(() => api.listMenu().then(setMenu).catch((e) => setError((e as Error).message)), [api, setError]);
  useEffect(() => { load(); }, [load]);
  const sections = [...new Set(menu.map((m) => m.section))];
  const start = (m: MenuItemInput) => { setEdit({ ...m }); setPrice(m.price ? String(m.price) : ""); setGst(m.gst_rate === null ? "" : String(m.gst_rate)); setError(""); };
  const save = () => run(async () => {
    if (!edit) return;
    const p = Number(price), g = gst.trim() === "" ? null : Number(gst);
    if (!(p >= 0) || price.trim() === "") throw new Error("Enter the price before GST.");
    if (g !== null && !(g >= 0 && g <= 40)) throw new Error("GST must be between 0 and 40 per cent.");
    await api.saveMenuItem({ ...edit, price: p, gst_rate: g, sort: edit.id ? edit.sort : menu.length });
    toast(edit.id ? "Dish saved" : "Dish added"); setEdit(null); await load();
  });
  const del = (m: MenuItem) => { if (window.confirm(`Remove “${m.name}” from the menu? Old bills keep it.`)) run(async () => { await api.deleteMenuItem(m.id); await load(); }); };
  const flip = (m: MenuItem) => run(async () => { await api.saveMenuItem({ ...m, available: !m.available }); await load(); });
  const noGst = menu.filter((m) => m.gst_rate === null).length;
  return (
    <div className="card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <div><h3 style={{ margin: 0 }}>Menu</h3><p className="mute sm" style={{ margin: "4px 0 0" }}>Prices are before GST. Set the GST rate for each dish; a dish without one can't be billed.</p></div>
        <button className="btn sm" onClick={() => start({ ...BLANK, section: sections[0] ?? "" })}>+ Add dish</button>
      </div>
      {noGst > 0 && <div className="banner" style={{ marginTop: 10 }}>{noGst} {noGst === 1 ? "dish has" : "dishes have"} no GST rate yet.</div>}
      {error && !edit && <div className="banner" role="alert">{error}</div>}
      {sections.map((s) => (
        <div key={s} style={{ marginTop: 14 }}>
          <div className="shlbl">{s}</div>
          {menu.filter((m) => m.section === s).map((m) => (
            <div key={m.id} className="rline menu" style={{ opacity: m.available ? 1 : 0.55 }}>
              <span>{m.name}</span>
              <span>{money(m.price)} · {m.gst_rate === null ? <em style={{ color: "var(--amberText)" }}>GST not set</em> : `GST ${m.gst_rate}%`}</span>
              <span style={{ display: "flex", gap: 6 }}>
                <button className="btn sec sm" disabled={busy} onClick={() => flip(m)}>{m.available ? "Mark not available" : "Mark available"}</button>
                <button className="btn sec sm" onClick={() => start(m)}>Edit</button>
                <button className="btn sec sm" disabled={busy} onClick={() => del(m)}>Remove</button>
              </span>
            </div>
          ))}
        </div>
      ))}
      {edit && (
        <Sheet title={edit.id ? "Edit dish" : "Add a dish"} onClose={() => setEdit(null)} foot={<button className="btn" disabled={busy} onClick={save}>Save</button>}>
          <div className="field"><label className="f" htmlFor="me-s">Section</label><input id="me-s" className="inp" list="me-sections" value={edit.section} onChange={(e) => setEdit({ ...edit, section: e.target.value })} placeholder="Starters" />
            <datalist id="me-sections">{sections.map((s) => <option key={s} value={s} />)}</datalist></div>
          <div className="field"><label className="f" htmlFor="me-n">Dish name</label><input id="me-n" className="inp" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></div>
          <div className="field"><label className="f" htmlFor="me-p">Price before GST (₹)</label><input id="me-p" className="inp" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></div>
          <div className="field"><label className="f" htmlFor="me-g">GST %</label><input id="me-g" className="inp" inputMode="decimal" value={gst} onChange={(e) => setGst(e.target.value)} placeholder="Ask your accountant, then enter" /></div>
          <label className="sm" style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={edit.available} onChange={(e) => setEdit({ ...edit, available: e.target.checked })} /> Available today</label>
          {error && <div className="banner" role="alert">{error}</div>}
        </Sheet>
      )}
    </div>
  );
}
