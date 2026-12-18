import assert from "node:assert/strict";
import { embedSnippet, freeForStay, webDatesProblem } from "../src/domain/booking.ts";

assert.equal(webDatesProblem("2026-12-18", "2026-12-18", "2026-12-19"), null);
assert.match(webDatesProblem("2026-12-18", "2026-12-17", "2026-12-19")!, /past/);
assert.match(webDatesProblem("2026-12-18", "2026-12-20", "2026-12-20")!, /after/);
assert.match(webDatesProblem("2026-12-18", "2026-12-20", "2027-02-20")!, /30 nights/);
assert.match(webDatesProblem("2026-12-18", "", "2026-12-20")!, /dates/);

const b = (ci: string, co: string, status = "booked") => ({ status, check_in: ci, check_out: co });
assert.equal(freeForStay(2, [], "2026-12-20", "2026-12-22"), 2, "nothing booked");
assert.equal(freeForStay(2, [b("2026-12-20", "2026-12-22")], "2026-12-20", "2026-12-22"), 1, "one booked");
assert.equal(freeForStay(2, [b("2026-12-20", "2026-12-21"), b("2026-12-21", "2026-12-22")], "2026-12-20", "2026-12-22"), 1, "two bookings on different nights leave one free each night");
assert.equal(freeForStay(2, [b("2026-12-21", "2026-12-22"), b("2026-12-21", "2026-12-23")], "2026-12-20", "2026-12-22"), 0, "a busy night makes the stay sold out");
assert.equal(freeForStay(2, [b("2026-12-18", "2026-12-20")], "2026-12-20", "2026-12-22"), 2, "the check-out day is free for the next guest");
assert.equal(freeForStay(2, [b("2026-12-20", "2026-12-22", "cancelled")], "2026-12-20", "2026-12-22"), 2, "cancelled bookings do not count");
assert.equal(freeForStay(0, [], "2026-12-20", "2026-12-22"), 0, "no rooms in service");
assert.ok(embedSnippet('https://x.example/#/book/abc"').includes("<iframe") && !embedSnippet('https://x.example/#/book/abc"').includes('abc""'), "the embed box is safe");
console.log("booking: ok");
