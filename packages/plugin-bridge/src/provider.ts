import { createPublicClient, createWalletClient, erc20Abi, http, isAddress, isHex, parseEventLogs } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { arbitrum, base, mainnet, polygon } from 'viem/chains'
import type { Address, Chain as ViemChain, Hex, PublicClient, Transport } from 'viem'
import { Connection } from '@solana/web3.js'
import type { AgentiWallet } from '@agenti/core'
import type { FundingProvider, FundingQuote, FundingRequest, FundingResult } from '@agenti/sdk'
import { PluginError } from '@agenti/plugins-registry'
import { LIFI_CHAINS, LIFI_DIAMOND, LifiClient, isBridgeChain } from './lifi.js'
import type { BridgeChain, LifiClientOptions, LifiQuote, LifiStatus } from './lifi.js'
import { checkTransaction, receivedOnSolana, sendTransaction } from './solana.js'
import type { SolanaRpc } from './solana.js'

const NAME = 'bridge'
type EvmBridgeChain = Exclude<BridgeChain, 'solana'>
const VIEM_CHAINS: Record<EvmBridgeChain, ViemChain> = { ethereum: mainnet, base, arbitrum, polygon }

export interface BridgeOptions extends LifiClientOptions {
  rpcUrls?: Partial<Record<BridgeChain, string>>
  /** Highest slippage any request may ask for, in basis points. Defaults to 300. */
  maxSlippageBps?: number
  /**
   * Highest total cost of a transfer as a share of what is sent, in basis
   * points: fees, network gas and price difference. Defaults to 300 (3%).
   * Small transfers have high relative costs and may need more.
   */
  maxCostBps?: number
  /**
   * Most SOL a transfer from Solana may use for network fees and account rent,
   * on top of the amount. LI.FI's quotes leave the rent out. It is part of
   * `amountIn` when SOL is what is being spent. Defaults to 0.005 SOL.
   */
  maxFeeLamports?: bigint
  /** How long to wait for the funds to arrive. Defaults to 20 minutes. */
  arrivalTimeoutMs?: number
  pollIntervalMs?: number
  /** For tests. */
  evmTransport?: (chain: EvmBridgeChain) => Transport
  solanaRpc?: SolanaRpc
}

export type TransferState = 'pending' | 'completed' | 'partial' | 'refunded' | 'refunding' | 'failed'

/**
 * The source transaction was sent and the transfer did not end as requested,
 * or its end is unknown. `state` says which. Never send again on 'pending'
 * or 'refunding': follow the source transaction instead.
 */
export class BridgeTransferError extends PluginError {
  constructor(readonly state: Exclude<TransferState, 'completed'>, readonly sourceTransaction: { chain: BridgeChain; hash: string }, detail: string, readonly explorer?: string) {
    super(NAME, `transfer ${sourceTransaction.hash} on ${sourceTransaction.chain} is ${state}: ${detail}`)
    this.name = 'BridgeTransferError'
  }
}

const isNative = (token: string) => token.toLowerCase() === 'native'
const isSolana = (chain: BridgeChain): chain is 'solana' => chain === 'solana'
const same = (a: string, b: string, chain: BridgeChain) => (isSolana(chain) ? a === b : a.toLowerCase() === b.toLowerCase())

/** Reduces LI.FI's status to what a caller has to act on. */
export function transferState(status: LifiStatus): TransferState {
  if (status.status === 'DONE') {
    if (status.substatus === 'COMPLETED') return 'completed'
    if (status.substatus === 'REFUNDED') return 'refunded'
    // PARTIAL means another token arrived. An unknown substatus is not success.
    return 'partial'
  }
  if (status.status === 'FAILED') return 'failed'
  // NOT_FOUND and INVALID mean LI.FI cannot match the hash, which says nothing about the funds.
  return status.substatus === 'REFUND_IN_PROGRESS' ? 'refunding' : 'pending'
}

/** Cost of a quote in basis points of the amount sent, or null when LI.FI gave no prices. */
export function costBps(quote: LifiQuote): number | null {
  const sent = Number(quote.estimate.fromAmountUSD)
  const arrives = Number(quote.estimate.toAmountUSD)
  if (!(sent > 0) || !(arrives >= 0)) return null
  const extra = [...(quote.estimate.gasCosts ?? []), ...(quote.estimate.feeCosts ?? []).filter((f) => f.included === false)]
  let extraUsd = 0
  for (const cost of extra) {
    const usd = Number(cost.amountUSD)
    if (!Number.isFinite(usd)) return null
    extraUsd += usd
  }
  return ((sent - arrives + extraUsd) / sent) * 10_000
}

interface Raw { lifi: LifiQuote; chargedNative: bigint }

