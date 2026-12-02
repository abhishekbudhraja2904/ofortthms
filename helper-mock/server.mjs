// Development stand-in for the Windows helper. Same HTTP contract as the real one
// (docs/helper-contract.md), with a fake encoder. Run: node helper-mock/server.mjs
import http from "node:http";
import { randomUUID } from "node:crypto";

const PORT = Number(process.env.PORT ?? 8765);
const TOKEN = process.env.HELPER_TOKEN ?? "dev-token";
const state = { encoderConnected: true, failNextVerify: false, cards: [], byRef: new Map(), recent: [], slot: 0, n: 0 };
const nextEncoderId = () => (0xA10000 + ++state.n * 7).toString(16).toUpperCase().padStart(8, "0");
// The real encoder takes at most 16 cards in one minute.
function throttle() {
  const t = Date.now(); state.recent = state.recent.filter((x) => t - x < 60000);
  if (state.recent.length >= 16) return true;
  state.recent.push(t); return false;
}

const send = (res, code, body) => {
  res.writeHead(code, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  });
  res.end(JSON.stringify(body));
};
const fail = (res, code, errCode, message) => send(res, code, { error: { code: errCode, message } });

const readBody = (req) => new Promise((ok) => {
  let s = ""; req.on("data", (c) => (s += c)); req.on("end", () => { try { ok(JSON.parse(s || "{}")); } catch { ok(null); } });
});

function validateIssue(b) {
  if (!b || !b.reference || !b.holder || !b.issuedBy || !b.validFrom || !b.validUntil) return "reference, holder, issuedBy, validFrom, validUntil are required";
  if (!["guest", "staff", "master", "checkout"].includes(b.cardType)) return "cardType must be guest, staff, master or checkout";
  if (b.cardType === "guest") {
    if (!b.room) return "guest cards need a room";
    if (!/^\d{8}$/.test(b.lockNo ?? "")) return "guest cards need the room's 8-digit lockNo";
    if (!Number.isInteger(b.dai) || b.dai < 0 || b.dai > 255) return "dai must be a whole number from 0 to 255";
  }
  if (b.cardType === "staff") {
    if (!["floor", "building"].includes(b.staffKind)) return "staff cards need staffKind floor or building";
    if (!Number.isInteger(b.building) || b.building < 0 || b.building > 15) return "building must be a whole number from 0 to 15";
    if (b.staffKind === "floor" && (!Number.isInteger(b.floor) || b.floor < 0 || b.floor > 98)) return "floor must be a whole number from 0 to 98";
  }
  if (b.cardSlot !== undefined && (!Number.isInteger(b.cardSlot) || b.cardSlot < 0 || b.cardSlot > 15)) return "cardSlot must be 0 to 15";
  if (!(Date.parse(b.validUntil) > Date.parse(b.validFrom))) return "validUntil must be after validFrom";
  return null;
}

function issue(b) {
  const existing = state.byRef.get(b.reference);
  if (existing) return existing; // idempotent
  const card = {
    cardId: randomUUID(), reference: b.reference, cardType: b.cardType, room: b.room, area: b.area,
    lockNo: b.lockNo, dai: b.dai, cardSlot: b.cardSlot ?? state.slot++ % 16, encoderCardId: nextEncoderId(), verified: true,
    holder: b.holder, validFrom: b.validFrom, validUntil: b.validUntil, issuedBy: b.issuedBy,
    issuedAt: new Date().toISOString(), status: "active",
  };
  state.cards.unshift(card); state.byRef.set(b.reference, card);
  return card;
}

function cancel(cardId, reason) {
  const card = state.cards.find((c) => c.cardId === cardId);
  if (!card) return null;
  if (card.status === "active") { card.status = "cancelled"; card.cancelledAt = new Date().toISOString(); card.cancelReason = reason; }
  // Never claim the lock has already refused the card; that is unconfirmed.
  return { card, lockEnforcement: "unconfirmed" };
}

