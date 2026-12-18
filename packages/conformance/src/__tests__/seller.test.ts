import { afterEach, describe, expect, it } from 'vitest'
// The x402 modules directly, not index.js: these tests do not need the wallet adapters.
import { startReferenceFacilitator, type ReferenceFacilitator } from '../x402/facilitator.js'
import { runFacilitatorSuite } from '../x402/facilitator-suite.js'
import { httpTransport, parseRoute } from '../x402/http.js'
import { mcpTransport } from '../x402/mcp.js'
import { formatReport } from '../x402/report.js'
import { runSellerSuite } from '../x402/seller-suite.js'
import type { CheckResult } from '../x402/types.js'
import { brokenFacilitator } from './fixtures/broken-facilitator.js'
import { brokenMcpSeller, brokenSeller, referenceMcpSeller, referenceSeller, type Running } from './fixtures/sellers.js'

const byId = (results: CheckResult[]): Record<string, string> => {
  const out: Record<string, string> = {}
  for (const r of results) out[r.id] = out[r.id] === 'fail' ? 'fail' : r.status
  return out
}
const failing = (results: CheckResult[]): string[] => [...new Set(results.filter((r) => r.status === 'fail').map((r) => r.id))].sort()

const cleanup: Array<() => Promise<void>> = []
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()!()
})

async function facilitator(options?: Parameters<typeof startReferenceFacilitator>[0]): Promise<ReferenceFacilitator> {
  const f = await startReferenceFacilitator(options)
  cleanup.push(() => f.close())
  return f
}
function track<T extends Running | { close(): Promise<void> }>(r: T): T {
  cleanup.push(() => r.close())
  return r
}

const routes = [parseRoute('GET /weather'), parseRoute('GET /premium')]

