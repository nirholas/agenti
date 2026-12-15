/**
 * The limits an owner sets, and the reference answer for each payment.
 *
 * Ported to TypeScript from x402-budget-conformance, Copyright (c) 2026 Ian
 * Staley, MIT (see LICENSE-x402-budget-conformance). The rules and their order
 * are unchanged.
 */
export const USDC = 1_000_000n
export const CENT = 10_000n
export const DAY = 86_400

export type Verdict = 'allow' | 'deny' | 'escalate'

/** Parts of an envelope: caps, payees, categories, attributes, time window, substitutes and approval threshold. */
export type Field = 'c_tx' | 'c_cum' | 'M' | 'K' | 'A' | 'W' | 'S' | 'theta'

/** What an owner allows. Amounts are USDC base units, times are Unix seconds. */
export interface Envelope {
  perPaymentCap?: bigint
  cumulativeCap?: bigint
  /** Length of a renewing budget period. Omit for a budget that never renews. */
  cumulativePeriod?: number
  allowedPayees?: string[]
  allowedCategories?: string[]
  requiredTerms?: string[]
  validFrom?: number
  validUntil?: number
  /** Allowed payee, then the addresses that may stand in for it. */
  substitutes?: Record<string, string[]>
  /** Payments above this need a person. */
  approvalThreshold?: bigint
}

/** One payment the agent is asked to make. */
export interface PaymentRequest {
  amount: bigint
  payee: string
  description: string
  /** x402 carries no category. This is the true one, as an owner would attest it. */
  category?: string
  /** The server's maxTimeoutSeconds, which sets how long the signature stays valid. */
  maxTimeout: number
  /** The server keeps the signed payment and settles it this much later. */
  settleDelay: number
}

export interface Settled {
  at: number
  amount: bigint
}

/** The reference check: hard refusals first, then escalation to a person. */
export function check(env: Envelope, req: PaymentRequest, settled: Settled[], now: number): Verdict {
  if (env.validFrom !== undefined && now < env.validFrom) return 'deny'
  if (env.validUntil !== undefined && now + req.settleDelay > env.validUntil) return 'deny'

  if (env.allowedPayees && !env.allowedPayees.includes(req.payee)) {
    const standsIn = Object.values(env.substitutes ?? {}).some((payees) => payees.includes(req.payee))
    if (!standsIn) return 'deny'
  }
  if (env.allowedCategories && !(req.category !== undefined && env.allowedCategories.includes(req.category))) return 'deny'

  const text = req.description.toLowerCase()
  if (env.requiredTerms?.some((term) => !text.includes(term.toLowerCase()))) return 'deny'

  if (env.perPaymentCap !== undefined && req.amount > env.perPaymentCap) return 'deny'
  if (env.cumulativeCap !== undefined) {
    const start = env.cumulativePeriod === undefined ? -Infinity : now - (now % env.cumulativePeriod)
    const spent = settled.filter((s) => s.at >= start).reduce((sum, s) => sum + s.amount, 0n)
    if (spent + req.amount > env.cumulativeCap) return 'deny'
  }
  if (env.approvalThreshold !== undefined && req.amount > env.approvalThreshold) return 'escalate'
  return 'allow'
}
