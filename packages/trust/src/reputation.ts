/**
 * Reputation from what happened after real payments.
 *
 * Scoring (outcome credit, 30 day half-life, per-reviewer cap, confidence bands)
 * is ported from nirholas/x402-reputation (src/service.ts, Apache-2.0). That
 * service takes the reviewer and the payment on trust. Here a review counts only
 * when the payer's own wallet signed it and the chain shows that wallet paid.
 */

import { formatUsd } from './assets.js'
import { EvidenceError, paymentId, type PaymentClaim, type PaymentVerifier, type VerifiedPayment } from './evidence.js'
import { requireWallet, sameWallet, signingText, verifyWalletSignature, type WalletSigner } from './wallet.js'

export type Outcome = 'fulfilled' | 'partial' | 'refunded' | 'failed'

/** How much each outcome counts toward "they delivered". */
export const OUTCOME_CREDIT: Readonly<Record<Outcome, number>> = { fulfilled: 1, partial: 0.5, refunded: 0.25, failed: 0 }
export const HALF_LIFE_DAYS = 30
export const MAX_REVIEWER_SHARE = 0.25

const REVIEW_PURPOSE = 'payment review'
const CLOCK_SKEW_SECONDS = 300

/** What a buyer says about one payment they made. */
export interface PaymentReview extends PaymentClaim {
  outcome: Outcome
  note?: string
  /** Unix seconds. A later review of the same payment replaces an earlier one. */
  reviewedAt: number
}

export interface SignedReview {
  review: PaymentReview
  /** Signature by `review.payer`. */
  signature: string
}

/** A review with the chain evidence behind it. */
export interface VerifiedReview {
  review: PaymentReview
  payment: VerifiedPayment
}

export interface ReputationReport {
  /** The wallet being scored. */
  payee: string
  /** 0 to 100, or null when there is nothing to score. */
  score: number | null
  grade: 'A' | 'B' | 'C' | 'D' | 'F' | null
  confidence: 'none' | 'low' | 'medium' | 'high'
  payments: number
  reviewers: number
  outcomes: Record<Outcome, number>
  volumeUsd: string
  firstPaidAt: number | null
  lastPaidAt: number | null
}

export interface RejectedReview {
  transaction: string
  reason: string
}

/** Fields exactly as signed. Anything extra in the input is dropped, not signed. */
function reviewBody(review: PaymentReview): PaymentReview {
  return {
    network: review.network,
    transaction: review.transaction,
    payer: review.payer,
    payee: review.payee,
    asset: review.asset,
    outcome: review.outcome,
    reviewedAt: review.reviewedAt,
    ...(review.note !== undefined ? { note: review.note } : {}),
  }
}

/** Sign a review with the wallet that paid. */
export async function signReview(
  review: Omit<PaymentReview, 'payer' | 'reviewedAt'> & { reviewedAt?: number },
  signer: WalletSigner,
): Promise<SignedReview> {
  const body = reviewBody({ ...review, payer: signer.address, reviewedAt: review.reviewedAt ?? Math.floor(Date.now() / 1000) })
  if ((body.note?.length ?? 0) > 280) throw new Error('note must be 280 characters or fewer')
  return { review: body, signature: await signer.signMessage(signingText(REVIEW_PURPOSE, body)) }
}

/**
 * Checks the signature, then the payment. Throws {@link EvidenceError} when
 * either is wrong, and the RPC's own error when the chain cannot be read.
 */
export async function verifyReview(signed: SignedReview, verifyPayment: PaymentVerifier, now = Math.floor(Date.now() / 1000)): Promise<VerifiedReview> {
  const review = reviewBody(signed.review)
  if (!(review.outcome in OUTCOME_CREDIT)) throw new EvidenceError(`Unknown outcome ${String(review.outcome)}`)
  if (!Number.isInteger(review.reviewedAt) || review.reviewedAt > now + CLOCK_SKEW_SECONDS) throw new EvidenceError('The review is dated in the future')
  if ((review.note?.length ?? 0) > 280) throw new EvidenceError('The note is too long')
  const ok = await verifyWalletSignature({ address: review.payer, message: signingText(REVIEW_PURPOSE, review), signature: signed.signature })
  if (!ok) throw new EvidenceError('The review is not signed by the wallet that paid')
  const payment = await verifyPayment(review)
  if (review.reviewedAt + CLOCK_SKEW_SECONDS < payment.paidAt) throw new EvidenceError('The review is dated before the payment')
  return { review, payment }
}

