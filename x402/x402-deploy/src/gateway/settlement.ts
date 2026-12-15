import { createHash } from "node:crypto";
import { buildFacilitatorRequest } from "./payment-verifier.js";

export interface SettlePaymentOptions {
  paymentHeader: string;
  expectedPrice: string;
  expectedPayTo: string;
  network: string;
  facilitatorUrl: string;
}

export interface SettlementResult {
  success: boolean;
  txHash?: string;
  error?: string;
  /**
   * True when the facilitator gave no definitive answer (network failure or a
   * non-JSON reply), so the gateway cannot know whether funds moved.
   */
  uncertain?: boolean;
}

/**
 * Ask the facilitator to settle a verified payment on-chain. The gateway must
 * not release a paid resource until this succeeds: /verify only proves the
 * authorization is well formed, /settle is where funds actually move.
 */
export async function settlePayment(options: SettlePaymentOptions): Promise<SettlementResult> {
  const { paymentHeader, expectedPrice, expectedPayTo, network, facilitatorUrl } = options;

  let payment: Record<string, unknown>;
  try {
    payment = JSON.parse(Buffer.from(paymentHeader, "base64").toString());
  } catch {
    return { success: false, error: "Payment header is not base64-encoded JSON" };
  }

  let response: globalThis.Response;
  try {
    response = await fetch(`${facilitatorUrl}/settle`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildFacilitatorRequest(payment, { expectedPrice, expectedPayTo, network })),
    });
  } catch (error) {
    return {
      success: false,
      uncertain: true,
      error: `Settlement request failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  const result = (await response.json().catch(() => undefined)) as Record<string, string | boolean | undefined> | undefined;
  if (!result || typeof result !== "object") {
    return {
      success: false,
      uncertain: true,
      error: `Facilitator returned an unreadable settlement response (${response.status})`,
    };
  }

  if (!response.ok || result.success !== true) {
    return {
      success: false,
      error: String(result.errorReason || result.error || result.message || `Facilitator settlement failed (${response.status})`),
    };
  }

  const txHash = result.transaction || result.txHash;
  return { success: true, txHash: typeof txHash === "string" ? txHash : undefined };
}

/**
 * Stable identity of a payment authorization. The EIP-3009 nonce is unique per
 * authorization even when the same signed payload is re-encoded, so it is
 * preferred; a hash of the raw header covers payloads without one.
 */
export function paymentKey(paymentHeader: string): string {
  try {
    const payment = JSON.parse(Buffer.from(paymentHeader, "base64").toString());
    const auth = payment?.authorization ?? payment?.payload?.authorization;
    if (auth?.nonce) {
      return `nonce:${String(auth.from ?? "").toLowerCase()}:${String(auth.nonce).toLowerCase()}`;
    }
  } catch {
    // fall through to the header hash
  }
  return `header:${createHash("sha256").update(paymentHeader).digest("hex")}`;
}

/**
 * In-memory record of payment authorizations that already bought a request, so
 * a captured x-payment header cannot be replayed to get more responses. It is
 * per process and bounded; the on-chain nonce consumed by /settle remains the
 * durable guarantee across restarts and replicas.
 */
export class ReplayGuard {
  private readonly seen = new Map<string, number>();

  constructor(
    private readonly ttlMs = 10 * 60 * 1000,
    private readonly maxEntries = 10_000,
  ) {}

  /** Returns false when the key was already claimed and has not expired. */
  claim(key: string, now = Date.now()): boolean {
    this.prune(now);
    if (this.seen.has(key)) return false;
    this.seen.set(key, now + this.ttlMs);
    return true;
  }

  /** Give a claim back, e.g. when settlement failed and the client may retry. */
  release(key: string): void {
    this.seen.delete(key);
  }

  private prune(now: number): void {
    for (const [key, expires] of this.seen) {
      if (expires > now && this.seen.size < this.maxEntries) break;
      this.seen.delete(key);
    }
  }
}

/** A paid response, kept so a retry of the same payment gets the original result. */
export interface CachedPaidResponse {
  status: number;
  headers: Record<string, string | string[]>;
  body: Buffer;
}

export type LedgerClaim =
  /** First use of this authorization: settle it and serve the request. */
  | { kind: "claimed" }
  /** The same authorization is being settled or served right now. */
  | { kind: "in_progress" }
  /** The authorization already bought a different resource. */
  | { kind: "other_resource"; route: string }
  /** The authorization already bought this resource: serve the original result. */
  | { kind: "replay"; response: CachedPaidResponse; txHash?: string }
  /** The authorization already bought this resource but its result was not kept. */
  | { kind: "spent" };

type LedgerEntry =
  | { state: "pending"; route: string; digest: string; expires: number }
  | { state: "complete"; route: string; digest: string; expires: number; txHash?: string; response?: CachedPaidResponse };

/** sha256 of the exact payment header, so only the byte-identical header can replay a result. */
export function headerDigest(paymentHeader: string): string {
  return createHash("sha256").update(paymentHeader).digest("hex");
}

export interface PaymentLedgerOptions {
  /** How long a spent authorization is remembered. */
  ttlMs?: number;
  /** Most authorizations remembered at once (oldest dropped first). */
  maxEntries?: number;
  /** Largest single response body kept for replay. */
  maxResponseBytes?: number;
  /** Total bytes of response bodies kept for replay (oldest dropped first). */
  maxCachedBytes?: number;
}

/**
 * Per-process ledger of payment authorizations, keyed by paymentKey(). It makes
 * one authorization buy exactly one execution of one resource:
 *
 * - claim() is synchronous, so two concurrent requests with the same payment
 *   cannot both reach settlement; the second sees "in_progress".
 * - Once served, the authorization is bound to the route it bought. Reusing it
 *   on another route is refused; resending the byte-identical payment header on
 *   the same route (a client retry after a lost response, even with a different
 *   body) returns the original response without running the handler again.
 *
 * The on-chain EIP-3009 nonce consumed by /settle remains the durable
 * guarantee across restarts and replicas: a payment can never be charged twice.
 */
export class PaymentLedger {
  private readonly entries = new Map<string, LedgerEntry>();
  private cachedBytes = 0;
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  readonly maxResponseBytes: number;
  private readonly maxCachedBytes: number;

  constructor(options: PaymentLedgerOptions = {}) {
    this.ttlMs = options.ttlMs ?? 10 * 60 * 1000;
    this.maxEntries = options.maxEntries ?? 10_000;
    this.maxResponseBytes = options.maxResponseBytes ?? 1024 * 1024;
    this.maxCachedBytes = options.maxCachedBytes ?? 32 * 1024 * 1024;
  }

  claim(key: string, route: string, digest: string, now = Date.now()): LedgerClaim {
    const known = this.lookup(key, route, digest, now);
    if (known) return known;
    this.entries.set(key, { state: "pending", route, digest, expires: now + this.ttlMs });
    return { kind: "claimed" };
  }

  /**
   * What is already known about this authorization, without claiming it.
   * Returns undefined when it has never been seen. A cached result is only
   * replayed for the byte-identical header that originally paid for it.
   */
  lookup(key: string, route: string, digest: string, now = Date.now()): Exclude<LedgerClaim, { kind: "claimed" }> | undefined {
    this.prune(now);
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.state === "pending") return { kind: "in_progress" };
    if (entry.route !== route) return { kind: "other_resource", route: entry.route };
    if (entry.response && entry.digest === digest) {
      return { kind: "replay", response: entry.response, txHash: entry.txHash };
    }
    return { kind: "spent" };
  }

  /** Give a claim back when settlement did not happen, so the client may retry. */
  release(key: string): void {
    this.drop(key);
  }

  /** Record that the authorization was settled and its request served. */
  complete(key: string, txHash: string | undefined, response?: CachedPaidResponse, now = Date.now()): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    const keep = response && response.body.length <= this.maxResponseBytes ? response : undefined;
    this.drop(key);
    this.entries.set(key, {
      state: "complete",
      route: entry.route,
      digest: entry.digest,
      expires: now + this.ttlMs,
      txHash,
      response: keep,
    });
    if (keep) {
      this.cachedBytes += keep.body.length;
      this.evictCachedBodies(key);
    }
  }

  private drop(key: string): void {
    const entry = this.entries.get(key);
    if (entry?.state === "complete" && entry.response) this.cachedBytes -= entry.response.body.length;
    this.entries.delete(key);
  }

  private evictCachedBodies(keep: string): void {
    for (const [key, entry] of this.entries) {
      if (this.cachedBytes <= this.maxCachedBytes) return;
      if (key === keep || entry.state !== "complete" || !entry.response) continue;
      this.cachedBytes -= entry.response.body.length;
      entry.response = undefined;
    }
  }

  private prune(now: number): void {
    for (const [key, entry] of this.entries) {
      if (entry.expires > now && this.entries.size < this.maxEntries) break;
      if (entry.state === "pending" && entry.expires > now) continue;
      this.drop(key);
    }
  }
}
