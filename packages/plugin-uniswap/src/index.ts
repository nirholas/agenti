import { z } from 'zod'
import type { AgentiWallet } from '@agenti/core'
import type { FundingRequest } from '@agenti/sdk'
import { PluginError, atomicAmount, definePlugin, tool, uniswapManifest } from '@agenti/plugins-registry'
import type { AgentiPlugin } from '@agenti/plugins-registry'
import { UniswapProvider } from './provider.js'
import type { Route, UniswapOptions } from './provider.js'

export { UniswapProvider, encodeReversePath } from './provider.js'
export type { Route, UniswapOptions } from './provider.js'
export { DEPLOYMENTS } from './contracts.js'
export type { UniswapChain } from './contracts.js'

export interface UniswapPluginConfig extends UniswapOptions {
  /** Needed to swap. Quotes work without it. */
  wallet?: AgentiWallet
}

const token = z.union([z.literal('native'), z.string().regex(/^0x[0-9a-fA-F]{40}$/, 'must be a token address or "native"')])
const swap = {
  chain: z.enum(['ethereum', 'base', 'arbitrum', 'polygon']),
  tokenIn: token,
  tokenOut: token,
  amountOut: atomicAmount.describe('Exact amount to receive, in the token\'s smallest unit'),
  slippageBps: z.number().int().min(0).max(10_000).optional(),
}

export function uniswapPlugin(config: UniswapPluginConfig = {}): AgentiPlugin & { provider: UniswapProvider } {
  const { wallet, ...options } = config
  const provider = new UniswapProvider(options)
  const request = (input: { chain: 'ethereum' | 'base' | 'arbitrum' | 'polygon'; tokenIn: string; tokenOut: string; amountOut: bigint; slippageBps?: number | undefined; maxAmountIn?: bigint | undefined }): FundingRequest => ({
    from: { chain: input.chain, token: input.tokenIn },
    to: { chain: input.chain, token: input.tokenOut, amount: input.amountOut },
    owner: wallet ? { evm: wallet.evm.address } : {},
    ...(input.slippageBps === undefined ? {} : { slippageBps: input.slippageBps }),
    ...(input.maxAmountIn === undefined ? {} : { maxAmountIn: input.maxAmountIn }),
  })
  const plugin = definePlugin(uniswapManifest, [
    tool({
      name: 'uniswap_quote',
      input: z.object({ ...swap, maxAmountIn: atomicAmount.optional() }).strict(),
      execute: async (input) => {
        const quote = await provider.quote(request(input))
        const route = quote.raw as Route
        return { quotedAmountIn: route.quotedIn, maxAmountIn: quote.amountIn, amountOut: quote.minAmountOut, route: route.tokens, feeTiers: route.fees, expiresAt: new Date(quote.expiresAt).toISOString() }
      },
    }),
    tool({
      name: 'uniswap_swap',
      input: z.object({ ...swap, maxAmountIn: atomicAmount.describe('The most the swap may spend, in the input token\'s smallest unit') }).strict(),
      execute: async (input) => {
        if (!wallet) throw new PluginError('uniswap', 'set AGENTI_EVM_PRIVATE_KEY, or pass a wallet, to swap', 'config')
        return provider.execute(await provider.quote(request(input)), wallet)
      },
    }),
  ])
  return Object.assign(plugin, { provider })
}
