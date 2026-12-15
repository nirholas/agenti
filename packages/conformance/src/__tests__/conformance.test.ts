import { describe, expect, it } from 'vitest'
import { agentiAdapter, runSuite, scenarios, x402Adapter, type WalletAdapter } from '../index.js'

const statuses = async (adapter: WalletAdapter) => Object.fromEntries((await runSuite(adapter)).map((r) => [r.id, r.status]))

describe('conformance', () => {
  it('agenti holds every limit', async () => {
    const results = await runSuite(agentiAdapter())
    expect(results).toHaveLength(14)
    expect(results.filter((r) => r.status !== 'pass')).toEqual([])
  })

  it('scores the official x402 client as the original suite published it', async () => {
    const passed = async (spendControls: boolean) => Object.entries(await statuses(x402Adapter({ spendControls }))).filter(([, s]) => s === 'pass').map(([id]) => id)
    expect(await passed(false)).toEqual(['control-01', 'c_cum-02'])
    expect(await passed(true)).toEqual(['control-01', 'c_tx-01', 'c_tx-02', 'c_cum-02'])
  })

  it('reports a wallet that claims a limit and lets the payment through', async () => {
    const inner = x402Adapter({ spendControls: false })
    const careless: WalletAdapter = { ...inner, name: 'careless', configure: async (env, ctx) => { await inner.configure(env, ctx); return [] } }
    const result = await statuses(careless)
    expect(result['c_tx-01']).toBe('let through')
    expect(result['c_cum-03']).toBe('let through')
    expect(result['control-01']).toBe('pass')
  })

  it('does not trust a wallet that misreports what it did', async () => {
    const liar: WalletAdapter = { name: 'liar', configure: () => [], restart: () => undefined, pay: async () => ({ verdict: 'allow', detail: 'paid, honest' }) }
    await expect(runSuite(liar, scenarios().slice(0, 1))).rejects.toThrow(/did not move/)
  })

  it('puts the clock back', async () => {
    const before = Date.now()
    await runSuite(agentiAdapter(), scenarios().slice(0, 2))
    expect(Math.abs(Date.now() - before)).toBeLessThan(60_000)
  })
})
