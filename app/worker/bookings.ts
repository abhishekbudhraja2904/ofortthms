// Bookings from the booking sites, as Channex hands them over ("booking revisions").
// Only what the HMS needs is kept. Card details, e-mail addresses and extras never go on to our database.

export interface SlimRevision {
  id: string;
  property_id: string;
  booking_id: string;
  unique_id: string | null;
  ota_reservation_code: string | null;
  ota_name: string | null;
  status: string;
  payment_collect: string | null;
  arrival_date: string | null;
  departure_date: string | null;
  amount: string | null;
  currency: string | null;
  notes: string | null;
  occupancy: { adults: number } | null;
  customer: { name: string | null; surname: string | null; phone: string | null };
  rooms: Array<{
    room_type_id: string | null; rate_plan_id: string | null; checkin_date: string | null; checkout_date: string | null;
    amount: string | null; days: Record<string, string> | null; occupancy: { adults: number } | null;
  }>;
}

const str = (v: unknown): string | null => (v === undefined || v === null || v === "" ? null : String(v));

/** One item of the Channex feed, reduced to what we need. Returns null when it is not readable. */
export function slimRevision(item: any): SlimRevision | null {
  const a = item?.attributes ?? item;
  const id = str(a?.id ?? item?.id);
  const booking = str(a?.booking_id);
  const property = str(a?.property_id);
  if (!id || !booking || !property) return null;
  const adults = (o: any) => (o && Number.isFinite(Number(o.adults)) ? { adults: Number(o.adults) } : null);
  const days = (d: any): Record<string, string> | null => {
    if (!d || typeof d !== "object") return null;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(d)) out[k] = String(v);
    return out;
  };
  return {
    id, property_id: property, booking_id: booking,
    unique_id: str(a.unique_id), ota_reservation_code: str(a.ota_reservation_code), ota_name: str(a.ota_name),
    status: String(a.status ?? ""), payment_collect: str(a.payment_collect),
    arrival_date: str(a.arrival_date), departure_date: str(a.departure_date),
    amount: str(a.amount), currency: str(a.currency), notes: str(a.notes), occupancy: adults(a.occupancy),
    customer: { name: str(a.customer?.name), surname: str(a.customer?.surname), phone: str(a.customer?.phone) },
    rooms: (Array.isArray(a.rooms) ? a.rooms : []).map((r: any) => ({
      room_type_id: str(r?.room_type_id), rate_plan_id: str(r?.rate_plan_id), checkin_date: str(r?.checkin_date), checkout_date: str(r?.checkout_date),
      amount: str(r?.amount), days: days(r?.days), occupancy: adults(r?.occupancy),
    })),
  };
}
