// Owner view: what counts as "needs you" and "keep an eye on".
import assert from "node:assert/strict";
import { ownerAlerts, type AlertInput } from "../src/domain/ownerAlerts.ts";

let failed = 0;
const t = (name: string, f: () => void) => { try { f(); console.log("ok  ", name); } catch (e) { failed++; console.log("FAIL", name, "\n   ", (e as Error).message); process.exitCode = 1; } };
const NOW = Date.parse("2030-01-10T12:00:00+05:30");
const base = (): AlertInput => ({ today: "2030-01-10", now: NOW, graceMin: 30, flags: [], approvals: [], dayCloses: [], board: [], balances: {}, tickets: [], ids: [], hk: [] });
const room = (n: string, stay: string | null, out: string | null): any => ({ room_id: "r" + n, number: n, status: stay ? "in_house" : "ready", stay_id: stay, expected_out_at: out });

t("a quiet day has nothing to show", () => {
  const a = ownerAlerts(base());
  assert.equal(a.needs.length + a.watch.length, 0);
});
t("approvals, a recent cash shortfall and a missed day close need the owner", () => {
  const x = base();
  x.approvals = [{ id: "1", kind: "refund", summary: "Refund ₹1,200", status: "pending" } as any, { id: "2", kind: "void", summary: "Void", status: "approved" } as any];
  x.flags = [{ kind: "cash_difference", at: "2030-01-09T20:00:00+05:30", amount: -500, text: "", who: "Ravi" }, { kind: "cash_difference", at: "2030-01-05T20:00:00+05:30", amount: -900, text: "", who: "Old" }, { kind: "cash_difference", at: "2030-01-10T10:00:00+05:30", amount: 200, text: "", who: "Extra" }];
  x.dayCloses = [{ business_date: "2030-01-08" } as any];
  const a = ownerAlerts(x);
  assert.deepEqual(a.needs.map((n) => n.go), ["approvals", "cashhand", "dayclose"]);
  assert.match(a.needs[0].title, /^1 approval waiting/);
  assert.match(a.needs[1].title, /500/);
});
t("a hotel that never used day close is not nagged; a closed yesterday is fine", () => {
  const x = base(); x.dayCloses = [];
  assert.equal(ownerAlerts(x).needs.length, 0);
  x.dayCloses = [{ business_date: "2030-01-09" } as any];
  assert.equal(ownerAlerts(x).needs.length, 0);
});
t("owing guests, late check-outs, cheap bookings, urgent repairs, missing IDs and long-dirty rooms are watched", () => {
  const x = base();
  x.board = [room("101", "s1", "2030-01-10T11:00:00+05:30"), room("102", "s2", "2030-01-10T11:45:00+05:30"), room("103", "s3", "2030-01-11T11:00:00+05:30")];
  x.balances = { s1: 1500, s2: 0, s3: 900 };   // s3 owes but leaves tomorrow: not shown
  x.flags = [{ kind: "below_rate", at: "2030-01-08T10:00:00+05:30", amount: 1500, text: "", who: null }];
  x.tickets = [{ title: "AC", room_number: "102", priority: "urgent", status: "open" } as any, { title: "TV", priority: "urgent", status: "done" } as any];
  x.ids = [{ has_id: false } as any, { has_id: true } as any];
  x.hk = [{ room_number: "204", status: "todo", created_at: "2030-01-10T09:00:00+05:30" } as any, { room_number: "205", status: "todo", created_at: "2030-01-10T11:00:00+05:30" } as any];
  const w = Object.fromEntries(ownerAlerts(x).watch.map((a) => [a.key, a.value]));
  assert.equal(w.owe, "1 · ₹1,500");
  assert.equal(w.late, "1 · room 101");   // 102 is still inside the 30-minute grace
  assert.equal(w.cheap, "1 this week");
  assert.equal(w.fix, "1 · AC in 102");
  assert.equal(w.ids, "1 guest");
  assert.equal(w.dirty, "room 204");
});
