/**
 * Payees that must never receive a payment.
 *
 * 0x40252CFDF8B20Ed757D61ff157719F33Ec332402 was the default receive address of
 * many nirholas x402 projects. Its private key is lost (it is BLOCKED_PAY_TO in
 * Sperax/USDs-x402-facilitator), so anything paid to it is burned.
 */
export const BLOCKED_PAYEES: readonly string[] = ['0x40252CFDF8B20Ed757D61ff157719F33Ec332402']

export function isBlockedPayee(address: string, extra: readonly string[] = []): boolean {
  const wanted = address.trim().toLowerCase()
  return [...BLOCKED_PAYEES, ...extra].some((a) => a.toLowerCase() === wanted)
}

/**
 * Throws unless `address` is a payee money can safely be sent to: present, an
 * EVM (0x + 40 hex) or Solana (base58) address, and not on the blocklist.
 * There is no default payee anywhere in agenti: a missing one fails closed.
 */
export function assertPayee(address: unknown, label = 'payTo'): asserts address is string {
  if (typeof address !== 'string' || address.trim() === '') throw new Error(`${label} is required: it is where payments go, and there is no default`)
  if (!/^(0x[0-9a-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})$/.test(address)) throw new Error(`${label} ${address} is not an EVM or Solana address`)
  if (isBlockedPayee(address)) throw new Error(`${label} ${address} is a blocked payee: its key is lost and any payment to it is burned`)
}
