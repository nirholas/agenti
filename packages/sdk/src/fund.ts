/**
 * Paying a USDC price with whatever the wallet holds.
 *
 * The wallet's USDC is used first. If it is short, a funding provider (a DEX
 * or a bridge) is asked for a live quote for the missing part, the quote is
 * checked against an independent price, and only then is anything swapped.
 */
import { x402HTTPClient } from '@x402/core/client'
import type { PaymentRequired, PaymentRequirements } from '@x402/core/types'
import { Connection, Keypair, VersionedTransaction } from '@solana/web3.js'
import { NATIVE, findChain, findToken, fromAtomic, getChainInfo, rpcUrlFor, toAtomic } from '@agenti/core'
import type { AgentiWallet, Chain, ChainInfo, TokenInfo } from '@agenti/core'
import { getAllBalances } from './balances.js'
import { confirmSolana, simulateSolana } from './send.js'
import { TransferUnconfirmedError, reasonOf } from './transfer-errors.js'
import { pay } from './pay.js'
import type { PayOptions } from './pay.js'
import { getPrice } from './solana/price-oracle.js'
import { getJupiterQuote, JUPITER_SWAP_API, jupiterHeaders } from './solana/jupiter.js'
import type { JupiterQuote } from './solana/jupiter.js'
import { createAgentiX402Client } from './x402/client.js'
import { dollarsToAtomic } from './x402/stablecoins.js'
import type { FundingProvider, FundingQuote, FundingRequest, FundingResult } from './funding.js'

const WSOL = 'So11111111111111111111111111111111111111112'

/** Swaps on Solana through Jupiter, with the output amount fixed. */
export function jupiterFunding(options: { rpcUrls?: Partial<Record<string, string>> } = {}): FundingProvider {
  const mint = (token: string): string => (token === NATIVE ? WSOL : token)
  return {
    name: 'jupiter',
    supports: ({ from, to }) => from.chain === 'solana' && to.chain === 'solana' && mint(from.token) !== mint(to.token),
    async quote(request) {
      const quote = await getJupiterQuote({
        inputMint: mint(request.from.token),
        outputMint: mint(request.to.token),
        amount: request.to.amount,
        swapMode: 'ExactOut',
        slippageBps: request.slippageBps ?? 50,
      })
      return {
        provider: 'jupiter',
        request,
        // For ExactOut the threshold is the most input the swap may take.
        amountIn: BigInt(quote.otherAmountThreshold),
        minAmountOut: request.to.amount,
        expiresAt: Date.now() + 30_000,
        estimatedSeconds: 5,
        raw: quote,
      }
    },
    async execute(quote, wallet): Promise<FundingResult> {
      if (Date.now() > quote.expiresAt) throw new Error('Jupiter quote expired')
      const keypair = Keypair.fromSecretKey(wallet.solana.privateKey)
      const response = await fetch(`${JUPITER_SWAP_API}/swap`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...jupiterHeaders() },
        body: JSON.stringify({
          quoteResponse: quote.raw as JupiterQuote,
          userPublicKey: wallet.solana.address,
          wrapAndUnwrapSol: true,
          dynamicComputeUnitLimit: true,
        }),
      })
      if (!response.ok) throw new Error(`Jupiter swap API ${response.status}: ${await response.text()}`)
      const { swapTransaction, lastValidBlockHeight } = (await response.json()) as { swapTransaction: string; lastValidBlockHeight: number }
      const tx = VersionedTransaction.deserialize(Buffer.from(swapTransaction, 'base64'))
      tx.sign([keypair])
      const connection = new Connection(rpcUrlFor('solana', options.rpcUrls), 'confirmed')
      const before = await balanceOf('solana', quote.request.to.token, wallet, options.rpcUrls)
      const serialized = tx.serialize()
      await simulateSolana(connection, serialized)
      const hash = await confirmSolana(connection, serialized, lastValidBlockHeight, 'solana')
      const after = await waitForBalance('solana', quote.request.to.token, before + quote.minAmountOut, wallet, options.rpcUrls).catch((err: unknown) => {
        throw new TransferUnconfirmedError(hash, 'solana', `the swap is confirmed, but ${reasonOf(err)}`)
      })
      const amountOut = after - before
      return { provider: 'jupiter', transactions: [{ chain: 'solana', hash }], amountOut }
    },
  }
}

async function balanceOf(chain: Chain, token: string, wallet: AgentiWallet, rpcUrls?: Partial<Record<string, string>>): Promise<bigint> {
  const report = await getAllBalances({
    evmAddress: wallet.evm.address,
    solanaAddress: wallet.solana.address,
    chains: [chain],
    includeZero: true,
    ...(rpcUrls ? { rpcUrls } : {}),
  })
  if (report.errors[0]) throw new Error(`Could not read the ${chain} balance: ${report.errors[0].error}`)
  const entry = report.balances.find((b) => b.address.toLowerCase() === token.toLowerCase())
  if (!entry) throw new Error(`${token} on ${chain} is not in the token registry`)
  return entry.raw
}

