/**
 * Offline tests. LI.FI, the Solana RPC and the EVM RPC are stubs here, with
 * quote and status shapes copied from live responses. Live checks are in
 * scripts/live-check.mjs. No transfer has been run on a mainnet.
 */
import { generateWallet } from '@agenti/core'
import type { FundingRequest } from '@agenti/sdk'
import { Keypair, PublicKey, SystemProgram, TransactionMessage, VersionedTransaction } from '@solana/web3.js'
import { custom, encodeAbiParameters, encodeEventTopics, erc20Abi, pad } from 'viem'
import type { Address, Hex } from 'viem'
import { describe, expect, it } from 'vitest'
import { BridgeProvider, LIFI_DIAMOND, bridgePlugin, checkTransaction, costBps, transferState } from '../index.js'
import type { BridgeOptions, LifiQuote, LifiStatus, SolanaRpc } from '../index.js'

const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
const USDC_ARB = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831'
const SOL = 1151111081099710
const TOKEN_PROGRAM = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
const wallet = generateWallet()
const owner = { evm: wallet.evm.address, solana: wallet.solana.address }

const solToBase: FundingRequest = { from: { chain: 'solana', token: 'native' }, to: { chain: 'base', token: USDC, amount: 5_000_000n }, owner }
function lifiQuote(over: { action?: Partial<LifiQuote['action']>; estimate?: Partial<LifiQuote['estimate']>; transactionRequest?: LifiQuote['transactionRequest'] } = {}): LifiQuote {
  return {
    id: 'q', tool: 'mayanFastMCTP',
    action: { fromChainId: SOL, toChainId: 8453, fromToken: { address: '11111111111111111111111111111111' }, toToken: { address: USDC }, fromAmount: '91373130', fromAddress: owner.solana, toAddress: owner.evm, ...over.action },
    estimate: {
      fromAmount: '91373130', toAmount: '5035151', toAmountMin: '5009975', executionDuration: 35, fromAmountUSD: '5.1477', toAmountUSD: '5.0235',
      feeCosts: [{ amount: '250000', amountUSD: '0.0141', included: true, token: { address: '11111111111111111111111111111111', chainId: SOL } }],
      gasCosts: [{ amount: '5000', amountUSD: '0.0003', token: { address: '11111111111111111111111111111111', chainId: SOL } }],
      ...over.estimate,
    },
    ...(over.transactionRequest ? { transactionRequest: over.transactionRequest } : {}),
  }
}
function provider(quote: unknown, statuses: LifiStatus[] = [], options: BridgeOptions = {}) {
  const urls: string[] = []
  const fetchImpl = (async (url: string) => {
    urls.push(url)
    if (url.includes('/status')) return new Response(JSON.stringify(statuses.length > 1 ? statuses.shift() : statuses[0]))
    return new Response(JSON.stringify(quote))
  }) as unknown as typeof fetch
  return { provider: new BridgeProvider({ fetch: fetchImpl, pollIntervalMs: 1, ...options }), urls }
}

describe('quotes', () => {
  it('asks for the amount that must arrive and includes fees and rent in the maximum', async () => {
    const { provider: p, urls } = provider(lifiQuote())
    const quote = await p.quote(solToBase)
    expect(new URL(urls[0] as string).pathname).toBe('/v1/quote/toAmount')
    expect(Object.fromEntries(new URL(urls[0] as string).searchParams)).toMatchObject({ toAmount: '5000000', toAddress: owner.evm, fromAddress: owner.solana, slippage: '0.005' })
    expect(quote).toMatchObject({ provider: 'lifi', amountIn: 96_373_130n, minAmountOut: 5_009_975n, estimatedSeconds: 35 })
  })
  it('refuses a quote that is not what was asked for', async () => {
    const cases: Array<[Parameters<typeof lifiQuote>[0], RegExp]> = [
      [{ action: { toAddress: '0x1111111111111111111111111111111111111111' } }, /another receiver/],
      [{ action: { toChainId: 1 } }, /other chains/],
      [{ action: { toToken: { address: USDC_ARB } } }, /other tokens/],
      [{ estimate: { toAmountMin: '4999999' } }, /less than the 5000000 needed/],
    ]
    for (const [over, message] of cases) await expect(provider(lifiQuote(over)).provider.quote(solToBase)).rejects.toThrow(message)
  })
  it('enforces the input limit, the cost limit and the slippage limit', async () => {
    await expect(provider(lifiQuote()).provider.quote({ ...solToBase, maxAmountIn: 96_373_129n })).rejects.toThrow(/over the limit/)
    await expect(provider(lifiQuote({ estimate: { toAmountUSD: '4.9' } })).provider.quote(solToBase)).rejects.toThrow(/% of the amount, over the limit of 3.00%/)
    await expect(provider(lifiQuote({ estimate: { fromAmountUSD: '0' } })).provider.quote(solToBase)).rejects.toThrow(/cannot be checked/)
    await expect(provider(lifiQuote()).provider.quote({ ...solToBase, slippageBps: 301 })).rejects.toThrow(/slippage/)
  })
  it('counts gas and fees that are not included in the cost', () => {
    expect(costBps(lifiQuote({ estimate: { fromAmountUSD: '100', toAmountUSD: '99', gasCosts: [{ amount: '1', amountUSD: '1', token: { address: 'x', chainId: 1 } }], feeCosts: [{ amount: '1', amountUSD: '0.5', included: false, token: { address: 'x', chainId: 1 } }] } }))).toBeCloseTo(250)
  })
  it('serves only cross-chain requests on chains it knows', () => {
    const { provider: p } = provider(lifiQuote())
    expect(p.supports(solToBase)).toBe(true)
    expect(p.supports({ ...solToBase, from: { chain: 'base', token: USDC } })).toBe(false)
  })
})

