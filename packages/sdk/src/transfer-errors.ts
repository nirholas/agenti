/**
 * Money may have moved and the outcome is not known.
 *
 * Every failure after a transaction (or a signed authorization) could have
 * left this process is one of these, so a caller can tell "nothing happened,
 * try again" from "retrying may pay twice" with one `instanceof`.
 */
export class TransferUnconfirmedError extends Error {
  /** When a signed authorization expires unused. After this, if nothing arrived, a retry is safe. */
  readonly safeToRetryAfter?: Date

  constructor(
    /** Transaction to look up. Absent only when a facilitator never named one. */
    readonly hash: string | undefined,
    readonly chain: string,
    reason: string,
    options: { safeToRetryAfter?: Date } = {},
  ) {
    super(
      `Transfer${hash ? ` ${hash}` : ''} on ${chain} may have gone through: ${reason}. ` +
        'Check it before sending again, or you may pay twice.' +
        (options.safeToRetryAfter ? ` The signed transfer expires at ${options.safeToRetryAfter.toISOString()}.` : ''),
    )
    this.name = 'TransferUnconfirmedError'
    if (options.safeToRetryAfter) this.safeToRetryAfter = options.safeToRetryAfter
  }
}

export function reasonOf(err: unknown): string {
  const { shortMessage: short, details } = (err ?? {}) as { shortMessage?: unknown; details?: unknown }
  // viem keeps the node's own words in `details`; the short form alone can be as vague as "failed".
  if (typeof short === 'string') return typeof details === 'string' && details ? `${short} (${details})` : short
  return (err instanceof Error ? err.message : String(err)).split('\n')[0] ?? 'unknown error'
}
