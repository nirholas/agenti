import {
  concatHex, createPublicClient, createWalletClient, encodeFunctionData, erc20Abi, getAddress, http, isAddress, numberToHex,
  parseEventLogs,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import type { Address, Hex, PublicClient, TransactionReceipt, Transport } from 'viem'
import type { AgentiWallet } from '@agenti/core'
import type { FundingProvider, FundingQuote, FundingRequest, FundingResult } from '@agenti/sdk'
import { PluginError } from '@agenti/plugins-registry'
import { DEPLOYMENTS, FEE_TIERS, QUOTER_ABI, ROUTER_ABI, ROUTER_SELF, WRAPPED_NATIVE_ABI } from './contracts.js'
import type { Deployment, UniswapChain } from './contracts.js'

const NAME = 'uniswap'
const BPS = 10_000n

export interface UniswapOptions {
  rpcUrls?: Partial<Record<UniswapChain, string>>
  /** Highest slippage any request may ask for, in basis points. Defaults to 300 (3%). */
  maxSlippageBps?: number
  /** How long a quote stays valid. Also the on-chain deadline. Defaults to 60 seconds. */
  quoteTtlMs?: number
  /** For tests. */
  transport?: (chain: UniswapChain) => Transport
}

export interface Route {
  /** Addresses from input to output, native assets as their wrapped token. */
  tokens: Address[]
  fees: number[]
  /** What the quoter says it costs right now, before slippage. */
  quotedIn: bigint
}

const isNative = (token: string) => token.toLowerCase() === 'native'

function isUniswapChain(chain: string): chain is UniswapChain {
  return Object.hasOwn(DEPLOYMENTS, chain)
}

/** v3 exact-output paths run from the output token back to the input token. */
export function encodeReversePath(tokens: Address[], fees: number[]): Hex {
  const parts: Hex[] = []
  for (let i = tokens.length - 1; i >= 0; i--) {
    parts.push(tokens[i] as Address)
    if (i > 0) parts.push(numberToHex(fees[i - 1] as number, { size: 3 }))
  }
  return concatHex(parts)
}

function readTransfers(receipt: TransactionReceipt, token: Address, match: { from?: Address; to?: Address }): bigint {
  return parseEventLogs({ abi: erc20Abi, eventName: 'Transfer', logs: receipt.logs })
    .filter((log) => log.address.toLowerCase() === token.toLowerCase())
    .filter((log) => (match.from ? log.args.from.toLowerCase() === match.from.toLowerCase() : true))
    .filter((log) => (match.to ? log.args.to.toLowerCase() === match.to.toLowerCase() : true))
    .reduce((sum, log) => sum + log.args.value, 0n)
}

/**
 * Exact-output swaps on Uniswap v3: the caller names what must arrive, and the
 * router either delivers exactly that for at most `amountIn` or reverts.
 */
export class UniswapProvider implements FundingProvider {
  readonly name = NAME

  constructor(private readonly options: UniswapOptions = {}) {}

  private client(chain: UniswapChain): PublicClient {
    return createPublicClient({ chain: DEPLOYMENTS[chain].viemChain, transport: this.transport(chain) }) as PublicClient
  }

  private transport(chain: UniswapChain): Transport {
    return this.options.transport?.(chain) ?? http(this.options.rpcUrls?.[chain])
  }

  supports(request: FundingRequest): boolean {
    return request.from.chain === request.to.chain && isUniswapChain(request.from.chain)
  }

  private resolve(request: FundingRequest): { chain: UniswapChain; deployment: Deployment; tokenIn: Address; tokenOut: Address } {
    const { chain } = request.from
    if (!this.supports(request) || !isUniswapChain(chain)) throw new PluginError(NAME, `cannot swap from ${request.from.chain} to ${request.to.chain}`, 'input')
    const deployment = DEPLOYMENTS[chain]
    const address = (token: string): Address => {
      if (isNative(token)) return deployment.wrappedNative
      if (!isAddress(token)) throw new PluginError(NAME, `${token} is not a token address`, 'input')
      return getAddress(token)
    }
    const tokenIn = address(request.from.token)
    const tokenOut = address(request.to.token)
    if (tokenIn === tokenOut) throw new PluginError(NAME, 'both sides are the same asset, so there is nothing to swap', 'input')
    if (request.to.amount <= 0n) throw new PluginError(NAME, 'the amount must be above zero', 'input')
    return { chain, deployment, tokenIn, tokenOut }
  }

  /** Cheapest route among the direct pools and those through the wrapped native token. */
  async findRoute(request: FundingRequest): Promise<Route> {
    const { chain, deployment, tokenIn, tokenOut } = this.resolve(request)
    const client = this.client(chain)
    const amount = request.to.amount

    const direct = FEE_TIERS.map(async (fee): Promise<Route> => {
      const { result } = await client.simulateContract({
        address: deployment.quoterV2, abi: QUOTER_ABI, functionName: 'quoteExactOutputSingle',
        args: [{ tokenIn, tokenOut, amount, fee, sqrtPriceLimitX96: 0n }],
      })
      return { tokens: [tokenIn, tokenOut], fees: [fee], quotedIn: result[0] }
    })
    const middle = deployment.wrappedNative
    const viaNative = tokenIn === middle || tokenOut === middle ? [] : FEE_TIERS.flatMap((first) =>
      FEE_TIERS.map(async (second): Promise<Route> => {
        const tokens = [tokenIn, middle, tokenOut]
        const { result } = await client.simulateContract({
          address: deployment.quoterV2, abi: QUOTER_ABI, functionName: 'quoteExactOutput',
          args: [encodeReversePath(tokens, [first, second]), amount],
        })
        return { tokens, fees: [first, second], quotedIn: result[0] }
      }),
    )

    const settled = await Promise.allSettled([...direct, ...viaNative])
    const routes = settled.flatMap((r) => (r.status === 'fulfilled' && r.value.quotedIn > 0n ? [r.value] : []))
    const best = routes.sort((a, b) => (a.quotedIn < b.quotedIn ? -1 : a.quotedIn > b.quotedIn ? 1 : a.fees.length - b.fees.length))[0]
    if (!best) {
      // A missing pool reverts. If every call failed another way, the RPC is the problem.
      const failures = settled.flatMap((r) => (r.status === 'rejected' ? [String((r.reason as { shortMessage?: string }).shortMessage ?? r.reason)] : []))
      throw new PluginError(NAME, `no Uniswap v3 route on ${chain} for that amount${failures[0] ? ` (${failures[0].slice(0, 200)})` : ''}`)
    }
    return best
  }

  async quote(request: FundingRequest): Promise<FundingQuote> {
    const slippage = request.slippageBps ?? 50
    const ceiling = this.options.maxSlippageBps ?? 300
    if (!Number.isInteger(slippage) || slippage < 0 || slippage > ceiling) {
      throw new PluginError(NAME, `slippage must be between 0 and ${ceiling} basis points`, 'limit')
    }
    const route = await this.findRoute(request)
    const cap = request.maxAmountIn
    if (cap !== undefined && route.quotedIn > cap) {
      throw new PluginError(NAME, `this costs ${route.quotedIn}, over the limit of ${cap}`, 'limit')
    }
    const withSlippage = (route.quotedIn * (BPS + BigInt(slippage)) + BPS - 1n) / BPS
    return {
      provider: NAME,
      request,
      amountIn: cap !== undefined && withSlippage > cap ? cap : withSlippage,
      minAmountOut: request.to.amount,
      expiresAt: Date.now() + (this.options.quoteTtlMs ?? 60_000),
      estimatedSeconds: request.from.chain === 'ethereum' ? 24 : 4,
      raw: route,
    }
  }

  /** The router call a quote turns into. Exported through the class so it can be inspected before signing. */
  buildSwap(quote: FundingQuote, owner: Address): { to: Address; data: Hex; value: bigint } {
    const { deployment, tokenIn, tokenOut } = this.resolve(quote.request)
    const route = quote.raw as Route
    if (route.tokens[0] !== tokenIn || route.tokens.at(-1) !== tokenOut || route.fees.length !== route.tokens.length - 1) {
      throw new PluginError(NAME, 'the quote does not match its request', 'input')
    }
    const nativeIn = isNative(quote.request.from.token)
    const nativeOut = isNative(quote.request.to.token)
    const recipient = nativeOut ? ROUTER_SELF : owner
    const amountOut = quote.request.to.amount
    const amountInMaximum = quote.amountIn

    const calls: Hex[] = [
      route.fees.length === 1
        ? encodeFunctionData({ abi: ROUTER_ABI, functionName: 'exactOutputSingle', args: [{ tokenIn, tokenOut, fee: route.fees[0] as number, recipient, amountOut, amountInMaximum, sqrtPriceLimitX96: 0n }] })
        : encodeFunctionData({ abi: ROUTER_ABI, functionName: 'exactOutput', args: [{ path: encodeReversePath(route.tokens, route.fees), recipient, amountOut, amountInMaximum }] }),
    ]
    if (nativeOut) calls.push(encodeFunctionData({ abi: ROUTER_ABI, functionName: 'unwrapWETH9', args: [amountOut, owner] }))
    if (nativeIn) calls.push(encodeFunctionData({ abi: ROUTER_ABI, functionName: 'refundETH' }))
    return {
      to: deployment.swapRouter02,
      data: encodeFunctionData({ abi: ROUTER_ABI, functionName: 'multicall', args: [BigInt(Math.floor(quote.expiresAt / 1000)), calls] }),
      value: nativeIn ? amountInMaximum : 0n,
    }
  }

  async execute(quote: FundingQuote, wallet: AgentiWallet): Promise<FundingResult> {
    const { request } = quote
    const { chain, deployment, tokenIn, tokenOut } = this.resolve(request)
    if (quote.provider !== NAME) throw new PluginError(NAME, `that quote came from ${quote.provider}`, 'input')
    if (Date.now() >= quote.expiresAt) throw new PluginError(NAME, 'the quote expired, so ask for a new one', 'input')
    if (request.maxAmountIn !== undefined && quote.amountIn > request.maxAmountIn) throw new PluginError(NAME, 'the quote is over its own limit', 'limit')
    const account = privateKeyToAccount(wallet.evm.privateKey)
    if (request.owner.evm && request.owner.evm.toLowerCase() !== account.address.toLowerCase()) {
      throw new PluginError(NAME, 'the wallet is not the owner named in the request', 'input')
    }

    const client = this.client(chain)
    const signer = createWalletClient({ account, chain: deployment.viemChain, transport: this.transport(chain) })
    const transactions: FundingResult['transactions'] = []
    const confirm = async (hash: Hex, what: string): Promise<TransactionReceipt> => {
      transactions.push({ chain, hash })
      const receipt = await client.waitForTransactionReceipt({ hash, timeout: 180_000 }).catch((err: unknown) => {
        throw new PluginError(NAME, `${what} ${hash} was sent but not confirmed in time. Check it before trying again (${err instanceof Error ? err.name : String(err)})`)
      })
      if (receipt.status !== 'success') throw new PluginError(NAME, `${what} ${hash} reverted`)
      return receipt
    }

    const nativeIn = isNative(request.from.token)
    const balance = nativeIn
      ? await client.getBalance({ address: account.address })
      : await client.readContract({ address: tokenIn, abi: erc20Abi, functionName: 'balanceOf', args: [account.address] })
    if (balance < quote.amountIn) throw new PluginError(NAME, `the wallet holds ${balance} but the swap can spend ${quote.amountIn}`, 'input')

    if (!nativeIn) {
      const allowance = await client.readContract({ address: tokenIn, abi: erc20Abi, functionName: 'allowance', args: [account.address, deployment.swapRouter02] })
      if (allowance < quote.amountIn) {
        // USDT on Ethereum refuses to change a non-zero allowance, so clear it first.
        const steps = allowance > 0n ? [0n, quote.amountIn] : [quote.amountIn]
        for (const amount of steps) {
          const hash = await signer.writeContract({ address: tokenIn, abi: erc20Abi, functionName: 'approve', args: [deployment.swapRouter02, amount] })
          await confirm(hash, 'approval')
        }
      }
    }

    const tx = this.buildSwap(quote, account.address)
    // A dry run catches a moved price or a blocked token before gas is spent.
    // Public endpoints can lag a block behind the approval, so give it a few tries.
    for (let attempt = 1; ; attempt++) {
      try {
        await client.call({ account: account.address, ...tx })
        break
      } catch (err) {
        if (attempt === 3 || Date.now() >= quote.expiresAt) throw err
        await new Promise((r) => setTimeout(r, 1_500))
      }
    }
    const receipt = await confirm(await signer.sendTransaction(tx), 'swap')

    const wrapped = parseEventLogs({ abi: WRAPPED_NATIVE_ABI, logs: receipt.logs }).filter((log) => log.address.toLowerCase() === deployment.wrappedNative.toLowerCase())
    const sumWrapped = (event: 'Deposit' | 'Withdrawal') => wrapped.filter((log) => log.eventName === event).reduce((sum, log) => sum + log.args.wad, 0n)
    const amountOut = isNative(request.to.token) ? sumWrapped('Withdrawal') : readTransfers(receipt, tokenOut, { to: account.address })
    const amountIn = nativeIn ? sumWrapped('Deposit') : readTransfers(receipt, tokenIn, { from: account.address })
    if (amountOut < request.to.amount) {
      throw new PluginError(NAME, `swap ${receipt.transactionHash} confirmed but only ${amountOut} of ${request.to.amount} arrived. The token may charge a transfer fee`)
    }
    return { provider: NAME, transactions, amountIn, amountOut }
  }
}
