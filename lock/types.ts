// The one interface the HMS uses to talk to door locks.
// Implementations: MockLockProvider (development), HttpLockProvider (talks to the
// front-desk helper, which in turn calls the lock maker's official API).

export type CardType = "guest" | "staff" | "master" | "checkout";
export type CardStatus = "active" | "cancelled" | "expired";

export interface IssueCardRequest {
  /** Idempotency key. Issuing twice with the same reference returns the same card. */
  reference: string;
  cardType: CardType;
  /** Room number for guest cards; omit for staff/master. */
  room?: string;
  /** Guest cards: the room's 8-digit lock number from the lock maker's system. */
  lockNo?: string;
  /** Guest cards: 0-255. All keys of one stay share it; a replacement key gets a different one. */
  dai?: number;
  /** 0-15. Leave out and the helper picks one (it rotates and rate-limits: at most 16 cards a minute). */
  cardSlot?: number;
  deadbolt?: boolean;      // default true
  publicDoors?: boolean;   // default true
  /** Free-text area for staff/master cards, e.g. "Floor 2 rooms", "All floors". */
  area?: string;
  /** Staff cards: which kind to write. cardType "master" writes a master card and needs none of the fields below. */
  staffKind?: "floor" | "building";
  /** Floor and building cards: building 0-15. Floor cards also need floor 0-98. */
  building?: number;
  floor?: number;
  /** Staff and master cards: the hours of the day the card works, "HH:MM". Default 00:00 to 23:59. */
  hoursFrom?: string;
  hoursTo?: string;
  holder: string;
  /** ISO 8601 with offset, hotel local time. */
  validFrom: string;
  validUntil: string;
  issuedBy: string;
}

export interface Card {
  cardId: string;
  reference: string;
  cardType: CardType;
  room?: string;
  area?: string;
  lockNo?: string;
  dai?: number;
  cardSlot?: number;
  holder: string;
  validFrom: string;
  validUntil: string;
  issuedBy: string;
  issuedAt: string;
  /** Guest cards: the 8-character card ID read back from the encoder after writing. */
  encoderCardId?: string;
  /** True only when the helper read the card back and it matched what it wrote. */
  verified?: boolean;
  status: CardStatus;
  cancelledAt?: string;
  cancelReason?: string;
}

/**
 * How sure we are that the lock itself now refuses a cancelled card.
 * Offline locks may keep accepting an old card until the replacement is used
 * or the lock is synced. Behaviour is to be confirmed with the lock maker, so
 * the HMS must NEVER present a cancel as instant.
 */
export type LockEnforcement = "unconfirmed" | "confirmed_by_lock_maker_behaviour";

export interface CancelResult {
  card: Card;
  lockEnforcement: LockEnforcement;
}

export interface ReplaceCardRequest extends IssueCardRequest {
  oldCardId: string;
  reason: string;
}

export interface ReplaceResult {
  newCard: Card;
  cancelled: CancelResult;
}

/** A "lost card" card: shown at a door, it makes the lock refuse the listed cards. */
export interface LostCardRequest {
  reference: string;
  dai: number;
  cardSlot?: number;
  validFrom: string;
  /** Encoder card IDs (from Card.encoderCardId) of the lost keys. */
  lostCardIds: string[];
}

export interface LostCardResult {
  reference: string;
  encoderCardId: string;
  lostCardIds: string[];
  /** It only works at a door once someone carries this card there and uses it. */
  lockEnforcement: LockEnforcement;
}

export interface LockStatus {
  provider: string;
  version: string;
  encoderConnected: boolean;
  encoderModel?: string;
  lockSoftwareReachable: boolean;
}

export type LockErrorCode =
  | "HELPER_UNREACHABLE"
  | "ENCODER_NOT_CONNECTED"
  | "NO_CARD_ON_ENCODER"
  | "INVALID_REQUEST"
  | "CARD_NOT_FOUND"
  | "LOCK_SOFTWARE_ERROR"
  | "CARD_VERIFY_FAILED"   // the card was written but reading it back did not match; do not hand it over
  | "SUBSCRIPTION_ENDED"   // the hotel's subscription is on hold: no new keys are written
  | "RATE_LIMITED";        // the encoder takes at most 16 cards a minute

export class LockError extends Error {
  code: LockErrorCode;
  constructor(code: LockErrorCode, message: string) {
    super(message);
    this.name = "LockError";
    this.code = code;
  }
}

/** What is on the card that is on the encoder right now. */
export interface CardInfo {
  /** 8 characters the encoder reads from the card. */
  encoderCardId: string;
  kind: "blank" | "guest" | "master" | "floor" | "building" | "emergency" | "checkout" | "lost" | "setting" | "other";
  kindName: string;
  /** Guest cards only. */
  lockNo?: string;
  /** Guest cards only, ISO date-time in India time. */
  validUntil?: string;
  /** What the helper's own record says this card was made for, when it made it. */
  record?: { reference: string; holder: string; area?: string; status: string; room?: string };
}

export interface EraseResult { encoderCardId: string; erased: boolean }

export interface LockProvider {
  status(): Promise<LockStatus>;
  issueCard(req: IssueCardRequest): Promise<Card>;
  cancelCard(cardId: string, reason: string): Promise<CancelResult>;
  replaceCard(req: ReplaceCardRequest): Promise<ReplaceResult>;
  /** Writes a lost-card card for the given keys. See LostCardRequest. */
  writeLostCard(req: LostCardRequest): Promise<LostCardResult>;
  /** Reads the card on the encoder. */
  readCard(): Promise<CardInfo>;
  /** Wipes the card on the encoder so it is blank again. */
  eraseCard(): Promise<EraseResult>;
  /** Cards known to the lock software, newest first. */
  listCards(opts?: { since?: string }): Promise<Card[]>;
}
