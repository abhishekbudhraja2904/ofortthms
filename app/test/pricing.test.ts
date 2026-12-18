import assert from "node:assert/strict";
import { nightRate, quote, quoteSummary, readPricing } from "../src/domain/pricing.ts";
const ok = (n: string, f: () => void) => { f(); console.log("ok  ", n); };
const P = readPricing({
  rules: [
    { id: "w", name: "Weekend", kind: "weekend", days: [5, 6], mode: "percent", value: 20 },
    { id: "s", name: "Diwali", kind: "season", from: "2026-11-08", to: "2026-11-10", mode: "fixed", value: 5000 },
    { id: "d", name: "New Year", kind: "season", from: "2026-12-28", to: "2027-01-02", yearly: true, mode: "add", value: 1000, typeId: "dlx" },
  ], meals: [] });
ok("no rules means the base rate", () => assert.equal(nightRate(2500, "2026-12-02", "std", readPricing(null)).rate, 2500));
ok("weekend percent", () => assert.equal(nightRate(2500, "2026-12-04", "std", P).rate, 3000)); // Fri
ok("weekday is normal", () => assert.equal(nightRate(2500, "2026-12-03", "std", P).rate, 2500));
ok("season beats weekend", () => assert.deepEqual(nightRate(2500, "2026-11-07", "std", P), { rate: 3000, label: "Weekend" })); // Sat, before season
ok("fixed season on a weekend", () => assert.equal(nightRate(2500, "2026-11-08", "std", P).rate, 5000)); // Sun
ok("room-type rule only for that type", () => { assert.equal(nightRate(4000, "2026-12-30", "dlx", P).rate, 5000); assert.equal(nightRate(2500, "2026-12-30", "std", P).rate, 2500); });
ok("yearly season wraps over New Year and repeats", () => { assert.equal(nightRate(4000, "2028-01-01", "dlx", P).rate, 5000); assert.equal(nightRate(4000, "2027-01-05", "dlx", P).rate, 4000); });
ok("quote adds up, meals added per night, average", () => {
  const q = quote(2500, "2026-12-03", "2026-12-06", "std", P, 400); // Thu, Fri, Sat
  assert.equal(q.total, 2900 + 3400 + 3400); assert.equal(q.average, 3233.33);
  assert.equal(quoteSummary(q), "1 night Normal rate (₹2,900) + 2 nights Weekend (₹3,400)");
});
ok("zero nights gives an empty quote", () => assert.equal(quote(2500, "2026-12-03", "2026-12-03", "std", P).average, 0));

// ---- stay rules ----
import { stayFor, stayProblem } from "../src/domain/pricing.ts";
{
  const pr = { rules: [], meals: [], stay: [
    { id: "a", name: "Min 3", from: "2026-12-20", to: "2026-12-24", minStay: 3 },
    { id: "b", name: "Closed", from: "2026-12-30", to: "2026-12-31", stopSell: true },
    { id: "c", name: "Suite only", typeId: "S", from: "2026-12-26", to: "2026-12-26", noArrival: true },
    { id: "d", name: "No leaving", from: "2027-01-05", to: "2027-01-05", noDeparture: true },
    { id: "e", name: "Max 2", from: "2027-01-10", to: "2027-01-15", maxStay: 2 },
    { id: "f", name: "Min 5 too", from: "2026-12-22", to: "2026-12-22", minStay: 5 },
  ] };
  const t = async (name: string, f: () => void) => { try { f(); console.log("ok  ", name); } catch (e) { console.log("FAIL", name, "\n   ", (e as Error).message); process.exitCode = 1; } };
  await t("stay rules: the longest minimum wins when rules overlap", () => { assert.equal(stayFor("2026-12-22", "D", pr).minStay, 5); assert.equal(stayFor("2026-12-21", "D", pr).minStay, 3); });
  await t("stay rules: no rules means no limits", () => { const l = stayFor("2026-11-01", "D", pr); assert.deepEqual(l, { minStay: 1, maxStay: 0, stopSell: false, noArrival: false, noDeparture: false }); });
  await t("stay rules: a 2 night stay under a 3 night minimum is a problem", () => { assert.match(stayProblem("2026-12-20", "2026-12-22", "D", pr), /Minimum stay is 3/); assert.equal(stayProblem("2026-12-20", "2026-12-23", "D", pr), ""); });
  await t("stay rules: the minimum counts from the arrival night", () => { assert.equal(stayProblem("2026-12-19", "2026-12-21", "D", pr), ""); });
  await t("stay rules: stop sell blocks any night inside the stay", () => { assert.equal(stayProblem("2026-12-29", "2027-01-01", "D", pr), "Not available for these dates."); });
  await t("stay rules: a rule for one type leaves the others alone", () => { assert.match(stayProblem("2026-12-26", "2026-12-28", "S", pr), /cannot arrive/); assert.equal(stayProblem("2026-12-26", "2026-12-28", "D", pr), ""); });
  await t("stay rules: no departure blocks the check-out day", () => { assert.match(stayProblem("2027-01-03", "2027-01-05", "D", pr), /cannot leave/); assert.equal(stayProblem("2027-01-03", "2027-01-04", "D", pr), ""); });
  await t("stay rules: a longest stay is kept", () => { assert.match(stayProblem("2027-01-10", "2027-01-13", "D", pr), /Maximum stay is 2/); });
  await t("stay rules: old pricing without stay works", () => { assert.equal(stayProblem("2026-12-20", "2026-12-21", "D", { rules: [], meals: [] }), ""); assert.deepEqual(readPricing({}).stay, []); });
}
