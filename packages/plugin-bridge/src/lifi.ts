import { PluginError } from '@agenti/plugins-registry'

const NAME = 'bridge'

/** Chains this plugin routes between, with LI.FI's ids. Read from https://li.quest/v1/chains on 2026-12-15. */
export const LIFI_CHAINS = {
  ethereum: { id: 1, native: '0x0000000000000000000000000000000000000000' },
  base: { id: 8453, native: '0x0000000000000000000000000000000000000000' },
  arbitrum: { id: 42161, native: '0x0000000000000000000000000000000000000000' },
  polygon: { id: 137, native: '0x0000000000000000000000000000000000000000' },
  solana: { id: 1151111081099710, native: '11111111111111111111111111111111' },
} as const
export type BridgeChain = keyof typeof LIFI_CHAINS

/** The LI.FI contract on every EVM chain above. Any other target is refused. */
export const LIFI_DIAMOND = '0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE'

export function isBridgeChain(chain: string): chain is BridgeChain {
  return Object.hasOwn(LIFI_CHAINS, chain)
}

export interface LifiCost { amount: string; amountUSD?: string; included?: boolean; token: { address: string; chainId: number } }

/** The parts of a LI.FI quote this plugin reads. */
export interface LifiQuote {
  id: string
  tool: string
  action: {
    fromChainId: number
    toChainId: number
    fromToken: { address: string }
    toToken: { address: string }
    fromAmount: string
    fromAddress: string
    toAddress: string
  }
  estimate: {
    fromAmount: string
    toAmount: string
    toAmountMin: string
    approvalAddress?: string
    executionDuration?: number
    fromAmountUSD?: string
    toAmountUSD?: string
    feeCosts?: LifiCost[]
    gasCosts?: LifiCost[]
  }
  transactionRequest?: { to?: string; from?: string; data?: unknown; value?: string; chainId?: number }
}

export interface LifiStatus {
  status: 'NOT_FOUND' | 'INVALID' | 'PENDING' | 'DONE' | 'FAILED'
  substatus?: string
  substatusMessage?: string
  lifiExplorerLink?: string
  receiving?: { txHash?: string; chainId?: number; amount?: string; token?: { address: string } }
}

export interface LifiClientOptions {
  apiKey?: string
  baseUrl?: string
  fetch?: typeof globalThis.fetch
}

/** Thin client for the two LI.FI endpoints this plugin needs. https://docs.li.fi */
export class LifiClient {
  constructor(private readonly options: LifiClientOptions = {}) {}

  private async get(path: string, params: Record<string, string>): Promise<unknown> {
    const url = `${this.options.baseUrl ?? 'https://li.quest/v1'}${path}?${new URLSearchParams(params)}`
    const res = await (this.options.fetch ?? globalThis.fetch)(url, {
      headers: { accept: 'application/json', ...(this.options.apiKey ? { 'x-lifi-api-key': this.options.apiKey } : {}) },
      signal: AbortSignal.timeout(30_000),
    })
    const json = (await res.json().catch(() => undefined)) as { message?: unknown } | undefined
    if (!res.ok || json === undefined) {
      throw new PluginError(NAME, `LI.FI ${path} failed with ${res.status}${typeof json?.message === 'string' ? `: ${json.message.slice(0, 300)}` : ''}`)
    }
    return json
  }

  /** A quote sized so that at least `toAmount` arrives after slippage. */
  async quoteToAmount(params: { fromChain: number; toChain: number; fromToken: string; toToken: string; toAmount: bigint; fromAddress: string; toAddress: string; slippageBps: number }): Promise<LifiQuote> {
    return (await this.get('/quote/toAmount', {
      fromChain: String(params.fromChain),
      toChain: String(params.toChain),
      fromToken: params.fromToken,
      toToken: params.toToken,
      toAmount: params.toAmount.toString(),
      fromAddress: params.fromAddress,
      toAddress: params.toAddress,
      slippage: String(params.slippageBps / 10_000),
    })) as LifiQuote
  }

  async status(params: { txHash: string; fromChain: number; toChain: number }): Promise<LifiStatus> {
    return (await this.get('/status', { txHash: params.txHash, fromChain: String(params.fromChain), toChain: String(params.toChain) })) as LifiStatus
  }
}
