// In-browser stand-in for the helper, for the dev build and screen tests. Follows the same rules
// as helper-mock/server.mjs and docs/helper-contract.md (v1.1).
import { LockError } from "./types.ts";
import type {
  Card, CancelResult, IssueCardRequest, LockProvider, LockStatus, LostCardRequest, LostCardResult,
  ReplaceCardRequest, ReplaceResult, CardInfo, EraseResult,
} from "./types.ts";

export class MemoryLockProvider implements LockProvider {
  encoderConnected = true;
  /** Test switch: the next write fails its read-back check. */
  failNextVerify = false;
  private cards: Card[] = [];
  private byRef = new Map<string, Card>();
  private slot = 0;
  private recent: number[] = [];
  private n = 0;
  /** The card lying on the demo encoder: the last one written, until it is erased. */
  private onEncoder: Card | null = null;
  private now: () => number;
  constructor(now: () => number = () => Date.now()) { this.now = now; }

  async status(): Promise<LockStatus> {
    return { provider: "memory", version: "1.1.0", encoderConnected: this.encoderConnected, encoderModel: "DEMO-ENC", lockSoftwareReachable: true };
  }

  private cardId(): string { return (0xA10000 + ++this.n * 7).toString(16).toUpperCase().padStart(8, "0"); }

  private need() { if (!this.encoderConnected) throw new LockError("ENCODER_NOT_CONNECTED", "The card encoder is not connected."); }

  private throttle() {
    const t = this.now();
    this.recent = this.recent.filter((x) => t - x < 60000);
    if (this.recent.length >= 16) throw new LockError("RATE_LIMITED", "The encoder takes at most 16 cards a minute. Wait a moment.");
    this.recent.push(t);
  }

  async issueCard(r: IssueCardRequest): Promise<Card> {
    const existing = this.byRef.get(r.reference);
    if (existing) return existing;
    if (r.cardType === "guest") {
      if (!r.room) throw new LockError("INVALID_REQUEST", "guest cards need a room");
      if (!/^\d{8}$/.test(r.lockNo ?? "")) throw new LockError("INVALID_REQUEST", "guest cards need the room's 8-digit lock number");
      if (!Number.isInteger(r.dai) || r.dai! < 0 || r.dai! > 255) throw new LockError("INVALID_REQUEST", "dai must be a whole number from 0 to 255");
    }
    if (r.cardType === "staff") {
      if (r.staffKind !== "floor" && r.staffKind !== "building") throw new LockError("INVALID_REQUEST", "staff cards need staffKind floor or building");
      if (!Number.isInteger(r.building) || r.building! < 0 || r.building! > 15) throw new LockError("INVALID_REQUEST", "building must be a whole number from 0 to 15");
      if (r.staffKind === "floor" && (!Number.isInteger(r.floor) || r.floor! < 0 || r.floor! > 98)) throw new LockError("INVALID_REQUEST", "floor must be a whole number from 0 to 98");
    }
    if (r.cardSlot !== undefined && (!Number.isInteger(r.cardSlot) || r.cardSlot < 0 || r.cardSlot > 15)) throw new LockError("INVALID_REQUEST", "cardSlot must be 0 to 15");
    if (!(Date.parse(r.validUntil) > Date.parse(r.validFrom))) throw new LockError("INVALID_REQUEST", "validUntil must be after validFrom");
    this.need(); this.throttle();
    if (this.failNextVerify) { this.failNextVerify = false; throw new LockError("CARD_VERIFY_FAILED", "The card did not read back correctly. Try again with a fresh card."); }
    const slot = r.cardSlot ?? this.slot++ % 16;
    const card: Card = {
      cardId: "card-" + this.n, reference: r.reference, cardType: r.cardType, room: r.room, area: r.area, lockNo: r.lockNo, dai: r.dai,
      cardSlot: slot, holder: r.holder, validFrom: r.validFrom, validUntil: r.validUntil, issuedBy: r.issuedBy,
      issuedAt: new Date(this.now()).toISOString(), status: "active", encoderCardId: this.cardId(), verified: true,
    };
    this.cards.unshift(card); this.byRef.set(r.reference, card); this.onEncoder = card;
    return card;
  }

  async cancelCard(cardId: string, reason: string): Promise<CancelResult> {
    const card = this.cards.find((c) => c.cardId === cardId);
    if (!card) throw new LockError("CARD_NOT_FOUND", "No such card");
    if (card.status === "active") { card.status = "cancelled"; card.cancelledAt = new Date(this.now()).toISOString(); card.cancelReason = reason; }
    return { card, lockEnforcement: "unconfirmed" };
  }

  async replaceCard(r: ReplaceCardRequest): Promise<ReplaceResult> {
    if (!this.cards.some((c) => c.cardId === r.oldCardId)) throw new LockError("CARD_NOT_FOUND", "Old card not found");
    const newCard = await this.issueCard(r);
    return { newCard, cancelled: await this.cancelCard(r.oldCardId, r.reason) };
  }

  async writeLostCard(r: LostCardRequest): Promise<LostCardResult> {
    if (!r.lostCardIds?.length) throw new LockError("INVALID_REQUEST", "lostCardIds is required");
    if (!Number.isInteger(r.dai) || r.dai < 0 || r.dai > 255) throw new LockError("INVALID_REQUEST", "dai must be a whole number from 0 to 255");
    this.need(); this.throttle();
    return { reference: r.reference, encoderCardId: this.cardId(), lostCardIds: r.lostCardIds, lockEnforcement: "unconfirmed" };
  }

  async readCard(): Promise<CardInfo> {
    this.need();
    const c = this.onEncoder;
    if (!c) throw new LockError("NO_CARD_ON_ENCODER", "No card on the encoder.");
    const kind = c.cardType === "staff" ? (c.area?.toLowerCase().includes("floor") ? "floor" : "building") : c.cardType;
    const names: Record<string, string> = { guest: "Guest card", master: "Master card", floor: "Floor card", building: "Building card", checkout: "Check-out card" };
    return {
      encoderCardId: c.encoderCardId ?? "", kind: kind as CardInfo["kind"], kindName: names[kind] ?? "Card",
      lockNo: c.cardType === "guest" ? c.lockNo : undefined, validUntil: c.cardType === "guest" ? c.validUntil : undefined,
      record: { reference: c.reference, holder: c.holder, area: c.area, status: c.status, room: c.room },
    };
  }

  async eraseCard(): Promise<EraseResult> {
    this.need();
    const c = this.onEncoder;
    if (!c) throw new LockError("NO_CARD_ON_ENCODER", "No card on the encoder.");
    if (c.status === "active") { c.status = "cancelled"; c.cancelledAt = new Date(this.now()).toISOString(); c.cancelReason = "Card erased"; }
    this.onEncoder = null;
    return { encoderCardId: c.encoderCardId ?? "", erased: true };
  }

  async listCards(opts?: { since?: string }): Promise<Card[]> {
    return opts?.since ? this.cards.filter((c) => c.issuedAt > opts.since!) : [...this.cards];
  }
}
