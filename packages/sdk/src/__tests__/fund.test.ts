import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { findToken, generateWallet } from '@agenti/core'
import { assertFairQuote, payWithAnyToken } from '../fund.js'
import type { FundingProvider, FundingQuote } from '../funding.js'
import { getAllBalances } from '../balances.js'
import { withRegistryStablecoins } from '../x402/stablecoins.js'

vi.mock('../balances.js', () => ({ getAllBalances: vi.fn() }))

const usdc = findToken('base', 'USDC')!
const wallet = generateWallet()
let held = 0n
let paidHeaders: string[] = []

beforeEach(() => {
  held = 0n
  paidHeaders = []
  vi.mocked(getAllBalances).mockImplementation(async ({ chains }) => ({
    balances: [{ token: 'USDC', address: usdc.address, raw: held, amount: '', decimals: 6, chain: chains![0]! }], errors: [], totals: {},
  }))
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    const payment = new Headers(init?.headers).get('payment-signature')
    if (payment) {
      paidHeaders.push(payment)
      return new Response('paid')
    }
    const terms = { x402Version: 2, resource: { url: 'https://shop.test' }, accepts: [{ scheme: 'exact', network: 'eip155:8453', asset: usdc.address, amount: '500000', payTo: generateWallet().evm.address, maxTimeoutSeconds: 60, extra: { name: 'USD Coin', version: '2' } }] }
    return new Response(JSON.stringify(terms), { status: 402, headers: { 'PAYMENT-REQUIRED': Buffer.from(JSON.stringify(terms)).toString('base64') } })
  }))
})
afterEach(() => vi.unstubAllGlobals())

/** A provider that swaps ETH at $2,000 and credits the balance when executed. */
function provider(name: string, costUsd: number): FundingProvider & { execute: ReturnType<typeof vi.fn> } {
  return {
    name,
    async quote(request): Promise<FundingQuote> {
      return { provider: name, request, amountIn: BigInt(Math.round((costUsd / 2000) * 1e18)), minAmountOut: request.to.amount, expiresAt: Date.now() + 1e4, raw: null }
    },
    execute: vi.fn(async (quote: FundingQuote) => {
      held += quote.minAmountOut
      return { provider: name, transactions: [{ chain: 'base' as const, hash: '0x1' }], amountOut: quote.minAmountOut }
    }),
  }
}
const from = { chain: 'base' as const, token: 'ETH' }
const priceOf = async (symbol: string) => (symbol === 'ETH' ? 2000 : 1)

describe('payWithAnyToken', () => {
  it('pays straight away when the wallet has the USDC', async () => {
    held = 500_000n
    const p = provider('dex', 0.5)
    const result = await payWithAnyToken('https://shop.test', wallet, { from, providers: [p], priceOf })
    expect(await result.response.text()).toBe('paid')
    expect(result.funding).toBeUndefined()
    expect(p.execute).not.toHaveBeenCalled()
  })

  it('buys only the missing part, from the cheapest fair provider', async () => {
    held = 200_000n
    const cheap = provider('cheap', 0.301)
    const dear = provider('dear', 0.305)
    const result = await payWithAnyToken('https://shop.test', wallet, { from, providers: [dear, cheap], priceOf })
    expect(result.funding).toMatchObject({ provider: 'cheap', amountOut: 300_000n })
    expect(dear.execute).not.toHaveBeenCalled()
    expect(paidHeaders).toHaveLength(1)
  })

  it('swaps and pays nothing when the quote is far from the oracle price', async () => {
    const p = provider('bad', 0.6)
    await expect(payWithAnyToken('https://shop.test', wallet, { from, providers: [p], priceOf })).rejects.toThrow(/over the oracle price/)
    expect(p.execute).not.toHaveBeenCalled()
    expect(paidHeaders).toHaveLength(0)
  })

  it('respects maxAmountIn and maxAmount', async () => {
    const p = provider('dex', 0.5)
    await expect(payWithAnyToken('https://shop.test', wallet, { from, providers: [p], priceOf, maxAmountIn: '0.0001' })).rejects.toThrow(/over maxAmountIn/)
    await expect(payWithAnyToken('https://shop.test', wallet, { from, providers: [p], priceOf, maxAmount: '499999' })).rejects.toThrow(/no USDC price within the limit/)
    expect(p.execute).not.toHaveBeenCalled()
  })
})

describe('assertFairQuote', () => {
  const quote = { provider: 'x', amountIn: 10n ** 18n, minAmountOut: 1_000_000n } as FundingQuote
  it('fails closed without a price, unless the caller set a cap', async () => {
    const noPrice = async () => { throw new Error('no feed') }
    await expect(assertFairQuote(quote, findToken('monad', 'native')!, usdc, { priceOf: noPrice })).rejects.toThrow(/Set maxAmountIn/)
    await expect(assertFairQuote(quote, findToken('monad', 'native')!, usdc, { priceOf: noPrice, maxAmountIn: '1' })).resolves.toBeUndefined()
  })
})

describe('registry stablecoins in spend controls', () => {
  const usdt = findToken('bsc', 'USDT')!
  const entry = (controls: ReturnType<typeof withRegistryStablecoins>) =>
    controls !== false && Array.isArray(controls.allowedAssets) ? controls.allowedAssets.find((a) => a.asset === usdt.address) : undefined
  it('applies the same dollar cap, in the right decimals', () => {
    expect(entry(withRegistryStablecoins(undefined))?.maxAmountPerPayment).toBe('1000000000000000000')
    expect(entry(withRegistryStablecoins({ maxAmountPerPayment: '$5' }))?.maxAmountPerPayment).toBe('5000000000000000000')
  })
  it("keeps the caller's own cap and off switches", () => {
    const own = [{ network: 'eip155:56' as const, asset: usdt.address, maxAmountPerPayment: '7' }]
    expect(entry(withRegistryStablecoins({ allowedAssets: own }))?.maxAmountPerPayment).toBe('7')
    expect(withRegistryStablecoins(false)).toBe(false)
    expect(withRegistryStablecoins({ allowedAssets: true })).toEqual({ allowedAssets: true })
  })
})
