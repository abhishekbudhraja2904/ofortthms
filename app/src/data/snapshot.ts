// Copies the hotel's working data from Supabase into the shape the offline copy uses (MemoryState).
// What it takes: rooms and types, open and in-house bookings, in-house stays with their bills and keys,
// and recent housekeeping tasks. It reads with the signed-in user's rights, so a role that cannot see
// bookings or bills simply gets none.
// NOT TESTED AGAINST A LIVE SUPABASE PROJECT; the mapping is tested with a stand-in client (test/offline.test.ts).
import { readPricing } from "../domain/pricing.ts";
import type { MemoryState, ResRec, GuestRec, StayRec, FolioRec, CardRec, HkRec, RoomRec } from "./memory.ts";
import { DataError } from "./api.ts";

const num = (v: any) => (v === null || v === undefined ? 0 : Number(v));

async function rows<T = any>(q: PromiseLike<{ data: T[] | null; error: any }>): Promise<T[]> {
  const { data, error } = await q;
  if (error) {
    const msg = String(error?.message ?? "");
    if (/failed to fetch|networkerror|load failed|network request failed|fetch failed/i.test(msg)) throw new DataError("OFFLINE", "No internet connection.");
    throw new DataError("UNKNOWN", msg || "Could not copy the hotel's data.");
  }
  return data ?? [];
}

