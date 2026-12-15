import { z } from 'zod'
import type { AgentiWallet } from '@agenti/core'
import type { FundingRequest } from '@agenti/sdk'
import { PluginError, atomicAmount, bridgeManifest, definePlugin, tool } from '@agenti/plugins-registry'
import type { AgentiPlugin } from '@agenti/plugins-registry'
import { BridgeProvider, costBps } from './provider.js'
import type { BridgeOptions } from './provider.js'
import type { LifiQuote } from './lifi.js'

export { BridgeProvider, BridgeTransferError, costBps, transferState } from './provider.js'
export type { BridgeOptions, TransferState } from './provider.js'
export { LIFI_CHAINS, LIFI_DIAMOND, LifiClient } from './lifi.js'
export type { BridgeChain, LifiClientOptions, LifiQuote, LifiStatus } from './lifi.js'
export { checkTransaction } from './solana.js'
export type { SolanaLimits, SolanaRpc } from './solana.js'

export interface BridgePluginConfig extends BridgeOptions {
  wallet?: AgentiWallet
}

const chain = z.enum(['ethereum', 'base', 'arbitrum', 'polygon', 'solana'])
const transfer = {
  fromChain: chain,
  fromToken: z.string().min(1).max(64).describe('Token address, mint or "native"'),
  toChain: chain,
  toToken: z.string().min(1).max(64).describe('Token address, mint or "native"'),
  amountOut: atomicAmount.describe('Least amount that must arrive, in the token\'s smallest unit'),
  slippageBps: z.number().int().min(1).max(10_000).optional(),
}

export function bridgePlugin(config: BridgePluginConfig = {}): AgentiPlugin & { provider: BridgeProvider } {
  const { wallet, ...options } = config
  const provider = new BridgeProvider(options)
  const needWallet = (): AgentiWallet => {
    if (!wallet) throw new PluginError('bridge', 'set AGENTI_EVM_PRIVATE_KEY and AGENTI_SOLANA_PRIVATE_KEY, or pass a wallet', 'config')
    return wallet
  }
  interface Input { fromChain: FundingRequest['from']['chain']; fromToken: string; toChain: FundingRequest['to']['chain']; toToken: string; amountOut: bigint; slippageBps?: number | undefined; maxAmountIn?: bigint | undefined }
  const request = (input: Input): FundingRequest => {
    const w = needWallet()
    return {
      from: { chain: input.fromChain, token: input.fromToken },
      to: { chain: input.toChain, token: input.toToken, amount: input.amountOut },
      owner: { evm: w.evm.address, solana: w.solana.address },
      ...(input.slippageBps === undefined ? {} : { slippageBps: input.slippageBps }),
      ...(input.maxAmountIn === undefined ? {} : { maxAmountIn: input.maxAmountIn }),
    }
  }
  const plugin = definePlugin(bridgeManifest, [
    tool({
      name: 'bridge_quote',
      input: z.object({ ...transfer, maxAmountIn: atomicAmount.optional() }).strict(),
      execute: async (input) => {
        const quote = await provider.quote(request(input))
        const { lifi } = quote.raw as { lifi: LifiQuote }
        return { route: lifi.tool, maxAmountIn: quote.amountIn, minAmountOut: quote.minAmountOut, costBps: Math.round(costBps(lifi) ?? 0), estimatedSeconds: quote.estimatedSeconds ?? null, expiresAt: new Date(quote.expiresAt).toISOString() }
      },
    }),
    tool({
      name: 'bridge_transfer',
      input: z.object({ ...transfer, maxAmountIn: atomicAmount.describe('The most that may leave the source chain, in the token\'s smallest unit') }).strict(),
      execute: async (input) => provider.execute(await provider.quote(request(input)), needWallet()),
    }),
    tool({
      name: 'bridge_status',
      input: z.object({ fromChain: chain, transaction: z.string().min(32).max(100), toChain: chain }).strict(),
      execute: (input) => provider.status({ chain: input.fromChain, hash: input.transaction }, input.toChain),
    }),
  ])
  return Object.assign(plugin, { provider })
}
