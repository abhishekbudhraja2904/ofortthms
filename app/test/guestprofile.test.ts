import assert from "node:assert/strict";
import { emptyProfile, markBadges, occasionsInStay, prefLines, prepSuggestions, readNotes, readProfile, stayStats, suggestForStay, type GuestNote } from "../src/domain/guestProfile.ts";
import type { GuestVisit } from "../src/domain/types.ts";

const V = (o: Partial<GuestVisit>): GuestVisit => ({ reservation_id: Math.random().toString(), check_in: "2025-03-10", check_out: "2025-03-12", status: "checked_out", room_number: "204", type_name: "Deluxe", invoice_no: "I", total: 8000, ...o });
const N = (o: Partial<GuestNote>): GuestNote => ({ id: Math.random().toString(), kind: "note", team: null, body: "x", done: false, resolution: null, created_at: "2025-03-12T10:00:00Z", by: "Front", reservation_id: null, done_at: null, ...o });

// reading saved data is forgiving
{
  const p = readProfile({ prefs: { diet: "jain", floor: "high", quiet: true, pillows: " extra ", junk: 1, diet2: "x" }, occasions: [{ label: "Birthday", date: "05-09" }, { label: "Bad", date: "5/9" }, { date: "01-01" }], companions: "Wife", vip: true });
  assert.equal(p.prefs.diet, "jain"); assert.equal(p.prefs.pillows, "extra"); assert.equal(p.occasions.length, 1); assert.equal(p.vip, true);
  assert.deepEqual(readProfile(null), emptyProfile()); assert.deepEqual(readProfile({ prefs: [] }).prefs, {});
  assert.equal(readProfile({ prefs: { diet: "weird" } }).prefs.diet, undefined);
  assert.equal(readNotes([{ id: "a", body: "b" }, { id: 1 }, null]).length, 1);
}

// lines and tasks for the teams
{
  const p = readProfile({ prefs: { diet: "jain", allergies: "peanuts", floor: "high", quiet: true, pillows: "2 extra", temperature: "22 C", wake: "6:30", lateCheckout: true } });
  const lines = prefLines(p);
  assert.ok(lines.includes("Jain") && lines.includes("Allergic to peanuts") && lines.includes("Likes a high floor, a quiet room"));
  const prep = prepSuggestions(p);
  assert.ok(prep.some((x) => x.team === "restaurant" && /Jain, allergic to peanuts/.test(x.text)));
  assert.ok(prep.some((x) => x.team === "housekeeping" && /2 extra/.test(x.text)));
  assert.ok(prep.some((x) => x.team === "front_desk" && /high floor, a quiet room/.test(x.text)));
  assert.equal(prepSuggestions(emptyProfile()).length, 0);
}

// occasions, including a stay across New Year
{
  const p = readProfile({ occasions: [{ label: "Anniversary", date: "01-01" }, { label: "Birthday", date: "03-14" }] });
  assert.deepEqual(occasionsInStay(p, "2026-12-30", "2027-01-02").map((o) => o.label), ["Anniversary"]);
  assert.equal(occasionsInStay(p, "2026-05-01", "2026-05-03").length, 0);
  assert.equal(occasionsInStay(p, "2026-03-13", "2026-03-14")[0].day, "2026-03-14");
}

// stats
{
  const s = stayStats([V({}), V({ check_in: "2025-08-01", check_out: "2025-08-04", total: 12000 }), V({ status: "cancelled", total: null }), V({ status: "booked", total: null, check_in: "2027-01-01", check_out: "2027-01-03" })]);
  assert.equal(s.stays, 2); assert.equal(s.nights, 5); assert.equal(s.spend, 20000); assert.equal(s.avgSpend, 10000);
  assert.equal(s.lastVisit, "2025-08-04"); assert.equal(s.lastNights, 3); assert.equal(s.favouriteRoom, "204");
  assert.equal(stayStats([V({})]).favouriteRoom, null);
  assert.equal(stayStats([]).stays, 0);
}

// suggestions
{
  const p = readProfile({ prefs: { diet: "veg" }, occasions: [{ label: "Birthday", date: "03-14" }], companions: "Husband Arun" });
  const notes = [N({ kind: "issue", body: "AC was noisy" }), N({ kind: "issue", body: "Old", done: true, resolution: "fixed" }), N({ kind: "praise", body: "the paneer" }), N({ kind: "feedback", body: "slow checkout" }), N({ kind: "prep", body: "pillows" })];
  const tips = suggestForStay({ profile: p, notes, visits: [V({}), V({ check_in: "2025-08-01", check_out: "2025-08-04" }), V({ check_in: "2025-11-01", check_out: "2025-11-03" })], checkIn: "2026-03-13", checkOut: "2026-03-15", today: "2026-03-01" });
  const t = tips.map((x) => x.title);
  assert.ok(t.includes("Unresolved from before: AC was noisy")); assert.ok(!t.some((x) => /Old/.test(x)));
  assert.ok(t.includes("They enjoyed: the paneer")); assert.ok(t.includes("Feedback last time: slow checkout"));
  assert.ok(t.includes("Birthday falls during the stay")); assert.ok(t.includes("Tell the kitchen about their food preferences"));
  assert.ok(t.some((x) => /Third visit or more: 3 stays/.test(x))); assert.ok(t.includes("Usually stays in room 204")); assert.ok(t.includes("Travels with: Husband Arun"));
  assert.ok(!t.some((x) => /pillows/.test(x)));
  assert.equal(tips[0].tone, "act");
  // loyal and VIP
  assert.ok(suggestForStay({ profile: emptyProfile(), notes: [], visits: Array.from({ length: 5 }, (_, k) => V({ check_in: `2025-0${k + 1}-01`, check_out: `2025-0${k + 1}-03`, room_number: null })), checkIn: "2026-03-13", checkOut: "2026-03-15", today: "2026-03-01" }).some((x) => /Loyal guest: 5 stays/.test(x.title)));
  assert.ok(suggestForStay({ profile: readProfile({ vip: true }), notes: [], visits: [], checkIn: "2026-03-13", checkOut: "2026-03-15", today: "2026-03-01" }).some((x) => x.title === "VIP guest"));
  // a returning guest with an empty profile is asked to fill it
  assert.ok(suggestForStay({ profile: emptyProfile(), notes: [], visits: [V({}), V({ check_in: "2025-08-01", check_out: "2025-08-03", room_number: null })], checkIn: "2026-03-13", checkOut: "2026-03-15", today: "2026-03-01" }).some((x) => /nothing saved yet/.test(x.title)));
  // a new guest gets nothing
  assert.equal(suggestForStay({ profile: emptyProfile(), notes: [], visits: [], checkIn: "2026-03-13", checkOut: "2026-03-15", today: "2026-03-01" }).length, 0);
  // the booking being looked at is not counted as a past stay
  const cur = V({ status: "checked_in", check_in: "2026-03-13", check_out: "2026-03-15", total: null });
  assert.equal(suggestForStay({ profile: emptyProfile(), notes: [], visits: [cur], checkIn: "2026-03-13", checkOut: "2026-03-15", today: "2026-03-13" }).length, 0);
}

// badges
assert.deepEqual(markBadges({ visits: 3, vip: true, open_issues: 2, has_profile: true, notes: 4 }).map((b) => b.text), ["VIP", "Returning · 3 stays", "2 open issues"]);
assert.deepEqual(markBadges({ visits: 0, vip: false, open_issues: 0, has_profile: false, notes: 0 }), []);
assert.deepEqual(markBadges(undefined), []);
console.log("guestprofile: ok");
