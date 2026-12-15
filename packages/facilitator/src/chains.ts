import { findChain, findToken, listChains } from '@agenti/core'
import type { EvmChainInfo, TokenInfo } from '@agenti/core'
import type { Chain } from 'viem'

export interface ChainConfig {
  caip2: string
  viemChain: Chain
  /** USDC on this chain. Absent on chains where agenti only knows another stablecoin. */
  usdc?: `0x${string}`
  /** Every stablecoin this facilitator settles here. */
  tokens: TokenInfo[]
  /** RPC URL from the environment, when one is set. */
  rpc?: string | undefined
  /** Legacy x402 v1 network names that resolve to this chain. */
  aliases: string[]
}

/**
 * The networks this facilitator accepts: every EVM chain in the shared
 * registry of `@agenti/core`, so the facilitator can never disagree with the
 * SDK about a token address, its decimals or its EIP-712 domain.
 */
export const CHAINS: ChainConfig[] = listChains()
  .filter((chain): chain is EvmChainInfo => chain.kind === 'evm')
  .map((chain) => {
    const usdc = findToken(chain, 'USDC')
    return {
      caip2: chain.caip2,
      viemChain: chain.viemChain,
      ...(usdc ? { usdc: usdc.address as `0x${string}` } : {}),
      tokens: chain.tokens,
      rpc: chain.rpcEnv.map((name) => process.env[name]).find(Boolean),
      aliases: [chain.key, ...chain.aliases],
    }
  })

/**
 * Resolves a CAIP-2 identifier or a legacy x402 v1 network name to its chain.
 * Returns undefined for a network this facilitator does not support.
 */
export function getChain(network: string): ChainConfig | undefined {
  const caip2 = findChain(network)?.caip2
  return CHAINS.find((c) => c.caip2 === caip2)
}

/**
 * Resolves the network a payment claims against the network the resource asked
 * to be paid on, and requires them to be the same chain.
 *
 * Without this binding a payer can have an EIP-3009 authorization verified and
 * settled on a chain of their choosing while the server only ever advertised
 * another, which is how a payment lands on a testnet, or on a chain where
 * `requirements.asset` is a different token entirely. The two are compared as
 * resolved chains rather than raw strings so a v1 client sending
 * "base-mainnet" still matches a server that advertised "eip155:8453".
 */
export function resolveNetworkPair(
  paymentNetwork: string,
  requirementsNetwork: string,
): { chain: ChainConfig } | { error: string } {
  const paymentChain = getChain(paymentNetwork)
  if (!paymentChain) return { error: `Unsupported network: ${paymentNetwork}` }

  const requiredChain = getChain(requirementsNetwork)
  if (!requiredChain) return { error: `Unsupported required network: ${requirementsNetwork}` }

  if (paymentChain.caip2 !== requiredChain.caip2) {
    return {
      error:
        `Network mismatch: payment is on ${paymentChain.caip2} ` +
        `but payment is required on ${requiredChain.caip2}`,
    }
  }

  return { chain: paymentChain }
}

/** The registry entry for an asset on a chain, or undefined when it is not one we settle. */
export function settleableToken(chain: ChainConfig, asset: string): TokenInfo | undefined {
  return chain.tokens.find((token) => token.address.toLowerCase() === asset.toLowerCase())
}

/**
 * Asserts the asset can be settled with `transferWithAuthorization` on this
 * chain. Returns an error string, or null when it can. This stops the
 * facilitator being coerced into calling an arbitrary attacker-supplied
 * contract with its own gas key.
 */
export function checkAsset(chain: ChainConfig, asset: string): string | null {
  const token = settleableToken(chain, asset)
  if (!token) return `Unsupported asset for ${chain.caip2}: ${asset}`
  if (!token.eip3009) return `${token.symbol} on ${chain.caip2} has no EIP-3009; pay it through Permit2`
  return null
}
