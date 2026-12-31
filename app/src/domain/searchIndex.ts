/** Deep search: sections inside screens. Each entry names the screen (page id), an optional inner tab, and the heading to scroll to. */
export interface Section { page: string; heading: string; where: string; tab?: string; words?: string }

const S = (page: string, where: string, heading: string, words = "", tab?: string): Section => ({ page, where, heading, words, tab });

export const SECTIONS: Section[] = [
  S("today", "Today", "Today's numbers", "occupancy arrivals revenue"),
  S("today", "Today", "Keep an eye on", "alerts watch"),
  S("desk", "Front desk › Rooms", "Rooms", "board status"),
  S("desk", "Front desk › Rooms", "Arriving today", "arrivals"),
  S("keys", "Keys and cards › Check-in and keys", "Arriving today", "check in arrivals"),
  S("keys", "Keys and cards › Check-in and keys", "In house", "checkout check out guests staying"),
  S("staffcards", "Keys and cards › Staff cards", "Cards in use", "staff card"),
  S("staffcards", "Keys and cards › Staff cards", "Lost and returned", "lost card"),
  S("wifi", "Keys and cards › Guest wifi", "Settings", "wifi internet login on off grace"),
  S("wifi", "Keys and cards › Guest wifi", "Connect your wifi router", "router gateway key radius technician"),
  S("wifi", "Keys and cards › Guest wifi", "Check it works", "test login"),
  S("wifi", "Keys and cards › Guest wifi", "Visitors and events", "voucher visitor"),
  S("wifi", "Keys and cards › Guest wifi", "Recent login tries", "locked attempts"),
  S("guestids", "Guests › Guest IDs", "Guests in house", "id proof"),
  S("guestids", "Guests › Guest IDs", "How long IDs are kept", "retention delete privacy"),
  S("formc", "Guests › Form C", "Foreign guests", "foreigner passport"),
  S("bookreq", "Front desk › Booking requests", "Your booking link", "online booking website link"),
  S("bookreq", "Front desk › Booking requests", "Requests", ""),
  S("maintenance", "Housekeeping › Maintenance", "Report a problem", "repair fault"),
  S("maintenance", "Housekeeping › Maintenance", "Still open", "pending repairs"),
  S("lostfound", "Housekeeping › Lost and found", "Log a found item", "found"),
  S("lostfound", "Housekeeping › Lost and found", "Being kept", "stored"),
  S("restaurant", "Restaurant › Setup", "Tables", "dining tables", "Setup>Tables"),
  S("restaurant", "Restaurant › Setup", "Dishes", "menu food items", "Setup>Dishes"),
  S("restaurant", "Restaurant › Setup", "Offers", "discount happy hour", "Setup>Offers"),
  S("restaurant", "Restaurant › Stock", "Stock", "inventory", "Stock"),
  S("restaurant", "Restaurant › Sales", "Restaurant sales", "report", "Sales"),
  S("restaurant", "Restaurant › Sales", "Best sellers", "popular dishes", "Sales"),
  S("restaurant", "Restaurant › Sales", "Discounts given", "", "Sales"),
  S("banquet", "Banquet › Events", "Next 2 weeks", "upcoming events", "Events"),
  S("banquet", "Banquet › Halls", "Halls", "hall setup", "Halls"),
  S("billing", "Billing › Bills", "Billing and check-out", "bill payment folio"),
  S("invoices", "Billing › Invoices", "Invoices and credit notes", "gst invoice refund"),
  S("tally", "Billing › Tally export", "1. Pick the dates", "accounts export"),
  S("tally", "Billing › Tally export", "2. Import into Tally", ""),
  S("tally", "Billing › Tally export", "Tally settings (set once)", "ledger names"),
  S("dayclose", "Day close and cash › Day close", "Closed days", "night audit"),
  S("approvals", "Day close and cash › Approvals", "Last 30 days", "approve discount refund"),
  S("cashhand", "Day close and cash › Cash handover", "Cash handover", "shift cash"),
  S("revenue", "Revenue › Overview", "Rooms booked, next 14 nights (%)", "occupancy forecast"),
  S("revenue", "Revenue › Overview", "Busiest days of the week", "demand"),
  S("revrules", "Revenue › Rules", "Lowest and highest rate", "floor ceiling price limit"),
  S("revrules", "Revenue › Rules", "Events and holidays", "festival demand"),
  S("revrules", "Revenue › Rules", "Nearby hotels' rates", "competitors"),
  S("revrules", "Revenue › Rules", "Accepted suggestions", ""),
  S("revreport", "Revenue › Revenue report", "Revenue by booking channel", "ota source"),
  S("revreport", "Revenue › Revenue report", "By room type", ""),
  S("reports", "Reports", "Where bookings come from", "channel source ota"),
  S("reports", "Reports", "Room performance", "adr revpar"),
  S("reports", "Reports", "Collected by each person", "cashier staff collection"),
  S("reports", "Reports", "How guests paid", "cash card upi payment mode"),
  S("reports", "Reports", "Money collected per day", "daily collection"),
  S("reports", "Reports", "GST invoices", "tax"),
  S("reports", "Reports", "Unpaid bills of guests in house", "dues pending outstanding"),
  S("rooms", "Hotel setup › Rooms and floors", "Add rooms", "floors new room"),
  S("rates", "Hotel setup › Rates and items", "Seasons and weekends", "season price weekend"),
  S("rates", "Hotel setup › Rates and items", "Stay rules", "minimum stay"),
  S("rates", "Hotel setup › Rates and items", "Meal plans", "breakfast"),
  S("rates", "Hotel setup › Rates and items", "Items you sell", "extras minibar laundry"),
  S("rates", "Hotel setup › Rates and items", "Commission you pay", "agent ota commission"),
  S("rates", "Hotel setup › Rates and items", "Companies", "corporate"),
  S("sites", "Hotel setup › Booking sites", "Connection", "channex ota channel manager"),
  S("sites", "Hotel setup › Booking sites", "Room types as the sites see them", "mapping"),
  S("sites", "Hotel setup › Booking sites", "Payments from the sites", ""),
  S("hotelstaff", "Hotel setup › Hotel and staff", "Hotel details", "name address gst logo"),
  S("hotelstaff", "Hotel setup › Hotel and staff", "Staff", "login roles invite add staff"),
  S("people", "People › Employees", "People", "employee"),
  S("hrleave", "People › Leave", "Recent and upcoming", "leave requests"),
  S("hrleave", "People › Leave", "Leave and lateness", ""),
  S("hrpayset", "People › Pay details", "Payroll rates", "pf esi epf tax salary law"),
  S("hrpayset", "People › Pay details", "Pay details", "salary bank"),
  S("hrsettings", "People › Shifts and settings", "Shifts and settings", "shift timing"),
  S("mywork", "My work", "This week", "my roster"),
  S("mywork", "My work", "My pay slips", "salary slip payslip"),
  S("mywork", "My work", "My last days", "attendance"),
  S("phonekeys", "Phone keys", "Staff phone keys", "ttlock mobile key"),
  S("phonekeys", "Phone keys", "Your TTLock account", "lock account login"),
  S("service", "Service › Report a problem", "Report a problem", "complaint lock issue"),
  S("lockcare", "Service › Lock care", "Change the lock batteries", "battery"),
  S("lockcare", "Service › Lock care", "Your 3-monthly lock check", "inspection"),
  S("lockcare", "Service › Lock care", "Blank card stock", "cards order"),
  S("lockcare", "Service › Lock care", "When were your locks installed?", "warranty amc"),
  S("svcrefer", "Service › Refer a hotel", "Your referrals", "reward"),
  S("platform", "All hotels", "Add a hotel", "new hotel module hms hls"),
  S("platform", "All hotels", "Alerts", ""),
  S("lookfeel", "Look and feel", "Look and feel", "theme colour dark"),
];

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

/** Sections whose heading, path or keywords contain every word typed. Only screens the person may open are offered. Best matches first. */
export function findSections(q: string, allowed: Set<string>, max = 6): Section[] {
  const words = norm(q).split(" ").filter(Boolean);
  if (!words.length || norm(q).length < 2) return [];
  const scored: { s: Section; n: number }[] = [];
  for (const s of SECTIONS) {
    if (!allowed.has(s.page)) continue;
    const head = norm(s.heading), path = norm(s.where), extra = norm(s.words ?? "");
    if (!words.every((w) => head.includes(w) || path.includes(w) || extra.includes(w))) continue;
    const n = (words.every((w) => head.includes(w)) ? 0 : words.some((w) => head.includes(w)) ? 1 : 2) + (head.startsWith(words[0]) ? 0 : 0.5);
    scored.push({ s, n });
  }
  return scored.sort((a, b) => a.n - b.n).slice(0, max).map((x) => x.s);
}
