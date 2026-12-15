import type { AgentiWallet, Chain } from '@agenti/core'

/**
 * The contract between "I need this token on this chain" and whatever can make
 * it happen: a DEX on the same chain, a bridge between chains, an on-ramp.
 *
 * `payWithAnyToken()` drives these. Jupiter on Solana ships in this package;
 * `@agenti/plugin-uniswap` and `@agenti/plugin-bridge` implement the same
 * interface for EVM and cross-chain routes.
 *
 * All amounts are atomic units as bigint.
 */
export interface FundingRequest {
  /** What is spent. `token` is a contract address, an SPL mint, or 'native'. */
  from: { chain: Chain; token: string }
  /** What must arrive. `amount` is the least that is acceptable after slippage. */
  to: { chain: Chain; token: string; amount: bigint }
  /** Most of the source token the route may spend. A quote above it must be refused. */
  maxAmountIn?: bigint
  /** Slippage tolerance in basis points. Providers default to 50 (0.5%). */
  slippageBps?: number
  /** Accounts that hold the funds. Output always goes to the same owner. */
  owner: { evm?: `0x${string}`; solana?: string }
}

export interface FundingQuote {
  /** Name of the provider that issued the quote. */
  provider: string
  request: FundingRequest
  /** Most of the source token that can leave the wallet under this quote. */
  amountIn: bigint
  /** Least of the target token that arrives, or the swap reverts. */
  minAmountOut: bigint
  /** Unix milliseconds after which the quote must not be executed. */
  expiresAt: number
  /** Rough settlement time, for routes that are not instant. */
  estimatedSeconds?: number
  /** Provider-specific data execute() needs. Opaque to callers. */
  raw: unknown
}

export interface FundingResult {
  provider: string
  /** Every transaction sent, in order, each confirmed on its chain. */
  transactions: Array<{ chain: Chain; hash: string }>
  /** Amount that left, when the provider can measure it. */
  amountIn?: bigint
  /** Amount that arrived, measured on chain. Never an estimate. */
  amountOut: bigint
}

export interface FundingProvider {
  /** Stable identifier, e.g. 'jupiter', 'uniswap', 'lifi'. */
  readonly name: string
  /** Cheap check that needs no network. Omit to be asked for a quote every time. */
  supports?(request: FundingRequest): boolean
  /** A live quote for the request. Throws when there is no route. */
  quote(request: FundingRequest): Promise<FundingQuote>
  /**
   * Executes a quote and resolves once the target token has arrived.
   * Throws when the quote expired or the output fell short; never resolves
   * with an amount it did not observe.
   */
  execute(quote: FundingQuote, wallet: AgentiWallet): Promise<FundingResult>
}
