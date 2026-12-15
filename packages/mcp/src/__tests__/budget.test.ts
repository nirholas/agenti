import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateWallet } from '@agenti/core'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { encodePaymentRequiredHeader } from '@x402/core/http'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createServerBudget, serverBudgetFromEnv } from '../budget.js'
import type { ServerBudget } from '../budget.js'
import { createServer } from '../server.js'

const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
const PAY_TO = '0x1111111111111111111111111111111111111111'
const dir = (): string => mkdtempSync(join(tmpdir(), 'agenti-budget-'))

async function connect(budget: ServerBudget | null) {
  const server = createServer({ policy: null, budget })
  const client = new Client({ name: 'budget-test', version: '1.0.0' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(b), client.connect(a)])
  return async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args })
    return { isError: result.isError === true, text: (result.content as Array<{ text: string }>)[0]?.text ?? '' }
  }
}

/** A shop that asks for `amount` and counts the payments it receives. */
function shop(amount: string) {
  let paid = 0
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    if (new Headers(init?.headers).has('payment-signature')) {
      paid++
      return new Response('goods', { status: 200 })
    }
    const header = encodePaymentRequiredHeader({
      x402Version: 2, resource: { url: 'https://shop.example/item', description: '', mimeType: 'text/plain' },
      accepts: [{ scheme: 'exact', network: 'eip155:8453', asset: USDC, amount, payTo: PAY_TO, maxTimeoutSeconds: 60, extra: { name: 'USD Coin', version: '2' } }],
    })
    return new Response('{}', { status: 402, headers: { 'PAYMENT-REQUIRED': header } })
  }))
  return () => paid
}

describe('MCP budget', () => {
  beforeEach(() => void vi.stubEnv('AGENTI_EVM_PRIVATE_KEY', generateWallet().evm.privateKey))
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('pays inside the limit, then refuses before signing', async () => {
    const paid = shop('600000')
    const call = await connect(createServerBudget({ policy: { dailyLimitUsd: '1' }, dataDir: dir() }))
    expect((await call('pay', { url: 'https://shop.example/item' })).text).toContain('goods')
    const second = await call('pay', { url: 'https://shop.example/item' })
    expect(second.isError).toBe(true)
    expect(paid()).toBe(1)
    expect(JSON.parse((await call('budget_status')).text).spentUsd.last24h).toBe('0.60')
    expect(JSON.parse((await call('spending_report')).text).groups[0].key).toBe('shop.example')
  })

  it('keeps max_amount in force next to the budget', async () => {
    const paid = shop('600000')
    const call = await connect(createServerBudget({ policy: { dailyLimitUsd: '10' }, dataDir: dir() }))
    expect((await call('pay', { url: 'https://shop.example/item', max_amount: '500000' })).isError).toBe(true)
    expect(paid()).toBe(0)
  })

  it('needs a person above the threshold, and an approval works once', async () => {
    const paid = shop('3000000')
    const budget = createServerBudget({ policy: { dailyLimitUsd: '50', approvalThresholdUsd: '2' }, dataDir: dir() })
    const call = await connect(budget)
    expect((await call('pay', { url: 'https://shop.example/item' })).isError).toBe(true)
    const { id } = JSON.parse((await call('request_payment_approval', { amount_usd: '3', recipient: PAY_TO, network: 'eip155:8453', reason: 'report' })).text) as { id: string }
    expect((await call('pay', { url: 'https://shop.example/item', approval_id: id })).isError).toBe(true)
    budget.approvals.approve(id, 'operator')
    expect((await call('pay', { url: 'https://shop.example/item', approval_id: id })).text).toContain('goods')
    expect((await call('pay', { url: 'https://shop.example/item', approval_id: id })).isError).toBe(true)
    expect(paid()).toBe(1)
  })

  it('checks a transfer against policy and budget before touching the chain', async () => {
    const rpc = vi.fn(async () => { throw new Error('no network in this test') })
    vi.stubGlobal('fetch', rpc)
    const call = await connect(createServerBudget({ policy: { dailyLimitUsd: '1' }, dataDir: dir() }))
    const over = await call('send', { to: PAY_TO, amount: '5', token: 'USDC', chain: 'base' })
    expect(over).toMatchObject({ isError: true, text: expect.stringContaining('blocked') })
    const unmeasured = await call('send', { to: PAY_TO, amount: '0.001', token: 'native', chain: 'base' })
    expect(unmeasured).toMatchObject({ isError: true, text: expect.stringContaining('can only measure') })
    expect(rpc).not.toHaveBeenCalled()
  })

  it('keeps a transfer counted when its outcome is unknown', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('connection reset') }))
    const budget = createServerBudget({ policy: { dailyLimitUsd: '1' }, dataDir: dir() })
    const call = await connect(budget)
    expect((await call('send', { to: PAY_TO, amount: '0.75', token: 'USDC', chain: 'base' })).isError).toBe(true)
    expect(budget.engine.spent('mcp').last24hMicros).toBe(750_000n)
  }, 30_000)

  it('refuses fund-moving tools it cannot measure unless the operator allows them', async () => {
    const strict = await connect(createServerBudget({ policy: { dailyLimitUsd: '1' }, dataDir: dir() }))
    const refused = await strict('sign_message', { message: 'hello' })
    expect(refused).toMatchObject({ isError: true, text: expect.stringContaining('cannot measure') })
    const open = await connect(createServerBudget({ policy: { dailyLimitUsd: '1' }, dataDir: dir(), allowUnbudgetedTools: ['sign_message'] }))
    expect((await open('sign_message', { message: 'hello' })).text).not.toContain('cannot measure')
  })

  it('offers the model no way to approve', async () => {
    const server = createServer({ policy: null, budget: null })
    const client = new Client({ name: 'list', version: '1.0.0' })
    const [a, b] = InMemoryTransport.createLinkedPair()
    await Promise.all([server.connect(b), client.connect(a)])
    const names = (await client.listTools()).tools.map((t) => t.name)
    expect(names.filter((n) => /approve|deny/.test(n))).toEqual([])
  })
})

describe('serverBudgetFromEnv', () => {
  it('is off by default and refuses a setup that would not hold', () => {
    expect(serverBudgetFromEnv({})).toBeNull()
    expect(() => serverBudgetFromEnv({ AGENTI_BUDGET: '{"dailyLimitUsd":"1"}' })).toThrow(/AGENTI_DATA_DIR/)
    expect(() => serverBudgetFromEnv({ AGENTI_BUDGET: '{"dailyLimitUsd":', AGENTI_DATA_DIR: dir() })).toThrow(/not valid JSON/)
    expect(() => serverBudgetFromEnv({ AGENTI_BUDGET: '{"dailyLimit":"1"}', AGENTI_DATA_DIR: dir() })).toThrow(/unknown limit/)
    expect(() => serverBudgetFromEnv({ AGENTI_BUDGET: '{}', AGENTI_DATA_DIR: dir() })).toThrow(/no limit/)
  })
})
