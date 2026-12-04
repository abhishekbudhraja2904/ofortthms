import assert from "node:assert/strict";
import { parseCsv, readBookingsCsv, readDate } from "../src/domain/importCsv.ts";
const ok = (n: string, f: () => void) => { f(); console.log("ok  ", n); };
const types = [{ id: "s", name: "Standard", base_rate: 2500 }, { id: "d", name: "Deluxe", base_rate: 4000 }];
ok("csv: quotes, commas inside quotes, line breaks, BOM, semicolons", () => {
  assert.deepEqual(parseCsv('﻿a,b\r\n"x, y","say ""hi"""\r\n\r\n"line\nbreak",z'), [["a", "b"], ["x, y", 'say "hi"'], ["line\nbreak", "z"]]);
  assert.deepEqual(parseCsv("a;b\n1;2"), [["a", "b"], ["1", "2"]]);
});
ok("dates in the common shapes", () => {
  assert.equal(readDate("2026-12-08", 2026), "2026-12-08"); assert.equal(readDate("08/12/2026", 2026), "2026-12-08");
  assert.equal(readDate("8-12-26", 2026), "2026-12-08"); assert.equal(readDate("8 Dec 2026", 2026), "2026-12-08");
  assert.equal(readDate("8th Dec", 2026), "2026-12-08"); assert.equal(readDate("31/02/2026", 2026), null); assert.equal(readDate("soon", 2026), null);
});
ok("bookings: columns found by name, rate defaults to the room type, problems explained", () => {
  const csv = "Guest Name,Mobile,Arrival,Departure,Category,Price,Channel\nRavi,98100,2026-12-20,2026-12-22,standard,\"₹2,800\",Booking.com\nMeera,,21/12/2026,23/12/2026,Deluxe,,Phone\nBad,,2026-12-25,2026-12-24,Suite,x,\n,,nope,2026-12-24,Standard,,";
  const r = readBookingsCsv(csv, types, "2026-12-04");
  assert.equal(r.missing.length, 0); assert.equal(r.rows.length, 4);
  assert.equal(r.rows[0].booking?.nightly_rate, 2800); assert.equal(r.rows[0].booking?.source, "booking_com"); assert.equal(r.rows[0].booking?.guest.phone, "98100");
  assert.equal(r.rows[1].booking?.nightly_rate, 4000); assert.equal(r.rows[1].booking?.check_in, "2026-12-21");
  assert.equal(r.rows[2].booking, null); assert.match(r.rows[2].problems.join("|"), /after check-in/); assert.match(r.rows[2].problems.join("|"), /room type "Suite"/);
  assert.match(r.rows[3].problems.join("|"), /guest name is empty/);
});
ok("a file without the needed columns says which", () => {
  const r = readBookingsCsv("Name,Phone\nRavi,1", types, "2026-12-04");
  assert.deepEqual(r.missing, ["check-in", "check-out"]);
});
ok("one room type is assumed when the column is missing", () => {
  const r = readBookingsCsv("name,check-in,check-out\nRavi,2026-12-20,2026-12-21", [types[0]], "2026-12-04");
  assert.equal(r.rows[0].booking?.room_type_id, "s");
});
