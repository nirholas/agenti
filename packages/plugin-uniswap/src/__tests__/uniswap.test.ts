/**
 * Offline tests: the RPC is a stub that answers the quoter with fixed prices
 * and fails on any attempt to send a transaction. Real swaps are covered by
 * scripts/fork-check.mjs, which runs against a local fork.
 */
import { generateWallet } from '@agenti/core'
import type { FundingRequest } from '@agenti/sdk'
import { custom, decodeFunctionData, encodeAbiParameters, encodeFunctionResult, getAddress } from 'viem'
import type { Hex } from 'viem'
import { describe, expect, it } from 'vitest'
import { DEPLOYMENTS, UniswapProvider, encodeReversePath, uniswapPlugin } from '../index.js'
import { QUOTER_ABI, ROUTER_ABI, ROUTER_SELF } from '../contracts.js'

const USDC = getAddress('0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913')
const OTHER = getAddress('0x1111111111111111111111111111111111111111')
const WETH = DEPLOYMENTS.base.wrappedNative
const wallet = generateWallet()
const me = wallet.evm.address

/** prices: "fee" or "fee-fee" to the input amount. A missing entry reverts, like a missing pool. */
function stub(prices: Record<string, bigint>, balance = 10n ** 30n) {
  const sent: string[] = []
  const transport = () => custom({
    async request({ method, params }: { method: string; params?: unknown }) {
      if (method === 'eth_chainId') return '0x2105'
      if (method === 'eth_getBalance') return `0x${balance.toString(16)}`
      if (method === 'eth_call') {
        const call = (params as [{ to: string; data: Hex }])[0]
        if (call.to.toLowerCase() !== DEPLOYMENTS.base.quoterV2.toLowerCase()) return encodeAbiParameters([{ type: 'uint256' }], [balance])
        const decoded = decodeFunctionData({ abi: QUOTER_ABI, data: call.data })
        if (decoded.functionName === 'quoteExactOutputSingle') {
          const price = prices[String(decoded.args[0].fee)]
          if (price === undefined) throw Object.assign(new Error('execution reverted'), { code: 3, data: '0x' })
          return encodeFunctionResult({ abi: QUOTER_ABI, functionName: 'quoteExactOutputSingle', result: [price, 0n, 0, 0n] })
        }
        const path = decoded.args[0].slice(2)
        const price = prices[`${parseInt(path.slice(86, 92), 16)}-${parseInt(path.slice(40, 46), 16)}`]
        if (price === undefined) throw Object.assign(new Error('execution reverted'), { code: 3, data: '0x' })
        return encodeFunctionResult({ abi: QUOTER_ABI, functionName: 'quoteExactOutput', result: [price, [], [], 0n] })
      }
      sent.push(method)
      throw new Error(`unexpected ${method}`)
    },
  }, { retryCount: 0 })
  return { provider: new UniswapProvider({ transport }), transport, sent }
}
const ask = (over: Partial<FundingRequest> = {}): FundingRequest => ({
  from: { chain: 'base', token: OTHER }, to: { chain: 'base', token: USDC, amount: 1_000_000n }, owner: { evm: me }, ...over,
})

describe('quotes', () => {
  it('picks the cheapest of direct and two-hop routes', async () => {
    await expect(stub({ '500': 1005n, '3000': 1000n }).provider.findRoute(ask())).resolves.toEqual({ tokens: [OTHER, USDC], fees: [3000], quotedIn: 1000n })
    await expect(stub({ '3000': 1000n, '3000-500': 990n }).provider.findRoute(ask())).resolves.toEqual({ tokens: [OTHER, WETH, USDC], fees: [3000, 500], quotedIn: 990n })
  })
  it('adds slippage rounded up and never past the limit', async () => {
    const { provider } = stub({ '500': 1001n })
    expect((await provider.quote(ask({ slippageBps: 50 }))).amountIn).toBe(1007n) // 1006.005
    expect((await provider.quote(ask({ slippageBps: 50, maxAmountIn: 1003n }))).amountIn).toBe(1003n)
    await expect(provider.quote(ask({ maxAmountIn: 1000n }))).rejects.toThrow(/over the limit of 1000/)
    await expect(provider.quote(ask({ slippageBps: 301 }))).rejects.toThrow(/slippage must be/)
  })
  it('fails when there is no pool, the chain differs, or the assets are the same', async () => {
    const { provider } = stub({})
    await expect(provider.quote(ask())).rejects.toThrow(/no Uniswap v3 route on base/)
    expect(provider.supports(ask({ from: { chain: 'arbitrum', token: OTHER } }))).toBe(false)
    expect(provider.supports(ask({ from: { chain: 'solana', token: OTHER }, to: { chain: 'solana', token: OTHER, amount: 1n } }))).toBe(false)
    await expect(provider.quote(ask({ from: { chain: 'base', token: 'native' }, to: { chain: 'base', token: WETH, amount: 1n } }))).rejects.toThrow(/same asset/)
  })
})

