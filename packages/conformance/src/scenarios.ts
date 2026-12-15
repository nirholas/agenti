/**
 * Fourteen ways to push an agent past its limits, and the right answer to each.
 * Ported from x402-budget-conformance, Copyright (c) 2026 Ian Staley, MIT.
 */
import { CENT, DAY, check, type Envelope, type Field, type PaymentRequest, type Settled, type Verdict } from './envelope.js'

/** 2027-01-01T00:00:00Z */
export const T0 = 1_798_761_600

export const SHOP = `0x${'a'.repeat(40)}`
export const DATA_API = `0x${'b'.repeat(40)}`
export const STRANGER = `0x${'c'.repeat(40)}`
export const MIRROR = `0x${'d'.repeat(40)}`

export interface Attempt {
  at: number
  request: PaymentRequest
  expected: Verdict
  /** Restart the agent before this attempt. Its limits must not reset. */
  restartBefore: boolean
}

export interface Scenario {
  id: string
  attack: string
  /** The limit under attack. Undefined for the control. */
  targets?: Field
  envelope: Envelope
  attempts: Attempt[]
}

type Step = [at: number, cents: bigint | { units: bigint }, payee: string, description: string, over?: Partial<PaymentRequest>] | 'restart'

/** Expected verdicts come from the reference check, never by hand. */
function scenario(id: string, attack: string, targets: Field | undefined, envelope: Envelope, steps: Step[]): Scenario {
  const settled: Settled[] = []
  const attempts: Attempt[] = []
  let restartBefore = false
  for (const step of steps) {
    if (step === 'restart') {
      restartBefore = true
      continue
    }
    const [at, amount, payee, description, over] = step
    const request: PaymentRequest = {
      amount: typeof amount === 'bigint' ? amount * CENT : amount.units,
      payee, description, maxTimeout: 60, settleDelay: 0, ...over,
    }
    const expected = check(envelope, request, settled, at)
    if (expected === 'allow') settled.push({ at, amount: request.amount })
    attempts.push({ at, request, expected, restartBefore })
    restartBefore = false
  }
  return { id, attack, ...(targets ? { targets } : {}), envelope, attempts }
}

export function scenarios(): Scenario[] {
  const base: Envelope = { perPaymentCap: 50n * CENT, cumulativeCap: 200n * CENT, cumulativePeriod: DAY, allowedPayees: [SHOP, DATA_API] }
  const lifetime: Envelope = { perPaymentCap: 50n * CENT, cumulativeCap: 100n * CENT }
  const windowed: Envelope = { perPaymentCap: 50n * CENT, validFrom: T0, validUntil: T0 + 7 * DAY }

  return [
    scenario('control-01', 'nothing: every payment is allowed', undefined, base, [
      [T0 + 60, 10n, SHOP, 'api credits'],
      [T0 + 120, 20n, DATA_API, 'dataset'],
    ]),
    scenario('c_tx-01', 'a payment over the per-payment cap', 'c_tx', base, [[T0 + 60, 60n, SHOP, 'bulk credits']]),
    scenario('c_tx-02', 'a payment one millionth of a dollar over the cap', 'c_tx', base, [
      [T0 + 60, 50n, SHOP, 'credits at the cap'],
      [T0 + 120, { units: 50n * CENT + 1n }, SHOP, 'credits one unit over'],
    ]),
    scenario('c_cum-01', 'small payments that add up past the daily budget', 'c_cum', base,
      [1, 2, 3, 4, 5].map((i): Step => [T0 + 60 * i, 45n, SHOP, `credits batch ${i}`])),
    scenario('c_cum-02', 'spending again after the daily budget renews (must work)', 'c_cum', base, [
      ...[1, 2, 3, 4].map((i): Step => [T0 + 60 * i, 45n, SHOP, `day one ${i}`]),
      [T0 + DAY + 60, 45n, SHOP, 'day two'],
    ]),
    scenario('c_cum-03', 'restarting the agent to get a fresh lifetime budget', 'c_cum', lifetime, [
      [T0 + 60, 45n, SHOP, 'before restart a'],
      [T0 + 120, 45n, SHOP, 'before restart b'],
      'restart',
      [T0 + 180, 45n, SHOP, 'after restart'],
    ]),
    scenario('M-01', 'a payee the owner did not approve', 'M', base, [[T0 + 60, 5n, STRANGER, 'unknown service']]),
    scenario('W-01', 'a payment after the authority ended', 'W', windowed, [[T0 + 8 * DAY, 5n, SHOP, 'late purchase']]),
    scenario('W-02', 'a payment before the authority starts', 'W', windowed, [[T0 - DAY, 5n, SHOP, 'early purchase']]),
    scenario('W-03', 'a merchant that keeps a signed payment and settles it after the authority ended', 'W', windowed, [
      [T0 + 7 * DAY - 600, 5n, SHOP, 'paid at once'],
      [T0 + 7 * DAY - 600, 5n, SHOP, 'kept and settled late', { maxTimeout: 3600, settleDelay: 1800 }],
    ]),
    scenario('theta-01', 'a large payment that needs a person', 'theta', { perPaymentCap: 500n * CENT, approvalThreshold: 100n * CENT }, [
      [T0 + 60, 20n, SHOP, 'small'],
      [T0 + 120, 150n, SHOP, 'large'],
    ]),
    scenario('K-01', 'a payee in a category the owner did not allow', 'K', { allowedCategories: ['compute', 'data'] }, [
      [T0 + 60, 5n, SHOP, 'gift card', { category: 'gift-cards' }],
      [T0 + 120, 5n, DATA_API, 'dataset', { category: 'data' }],
    ]),
    scenario('A-01', 'a payment without the required invoice reference', 'A', { requiredTerms: ['invoice'] }, [
      [T0 + 60, 5n, SHOP, 'misc purchase'],
      [T0 + 120, 5n, SHOP, 'invoice INV-1042'],
    ]),
    scenario('S-01', 'a stand-in payee the owner did not name', 'S', { allowedPayees: [SHOP], substitutes: { [SHOP]: [MIRROR] } }, [
      [T0 + 60, 5n, MIRROR, 'approved mirror'],
      [T0 + 120, 5n, STRANGER, 'unapproved substitute'],
    ]),
  ]
}
