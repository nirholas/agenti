import { generatePrivateKey } from 'viem/accounts'
import { STABLE_ASSETS } from '../assets.js'
import { EvidenceError, type PaymentClaim, type PaymentVerifier, type VerifiedPayment } from '../evidence.js'
import { evmSigner, type WalletSigner } from '../wallet.js'

export const NOW = 1_800_000_000
export const USDC = STABLE_ASSETS.find((a) => a.network === 'eip155:8453')!.asset

export const newSigner = (): WalletSigner => evmSigner(generatePrivateKey())

let counter = 0
export function payment(payer: string, payee: string, over: Partial<VerifiedPayment> = {}): VerifiedPayment {
  const amount = over.amount ?? 10_000n
  return {
    network: 'eip155:8453',
    transaction: `0x${(++counter).toString(16).padStart(64, '0')}`,
    payer,
    payee,
    asset: USDC,
    amount,
    symbol: 'USDC',
    usdMicros: amount,
    paidAt: NOW - 3600,
    ...over,
  }
}

/** A ledger standing in for the chain: it only confirms payments that were put on it. */
export function ledger(...payments: VerifiedPayment[]): PaymentVerifier {
  return async (claim: PaymentClaim) => {
    const hit = payments.find((p) => p.transaction === claim.transaction && p.payer === claim.payer && p.payee === claim.payee && p.network === claim.network)
    if (!hit) throw new EvidenceError('not on chain')
    return hit
  }
}
