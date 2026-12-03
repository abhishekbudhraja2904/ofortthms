// Reading pasted booking emails.
import assert from "node:assert/strict";
import { findDay, readBookingText, whatWasFound } from "../src/domain/pasteBooking.ts";

let passed = 0;
const t = (name: string, f: () => void) => {
  try { f(); passed++; console.log("ok  ", name); } catch (e) { console.log("FAIL", name, "\n   ", (e as Error).message); process.exitCode = 1; }
};
const types = [{ id: "dlx", name: "Deluxe" }, { id: "std", name: "Standard" }];

t("dates in the usual layouts", () => {
  assert.equal(findDay("Sat, 12 Dec 2026"), "2026-12-12");
  assert.equal(findDay("Dec 12, 2026"), "2026-12-12");
  assert.equal(findDay("2026-12-12"), "2026-12-12");
  assert.equal(findDay("05/01/2027"), "2027-01-05");
  assert.equal(findDay("3rd September 2027"), "2027-09-03");
  assert.equal(findDay("no date here"), undefined);
});

t("a Booking.com style email", () => {
  const r = readBookingText(`Booking.com\nBooking number: 4825193746\nGuest name: Mr. Rahul Verma\nCheck-in: Sat, 12 Dec 2026 (from 14:00)\nCheck-out: Mon, 14 Dec 2026\n2 adults\nDeluxe Double Room\nPrice per night: ₹ 3,200\nTotal price: ₹ 6,400\nPayment: Pay at the property`, types);
  assert.deepEqual([r.source, r.external_ref, r.name, r.check_in, r.check_out, r.adults, r.type_id, r.rate, r.paid_by_site],
    ["booking_com", "4825193746", "Rahul Verma", "2026-12-12", "2026-12-14", 2, "dlx", 3200, false]);
});

t("a prepaid MakeMyTrip style email, rate worked out from the total", () => {
  const r = readBookingText(`MakeMyTrip Hotel Booking Confirmation\nBooking ID: NH2026121234567\nGuest Name: Priya Sharma  Mobile: +91 98765 43210\nCheck In: 05/01/2027   Check Out: 07/01/2027\nStandard Room, Guests: 3\nTotal Amount INR 5,800 (Prepaid)`, types);
  assert.deepEqual([r.source, r.name, r.phone, r.check_in, r.check_out, r.adults, r.type_id, r.rate, r.rate_from_total, r.paid_by_site, r.paid_amount],
    ["makemytrip", "Priya Sharma", "+919876543210", "2027-01-05", "2027-01-07", 3, "std", 2900, true, true, 5800]);
  assert.ok(whatWasFound(r).check[0].startsWith("rate"));
});

t("unrelated text finds nothing and does not crash", () => {
  const r = readBookingText("hello, are you free on the weekend?", types);
  assert.equal(r.name, undefined); assert.equal(r.check_in, undefined); assert.equal(r.source, undefined);
  assert.deepEqual(whatWasFound(r).found, []);
});

console.log(`${passed} passed`);
