import { LockError } from "./types.ts";
import type {
  Card, CancelResult, IssueCardRequest, LockProvider, LockStatus, LostCardRequest, LostCardResult,
  ReplaceCardRequest, ReplaceResult, CardInfo, EraseResult,
} from "./types.ts";

/** Talks to the front-desk helper on http://127.0.0.1:<port> (see docs/helper-contract.md). */
export class HttpLockProvider implements LockProvider {
  private baseUrl: string;
  private token: string;
  constructor(baseUrl: string, token: string) {
    this.baseUrl = baseUrl;
    this.token = token;
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetch(this.baseUrl + path, {
        method,
        headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new LockError("HELPER_UNREACHABLE", "The key-card helper is not running on this computer.");
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new LockError(data?.error?.code ?? "LOCK_SOFTWARE_ERROR", data?.error?.message ?? `HTTP ${res.status}`);
    }
    return data as T;
  }

  status() { return this.call<LockStatus>("GET", "/v1/status"); }
  issueCard(req: IssueCardRequest) { return this.call<Card>("POST", "/v1/cards/issue", req); }
  cancelCard(cardId: string, reason: string) {
    return this.call<CancelResult>("POST", "/v1/cards/cancel", { cardId, reason });
  }
  replaceCard(req: ReplaceCardRequest) { return this.call<ReplaceResult>("POST", "/v1/cards/replace", req); }
  readCard() { return this.call<CardInfo>("POST", "/v1/cards/read", {}); }
  eraseCard() { return this.call<EraseResult>("POST", "/v1/cards/erase", {}); }
  writeLostCard(req: LostCardRequest) { return this.call<LostCardResult>("POST", "/v1/cards/lost", req); }
  listCards(opts?: { since?: string }) {
    const q = opts?.since ? `?since=${encodeURIComponent(opts.since)}` : "";
    return this.call<Card[]>("GET", "/v1/cards" + q);
  }
}