/** Cross-chain funding through LI.FI. It picks the bridge, and this class checks every step of it. */
export class BridgeProvider implements FundingProvider {
  readonly name = 'lifi'
  private readonly lifi: LifiClient

  constructor(private readonly options: BridgeOptions = {}) {
    this.lifi = new LifiClient(options)
  }

  private get maxFeeLamports(): bigint {
    return this.options.maxFeeLamports ?? 5_000_000n
  }

  supports(request: FundingRequest): boolean {
    return request.from.chain !== request.to.chain && isBridgeChain(request.from.chain) && isBridgeChain(request.to.chain)
  }

  private transport(chain: EvmBridgeChain): Transport {
    return this.options.evmTransport?.(chain) ?? http(this.options.rpcUrls?.[chain])
  }

  private evm(chain: EvmBridgeChain): PublicClient {
    return createPublicClient({ chain: VIEM_CHAINS[chain], transport: this.transport(chain) }) as PublicClient
  }

  private solana(): SolanaRpc {
    return this.options.solanaRpc ?? new Connection(this.options.rpcUrls?.solana ?? 'https://api.mainnet-beta.solana.com', 'confirmed')
  }

  private resolve(request: FundingRequest) {
    const from = request.from.chain
    const to = request.to.chain
    if (from === to || !isBridgeChain(from) || !isBridgeChain(to)) throw new PluginError(NAME, `cannot bridge from ${from} to ${to}`, 'input')
    if (request.to.amount <= 0n) throw new PluginError(NAME, 'the amount must be above zero', 'input')
    const owner = (chain: BridgeChain): string => {
      const address = isSolana(chain) ? request.owner.solana : request.owner.evm
      if (!address) throw new PluginError(NAME, `the request names no owner on ${chain}`, 'input')
      return address
    }
    const token = (chain: BridgeChain, value: string): string => {
      if (isNative(value)) return LIFI_CHAINS[chain].native
      if (!isSolana(chain) && !isAddress(value)) throw new PluginError(NAME, `${value} is not a token address on ${chain}`, 'input')
      return value
    }
    return { from, to, sender: owner(from), receiver: owner(to), fromToken: token(from, request.from.token), toToken: token(to, request.to.token) }
  }

  async quote(request: FundingRequest): Promise<FundingQuote> {
    const r = this.resolve(request)
    const slippageBps = request.slippageBps ?? 50
    const ceiling = this.options.maxSlippageBps ?? 300
    if (!Number.isInteger(slippageBps) || slippageBps < 1 || slippageBps > ceiling) throw new PluginError(NAME, `slippage must be between 1 and ${ceiling} basis points`, 'limit')

    const quote = await this.lifi.quoteToAmount({
      fromChain: LIFI_CHAINS[r.from].id, toChain: LIFI_CHAINS[r.to].id, fromToken: r.fromToken, toToken: r.toToken,
      toAmount: request.to.amount, fromAddress: r.sender, toAddress: r.receiver, slippageBps,
    })
    const { action, estimate } = quote
    // Check what came back instead of assuming it is what was asked for.
    if (action.fromChainId !== LIFI_CHAINS[r.from].id || action.toChainId !== LIFI_CHAINS[r.to].id) throw new PluginError(NAME, 'LI.FI quoted other chains')
    if (!same(action.fromToken.address, r.fromToken, r.from) || !same(action.toToken.address, r.toToken, r.to)) throw new PluginError(NAME, 'LI.FI quoted other tokens')
    if (!same(action.toAddress, r.receiver, r.to)) throw new PluginError(NAME, 'LI.FI quoted another receiver')
    const minAmountOut = BigInt(estimate.toAmountMin)
    if (minAmountOut < request.to.amount) throw new PluginError(NAME, `at least ${minAmountOut} would arrive, less than the ${request.to.amount} needed`, 'limit')

    const nativeCosts = (rows: LifiQuote['estimate']['feeCosts']) =>
      (rows ?? []).filter((c) => c.token.chainId === action.fromChainId && same(c.token.address, LIFI_CHAINS[r.from].native, r.from)).reduce((sum, c) => sum + BigInt(c.amount), 0n)
    /** Native coin the bridge charges on top of the amount. */
    const chargedNative = nativeCosts((estimate.feeCosts ?? []).filter((f) => f.included === false))
    const overhead = isSolana(r.from) ? this.maxFeeLamports : nativeCosts(estimate.gasCosts)
    const amountIn = BigInt(action.fromAmount) + (isNative(request.from.token) ? chargedNative + overhead : 0n)
    if (request.maxAmountIn !== undefined && amountIn > request.maxAmountIn) throw new PluginError(NAME, `this costs ${amountIn}, over the limit of ${request.maxAmountIn}`, 'limit')

    const cost = costBps(quote)
    const maxCost = this.options.maxCostBps ?? 300
    if (cost === null) throw new PluginError(NAME, 'LI.FI gave no prices for this route, so its cost cannot be checked', 'limit')
    if (cost > maxCost) throw new PluginError(NAME, `the transfer would cost ${(cost / 100).toFixed(2)}% of the amount, over the limit of ${(maxCost / 100).toFixed(2)}%`, 'limit')

    return {
      provider: this.name, request, amountIn, minAmountOut, expiresAt: Date.now() + 45_000,
      ...(estimate.executionDuration === undefined ? {} : { estimatedSeconds: estimate.executionDuration }),
      raw: { lifi: quote, chargedNative } satisfies Raw,
    }
  }

