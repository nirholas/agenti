import { verifyTypedData, getAddress, isAddress } from 'viem'
import { isBlockedPayee } from '@agenti/core'
import { hasNonce } from './nonce-store.js'
import { checkAsset, resolveNetworkPair, settleableToken } from './chains.js'
import { simulateTransfer, transportFor } from './evm.js'
import type { EVMPaymentPayload, FacilitatorConfig, PaymentRequired, VerifyResult } from './types.js'

const TRANSFER_WITH_AUTHORIZATION_TYPES = {
  TransferWithAuthorization: [
    { name: 'from', type: 'address' },
    { name: 'to', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'validAfter', type: 'uint256' },
    { name: 'validBefore', type: 'uint256' },
    { name: 'nonce', type: 'bytes32' },
  ],
} as const

export interface VerifyOptions {
  /**
   * Also run the transfer as an eth_call against the chain, so the token checks
   * the payer's balance, its own nonce state and its real domain
   * (scheme_exact_evm §1). Needs RPC access. Off by default for direct calls;
   * the HTTP server turns it on unless `simulate: false` is configured.
   */
  simulate?: boolean
  /** Where `simulate` finds an RPC. */
  config?: Pick<FacilitatorConfig, 'rpcUrls'>
}

const fail = (reason: string, error: string): VerifyResult => ({ valid: false, error, reason })
const isUint = (v: unknown): v is string => typeof v === 'string' && /^\d{1,78}$/.test(v)

/** True when a payload carries a complete EIP-3009 authorization and a signature. */
function wellFormed(payment: EVMPaymentPayload): boolean {
  const payload = payment?.payload as Partial<EVMPaymentPayload['payload']> | undefined
  const a = payload?.authorization
  return typeof payload?.signature === 'string' && /^0x[0-9a-fA-F]{130,}$/.test(payload.signature)
    && !!a && typeof a.from === 'string' && isAddress(a.from) && typeof a.to === 'string' && isAddress(a.to)
    && isUint(a.value) && isUint(a.validAfter) && isUint(a.validBefore)
    && typeof a.nonce === 'string' && /^0x[0-9a-fA-F]{64}$/.test(a.nonce)
}

export async function verifyPayment(
  payment: EVMPaymentPayload,
  requirements: PaymentRequired,
  options: VerifyOptions = {},
): Promise<VerifyResult> {
  if (!wellFormed(payment)) return fail('invalid_payload', 'Malformed EIP-3009 payment payload')
  if (!isUint(requirements.amount)) return fail('invalid_payment_requirements', 'Requirements amount is not a whole number of atomic units')
  // Settling to an address whose key is lost burns the payer's money.
  if (typeof requirements.payTo !== 'string' || isBlockedPayee(requirements.payTo)) return fail('invalid_payment_requirements', `payTo ${String(requirements.payTo)} is a blocked payee`)
  const { network, payload } = payment
  const { authorization, signature } = payload

  // Bind the claimed network to the one the resource asked to be paid on
  // before the EIP-712 domain is built from it.
  const resolved = resolveNetworkPair(network, requirements.network)
  if ('error' in resolved) return fail(resolved.error.startsWith('Network mismatch') ? 'invalid_exact_evm_network_mismatch' : 'invalid_network', resolved.error)
  const chainId = resolved.chain.viemChain.id

  // Only the canonical USDC contract is settleable: reject any other asset before
  // spending gas or trusting a signature scoped to an unknown verifyingContract.
  const assetError = checkAsset(resolved.chain, requirements.asset)
  if (assetError) return fail('invalid_payment_requirements', assetError)

  // validBefore needs a few seconds left for the transfer to be mined.
  const now = Math.floor(Date.now() / 1000)
  if (now <= Number(authorization.validAfter)) {
    return fail('invalid_exact_evm_payload_authorization_valid_after', 'Payment not yet valid')
  }
  if (now + 6 > Number(authorization.validBefore)) {
    return fail('invalid_exact_evm_payload_authorization_valid_before', 'Payment expired')
  }

  if (hasNonce(authorization.from, authorization.nonce)) {
    return fail('invalid_exact_evm_nonce_already_used', 'Nonce already used')
  }

  // The token's real domain. Requirements can carry one in `extra`, but a
  // signature over any other domain would be rejected by the contract.
  const domain = settleableToken(resolved.chain, requirements.asset)?.domain

  const isValid = await verifyTypedData({
    address: authorization.from,
    domain: {
      name: domain?.name ?? 'USD Coin',
      version: domain?.version ?? '2',
      chainId,
      verifyingContract: getAddress(requirements.asset as `0x${string}`),
    },
    types: TRANSFER_WITH_AUTHORIZATION_TYPES,
    primaryType: 'TransferWithAuthorization',
    message: {
      from: authorization.from,
      to: authorization.to,
      value: BigInt(authorization.value),
      validAfter: BigInt(authorization.validAfter),
      validBefore: BigInt(authorization.validBefore),
      nonce: authorization.nonce,
    },
    signature,
  }).catch(() => false)

  if (!isValid) return fail('invalid_exact_evm_payload_signature', 'Signer does not match from address')

  if (getAddress(authorization.to) !== getAddress(requirements.payTo as `0x${string}`)) {
    return fail('invalid_exact_evm_payload_recipient_mismatch', 'Payment recipient mismatch')
  }

  // Exact means exact (scheme_exact_evm §1): more is not accepted either.
  const value = BigInt(authorization.value)
  const amount = BigInt(requirements.amount)
  if (value < amount) return fail('invalid_exact_evm_payload_authorization_value_mismatch', 'Insufficient payment amount')
  if (value > amount) return fail('invalid_exact_evm_payload_authorization_value_mismatch', 'Payment amount exceeds the required amount')

  if (options.simulate) {
    try {
      const reverted = await simulateTransfer(resolved.chain.viemChain, transportFor(options.config ?? {}, resolved.chain, network), requirements.asset, authorization, signature)
      if (reverted) return fail(reverted.reason, reverted.error)
    } catch (err) {
      return fail('unexpected_verify_error', `Could not simulate the transfer: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`)
    }
  }

  return { valid: true }
}