describe('status', () => {
  it('never treats a refund, partial delivery or unknown end as success', () => {
    expect(transferState({ status: 'DONE', substatus: 'COMPLETED' })).toBe('completed')
    expect(transferState({ status: 'DONE', substatus: 'REFUNDED' })).toBe('refunded')
    expect(transferState({ status: 'DONE', substatus: 'PARTIAL' })).toBe('partial')
    expect(transferState({ status: 'DONE' })).toBe('partial')
    expect(transferState({ status: 'FAILED' })).toBe('failed')
    expect(transferState({ status: 'PENDING', substatus: 'REFUND_IN_PROGRESS' })).toBe('refunding')
    for (const status of ['NOT_FOUND', 'INVALID', 'PENDING'] as const) expect(transferState({ status })).toBe('pending')
  })
})

describe('arrival', () => {
  const source = { chain: 'solana' as const, hash: 'S'.repeat(64) }
  const destination = `0x${'ab'.repeat(32)}` as Hex
  const evmTransport = (delivered: bigint, to: string = owner.evm) => () => custom({
    async request({ method }: { method: string }) {
      if (method !== 'eth_getTransactionReceipt') throw new Error(`unexpected ${method}`)
      return {
        transactionHash: destination, blockHash: destination, blockNumber: '0x10', transactionIndex: '0x0', from: pad('0x1', { size: 20 }), to: USDC, cumulativeGasUsed: '0x1', gasUsed: '0x1', logsBloom: '0x', status: '0x1', type: '0x2', effectiveGasPrice: '0x1', contractAddress: null,
        logs: [{ address: USDC, topics: encodeEventTopics({ abi: erc20Abi, eventName: 'Transfer', args: { from: pad('0x1', { size: 20 }), to: to as Address } }), data: encodeAbiParameters([{ type: 'uint256' }], [delivered]), blockNumber: '0x10', transactionHash: destination, transactionIndex: '0x0', blockHash: destination, logIndex: '0x0', removed: false }],
      }
    },
  }, { retryCount: 0 })

  it('reads the delivered amount from the chain, not from LI.FI', async () => {
    const done: LifiStatus = { status: 'DONE', substatus: 'COMPLETED', receiving: { txHash: destination, amount: '999999999' } }
    const { provider: p } = provider({}, [{ status: 'NOT_FOUND' }, { status: 'PENDING' }, done], { evmTransport: evmTransport(5_010_000n) })
    await expect(p.waitForArrival(source, 'base', owner.evm, USDC)).resolves.toEqual({ hash: destination, amount: 5_010_000n })
    const elsewhere = provider({}, [done], { evmTransport: evmTransport(5_010_000n, '0x2222222222222222222222222222222222222222') })
    await expect(elsewhere.provider.waitForArrival(source, 'base', owner.evm, USDC)).resolves.toMatchObject({ amount: 0n })
  })
  it('reports refunds, failures and timeouts with the source transaction', async () => {
    for (const [status, state] of [[{ status: 'DONE', substatus: 'REFUNDED' }, 'refunded'], [{ status: 'FAILED', substatus: 'EXPIRED' }, 'failed'], [{ status: 'DONE', substatus: 'PARTIAL' }, 'partial']] as Array<[LifiStatus, string]>) {
      await expect(provider({}, [status]).provider.waitForArrival(source, 'base', owner.evm, USDC)).rejects.toMatchObject({ name: 'BridgeTransferError', state, sourceTransaction: source })
    }
    await expect(provider({}, [{ status: 'PENDING' }], { arrivalTimeoutMs: 10 }).provider.waitForArrival(source, 'base', owner.evm, USDC)).rejects.toThrow(/Do not send again/)
  })
})