  async execute(quote: FundingQuote, wallet: AgentiWallet): Promise<FundingResult> {
    const { request } = quote
    const r = this.resolve(request)
    if (quote.provider !== this.name) throw new PluginError(NAME, `that quote came from ${quote.provider}`, 'input')
    if (Date.now() >= quote.expiresAt) throw new PluginError(NAME, 'the quote expired, so ask for a new one', 'input')
    const signerAddress = isSolana(r.from) ? wallet.solana.address : wallet.evm.address
    if (!same(signerAddress, r.sender, r.from)) throw new PluginError(NAME, 'the wallet is not the owner named in the request', 'input')

    const transactions: FundingResult['transactions'] = []
    const hash = isSolana(r.from)
      ? await this.sendFromSolana(quote, wallet, transactions)
      : await this.sendFromEvm(quote, wallet, r.from, r.fromToken, transactions)

    const source = { chain: r.from, hash }
    const arrival = await this.waitForArrival(source, r.to, r.receiver, request.to.token)
    transactions.push({ chain: r.to, hash: arrival.hash })
    if (arrival.amount < request.to.amount) {
      throw new BridgeTransferError('partial', source, `${arrival.amount} of ${request.to.amount} arrived in ${arrival.hash}`)
    }
    return { provider: this.name, transactions, amountOut: arrival.amount }
  }

  private async sendFromSolana(quote: FundingQuote, wallet: AgentiWallet, transactions: FundingResult['transactions']): Promise<string> {
    const { lifi } = quote.raw as Raw
    const data = lifi.transactionRequest?.data
    // Some routes return a list of transactions for a bundle. Those cannot be checked as one step.
    if (typeof data !== 'string') throw new PluginError(NAME, 'LI.FI returned no single Solana transaction for this route')
    const rpc = this.solana()
    const tx = await checkTransaction(rpc, data, {
      owner: wallet.solana.address,
      token: isNative(quote.request.from.token) ? 'native' : quote.request.from.token,
      maxSpend: quote.amountIn,
      maxFeeLamports: this.maxFeeLamports,
    })
    return sendTransaction(rpc, tx, wallet.solana.privateKey, (hash) => transactions.push({ chain: 'solana', hash }), this.options.pollIntervalMs)
  }

  private async sendFromEvm(quote: FundingQuote, wallet: AgentiWallet, chain: EvmBridgeChain, token: string, transactions: FundingResult['transactions']): Promise<string> {
    const { lifi, chargedNative } = quote.raw as Raw
    const tx = lifi.transactionRequest
    const amount = BigInt(lifi.action.fromAmount)
    const native = isNative(quote.request.from.token)
    if (!tx?.to || !isHex(tx.data) || tx.chainId !== VIEM_CHAINS[chain].id) throw new PluginError(NAME, 'LI.FI returned no usable transaction for this route')
    if (tx.to.toLowerCase() !== LIFI_DIAMOND.toLowerCase()) throw new PluginError(NAME, `the transaction targets ${tx.to}, which is not the LI.FI contract`, 'limit')
    const value = BigInt(tx.value ?? '0')
    const allowedValue = (native ? amount : 0n) + chargedNative
    if (value > allowedValue) throw new PluginError(NAME, `the transaction would send ${value} in native coin, over the quoted ${allowedValue}`, 'limit')

    const account = privateKeyToAccount(wallet.evm.privateKey)
    const client = this.evm(chain)
    const signer = createWalletClient({ account, chain: VIEM_CHAINS[chain], transport: this.transport(chain) })
    const confirm = async (hash: Hex, what: string) => {
      transactions.push({ chain, hash })
      const receipt = await client.waitForTransactionReceipt({ hash, timeout: 300_000 }).catch(() => {
        throw new PluginError(NAME, `${what} ${hash} was sent but not confirmed in time. Check it before trying again`)
      })
      if (receipt.status !== 'success') throw new PluginError(NAME, `${what} ${hash} reverted`)
    }

    if (!native) {
      const spender = LIFI_DIAMOND as Address
      const [balance, allowance] = await Promise.all([
        client.readContract({ address: token as Address, abi: erc20Abi, functionName: 'balanceOf', args: [account.address] }),
        client.readContract({ address: token as Address, abi: erc20Abi, functionName: 'allowance', args: [account.address, spender] }),
      ])
      if (balance < amount) throw new PluginError(NAME, `the wallet holds ${balance} but the transfer needs ${amount}`, 'input')
      if (allowance < amount) {
        for (const step of allowance > 0n ? [0n, amount] : [amount]) {
          await confirm(await signer.writeContract({ address: token as Address, abi: erc20Abi, functionName: 'approve', args: [spender, step] }), 'approval')
        }
      }
    }
    const call = { to: LIFI_DIAMOND as Address, data: tx.data, value }
    for (let attempt = 1; ; attempt++) {
      try {
        await client.call({ account: account.address, ...call })
        break
      } catch (err) {
        if (attempt === 3 || Date.now() >= quote.expiresAt) throw new PluginError(NAME, `the transfer would revert, so it was not sent (${(err as { shortMessage?: string }).shortMessage ?? String(err)})`)
        await new Promise((resolve) => setTimeout(resolve, 1_500))
      }
    }
    const hash = await signer.sendTransaction(call)
    await confirm(hash, 'transfer')
    return hash
  }

