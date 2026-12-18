import { BaseError, ContractFunctionRevertedError, createPublicClient, getAddress, http, type Chain, type Transport } from 'viem'
import type { ChainConfig } from './chains.js'
import type { EIP3009Authorization, FacilitatorConfig } from './types.js'

export const TRANSFER_WITH_AUTH_ABI = [
  {
    name: 'transferWithAuthorization',
    type: 'function',
    inputs: [
      { name: 'from', type: 'address' },
      { name: 'to', type: 'address' },
      { name: 'value', type: 'uint256' },
      { name: 'validAfter', type: 'uint256' },
      { name: 'validBefore', type: 'uint256' },
      { name: 'nonce', type: 'bytes32' },
      { name: 'v', type: 'uint8' },
      { name: 'r', type: 'bytes32' },
      { name: 's', type: 'bytes32' },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
] as const

export function splitSignature(sig: `0x${string}`): { v: number; r: `0x${string}`; s: `0x${string}` } {
  const hex = sig.slice(2)
  const r = `0x${hex.slice(0, 64)}` as `0x${string}`
  const s = `0x${hex.slice(64, 128)}` as `0x${string}`
  let v = parseInt(hex.slice(128, 130), 16)
  if (v < 27) v += 27
  return { v, r, s }
}

/** The RPC for a chain: configured by CAIP-2 id or legacy alias, then the environment, then viem's default. */
export function transportFor(config: Pick<FacilitatorConfig, 'rpcUrls'>, chain: ChainConfig, network: string): Transport {
  const rpcUrl = config.rpcUrls?.[chain.caip2] ?? config.rpcUrls?.[network] ?? chain.rpc
  return rpcUrl ? http(rpcUrl) : http()
}

/** x402 error code for a revert from FiatToken's transferWithAuthorization. */
export function revertReason(message: string): string {
  if (/balance/i.test(message)) return 'insufficient_funds'
  if (/signature/i.test(message)) return 'invalid_exact_evm_payload_signature'
  if (/used or canceled|already used/i.test(message)) return 'invalid_exact_evm_nonce_already_used'
  if (/expired/i.test(message)) return 'invalid_exact_evm_payload_authorization_valid_before'
  if (/not yet valid/i.test(message)) return 'invalid_exact_evm_payload_authorization_valid_after'
  if (/blacklist/i.test(message)) return 'invalid_transaction_state'
  return 'invalid_exact_evm_transaction_simulation_failed'
}

/**
 * Runs transferWithAuthorization as an eth_call against the chain. The token
 * itself then checks what the facilitator cannot see offline: the payer's
 * balance, whether the nonce is already used on chain, and the signature over
 * the contract's real domain. Returns undefined when it would succeed.
 *
 * A revert is a verdict. An RPC that cannot answer is not: it throws, so the
 * caller fails closed instead of calling the payment valid.
 */
export async function simulateTransfer(
  viemChain: Chain,
  transport: Transport,
  asset: string,
  authorization: EIP3009Authorization,
  signature: `0x${string}`,
): Promise<{ reason: string; error: string } | undefined> {
  const client = createPublicClient({ chain: viemChain, transport })
  const { v, r, s } = splitSignature(signature)
  try {
    await client.simulateContract({
      account: authorization.from,
      address: getAddress(asset),
      abi: TRANSFER_WITH_AUTH_ABI,
      functionName: 'transferWithAuthorization',
      args: [authorization.from, authorization.to, BigInt(authorization.value), BigInt(authorization.validAfter), BigInt(authorization.validBefore), authorization.nonce, v, r, s],
    })
    return undefined
  } catch (err) {
    const revert = err instanceof BaseError ? err.walk((e) => e instanceof ContractFunctionRevertedError) : undefined
    if (revert instanceof ContractFunctionRevertedError) {
      const message = revert.reason ?? revert.shortMessage
      return { reason: revertReason(message), error: `Transfer would revert: ${message}` }
    }
    throw err
  }
}