describe('the EVM source transaction', () => {
  const request: FundingRequest = { from: { chain: 'base', token: USDC }, to: { chain: 'arbitrum', token: USDC_ARB, amount: 5_000_000n }, owner }
  const build = (tx: LifiQuote['transactionRequest']) => lifiQuote({
    action: { fromChainId: 8453, toChainId: 42161, fromToken: { address: USDC }, toToken: { address: USDC_ARB }, fromAmount: '5022958', fromAddress: owner.evm },
    estimate: { fromAmount: '5022958', feeCosts: [], gasCosts: [] },
    transactionRequest: tx,
  })
  const run = async (tx: LifiQuote['transactionRequest']) => {
    const methods: string[] = []
    const { provider: p } = provider(build(tx), [], { evmTransport: () => custom({ async request({ method }: { method: string }) { methods.push(method); throw new Error('offline') } }, { retryCount: 0 }) })
    const result = await p.execute(await p.quote(request), wallet).then(() => 'ok', (e: Error) => e.message)
    return { result, methods }
  }
  it('is refused when it targets another contract, another chain or sends unquoted native coin', async () => {
    const good = { to: LIFI_DIAMOND, data: '0x1234', value: '0x0', chainId: 8453 }
    for (const [tx, message] of [[{ ...good, to: USDC }, /not the LI.FI contract/], [{ ...good, chainId: 1 }, /no usable transaction/], [{ ...good, value: '0x1' }, /over the quoted 0/]] as const) {
      const { result, methods } = await run(tx)
      expect(result).toMatch(message)
      expect(methods).toEqual([])
    }
    expect((await run(good)).methods).not.toContain('eth_sendRawTransaction')
  })
  it('is refused for an expired quote or another wallet', async () => {
    const { provider: p } = provider(build({ to: LIFI_DIAMOND, data: '0x', value: '0x0', chainId: 8453 }))
    const quote = await p.quote(request)
    await expect(p.execute({ ...quote, expiresAt: 0 }, wallet)).rejects.toThrow(/expired/)
    await expect(p.execute(quote, generateWallet())).rejects.toThrow(/not the owner/)
  })
})