async function waitForBalance(chain: Chain, token: string, atLeast: bigint, wallet: AgentiWallet, rpcUrls?: Partial<Record<string, string>>): Promise<bigint> {
  let last = 0n
  for (let attempt = 0; attempt < 20; attempt++) {
    last = await balanceOf(chain, token, wallet, rpcUrls).catch(() => last)
    if (last >= atLeast) return last
    await new Promise((resolve) => setTimeout(resolve, 1_500))
  }
  throw new Error(`Funding finished but the ${chain} balance is ${last}, below the ${atLeast} needed. Nothing was paid.`)
}

export interface AnyTokenOptions extends PayOptions {
  /** What to spend when the wallet is short of USDC. */
  from: { chain: Chain; token: string }
  /** Most of that token to spend, in human units. Required when it has no price feed. */
  maxAmountIn?: string | number
  /** Where swaps come from. Default: Jupiter, which covers Solana only. */
  providers?: FundingProvider[]
  /** How far a quote may be from the oracle price, in basis points. Default 200 (2%). */
  maxDeviationBps?: number
  /** Buy at least this much USDC, so small prices do not each pay for their own swap. */
  minTopUp?: string | number
  slippageBps?: number
  /** Independent USD price. Default: Pyth, then CoinGecko. */
  priceOf?: (symbol: string) => Promise<number>
}

export interface AnyTokenResult {
  response: Response
  /** The swap or bridge that funded the payment. Absent when the wallet had enough USDC. */
  funding?: FundingResult
}

/** Throws when a quote costs noticeably more than the oracle says it should. */
export async function assertFairQuote(
  quote: FundingQuote,
  source: TokenInfo,
  target: TokenInfo,
  options: Pick<AnyTokenOptions, 'maxDeviationBps' | 'maxAmountIn' | 'priceOf'>,
): Promise<void> {
  const priceOf = options.priceOf ?? (async (symbol: string) => (await getPrice(symbol)).price)
  let prices: [number, number]
  try {
    prices = await Promise.all([priceOf(source.symbol), priceOf(target.symbol)])
    if (!prices.every((price) => Number.isFinite(price) && price > 0)) throw new Error('no usable price')
  } catch (err) {
    if (options.maxAmountIn !== undefined) return // The caller set the hard limit instead.
    throw new Error(
      `No price for ${source.symbol} to check this quote against (${err instanceof Error ? err.message : String(err)}). Set maxAmountIn to allow it.`,
    )
  }
  const valueIn = Number(fromAtomic(quote.amountIn, source.decimals)) * prices[0]
  const valueOut = Number(fromAtomic(quote.minAmountOut, target.decimals)) * prices[1]
  const deviation = (valueIn / valueOut - 1) * 10_000
  const limit = options.maxDeviationBps ?? 200
  if (deviation > limit) {
    throw new Error(
      `${quote.provider} wants $${valueIn.toFixed(4)} of ${source.symbol} for $${valueOut.toFixed(4)} of ${target.symbol}, ` +
        `${Math.round(deviation)} bps over the oracle price (limit ${limit}). For small prices, set minTopUp to buy more at once.`,
    )
  }
}

async function readTerms(url: string, init: RequestInit, wallet: AgentiWallet): Promise<PaymentRequired | Response> {
  const response = await fetch(url, init)
  if (response.status !== 402) return response
  const http = new x402HTTPClient(createAgentiX402Client({ evm: wallet.evm, solana: wallet.solana }))
  const body: unknown = await response.clone().json().catch(() => undefined)
  try {
    return http.getPaymentRequiredResponse((name) => response.headers.get(name), body)
  } catch {
    return response
  }
}

/**
 * Like `pay()`, but a wallet without enough USDC first converts `from`.
 *
 * Nothing is swapped unless the price is in USDC on a chain a provider can
 * reach, within `maxAmount` ($1 by default, as in `pay()`), and the quote is
 * within `maxAmountIn` and close to the oracle price.
 */
