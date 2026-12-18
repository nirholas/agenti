import type { NativeProof, ReplayStore } from '@agenti/core'

export interface EIP3009Authorization {
  from: `0x${string}`
  to: `0x${string}`
  value: string
  validAfter: string
  validBefore: string
  nonce: `0x${string}`
}

export interface EVMPaymentPayload {
  x402Version: number
  scheme: string
  network: string
  payload: {
    signature: `0x${string}`
    authorization: EIP3009Authorization
  }
}

/**
 * A Solana payment is a receipt, not an authorization: the payer already
 * submitted and confirmed the transfer, so what arrives is the signature to
 * verify on-chain.
 */
export interface SolanaPaymentPayload {
  x402Version: number
  scheme: string
  network: string
  payload: {
    /** Base58 signature of the confirmed transfer. */
    signature: string
    /** Account that sent the payment, bound during verification when present. */
    payer?: string
  }
}

/** A payment authorized through Permit2, for tokens without EIP-3009 (USDT on most chains). */
export interface Permit2PaymentPayload {
  x402Version: number
  scheme: string
  network: string
  payload: {
    signature: `0x${string}`
    permit2Authorization: Record<string, unknown>
  }
  accepted?: Record<string, unknown>
  extensions?: Record<string, unknown>
}

/** A transfer of the chain's own coin that the payer already sent. See `@agenti/core`. */
export interface NativePaymentPayload {
  x402Version: number
  scheme: 'native'
  network: string
  payload: NativeProof
}

export type PaymentPayload = EVMPaymentPayload | SolanaPaymentPayload | Permit2PaymentPayload | NativePaymentPayload

export function isNativePayload(payment: PaymentPayload): payment is NativePaymentPayload {
  return payment.scheme === 'native'
}

export function isPermit2Payload(payment: PaymentPayload): payment is Permit2PaymentPayload {
  return typeof (payment.payload as { permit2Authorization?: unknown }).permit2Authorization === 'object'
}

/** True when a payload carries a Solana receipt rather than an EIP-3009 authorization. */
export function isSolanaPayload(payment: PaymentPayload): payment is SolanaPaymentPayload {
  return typeof (payment.payload as { signature?: unknown }).signature === 'string'
    && !(payment.payload as { authorization?: unknown }).authorization
    && !isPermit2Payload(payment)
}

export interface PaymentRequired {
  /** x402 payment scheme, e.g. "exact". */
  scheme?: string
  asset: string
  payTo: string
  amount: string
  network: string
  extra?: { name?: string; version?: string } | Record<string, unknown>
}

export interface VerifyResult {
  valid: boolean
  /** What went wrong, for people. */
  error?: string
  /** The x402 error code (spec §9), e.g. invalid_exact_evm_payload_signature. */
  reason?: string
}

export interface SettleResult {
  settled: boolean
  txHash?: string
  error?: string
  /** The x402 error code (spec §9). `settlement_pending` comes with the txHash. */
  reason?: string
  /** Broadcast, but not known to be mined: the payment may still land. Do not ask the payer to sign again. */
  pending?: boolean
}

export interface FacilitatorConfig {
  /** Per-network RPC URLs keyed by CAIP-2 string (e.g. "eip155:8453"). */
  rpcUrls?: Record<string, string>
  /** Private key of the gas wallet used to submit settle transactions. */
  settlerPrivateKey?: `0x${string}`
  /**
   * Solana verification options: RPC endpoint and how settled a transfer must
   * be before it counts. Solana needs no settler key, because the payer has
   * already broadcast the transfer by the time the seller sees it.
   */
  /**
   * Pay for the Permit2 approval of tokens without `permit` (USDT on Ethereum):
   * the payer's signed approval is broadcast and the missing gas is sent to the
   * payer first. The three steps are separate transactions, so a dishonest
   * payer can keep the gas. `maxGasWei` is the most one payer can cost you.
   * Off unless set.
   */
  sponsorApprovals?: { maxGasWei: string }
  /**
   * Simulate every EVM transfer against the chain during /verify, so the token
   * itself checks balance, nonce and signature (scheme_exact_evm §1). Default
   * true. Needs RPC access for each chain.
   */
  simulate?: boolean
  /**
   * CAIP-2 networks to advertise `exact` on in /supported. Default: every chain
   * in the registry. List only the chains whose gas wallet you funded.
   */
  networks?: string[]
  /** Where spent native payments are remembered. Default: in this process. */
  replay?: ReplayStore
  solana?: {
    rpcUrl?: string
    commitment?: 'confirmed' | 'finalized'
  }
}
