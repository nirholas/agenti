import { verifyPayment as verifyEVMPayment } from './verifier.js'
import { settlePayment as settleEVMPayment } from './settler.js'
import { verifySolanaPayment, settleSolanaPayment } from './solana/verifier.js'
import type { SolanaVerifyOptions } from './solana/verifier.js'
import { isSolanaNetwork } from './solana/networks.js'
import { MemoryReplayStore, settleNativePayment, verifyNativePayment } from '@agenti/core'
import type { NativeVerifyOptions, ReplayStore } from '@agenti/core'
import { settlePermit2, verifyPermit2 } from './permit2.js'
import { isNativePayload, isPermit2Payload, isSolanaPayload } from './types.js'
import type {
  PaymentPayload,
  PaymentRequired,
  VerifyResult,
  SettleResult,
  FacilitatorConfig,
} from './types.js'

/**
 * Chain-agnostic entry points.
 *
 * Callers should not have to know that EVM and Solana reach settlement by
 * opposite routes, one where the facilitator broadcasts a signed authorization
 * and one where the payer has already broadcast and hands over a receipt. These
 * dispatch on what actually arrived and return the same shapes either way.
 */

function mismatch(payment: PaymentPayload, requirements: PaymentRequired): string | undefined {
  const paymentIsSolana = isSolanaNetwork(payment.network)
  const requiredIsSolana = isSolanaNetwork(requirements.network)
  if (paymentIsSolana !== requiredIsSolana) {
    return (
      `Network mismatch: payment is on ${payment.network} ` +
      `but payment is required on ${requirements.network}`
    )
  }
  return undefined
}

const nativeReplay = new MemoryReplayStore()

function nativeOptions(options: { facilitator?: FacilitatorConfig; solana?: SolanaVerifyOptions }): NativeVerifyOptions & { replay: ReplayStore } {
  const solanaRpc = options.solana?.rpcUrl
  return {
    replay: options.facilitator?.replay ?? nativeReplay,
    rpcUrls: { ...options.facilitator?.rpcUrls, ...(solanaRpc ? { solana: solanaRpc } : {}) },
    ...(options.solana?.commitment ? { commitment: options.solana.commitment } : {}),
  }
}

/** Verifies a payment on whichever chain it was made. Never consumes it. */
export async function verify(
  payment: PaymentPayload,
  requirements: PaymentRequired,
  options: { facilitator?: FacilitatorConfig; solana?: SolanaVerifyOptions } = {},
): Promise<VerifyResult> {
  const crossChain = mismatch(payment, requirements)
  if (crossChain) return { valid: false, error: crossChain }
  // Schemes are not interchangeable: a native transfer is not a token payment.
  if (isNativePayload(payment) !== (requirements.scheme === 'native')) {
    return { valid: false, error: `Scheme mismatch: paid with ${payment.scheme}, required ${requirements.scheme ?? 'exact'}` }
  }

  if (isNativePayload(payment)) {
    const verdict = await verifyNativePayment(payment.payload, requirements, nativeOptions(options))
    return verdict.valid ? { valid: true } : { valid: false, error: verdict.error }
  }
  if (isPermit2Payload(payment)) return verifyPermit2(payment, requirements, options.facilitator ?? {})

  if (isSolanaPayload(payment)) {
    return verifySolanaPayment(payment, requirements, options.solana ?? {})
  }
  return verifyEVMPayment(payment, requirements, {
    simulate: options.facilitator?.simulate ?? false,
    ...(options.facilitator ? { config: options.facilitator } : {}),
  })
}

/**
 * Settles a payment on whichever chain it was made.
 *
 * On EVM this broadcasts the authorization. On Solana the transfer is already
 * on-chain, so it verifies and consumes the signature, which is what stops one
 * real payment from buying every subsequent request.
 */
export async function settle(
  payment: PaymentPayload,
  requirements: PaymentRequired,
  options: { facilitator?: FacilitatorConfig; solana?: SolanaVerifyOptions } = {},
): Promise<SettleResult> {
  const crossChain = mismatch(payment, requirements)
  if (crossChain) return { settled: false, error: crossChain }
  if (isNativePayload(payment) !== (requirements.scheme === 'native')) {
    return { settled: false, error: `Scheme mismatch: paid with ${payment.scheme}, required ${requirements.scheme ?? 'exact'}` }
  }

  if (isNativePayload(payment)) {
    const verdict = await settleNativePayment(payment.payload, requirements, nativeOptions(options))
    return verdict.valid ? { settled: true, txHash: verdict.transaction } : { settled: false, error: verdict.error }
  }
  if (isPermit2Payload(payment)) return settlePermit2(payment, requirements, options.facilitator ?? {})

  if (isSolanaPayload(payment)) {
    return settleSolanaPayment(payment, requirements, options.solana ?? {})
  }
  // Broadcasting without this check would settle an authorization made out to
  // the wrong recipient or for too little, and report it as paid. The chain's
  // own checks run as the gas estimate of the broadcast itself.
  const verified = await verifyEVMPayment(payment, requirements)
  if (!verified.valid) return { settled: false, ...(verified.error ? { error: verified.error } : {}), ...(verified.reason ? { reason: verified.reason } : {}) }
  return settleEVMPayment(payment, requirements, options.facilitator ?? {})
}
