import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import express, { type RequestHandler } from 'express'
import { paymentMiddleware, setSettlementOverrides } from '@x402/express'
import { erc20Abi, type Address } from 'viem'
import type { EVMWallet } from '@agenti/core'
import { createChannelBuyer, createChannelFacilitator, createEvmChannelSeller, StreamMeter, streamId, streamPayments } from '../src/index.js'
import { BASE_USDC, startAnvil, type Anvil } from './anvil.js'

const fork = process.env['BASE_RPC_URL'] ?? 'https://mainnet.base.org'
const network = 'eip155:8453' as const

let chain: Anvil
let seller: EVMWallet
let channels: ReturnType<typeof createEvmChannelSeller>
let http: Server
let origin: string
const meter = new StreamMeter({ ratePerSecond: 1_000n, maxTickSeconds: 5 })

const balance = (of: Address) => chain.reader.readContract({ address: BASE_USDC, abi: erc20Abi, functionName: 'balanceOf', args: [of] })
const buyer = async (over: { maxTotal?: bigint; deposit?: bigint } = {}) => {
  const evm = await chain.wallet()
  await chain.giveUsdc(evm.address, 1_000_000n)
  const channel = await createChannelBuyer({
    wallet: { evm }, network, asset: BASE_USDC, rpcUrl: chain.connection.rpcUrl, maxPerRequest: 5_000n, maxTotal: over.maxTotal ?? 100_000n, deposit: over.deposit ?? 50_000n,
  })
  return { evm, channel }
}

beforeAll(async () => {
  chain = await startAnvil({ chainId: 8453, fork })
  seller = await chain.wallet()
  const gas = await chain.wallet()
  const facilitator = await createChannelFacilitator({ network, rpcUrl: chain.connection.rpcUrl, wallet: { evm: gas } })
  channels = createEvmChannelSeller({ network, receiver: seller.address, token: BASE_USDC, facilitator, authorizer: await chain.wallet() })
  const accepts = (amount: bigint) => ({ scheme: 'batch-settlement', network, payTo: seller.address, price: { asset: BASE_USDC, amount: amount.toString(), extra: { name: 'USD Coin', version: '2' } } })
  const app = express()
  app.use(paymentMiddleware({ 'GET /call': { accepts: accepts(1_000n) }, 'GET /stream': { accepts: accepts(meter.ceiling) } }, channels.server) as RequestHandler)
  app.get('/call', (_req, res) => void res.json({ ok: true }))
  app.get('/stream', (req, res) => {
    const tick = meter.tick(streamId(req.header('PAYMENT-SIGNATURE')!))
    setSettlementOverrides(res, { amount: tick.amount.toString() })
    res.json({ charged: tick.amount.toString() })
  })
  http = app.listen(0)
  origin = `http://127.0.0.1:${(http.address() as AddressInfo).port}`
})
afterAll(() => {
  http?.close()
  chain?.stop()
})

describe('payment channels on a Base fork, with real USDC and the deployed settlement contract', () => {
  it('pays many calls with one deposit, claims three buyers in one transaction, refunds the rest', async () => {
    const buyers = [await buyer(), await buyer(), await buyer()]
    for (const { channel } of buyers) {
      const statuses = []
      for (let i = 0; i < 4; i++) statuses.push((await channel.fetch(`${origin}/call`)).status)
      expect(statuses).toEqual([200, 200, 200, 200])
      expect(channel.spent()).toBe(4_000n)
    }
    // Only the deposits have moved so far.
    for (const { evm } of buyers) {
      expect(await balance(evm.address)).toBe(950_000n)
      expect(await chain.reader.getTransactionCount({ address: evm.address })).toBe(0)
    }
    expect(await balance(seller.address)).toBe(0n)

    const { claims, settle } = await channels.manager.claimAndSettle()
    expect(claims).toHaveLength(1)
    expect(claims[0]!.vouchers).toBe(3)
    expect(settle?.transaction).toMatch(/^0x/)
    expect(await balance(seller.address)).toBe(12_000n)

    await buyers[0]!.channel.refund(`${origin}/call`)
    expect(await balance(buyers[0]!.evm.address)).toBe(996_000n)
  })

  it('refuses to sign past the total limit', async () => {
    const limited = await buyer({ maxTotal: 5_000n, deposit: 5_000n })
    for (let i = 0; i < 5; i++) expect((await limited.channel.fetch(`${origin}/call`)).status).toBe(200)
    await expect(limited.channel.fetch(`${origin}/call`)).rejects.toThrow('nothing was signed')
    expect(await balance(limited.evm.address)).toBe(995_000n)
  })

  it('keeps concurrent calls in order', async () => {
    const { channel } = await buyer()
    const responses = await Promise.all(Array.from({ length: 5 }, () => channel.fetch(`${origin}/call`)))
    expect(responses.map((r) => r.status)).toEqual([200, 200, 200, 200, 200])
    expect(channel.spent()).toBe(5_000n)
  })

  it('streams by the second and charges only elapsed time', async () => {
    const { evm, channel } = await buyer()
    const before = await balance(seller.address)
    const started = Date.now()
    let total = 0n
    const controller = new AbortController()
    for await (const chunk of streamPayments({ buyer: channel, url: `${origin}/stream`, intervalMs: 700, cap: 20_000n, ceiling: meter.ceiling, signal: controller.signal })) {
      total = chunk.total
      if (Date.now() - started > 3_000) controller.abort()
    }
    const elapsed = BigInt(Date.now() - started)
    expect(total).toBeGreaterThan(1_500n)
    expect(total).toBeLessThanOrEqual((elapsed * 1_000n) / 1_000n)
    expect(channel.spent()).toBe(total)
    await channel.refund(`${origin}/stream`)
    expect(await balance(evm.address)).toBe(1_000_000n - total)
    await channels.manager.claimAndSettle()
    expect((await balance(seller.address)) - before).toBeGreaterThanOrEqual(total)
  })
})