export async function payWithAnyToken(url: string, wallet: AgentiWallet, options: AnyTokenOptions): Promise<AnyTokenResult> {
  const { from, maxAmountIn, providers = [jupiterFunding(options.rpcUrls ? { rpcUrls: options.rpcUrls } : {})], maxDeviationBps, minTopUp, slippageBps, priceOf, ...payOptions } = options
  const { maxAmount, preferNetworks, solanaRpcUrl: _solana, spendControls: _controls, rpcUrls, ...init } = payOptions
  if (init.body !== undefined && init.body !== null && typeof init.body !== 'string') {
    throw new Error('payWithAnyToken needs a string body, because the request is sent more than once')
  }

  const terms = await readTerms(url, init, wallet)
  if (terms instanceof Response) return { response: terms }

  const sourceChain = getChainInfo(from.chain)
  const source = findToken(sourceChain, from.token)
  if (!source) throw new Error(`${from.token} on ${from.chain} is not in the token registry`)
  const capIn = maxAmountIn === undefined ? undefined : toAtomic(maxAmountIn, source.decimals)

  const offers = usdcOffers(terms, maxAmount)
  if (offers.length === 0) throw new Error(`${url} offers no USDC price within the limit`)
  const rank = (offer: UsdcOffer): number => {
    const preferred = preferNetworks?.findIndex((n) => n === offer.requirements.network || findChain(n)?.key === offer.chain.key) ?? -1
    return (preferred === -1 ? 100 : preferred) + (offer.chain.key === sourceChain.key ? 0 : 0.5)
  }
  offers.sort((a, b) => rank(a) - rank(b))

  const payOn = (offer: UsdcOffer): Promise<Response> =>
    pay(url, wallet.evm, wallet.solana, { ...payOptions, maxAmount: offer.amount, preferNetworks: [offer.requirements.network] })

  const problems: string[] = []
  for (const offer of offers) {
    const held = await balanceOf(offer.chain.key, offer.token.address, wallet, rpcUrls).catch((err: unknown) => {
      problems.push(`${offer.chain.key}: ${err instanceof Error ? err.message : String(err)}`)
      return undefined
    })
    if (held === undefined) continue
    if (held >= offer.amount) return { response: await payOn(offer) }

    const topUp = minTopUp === undefined ? 0n : toAtomic(minTopUp, offer.token.decimals)
    const shortfall = offer.amount - held
    const request: FundingRequest = {
      from: { chain: sourceChain.key, token: source.address },
      to: { chain: offer.chain.key, token: offer.token.address, amount: shortfall > topUp ? shortfall : topUp },
      ...(capIn === undefined ? {} : { maxAmountIn: capIn }),
      ...(slippageBps === undefined ? {} : { slippageBps }),
      owner: { evm: wallet.evm.address, solana: wallet.solana.address },
    }
    const quotes: Array<{ provider: FundingProvider; quote: FundingQuote }> = []
    for (const provider of providers.filter((p) => p.supports?.(request) ?? true)) {
      try {
        const quote = await provider.quote(request)
        if (quote.minAmountOut < request.to.amount) throw new Error('quote does not cover the amount needed')
        if (quote.amountIn <= 0n) throw new Error('quote has no input amount')
        if (capIn !== undefined && quote.amountIn > capIn) throw new Error(`needs ${fromAtomic(quote.amountIn, source.decimals)} ${source.symbol}, over maxAmountIn`)
        await assertFairQuote(quote, source, offer.token, {
          ...(maxDeviationBps === undefined ? {} : { maxDeviationBps }),
          ...(maxAmountIn === undefined ? {} : { maxAmountIn }),
          ...(priceOf ? { priceOf } : {}),
        })
        quotes.push({ provider, quote })
      } catch (err) {
        problems.push(`${offer.chain.key} via ${provider.name}: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
    const best = quotes.sort((a, b) => (a.quote.amountIn < b.quote.amountIn ? -1 : 1))[0]
    if (!best) continue
    // Errors past this point propagate: money may have moved.
    const funding = await best.provider.execute(best.quote, wallet)
    await waitForBalance(offer.chain.key, offer.token.address, offer.amount, wallet, rpcUrls).catch((err: unknown) => {
      const funded = funding.transactions.at(-1)
      throw new TransferUnconfirmedError(funded?.hash, funded?.chain ?? offer.chain.key, `the ${funding.provider} swap finished, but ${reasonOf(err)}`)
    })
    return { response: await payOn(offer), funding }
  }
  throw new Error(`Could not fund the payment for ${url}: ${problems.join('; ') || `no provider routes from ${from.chain}`}`)
}

interface UsdcOffer {
  requirements: PaymentRequirements
  chain: ChainInfo
  token: TokenInfo
  amount: bigint
}

function usdcOffers(terms: PaymentRequired, maxAmount: string | bigint | undefined): UsdcOffer[] {
  return terms.accepts.flatMap((requirements) => {
    const chain = findChain(requirements.network)
    const token = chain && findToken(chain, requirements.asset)
    const raw = (requirements as PaymentRequirements & { maxAmountRequired?: string }).maxAmountRequired ?? requirements.amount
    if (!chain || !token || token.symbol !== 'USDC' || requirements.scheme !== 'exact' || !/^\d+$/.test(raw)) return []
    const amount = BigInt(raw)
    const cap = maxAmount === undefined ? dollarsToAtomic('1', token.decimals) : BigInt(maxAmount)
    return amount <= cap ? [{ requirements, chain, token, amount }] : []
  })
}
