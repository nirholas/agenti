import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { generateWallet } from '@agenti/core'
import { verifyTypedData } from 'viem'
import { ActivityLedger, ApprovalQueue, BudgetEngine, BudgetExceededError, createGuardedPay, NoPayableOptionError, SanctionsUnavailableError, type BudgetPolicy } from '../index.js'

const USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e' // Base Sepolia
const PAYEE = '0x1111111111111111111111111111111111111111'
const servers: Array<() => void> = []
afterEach(() => servers.splice(0).forEach((close) => close()))

interface Opts { amount?: string; asset?: string; reject?: boolean; redirectFrom?: string }

/** A real x402 v2 server: it checks the EIP-3009 signature before it answers 200. */
async function shop({ amount = '250000', asset = USDC, reject = false }: Opts = {}) {
  const paid: string[] = []
  const server = createServer(async (req, res) => {
    const requirement = { scheme: 'exact', network: 'eip155:84532', amount, asset, payTo: PAYEE, maxTimeoutSeconds: 60, extra: { name: 'USDC', version: '2' } }
    const challenge = { x402Version: 2, resource: { url: `http://${req.headers.host}${req.url}`, description: 't' }, accepts: [requirement] }
    const deny = () => {
      res.writeHead(402, { 'PAYMENT-REQUIRED': Buffer.from(JSON.stringify(challenge)).toString('base64') })
      res.end('{}')
    }
    const header = req.headers['payment-signature']
    if (typeof header !== 'string') return deny()
    const { payload } = JSON.parse(Buffer.from(header, 'base64').toString()) as { payload: { signature: `0x${string}`; authorization: Record<string, string> } }
    const a = payload.authorization
    const message = { from: a['from'], to: a['to'], value: BigInt(a['value']!), validAfter: BigInt(a['validAfter']!), validBefore: BigInt(a['validBefore']!), nonce: a['nonce'] }
    const ok = await verifyTypedData({
      address: a['from'] as `0x${string}`,
      domain: { name: 'USDC', version: '2', chainId: 84532, verifyingContract: asset as `0x${string}` },
      types: { TransferWithAuthorization: [{ name: 'from', type: 'address' }, { name: 'to', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'validAfter', type: 'uint256' }, { name: 'validBefore', type: 'uint256' }, { name: 'nonce', type: 'bytes32' }] },
      primaryType: 'TransferWithAuthorization',
      message: message as never,
      signature: payload.signature,
    })
    paid.push(a['value']!)
    if (!ok || reject) return deny()
    const settled = { success: true, transaction: `0x${'ab'.repeat(32)}`, network: 'eip155:84532', payer: a['from'] }
    res.writeHead(200, { 'PAYMENT-RESPONSE': Buffer.from(JSON.stringify(settled)).toString('base64') })
    res.end('goods')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  servers.push(() => server.close())
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/item`, paid }
}

const setup = (policy: BudgetPolicy, over = {}) => {
  const budget = new BudgetEngine({ rootAgent: 'bot', policy, ...over })
  const ledger = new ActivityLedger()
  const make = (more = {}) => createGuardedPay({ wallet: generateWallet(), budget, agent: 'bot', onPaid: ledger.recordPaid, ...more })
  return { budget, ledger, make }
}

describe('guarded pay', () => {
  it('pays within budget and records the transaction', async () => {
    const { url, paid } = await shop()
    const { budget, ledger, make } = setup({ dailyLimitUsd: '1' })
    const res = await make()(url, { category: 'data' })
    expect(await res.text()).toBe('goods')
    expect(paid).toEqual(['250000'])
    expect(budget.entries()[0]).toMatchObject({ status: 'committed', micros: '250000', recipient: PAYEE, txHash: `0x${'ab'.repeat(32)}` })
    expect(ledger.totals()).toMatchObject({ spentUsd: '0.25', unconfirmed: 0 })
  })

  it('signs nothing when the budget says no', async () => {
    const { url, paid } = await shop()
    const { budget, make } = setup({ perPaymentMaxUsd: '0.20' })
    await expect(make()(url)).rejects.toThrow(BudgetExceededError)
    expect(paid).toEqual([])
    expect(budget.entries()).toEqual([])
  })

  it('does not overspend when many payments start together', async () => {
    const { url, paid } = await shop()
    const { budget, make } = setup({ dailyLimitUsd: '1' })
    const pay = make()
    const results = await Promise.allSettled(Array.from({ length: 10 }, () => pay(url)))
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(4)
    expect(paid).toHaveLength(4)
    expect(budget.spent('bot').totalMicros).toBe(1_000_000n)
  })

  it('still counts a signed payment when the server rejects it', async () => {
    const { url } = await shop({ reject: true })
    const { budget, ledger, make } = setup({ dailyLimitUsd: '1' })
    expect((await make()(url)).status).toBe(402)
    expect(budget.spent('bot').totalMicros).toBe(250_000n)
    expect(ledger.totals().unconfirmed).toBe(1)
  })

  it('refuses unknown tokens unless they are priced', async () => {
    const { url, paid } = await shop({ asset: '0x2222222222222222222222222222222222222222' })
    const { make } = setup({ dailyLimitUsd: '1' })
    await expect(make()(url)).rejects.toThrow(NoPayableOptionError)
    expect(paid).toEqual([])
    const res = await make({ valueInMicros: () => 10n })(url)
    expect(res.status).toBe(200)
  })

  it('carries what a person must approve, then pays with the approval', async () => {
    const { url } = await shop()
    const approvals = new ApprovalQueue()
    const { make } = setup({ approvalThresholdUsd: '0.10' }, { approvals })
    const pay = make()
    const blocked = await pay(url).catch((e: unknown) => e as BudgetExceededError)
    expect(blocked).toBeInstanceOf(BudgetExceededError)
    const { intent, decision } = blocked as BudgetExceededError
    expect(decision.requiresApproval).toBe(true)
    const { id } = approvals.request({ ...intent, reason: 'weather data' })
    approvals.approve(id, 'nora')
    expect((await pay(url, { approvalId: id })).status).toBe(200)
    await expect(pay(url, { approvalId: id })).rejects.toThrow(/used/)
  })

  it('does not pay when the recipient check fails', async () => {
    const { url, paid } = await shop()
    const { budget, make } = setup({})
    const pay = make({ screenRecipient: () => { throw new SanctionsUnavailableError('no list') } })
    await expect(pay(url)).rejects.toThrow(/not available/)
    expect(paid).toEqual([])
    expect(budget.entries()).toEqual([])
  })
})