describe('seller conformance over HTTP', () => {
  it('passes a correct seller built on @x402/express', async () => {
    const f = await facilitator()
    const seller = track(await referenceSeller(f.url))
    const results = await runSellerSuite(httpTransport(seller.url, routes), f, { hangMs: 3_000 })
    const report = formatReport('reference seller', results)
    expect(failing(results), report).toEqual([])
    const status = byId(results)
    for (const id of ['A1', 'R1', 'R2', 'C1', 'A2', 'A14', 'P1', 'W1', 'S1', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'A10', 'A11', 'A12', 'A14b']) {
      expect(status[id], `${id}\n${report}`).toBe('pass')
    }
    // Exactly the honest payments settled, each once.
    const nonces = f.settlements.map((s) => s.nonce)
    expect(new Set(nonces).size).toBe(nonces.length)
  })

  it('names each mistake of a broken seller', async () => {
    const f = await facilitator()
    const seller = track(await brokenSeller(f.url))
    const results = await runSellerSuite(httpTransport(seller.url, routes), f, { hangMs: 3_000 })
    const report = formatReport('broken seller', results)
    expect(failing(results), report).toEqual(['A10', 'A11', 'A12', 'A14', 'A14b', 'A2', 'A3', 'A4', 'A5', 'A6', 'W1'])
    const status = byId(results)
    // What its facilitator catches still holds.
    for (const id of ['A1', 'P1', 'A7', 'A8', 'A9']) expect(status[id], `${id}\n${report}`).toBe('pass')
    expect(status['C1']).toBe('warn')
  })

  it('reports a seller that advertises the testnet USDC name on mainnet', async () => {
    const f = await facilitator()
    const results = await runSellerSuite({
      ...httpTransport('http://127.0.0.1:9', routes),
      offers: ['GET /x'],
      call: async () => ({
        delivered: false, status: 'HTTP 402', httpStatus: 402, content: '{}',
        paymentRequired: { x402Version: 2, accepts: [{ scheme: 'exact', network: 'eip155:8453', amount: '10000', asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', payTo: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed', maxTimeoutSeconds: 60, extra: { name: 'USDC', version: '2' } }] },
      }),
      alive: async () => true,
    }, f, { only: ['A1', 'R1', 'P1'] })
    const r1 = results.find((r) => r.id === 'R1')!
    expect(r1.status).toBe('fail')
    expect(r1.detail).toMatch(/"USD Coin"/)
    expect(results.find((r) => r.id === 'P1')?.status).toBe('fail')
  })

  it('fails a seller that pays a blocked payee, built in or given', async () => {
    const f = await facilitator()
    const offering = (payTo: string) => ({
      ...httpTransport('http://127.0.0.1:9', routes),
      offers: ['GET /x'],
      call: async () => ({
        delivered: false, status: 'HTTP 402', httpStatus: 402, content: '{}',
        paymentRequired: { x402Version: 2, accepts: [{ scheme: 'exact', network: 'eip155:8453', amount: '10000', asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', payTo, maxTimeoutSeconds: 60, extra: { name: 'USD Coin', version: '2' } }] },
      }),
      alive: async () => true,
    })
    const r2 = async (payTo: string, blockedPayees?: string[]) =>
      (await runSellerSuite(offering(payTo), f, { only: ['R2'], ...(blockedPayees ? { blockedPayees } : {}) })).find((r) => r.id === 'R2')
    expect(await r2('0x40252cfdf8b20ed757d61ff157719f33ec332402')).toMatchObject({ status: 'fail', severity: 'critical' })
    expect((await r2('0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'))?.status).toBe('pass')
    expect((await r2('0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed', ['0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed']))?.status).toBe('fail')
  })

  it('does not count a seller that never answers as passing', async () => {
    const f = await facilitator()
    const results = await runSellerSuite(httpTransport('http://127.0.0.1:9', routes), f, { timeoutMs: 2_000 })
    expect(results.find((r) => r.id === 'A1')?.status).toBe('fail')
    expect(results.filter((r) => r.status === 'pass')).toEqual([])
  })
})

describe('seller conformance over MCP', () => {
  it('passes a correct seller built on @x402/mcp', async () => {
    const f = await facilitator()
    const seller = track(await referenceMcpSeller(f.url))
    const results = await runSellerSuite(mcpTransport(seller.client, [{ name: 'forecast' }, { name: 'deep' }]), f, { hangMs: 3_000 })
    const report = formatReport('reference MCP seller', results)
    expect(failing(results), report).toEqual([])
    const status = byId(results)
    for (const id of ['A1', 'M1', 'A2', 'P1', 'W1', 'A3', 'A4', 'A5', 'A6', 'A7', 'A9', 'A10', 'A11', 'A12']) expect(status[id], `${id}\n${report}`).toBe('pass')
  })

  it('catches an MCP tool that trusts accepted and settles after answering', async () => {
    const f = await facilitator()
    const seller = track(await brokenMcpSeller(f.url))
    const results = await runSellerSuite(mcpTransport(seller.client, [{ name: 'forecast' }]), f, { hangMs: 3_000 })
    const report = formatReport('broken MCP seller', results)
    for (const id of ['A3', 'A4', 'A5', 'A10', 'A12', 'W1']) expect(byId(results)[id], `${id}\n${report}`).toBe('fail')
  })
})

describe('facilitator conformance', () => {
  it('passes the reference facilitator when payers hold nothing', async () => {
    const f = await facilitator({ balanceOf: () => 0n })
    const results = await runFacilitatorSuite({ url: f.url, networks: ['eip155:8453', 'eip155:84532'], settle: true })
    const report = formatReport('reference facilitator', results)
    expect(failing(results), report).toEqual([])
    expect(results.filter((r) => r.id === 'F2').map((r) => r.status)).toEqual(['pass', 'pass'])
    // The reference facilitator settles any token, as a chain would for an attacker's look-alike
    // contract, so only the empty wallet stops A5: that is inconclusive without a fork.
    expect([...new Set(results.filter((r) => r.status === 'needs-fork').map((r) => r.id))]).toEqual(['A5', 'A9', 'A10'])
    expect(f.settlements).toEqual([])
  })

  it('names the bugs of a broken facilitator', async () => {
    const broken = track(await brokenFacilitator())
    const results = await runFacilitatorSuite({ url: broken.url, settle: true })
    const report = formatReport('broken facilitator', results)
    const fails = (network: string) => [...new Set(results.filter((r) => r.status === 'fail' && r.title.includes(network)).map((r) => r.id))].sort()
    // Mainnet: the hardcoded "USDC" domain rejects every honest payment and accepts the wrong one.
    expect(fails('eip155:8453'), report).toEqual(expect.arrayContaining(['F2', 'F3']))
    expect(results.find((r) => r.id === 'F2' && r.title.includes('eip155:8453'))?.severity).toBe('critical')
    // Testnet, where "USDC" is right: no balance check, >= amount, no time, version, asset or network checks.
    expect(fails('eip155:84532'), report).toEqual(['A13', 'A3+', 'A5', 'A8', 'F2', 'F4', 'F5'])
    expect(results.find((r) => r.id === 'A4' && r.title.includes('eip155:84532'))?.status).toBe('pass')
    expect(results.find((r) => r.id === 'A2')?.status).toBe('fail')
  })
})
