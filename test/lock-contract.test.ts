// Run: node --experimental-strip-types test/lock-contract.test.ts
// Exercises HttpLockProvider against the mock helper. The same test should pass
// against the real helper once Stage 0.2 is done (minus the mock-only switch).
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { HttpLockProvider } from "../lock/http-provider.ts";
import type { LockError } from "../lock/types.ts";

const PORT = 8799, TOKEN = "t";
const server = spawn("node", ["helper-mock/server.mjs"], { env: { ...process.env, PORT: String(PORT), HELPER_TOKEN: TOKEN }, stdio: "pipe" });
await new Promise((r) => server.stdout!.once("data", r));
const base = `http://127.0.0.1:${PORT}`;
const lock = new HttpLockProvider(base, TOKEN);

const req = {
  reference: "stay-1-room-204", cardType: "guest" as const, room: "204", lockNo: "01020204", dai: 7, holder: "N. Iyer",
  validFrom: "2026-11-28T14:00:00+05:30", validUntil: "2026-11-30T12:00:00+05:30", issuedBy: "Aman",
};

try {
  assert.equal((await lock.status()).encoderConnected, true);

  const a = await lock.issueCard(req);
  const b = await lock.issueCard(req); // same reference
  assert.equal(a.cardId, b.cardId, "issue is idempotent");
  assert.equal(a.status, "active");
  assert.equal(a.verified, true, "card is read back before it is reported as issued");
  assert.match(a.encoderCardId!, /^[0-9A-F]{8}$/);
  assert.equal(a.dai, 7);
  assert.ok(a.cardSlot! >= 0 && a.cardSlot! <= 15, "helper picks a card slot");

  const rep = await lock.replaceCard({ ...req, reference: "stay-1-room-204-r1", oldCardId: a.cardId, reason: "Guest lost the card" });
  assert.equal(rep.cancelled.card.status, "cancelled");
  assert.equal(rep.cancelled.lockEnforcement, "unconfirmed", "never claim instant cancel");
  assert.equal(rep.newCard.status, "active");

  await assert.rejects(lock.issueCard({ ...req, reference: "x", validUntil: req.validFrom }), (e: LockError) => e.code === "INVALID_REQUEST");
  const bad_ = (over: object) => lock.issueCard({ ...req, reference: "v-" + Math.random(), ...over });
  await assert.rejects(bad_({ lockNo: "123" }), (e: LockError) => e.code === "INVALID_REQUEST");
  await assert.rejects(bad_({ lockNo: undefined }), (e: LockError) => e.code === "INVALID_REQUEST");
  await assert.rejects(bad_({ dai: 256 }), (e: LockError) => e.code === "INVALID_REQUEST");
  await assert.rejects(bad_({ dai: undefined }), (e: LockError) => e.code === "INVALID_REQUEST");
  await assert.rejects(bad_({ cardSlot: 16 }), (e: LockError) => e.code === "INVALID_REQUEST");

  // staff cards: floor, building and master
  const staffReq = { reference: "staff-1", cardType: "staff" as const, staffKind: "floor" as const, building: 1, floor: 2, holder: "Housekeeping", validFrom: req.validFrom, validUntil: req.validUntil, issuedBy: "Aman" };
  const fl = await lock.issueCard(staffReq);
  assert.equal(fl.cardType, "staff"); assert.equal(fl.verified, true);
  assert.equal((await lock.issueCard(staffReq)).cardId, fl.cardId, "staff card issue is idempotent");
  assert.equal((await lock.issueCard({ ...staffReq, reference: "staff-m", cardType: "master", staffKind: undefined, building: undefined, floor: undefined })).cardType, "master");
  await assert.rejects(lock.issueCard({ ...staffReq, reference: "staff-bad", building: 16 }), (e: LockError) => e.code === "INVALID_REQUEST");
  await assert.rejects(lock.issueCard({ ...staffReq, reference: "staff-bad2", floor: 99 }), (e: LockError) => e.code === "INVALID_REQUEST");

  // lost-card card: never claims the lock already refuses the key
  const lost = await lock.writeLostCard({ reference: "lost-1", dai: 8, validFrom: req.validFrom, lostCardIds: [a.encoderCardId!] });
  assert.equal(lost.lockEnforcement, "unconfirmed");
  assert.equal((await lock.writeLostCard({ reference: "lost-1", dai: 8, validFrom: req.validFrom, lostCardIds: [a.encoderCardId!] })).encoderCardId, lost.encoderCardId, "lost-card write is idempotent");
  await assert.rejects(lock.writeLostCard({ reference: "lost-2", dai: 8, validFrom: req.validFrom, lostCardIds: [] }), (e: LockError) => e.code === "INVALID_REQUEST");

  // a card that does not read back is reported, not handed over
  await fetch(base + "/v1/_mock/verify-fail", { method: "POST", headers: { Authorization: `Bearer ${TOKEN}` } });
  await assert.rejects(bad_({ reference: "vf" }), (e: LockError) => e.code === "CARD_VERIFY_FAILED");
  assert.equal((await lock.listCards()).some((c) => c.reference === "vf"), false, "failed write leaves no card behind");

  await assert.rejects(lock.cancelCard("nope", "x"), (e: LockError) => e.code === "CARD_NOT_FOUND");

  await fetch(base + "/v1/_mock/encoder", { method: "POST", headers: { Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify({ connected: false }) });
  await assert.rejects(lock.issueCard({ ...req, reference: "y" }), (e: LockError) => e.code === "ENCODER_NOT_CONNECTED");

  const bad = new HttpLockProvider(base, "wrong");
  await assert.rejects(bad.status());

  assert.equal((await lock.listCards()).length, 4);

  // at most 16 cards a minute
  await fetch(base + "/v1/_mock/encoder", { method: "POST", headers: { Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify({ connected: true }) });
  let limited: LockError | undefined;
  for (let i = 0; i < 20 && !limited; i++) { try { await lock.issueCard({ ...req, reference: "burst-" + i }); } catch (e) { limited = e as LockError; } }
  assert.equal(limited?.code, "RATE_LIMITED");
  {
  // Card desk: read and erase act on the card that is on the encoder (the newest one in the mock).
  const seen = await lock.readCard();
  const made = (await lock.listCards()).find((c) => c.encoderCardId === seen.encoderCardId)!;
  assert.ok(made); assert.equal(seen.encoderCardId, made.encoderCardId);
  const gone = await lock.eraseCard();
  assert.equal(gone.erased, true); assert.equal(gone.encoderCardId, made.encoderCardId);
  const after = (await lock.listCards()).find((c) => c.cardId === made.cardId);
  assert.equal(after?.status, "cancelled");
}
console.log("lock contract: all checks passed");
} finally {
  server.kill();
}
const offline = new HttpLockProvider("http://127.0.0.1:1", "t");
await assert.rejects(offline.status(), (e: LockError) => e.code === "HELPER_UNREACHABLE");
console.log("helper-down case: passed");
