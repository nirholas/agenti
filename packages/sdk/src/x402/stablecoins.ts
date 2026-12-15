/**
 * Extends the reference client's list of recognized stablecoins with the ones
 * in agenti's registry (USDT on Arbitrum, Polygon, BSC, ...), under the same
 * per-payment dollar cap. Without this, a USDT price is refused as an unknown
 * asset even though its value is known.
 */
import type { SpendControls } from '@x402/core/client'
import { findDefaultAsset as findEvmDefaultAsset } from '@x402/evm'
import { findDefaultAsset as findSvmDefaultAsset } from '@x402/svm'
import { listChains } from '@agenti/core'
import type { TokenInfo } from '@agenti/core'

type Network = `${string}:${string}`

/** Converts "$1.50", "1.5" or 1.5 to atomic units with the given decimals. */
export function dollarsToAtomic(value: string | number, decimals: number): bigint {
  const text = String(value).trim().replace(/^\$/, '')
  if (!/^\d+(\.\d+)?$/.test(text)) throw new Error(`Invalid spend limit: ${String(value)}`)
  const [whole = '0', fraction = ''] = text.split('.')
  const padded = (fraction + '0'.repeat(decimals)).slice(0, decimals)
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(padded || '0')
}

const EXTRA: Array<{ network: Network; token: TokenInfo }> = listChains().flatMap((chain) =>
  chain.tokens
    .filter((token) => !(chain.kind === 'evm' ? findEvmDefaultAsset : findSvmDefaultAsset)(token.address, chain.caip2 as Network))
    .map((token) => ({ network: chain.caip2 as Network, token })),
)

export function withRegistryStablecoins(controls: SpendControls | false | undefined): SpendControls | false {
  if (controls === false) return false
  if (controls?.allowedAssets === true) return controls
  const own = controls?.allowedAssets ?? []
  const limit = controls?.maxAmountPerPayment ?? '$1'
  // The caller's own entries come first, so an explicit cap always wins.
  const added = EXTRA.filter(
    ({ network, token }) => !own.some((entry) => entry.network === network && entry.asset.toLowerCase() === token.address.toLowerCase()),
  ).map(({ network, token }) => ({
    network,
    asset: token.address,
    ...(limit === false ? {} : { maxAmountPerPayment: dollarsToAtomic(limit, token.decimals).toString() }),
  }))
  return { ...controls, allowedAssets: [...own, ...added] }
}
