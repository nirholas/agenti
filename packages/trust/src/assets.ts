import { SOLANA_DEVNET, SOLANA_MAINNET, sameWallet } from './wallet.js'

export interface StableAsset {
  network: string
  asset: string
  symbol: string
  decimals: number
}

/**
 * Dollar tokens that count as payment evidence and can be priced in dollars.
 *
 * The list is short on purpose. If any token counted, anyone could mint one,
 * pay themselves a million of it and buy a reputation.
 * Addresses match packages/facilitator/src/chains.ts and packages/sdk/src/serve.ts.
 */
export const STABLE_ASSETS: readonly StableAsset[] = [
  { network: 'eip155:1', asset: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', symbol: 'USDC', decimals: 6 },
  { network: 'eip155:8453', asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', symbol: 'USDC', decimals: 6 },
  { network: 'eip155:42161', asset: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', symbol: 'USDC', decimals: 6 },
  { network: 'eip155:137', asset: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', symbol: 'USDC', decimals: 6 },
  { network: 'eip155:84532', asset: '0x036CbD53842c5426634e7929541eC2318f3dCF7e', symbol: 'USDC', decimals: 6 },
  { network: SOLANA_MAINNET, asset: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', symbol: 'USDC', decimals: 6 },
  { network: SOLANA_DEVNET, asset: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU', symbol: 'USDC', decimals: 6 },
]

export const TEST_NETWORKS: ReadonlySet<string> = new Set(['eip155:84532', SOLANA_DEVNET])

const ALIASES: Record<string, string> = {
  base: 'eip155:8453',
  'base-mainnet': 'eip155:8453',
  'base-sepolia': 'eip155:84532',
  'ethereum-mainnet': 'eip155:1',
  'arbitrum-mainnet': 'eip155:42161',
  'polygon-mainnet': 'eip155:137',
  polygon: 'eip155:137',
  solana: SOLANA_MAINNET,
  'solana-mainnet': SOLANA_MAINNET,
  'mainnet-beta': SOLANA_MAINNET,
  'solana-devnet': SOLANA_DEVNET,
  devnet: SOLANA_DEVNET,
}

/** Turns an x402 v1 network name into its CAIP-2 id. Ids pass through. */
export function normalizeNetwork(network: string): string {
  return ALIASES[network] ?? network
}

export function findStableAsset(
  network: string,
  asset: string,
  assets: readonly StableAsset[] = STABLE_ASSETS,
): StableAsset | undefined {
  return assets.find((a) => a.network === network && sameWallet(a.asset, asset))
}

/** Dollar value in millionths of a dollar, or undefined when the asset is not a known dollar token. */
export function usdMicros(network: string, asset: string, amount: bigint, assets: readonly StableAsset[] = STABLE_ASSETS): bigint | undefined {
  const known = findStableAsset(network, asset, assets)
  if (!known) return undefined
  if (known.decimals >= 6) {
    const unit = 10n ** BigInt(known.decimals - 6)
    // Round up, so a price is never shown as lower than it is.
    return (amount + unit - 1n) / unit
  }
  return amount * 10n ** BigInt(6 - known.decimals)
}

/** "0.01" or "$0.01" to millionths of a dollar. */
export function parseUsd(input: string): bigint {
  const match = /^\$?(\d{1,12})(?:\.(\d{1,6}))?$/.exec(input.trim())
  if (!match) throw new Error(`Not a dollar amount: ${input.slice(0, 40)}`)
  return BigInt(match[1] as string) * 1_000_000n + BigInt((match[2] ?? '').padEnd(6, '0'))
}

export function formatUsd(micros: bigint): string {
  const fraction = (micros % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '').padEnd(2, '0')
  return `$${micros / 1_000_000n}.${fraction}`
}
