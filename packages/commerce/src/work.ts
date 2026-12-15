import type { Hex } from 'viem'
import type { EVMWallet } from '@agenti/core'
import { canonicalize, sha256Hex } from './common.js'
import type { Escrow, LockTerms, SignedVerdict, Verdict } from './escrow/client.js'

export interface VerifiedTaskResult<T> {
  status: 'released' | 'refunded'
  /** Present when the worker returned something, accepted or not. */
  output?: T
  reason?: string
  verdict: Verdict
  openTransaction: Hex
  settleTransaction: Hex
}

/** The worker's result was judged, or not, but the money stayed locked. */
export class UndecidedTaskError extends Error {
  constructor(
    readonly requestId: Hex,
    readonly openTransaction: Hex,
    cause: unknown,
  ) {
    super(`No verdict was recorded for ${requestId}; the money can be reclaimed after the lock's deadline`, { cause })
    this.name = 'UndecidedTaskError'
  }
}

/** Hash for `criteriaHash` and `responseHash`: SHA-256 over canonical JSON. */
export const contentHash = (value: unknown): Hex => sha256Hex(canonicalize(value))

/**
 * Ties a payment to the verified result of a task.
 *
 * The price is locked first, then the worker runs, then `verify` decides. The
 * attestor signs that decision and the escrow pays or refunds. If the worker
 * fails, the attestor rejects and the payer is refunded. If the verifier or
 * the attestor fails, nothing is decided and {@link UndecidedTaskError} is
 * thrown: guessing either way would take money from someone.
 */
export async function runVerifiedTask<T>(params: {
  escrow: Escrow
  payer: EVMWallet
  terms: LockTerms
  /** Does the work. Gets the request id so the worker can check the lock with `escrow.assertFunded`. */
  run: (requestId: Hex) => Promise<T>
  verify: (output: T) => boolean | { accepted: boolean; reason?: string } | Promise<boolean | { accepted: boolean; reason?: string }>
  /** Signs the verdict: `escrow.signVerdict` for one attestor, `signVote` and `combineVotes` for a quorum. */
  attest: (verdict: Verdict) => Promise<SignedVerdict>
  /** Pays the gas. Defaults to the payer. */
  submitter?: EVMWallet
  maxFeeBps?: number
}): Promise<VerifiedTaskResult<T>> {
  const { escrow, payer, terms, submitter = payer } = params
  const lock = await escrow.signLock(payer, terms, params.maxFeeBps === undefined ? {} : { maxFeeBps: params.maxFeeBps })
  const openTransaction = await escrow.open(submitter, lock)

  let work: { ok: true; output: T } | { ok: false; reason: string }
  try {
    work = { ok: true, output: await params.run(terms.requestId) }
  } catch (error) {
    work = { ok: false, reason: `The worker failed: ${error instanceof Error ? error.message : String(error)}` }
  }

  try {
    let accepted = false
    let reason = work.ok ? undefined : work.reason
    if (work.ok) {
      const decision = await params.verify(work.output)
      accepted = typeof decision === 'boolean' ? decision : decision.accepted === true
      if (typeof decision === 'object') reason = decision.reason
    }
    const verdict: Verdict = {
      requestId: terms.requestId,
      responseHash: contentHash(work.ok ? (work.output ?? null) : { error: work.reason }),
      status: accepted ? 200 : 422,
      accepted,
    }
    const signed = await params.attest(verdict)
    if (canonicalize(signed.verdict) !== canonicalize(verdict)) throw new Error('The attestor signed a different verdict')
    const settleTransaction = await escrow.execute(submitter, signed)
    return {
      status: accepted ? 'released' : 'refunded',
      ...(work.ok ? { output: work.output } : {}),
      ...(reason === undefined ? {} : { reason }),
      verdict,
      openTransaction,
      settleTransaction,
    }
  } catch (cause) {
    throw new UndecidedTaskError(terms.requestId, openTransaction, cause)
  }
}