  /** Where a transfer stands, by its source transaction. */
  async status(source: { chain: BridgeChain; hash: string }, toChain: BridgeChain): Promise<{ state: TransferState; detail: string; destinationTransaction: string | null; explorer: string | null }> {
    const status = await this.lifi.status({ txHash: source.hash, fromChain: LIFI_CHAINS[source.chain].id, toChain: LIFI_CHAINS[toChain].id })
    return {
      state: transferState(status),
      detail: status.substatusMessage ?? status.substatus ?? status.status,
      destinationTransaction: status.receiving?.txHash ?? null,
      explorer: status.lifiExplorerLink ?? null,
    }
  }

  /**
   * Waits for LI.FI to report the end of the transfer, then reads the amount
   * from the destination chain itself. LI.FI's own figure is never used.
   */
  async waitForArrival(source: { chain: BridgeChain; hash: string }, toChain: BridgeChain, receiver: string, token: string): Promise<{ hash: string; amount: bigint }> {
    const deadline = Date.now() + (this.options.arrivalTimeoutMs ?? 1_200_000)
    let last = 'no status yet'
    let explorer: string | undefined
    for (;;) {
      try {
        const now = await this.status(source, toChain)
        last = now.detail
        explorer = now.explorer ?? explorer
        if (now.state === 'completed' && now.destinationTransaction) {
          return { hash: now.destinationTransaction, amount: await this.received(toChain, now.destinationTransaction, receiver, token) }
        }
        if (now.state === 'refunded' || now.state === 'failed' || now.state === 'partial') throw new BridgeTransferError(now.state, source, now.detail, explorer)
        if (now.state === 'refunding' && Date.now() >= deadline) throw new BridgeTransferError('refunding', source, now.detail, explorer)
      } catch (err) {
        if (err instanceof BridgeTransferError) throw err
        // The status API or an RPC failed. That says nothing about the transfer, so keep asking.
        last = err instanceof Error ? err.message : String(err)
      }
      if (Date.now() >= deadline) throw new BridgeTransferError('pending', source, `still waiting (${last}). Do not send again. Check its status`, explorer)
      await new Promise((resolve) => setTimeout(resolve, this.options.pollIntervalMs ?? 10_000))
    }
  }

  /** Amount of `token` a confirmed transaction delivered to `receiver`, read from the chain. */
  async received(chain: BridgeChain, hash: string, receiver: string, token: string): Promise<bigint> {
    if (isSolana(chain)) return receivedOnSolana(this.solana(), hash, receiver, isNative(token) ? 'native' : token)
    const client = this.evm(chain)
    const receipt = await client.getTransactionReceipt({ hash: hash as Hex })
    if (receipt.status !== 'success') throw new PluginError(NAME, `destination transaction ${hash} failed`)
    if (isNative(token)) {
      // Native transfers leave no log, so compare the balance around that block.
      const address = receiver as Address
      const [after, before] = await Promise.all([
        client.getBalance({ address, blockNumber: receipt.blockNumber }),
        client.getBalance({ address, blockNumber: receipt.blockNumber - 1n }),
      ])
      return after - before
    }
    return parseEventLogs({ abi: erc20Abi, eventName: 'Transfer', logs: receipt.logs })
      .filter((log) => log.address.toLowerCase() === token.toLowerCase() && log.args.to.toLowerCase() === receiver.toLowerCase())
      .reduce((sum, log) => sum + log.args.value, 0n)
  }
}