export async function fetchSnapshot(sb: any): Promise<MemoryState> {
  const members = await rows<any>(sb.from("hotel_members").select("hotel_id").limit(1));
  if (!members.length) throw new DataError("NOT_FOUND", "No hotel yet.");
  const hs = await rows<any>(sb.from("hotels").select("id,name,city,checkin_time,checkout_time,tax_rules,invoice_prefix,pricing").eq("id", members[0].hotel_id));
  const h = hs[0];
  if (!h) throw new DataError("NOT_FOUND", "No hotel yet.");

  const [types, roomRows, resRows, stayRows, hkRows, memberRows] = await Promise.all([
    rows<any>(sb.from("room_types").select("id,name,base_rate").order("sort")),
    rows<any>(sb.from("rooms").select("id,number,floor,room_type_id,out_of_order,hk_status,lock_no,last_dai")),
    rows<any>(sb.from("reservation_list").select("*").in("status", ["booked", "checked_in"])),
    rows<any>(sb.from("stays").select("id,reservation_id,room_id,dai,checked_in_at,expected_out_at,client_ref").eq("status", "in_house")),
    rows<any>(sb.from("housekeeping_tasks")
      .select("id,room_id,status,note,created_at,done_at,assigned_to,done_by")
      .or(`status.in.(todo,in_progress),and(status.eq.done,done_at.gte.${new Date(Date.now() - 24 * 3600 * 1000).toISOString()})`)),
    rows<any>(sb.from("hotel_members").select("user_id,display_name,role")),
  ]);

  const stayIds = stayRows.map((s) => s.id);
  const folioRows = stayIds.length ? await rows<any>(sb.from("folios").select("id,stay_id,status,pay_to").in("stay_id", stayIds)) : [];
  const folioIds = folioRows.map((f) => f.id);
  const [charges, payments, invoices, cards] = await Promise.all([
    folioIds.length ? rows<any>(sb.from("folio_charges").select("id,folio_id,category,description,amount,gst_rate,charge_date,voided_at,void_reason,client_ref,bill_to").in("folio_id", folioIds).order("created_at")) : [],
    folioIds.length ? rows<any>(sb.from("payments").select("id,folio_id,kind,mode,amount,reference,received_at,client_ref").in("folio_id", folioIds).order("received_at")) : [],
    folioIds.length ? rows<any>(sb.from("invoices").select("folio_id,invoice_no,issued_at,customer_name,customer_gstin,lines,taxable,cgst,sgst,total").in("folio_id", folioIds)) : [],
    stayIds.length ? rows<any>(sb.from("key_cards").select("id,stay_id,client_ref,card_id,card_slot,dai,holder,valid_from,valid_until,status,lock_enforcement,cancel_reason,issued_at").in("stay_id", stayIds)) : [],
  ]);

  const rules = h.tax_rules ?? {};
  const guests = new Map<string, GuestRec>();
  let seq = 0;
  const res: ResRec[] = resRows
    .sort((a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")))
    .map((r) => {
      if (r.guest_id && !guests.has(r.guest_id)) guests.set(r.guest_id, { id: r.guest_id, name: r.guest_name, phone: r.guest_phone ?? null });
      return {
        id: r.id, guestId: r.guest_id, typeId: r.room_type_id, roomId: r.room_id ?? null, status: r.status, source: r.source, externalRef: r.external_ref ?? null,
        checkIn: String(r.check_in).slice(0, 10), checkOut: String(r.check_out).slice(0, 10), adults: num(r.adults) || 1,
        rate: num(r.nightly_rate), advance: num(r.advance_expected), notes: r.notes ?? null, seq: ++seq,
      };
    });

  const stays: StayRec[] = stayRows.map((s) => ({
    id: s.id, resId: s.reservation_id, roomId: s.room_id, dai: num(s.dai), checkedInAt: s.checked_in_at,
    expectedOutAt: s.expected_out_at, clientRef: s.client_ref ?? null, open: true,
  }));

  const folios: FolioRec[] = folioRows.map((f) => {
    const inv = invoices.find((i) => i.folio_id === f.id);
    return {
      id: f.id, stayId: f.stay_id, status: f.status, payTo: f.pay_to ?? null,
      charges: charges.filter((c) => c.folio_id === f.id).map((c) => ({
        id: c.id, category: c.category, description: c.description, amount: num(c.amount), gst_rate: num(c.gst_rate),
        tax: Math.round(num(c.amount) * num(c.gst_rate)) / 100, charge_date: String(c.charge_date).slice(0, 10),
        voided: !!c.voided_at, void_reason: c.void_reason ?? null, clientRef: c.client_ref ?? null, billTo: c.bill_to ?? null,
      })),
      payments: payments.filter((p) => p.folio_id === f.id).map((p) => ({
        id: p.id, kind: p.kind, mode: p.mode, amount: num(p.amount), reference: p.reference ?? null, received_at: p.received_at, clientRef: p.client_ref ?? null,
      })),
      invoice: inv ? {
        invoice_no: inv.invoice_no, issued_at: inv.issued_at, customer_name: inv.customer_name, customer_gstin: inv.customer_gstin ?? null,
        lines: inv.lines ?? [], taxable: num(inv.taxable), cgst: num(inv.cgst), sgst: num(inv.sgst), total: num(inv.total),
      } : null,
    };
  });

  const keyCards: CardRec[] = cards.map((c) => ({
    id: c.id, stayId: c.stay_id, clientRef: c.client_ref, card_id: c.card_id ?? "", card_slot: c.card_slot ?? null, dai: num(c.dai),
    holder: c.holder, valid_from: c.valid_from, valid_until: c.valid_until, status: c.status, lock_enforcement: c.lock_enforcement,
    cancel_reason: c.cancel_reason ?? null, issued_at: c.issued_at,
  }));

  const hk: HkRec[] = hkRows.filter((t) => t.status !== "cancelled").map((t) => ({
    id: t.id, roomId: t.room_id, status: t.status, note: t.note ?? null, createdAt: t.created_at, doneAt: t.done_at ?? null,
    assignedTo: t.assigned_to ?? null, doneBy: t.done_by ?? null,
  }));

  const rooms: RoomRec[] = roomRows.map((r) => ({
    id: r.id, number: String(r.number), floor: Number(r.floor), typeId: r.room_type_id, outOfOrder: !!r.out_of_order,
    dirty: r.hk_status !== "ready", lockNo: r.lock_no ?? null, lastDai: r.last_dai ?? null,
  }));

  return {
    v: 1,
    hotel: { id: h.id, name: h.name, city: h.city, checkin_time: String(h.checkin_time).slice(0, 5), checkout_time: String(h.checkout_time).slice(0, 5), pricing: readPricing(h.pricing) },
    types: types.map((t) => ({ id: t.id, name: t.name, base_rate: num(t.base_rate) })),
    rooms, guests: [...guests.values()], res, stays, cards: keyCards, folios, hk,
    tax: {
      thr: num(rules.room_slab?.threshold_per_night), low: num(rules.room_slab?.rate_up_to),
      high: num(rules.room_slab?.rate_above), other: num(rules.other_services),
    },
    prefix: h.invoice_prefix || "INV", invoiceCounters: [], seq, n: 0, provCounter: 0,
    staff: memberRows.map((m) => ({ id: m.user_id, name: m.display_name, role: m.role })),
  };
}