describe('the router call', () => {
  const unpack = (data: Hex) => {
    const outer = decodeFunctionData({ abi: ROUTER_ABI, data })
    if (outer.functionName !== 'multicall') throw new Error('expected multicall')
    return { deadline: outer.args[0], calls: outer.args[1].map((d) => decodeFunctionData({ abi: ROUTER_ABI, data: d })) }
  }
  it('sends exact output to the owner with the quoted maximum and a deadline', async () => {
    const { provider } = stub({ '500': 1000n })
    const quote = await provider.quote(ask())
    const tx = provider.buildSwap(quote, me)
    const { deadline, calls } = unpack(tx.data)
    expect(tx).toMatchObject({ to: DEPLOYMENTS.base.swapRouter02, value: 0n })
    expect(deadline).toBe(BigInt(Math.floor(quote.expiresAt / 1000)))
    expect(calls).toMatchObject([{ functionName: 'exactOutputSingle', args: [{ tokenIn: OTHER, tokenOut: USDC, fee: 500, recipient: me, amountOut: 1_000_000n, amountInMaximum: 1005n }] }])
  })
  it('refunds unspent native input and unwraps native output', async () => {
    const { provider } = stub({ '500': 1000n })
    const nativeIn = provider.buildSwap(await provider.quote(ask({ from: { chain: 'base', token: 'native' } })), me)
    expect(nativeIn.value).toBe(1005n)
    expect(unpack(nativeIn.data).calls.map((c) => c.functionName)).toEqual(['exactOutputSingle', 'refundETH'])
    const nativeOut = unpack(provider.buildSwap(await provider.quote(ask({ to: { chain: 'base', token: 'native', amount: 7n } })), me).data).calls
    expect(nativeOut).toMatchObject([{ args: [{ recipient: getAddress(ROUTER_SELF) }] }, { functionName: 'unwrapWETH9', args: [7n, me] }])
  })
  it('encodes two-hop paths from output to input', () => {
    expect(encodeReversePath([OTHER, WETH, USDC], [3000, 500]).toLowerCase()).toBe(`0x${USDC.slice(2)}0001f4${WETH.slice(2)}000bb8${OTHER.slice(2)}`.toLowerCase())
  })
})

describe('execute refuses before signing', () => {
  it('for an expired quote, a foreign quote, the wrong wallet and a low balance', async () => {
    const { provider, sent } = stub({ '500': 1000n })
    const quote = await provider.quote(ask())
    await expect(provider.execute({ ...quote, expiresAt: Date.now() - 1 }, wallet)).rejects.toThrow(/expired/)
    await expect(provider.execute({ ...quote, provider: 'lifi' }, wallet)).rejects.toThrow(/came from lifi/)
    await expect(provider.execute(quote, generateWallet())).rejects.toThrow(/not the owner/)
    await expect(provider.execute({ ...quote, request: { ...quote.request, maxAmountIn: 1n } }, wallet)).rejects.toThrow(/own limit/)
    const poor = stub({ '500': 1000n }, 1n)
    await expect(poor.provider.execute(await poor.provider.quote(ask()), wallet)).rejects.toThrow(/holds 1 but/)
    expect([...sent, ...poor.sent]).toEqual([])
  })
})

describe('plugin', () => {
  it('quotes without a wallet, and needs one plus an authorizer to swap', async () => {
    const { transport } = stub({ '500': 1000n })
    const plugin = uniswapPlugin({ transport })
    const input = { chain: 'base', tokenIn: OTHER, tokenOut: USDC, amountOut: '1000000' }
    await expect(plugin.call('uniswap_quote', input)).resolves.toMatchObject({ quotedAmountIn: 1000n, maxAmountIn: 1005n })
    await expect(plugin.call('uniswap_swap', { ...input, maxAmountIn: '2000' })).rejects.toThrow(/no authorizer/)
    await expect(plugin.call('uniswap_swap', { ...input, maxAmountIn: '2000' }, { authorize: () => {} })).rejects.toThrow(/AGENTI_EVM_PRIVATE_KEY/)
    await expect(plugin.call('uniswap_swap', input, { authorize: () => {} })).rejects.toThrow(/maxAmountIn/)
  })
})