http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") return send(res, 204, {});
  if (req.headers.authorization !== `Bearer ${TOKEN}`) return fail(res, 401, "INVALID_REQUEST", "Bad or missing token");
  const url = new URL(req.url, "http://x");
  const key = `${req.method} ${url.pathname}`;

  if (key === "GET /v1/status")
    return send(res, 200, { provider: "mock", version: "0.1.0", encoderConnected: state.encoderConnected, encoderModel: "MOCK-ENC-1", lockSoftwareReachable: true });

  // Test switch so the UI's "encoder not connected" path can be exercised.
  if (key === "POST /v1/_mock/verify-fail") { state.failNextVerify = true; return send(res, 200, {}); }
  if (key === "POST /v1/_mock/encoder") { const b = await readBody(req); state.encoderConnected = !!b?.connected; return send(res, 200, { encoderConnected: state.encoderConnected }); }

  if (key === "GET /v1/cards") {
    const since = url.searchParams.get("since");
    return send(res, 200, since ? state.cards.filter((c) => c.issuedAt > since) : state.cards);
  }

  if (req.method === "POST" && ["/v1/cards/issue", "/v1/cards/cancel", "/v1/cards/replace", "/v1/cards/lost"].includes(url.pathname)) {
    const b = await readBody(req);
    if (b === null) return fail(res, 400, "INVALID_REQUEST", "Body is not valid JSON");
    if (url.pathname !== "/v1/cards/cancel" && !state.encoderConnected) return fail(res, 409, "ENCODER_NOT_CONNECTED", "Card encoder is not connected");

    // A retry with a reference we already wrote returns that card without touching the encoder again.
    const writes = url.pathname === "/v1/cards/issue" || url.pathname === "/v1/cards/replace" || url.pathname === "/v1/cards/lost";
    const repeat = writes && b.reference && state.byRef.has(b.reference);
    if (writes && !repeat) {
      if (url.pathname === "/v1/cards/lost") {
        if (!Array.isArray(b.lostCardIds) || !b.lostCardIds.length || !b.reference) return fail(res, 400, "INVALID_REQUEST", "reference and lostCardIds are required");
        if (!Number.isInteger(b.dai) || b.dai < 0 || b.dai > 255) return fail(res, 400, "INVALID_REQUEST", "dai must be a whole number from 0 to 255");
      } else {
        const err = validateIssue(b); if (err) return fail(res, 400, "INVALID_REQUEST", err);
      }
      if (throttle()) return fail(res, 429, "RATE_LIMITED", "The encoder takes at most 16 cards a minute");
      if (state.failNextVerify) { state.failNextVerify = false; return fail(res, 502, "CARD_VERIFY_FAILED", "The card did not read back correctly"); }
    }
    if (url.pathname === "/v1/cards/lost") {
      if (repeat) return send(res, 200, state.byRef.get(b.reference));
      const out = { reference: b.reference, encoderCardId: nextEncoderId(), lostCardIds: b.lostCardIds, lockEnforcement: "unconfirmed" };
      state.byRef.set(b.reference, out); return send(res, 200, out);
    }
    if (url.pathname === "/v1/cards/issue") return send(res, 200, issue(b));
    if (url.pathname === "/v1/cards/cancel") {
      const r = b.cardId && cancel(b.cardId, b.reason ?? "");
      return r ? send(res, 200, r) : fail(res, 404, "CARD_NOT_FOUND", "No such card");
    }
    const err = validateIssue(b) ?? (!b.oldCardId || !b.reason ? "oldCardId and reason are required" : null);
    if (err) return fail(res, 400, "INVALID_REQUEST", err);
    if (!state.cards.some((c) => c.cardId === b.oldCardId)) return fail(res, 404, "CARD_NOT_FOUND", "Old card not found");
    const newCard = issue(b);
    return send(res, 200, { newCard, cancelled: cancel(b.oldCardId, b.reason) });
  }
  if (req.method === "POST" && (url.pathname === "/v1/cards/read" || url.pathname === "/v1/cards/erase")) {
    if (!state.encoderConnected) return fail(res, 409, "ENCODER_NOT_CONNECTED", "Card encoder is not connected");
    const c = state.cards.find((x) => x.status === "active");
    if (!c) return fail(res, 409, "NO_CARD_ON_ENCODER", "No card on the encoder");
    if (url.pathname === "/v1/cards/erase") { cancel(c.cardId, "Card erased"); return send(res, 200, { encoderCardId: c.encoderCardId, erased: true }); }
    const kind = c.cardType === "staff" ? "floor" : c.cardType;
    return send(res, 200, { encoderCardId: c.encoderCardId, kind, kindName: kind + " card", lockNo: c.lockNo, validUntil: c.validUntil,
      record: { reference: c.reference, holder: c.holder, area: c.area, status: c.status, room: c.room } });
  }
  fail(res, 404, "INVALID_REQUEST", "Unknown route");
}).listen(PORT, "127.0.0.1", () => console.log(`mock helper on http://127.0.0.1:${PORT} (token: ${TOKEN})`));
