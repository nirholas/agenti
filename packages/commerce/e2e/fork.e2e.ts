import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import express, { type RequestHandler } from 'express'
import { paymentMiddleware } from '@x402/express'
import { erc20Abi, type Address } from 'viem'
import type { EVMWallet } from '@agenti/core'
import { createAuthCaptureFetch, createAuthCaptureSeller, createRevenueSplit, distributeRevenueSplit, transferToken, type AuthCaptureSeller } from '../src/index.js'
import { BASE_USDC, startAnvil, type Anvil } from './anvil.js'

const network = 'eip155:8453' as const
let chain: Anvil
const balance = (of: Address) => chain.reader.readContract({ address: BASE_USDC, abi: erc20Abi, functionName: 'balanceOf', args: [of] })

beforeAll(async () => {
  chain = await startAnvil({ chainId: 8453, fork: process.env['BASE_RPC_URL'] ?? 'https://mainnet.base.org' })
})
afterAll(() => chain?.stop())

describe('auth-capture on the deployed Base escrow', () => {
  let seller: AuthCaptureSeller
  let payTo: EVMWallet
  let http: Server
  let url: string

  beforeAll(async () => {
    payTo = await chain.wallet()
    seller = await createAuthCaptureSeller({ network, rpcUrl: chain.connection.rpcUrl, operator: await chain.wallet(), authorizer: await chain.wallet() })
    const app = express()
    app.use(
      paymentMiddleware(
        {
          'GET /order': {
            accepts: {
              scheme: 'auth-capture', network, payTo: payTo.address,
              price: { asset: BASE_USDC, amount: '10000', extra: { name: 'USD Coin', version: '2' } },
              extra: seller.extra({ captureWithinSeconds: 3600, refundWithinSeconds: 7200 }),
            },
          },
        },
        seller.server,
      ) as RequestHandler,
    )
    app.get('/order', (_req, res) => void res.json({ ok: true }))
    http = app.listen(0)
    url = `http://127.0.0.1:${(http.address() as AddressInfo).port}/order`
  })
  afterAll(() => void http?.close())

  const order = async () => {
    const wallet = await chain.wallet()
    await chain.giveUsdc(wallet.address, 50_000n)
    const pay = createAuthCaptureFetch({ wallet, network, token: BASE_USDC, maxAmount: 10_000n, maxCaptureWindowSeconds: 3700 })
    const known = new Set((await seller.payments.listAuthorizedPayments()).map((p) => p.paymentInfoHash))
    expect((await pay(url)).status).toBe(200)
    expect(await balance(wallet.address)).toBe(40_000n)
    const payment = (await seller.payments.listAuthorizedPayments()).find((p) => !known.has(p.paymentInfoHash))!
    return { wallet, hash: payment.paymentInfoHash }
  }

  it('holds the payment, then captures part and returns the rest', async () => {
    const { wallet, hash } = await order()
    expect(await balance(payTo.address)).toBe(0n)
    expect((await seller.payments.capture(hash, { amount: '7000', voidRemainder: true })).success).toBe(true)
    expect(await balance(payTo.address)).toBe(7_000n)
    expect(await balance(wallet.address)).toBe(43_000n)
  })

  it('voids the payment in full', async () => {
    const { wallet, hash } = await order()
    expect((await seller.payments.voidPayment(hash)).success).toBe(true)
    expect(await balance(wallet.address)).toBe(50_000n)
  })

  it('does not sign above the limit or for a longer hold', async () => {
    const wallet = await chain.wallet()
    const base = { wallet, network, token: BASE_USDC, maxAmount: 10_000n, maxCaptureWindowSeconds: 3700 }
    await expect(createAuthCaptureFetch({ ...base, maxAmount: 9_999n })(url)).rejects.toThrow()
    await expect(createAuthCaptureFetch({ ...base, maxCaptureWindowSeconds: 60 })(url)).rejects.toThrow('capture window')
  })

  it('refuses a chain without the escrow', async () => {
    const empty = await startAnvil({ chainId: 31337 })
    try {
      const wallet = await chain.wallet()
      await expect(createAuthCaptureSeller({ network: 'eip155:31337', rpcUrl: empty.connection.rpcUrl, operator: wallet, authorizer: wallet })).rejects.toThrow('not deployed')
    } finally {
      empty.stop()
    }
  })
})

describe('0xSplits on Base', () => {
  it('creates a split, receives USDC and distributes it by shares', async () => {
    const operator = await chain.wallet()
    const [owner, partner] = [await chain.wallet(), await chain.wallet()]
    const { splitAddress } = await createRevenueSplit({
      connection: chain.connection, wallet: operator,
      shares: [{ recipient: owner.address, bps: 7_250 }, { recipient: partner.address, bps: 2_750 }],
    })
    await chain.giveUsdc(operator.address, 1_000_000n)
    await transferToken({ connection: chain.connection, wallet: operator, token: BASE_USDC, to: splitAddress, amount: 1_000_000n })
    await distributeRevenueSplit({ connection: chain.connection, wallet: operator, splitAddress, token: BASE_USDC })
    // The contract keeps one unit to save gas, and each share is rounded down.
    expect(await balance(owner.address)).toBe(724_999n)
    expect(await balance(partner.address)).toBe(274_999n)
  })
})