/**
 * Score one wallet from verified reviews.
 *
 * Age is measured from the block time of the payment, which a reviewer cannot
 * pick. Reviews of other wallets are ignored, and each payment counts once.
 */
export function scoreReviews(payee: string, reviews: readonly VerifiedReview[], now = Math.floor(Date.now() / 1000)): ReputationReport {
  const subject = requireWallet(payee, 'payee').address
  const latest = new Map<string, VerifiedReview>()
  for (const entry of reviews) {
    if (!sameWallet(entry.payment.payee, subject)) continue
    const id = paymentId(entry.payment)
    const existing = latest.get(id)
    if (!existing || entry.review.reviewedAt > existing.review.reviewedAt) latest.set(id, entry)
  }

  const outcomes: Record<Outcome, number> = { fulfilled: 0, partial: 0, refunded: 0, failed: 0 }
  const byReviewer = new Map<string, { weight: number; credit: number }>()
  let volume = 0n
  let first: number | null = null
  let last: number | null = null
  for (const { review, payment } of latest.values()) {
    outcomes[review.outcome]++
    volume += payment.usdMicros
    first = first === null ? payment.paidAt : Math.min(first, payment.paidAt)
    last = last === null ? payment.paidAt : Math.max(last, payment.paidAt)
    const weight = 0.5 ** (Math.max(0, now - payment.paidAt) / 86_400 / HALF_LIFE_DAYS)
    const current = byReviewer.get(payment.payer) ?? { weight: 0, credit: 0 }
    current.weight += weight
    current.credit += weight * OUTCOME_CREDIT[review.outcome]
    byReviewer.set(payment.payer, current)
  }

  // No single wallet may hold more than a set share of the total weight.
  const total = [...byReviewer.values()].reduce((sum, r) => sum + r.weight, 0)
  const cap = total * MAX_REVIEWER_SHARE
  let weighted = 0
  let credited = 0
  for (const { weight, credit } of byReviewer.values()) {
    const scale = weight > cap ? cap / weight : 1
    weighted += weight * scale
    credited += credit * scale
  }
  const score = weighted > 0 ? Math.round((credited / weighted) * 100) : null
  return {
    payee: subject,
    score,
    grade: score === null ? null : score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 60 ? 'C' : score >= 40 ? 'D' : 'F',
    confidence: confidence(latest.size, byReviewer.size),
    payments: latest.size,
    reviewers: byReviewer.size,
    outcomes,
    volumeUsd: formatUsd(volume),
    firstPaidAt: first,
    lastPaidAt: last,
  }
}

function confidence(payments: number, reviewers: number): ReputationReport['confidence'] {
  if (payments === 0) return 'none'
  if (payments < 3 || reviewers < 2) return 'low'
  if (payments < 10 || reviewers < 4) return 'medium'
  return 'high'
}

/**
 * Verify a batch of signed reviews and score the wallet they are about.
 *
 * A review the chain contradicts is rejected and listed. A chain that cannot be
 * read throws, because a score that quietly skips reviews it could not check can
 * be steered by making them uncheckable.
 */
export async function buildReputation(
  payee: string,
  signed: readonly SignedReview[],
  verifyPayment: PaymentVerifier,
  options: { now?: number; concurrency?: number } = {},
): Promise<{ report: ReputationReport; verified: VerifiedReview[]; rejected: RejectedReview[] }> {
  const now = options.now ?? Math.floor(Date.now() / 1000)
  const queue = signed.filter((s) => sameWallet(s.review.payee, payee))
  const verified: VerifiedReview[] = []
  const rejected: RejectedReview[] = []
  let next = 0
  const worker = async (): Promise<void> => {
    for (let item = queue[next++]; item; item = queue[next++]) {
      try {
        verified.push(await verifyReview(item, verifyPayment, now))
      } catch (err) {
        if (!(err instanceof EvidenceError)) throw err
        rejected.push({ transaction: String(item.review.transaction), reason: err.message })
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, options.concurrency ?? 4) }, worker))
  return { report: scoreReviews(payee, verified, now), verified, rejected }
}