describe('the Solana transaction guard', () => {
  const me = Keypair.generate()
  const mint = Keypair.generate().publicKey
  const ata = Keypair.generate().publicKey
  const build = (payer = me) => {
    const message = new TransactionMessage({
      payerKey: payer.publicKey, recentBlockhash: PublicKey.default.toBase58(),
      instructions: [SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: ata, lamports: 1 })],
    }).compileToV0Message()
    return Buffer.from(new VersionedTransaction(message).serialize()).toString('base64')
  }
  const tokenAccount = (amount: bigint, opts: { owner?: PublicKey; delegate?: PublicKey; delegated?: bigint } = {}) => {
    const data = Buffer.alloc(165)
    mint.toBuffer().copy(data, 0); (opts.owner ?? me.publicKey).toBuffer().copy(data, 32); data.writeBigUInt64LE(amount, 64)
    if (opts.delegate) { data.writeUInt32LE(1, 72); opts.delegate.toBuffer().copy(data, 76); data.writeBigUInt64LE(opts.delegated ?? 0n, 121) }
    return data
  }
  interface World { solAfter?: number; tokenAfter?: Buffer | null; err?: unknown; noAccounts?: boolean; walletOwner?: string }
  const rpc = (w: World): SolanaRpc => ({
    getMultipleAccountsInfo: async (keys: PublicKey[]) => keys.map((k) => k.equals(me.publicKey) ? { lamports: 1_000_000, owner: SystemProgram.programId, data: Buffer.alloc(0) } : k.equals(ata) ? { lamports: 2_039_280, owner: TOKEN_PROGRAM, data: tokenAccount(100n) } : null),
    simulateTransaction: async (_tx: unknown, config: { accounts: { addresses: string[] } }) => ({
      value: {
        err: w.err ?? null,
        accounts: w.noAccounts ? null : config.accounts.addresses.map((a) => {
          if (a === me.publicKey.toBase58()) return { lamports: w.solAfter ?? 995_000, owner: w.walletOwner ?? SystemProgram.programId.toBase58(), data: ['', 'base64'] }
          if (a === ata.toBase58()) { const d = w.tokenAfter === undefined ? tokenAccount(100n) : w.tokenAfter; return d && { lamports: 1, owner: TOKEN_PROGRAM.toBase58(), data: [d.toString('base64'), 'base64'] } }
          return null
        }),
      },
    }),
  }) as unknown as SolanaRpc
  const limits = { owner: me.publicKey.toBase58(), token: 'native', maxSpend: 5_000n, maxFeeLamports: 5_000n }
  const spendToken = { ...limits, token: mint.toBase58(), maxSpend: 40n }

  it('allows spending up to the limit', async () => {
    await expect(checkTransaction(rpc({}), build(), limits)).resolves.toBeInstanceOf(VersionedTransaction)
    await expect(checkTransaction(rpc({ tokenAfter: tokenAccount(60n) }), build(), spendToken)).resolves.toBeInstanceOf(VersionedTransaction)
  })
  it('refuses to lose more SOL or more tokens than allowed', async () => {
    await expect(checkTransaction(rpc({ solAfter: 994_999 }), build(), limits)).rejects.toThrow(/5001 lamports/)
    await expect(checkTransaction(rpc({ solAfter: 994_999 }), build(), spendToken)).rejects.toThrow(/lamports/)
    await expect(checkTransaction(rpc({ tokenAfter: tokenAccount(59n) }), build(), spendToken)).rejects.toThrow(/41 of token/)
    await expect(checkTransaction(rpc({ tokenAfter: tokenAccount(99n) }), build(), limits)).rejects.toThrow(/over the limit of 0/)
    await expect(checkTransaction(rpc({ tokenAfter: null }), build(), limits)).rejects.toThrow(/100 of token/)
  })
  it('refuses a change of control', async () => {
    const thief = Keypair.generate().publicKey
    await expect(checkTransaction(rpc({ tokenAfter: tokenAccount(100n, { owner: thief }) }), build(), limits)).rejects.toThrow(/who controls/)
    await expect(checkTransaction(rpc({ tokenAfter: tokenAccount(100n, { delegate: thief, delegated: 100n }) }), build(), limits)).rejects.toThrow(/who controls/)
    await expect(checkTransaction(rpc({ walletOwner: thief.toBase58() }), build(), limits)).rejects.toThrow(/hand the wallet account/)
  })
  it('refuses another payer, junk, a failing simulation and one without account states', async () => {
    await expect(checkTransaction(rpc({}), build(Keypair.generate()), limits)).rejects.toThrow(/not paid for by this wallet/)
    await expect(checkTransaction(rpc({}), 'AAAA', limits)).rejects.toThrow(/cannot be read/)
    await expect(checkTransaction(rpc({ err: 'InsufficientFunds' }), build(), limits)).rejects.toThrow(/would fail/)
    await expect(checkTransaction(rpc({ noAccounts: true }), build(), limits)).rejects.toThrow(/was not signed/)
  })
})

describe('plugin', () => {
  it('needs a wallet to quote and an authorizer to transfer', async () => {
    const input = { fromChain: 'solana', fromToken: 'native', toChain: 'base', toToken: USDC, amountOut: '5000000' }
    await expect(bridgePlugin().call('bridge_quote', input)).rejects.toThrow(/pass a wallet/)
    const fetchImpl = (async () => new Response(JSON.stringify(lifiQuote()))) as unknown as typeof fetch
    const plugin = bridgePlugin({ wallet, fetch: fetchImpl })
    await expect(plugin.call('bridge_quote', input)).resolves.toMatchObject({ route: 'mayanFastMCTP', minAmountOut: 5_009_975n })
    await expect(plugin.call('bridge_transfer', { ...input, maxAmountIn: '1' })).rejects.toThrow(/no authorizer/)
    await expect(plugin.call('bridge_transfer', { ...input, maxAmountIn: '1' }, { authorize: () => {} })).rejects.toThrow(/over the limit of 1/)
  })
})
