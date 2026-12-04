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
