import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ActivityLedger, ApprovalQueue, AuditLog, AutoTopUp, BudgetEngine, computeGains, createActivityRouter, exportSoc2Evidence, gainsToCsv, MissingCostBasisError, SOC2_NOTICE, toCsv, verifyInclusion, type TaxEvent } from '../index.js'

describe('activity', () => {
  const fill = () => {
    const l = new ActivityLedger()
    const base = { agent: 'bot', network: 'eip155:8453', confirmed: true } as const
    l.record({ ...base, direction: 'spend', amountUsd: '0.001', counterparty: '0xA', category: 'data', at: Date.UTC(2026, 0, 1) })
    l.record({ ...base, direction: 'spend', amountUsd: '2', counterparty: '0xB', category: '=HYPERLINK("x")', at: Date.UTC(2026, 0, 2) })
    l.record({ ...base, direction: 'earn', amountUsd: '5', counterparty: '0xC', txHash: '0x1', at: Date.UTC(2026, 1, 1) })
    l.record({ ...base, direction: 'earn', amountUsd: '5', counterparty: '0xC', txHash: '0x1', at: Date.UTC(2026, 1, 1) })
    return l
  }
  it('sums, groups and ignores a repeated transaction', () => {
    const l = fill()
    expect(l.totals()).toMatchObject({ count: 3, spentUsd: '2.001', earnedUsd: '5.00', netUsd: '2.999' })
    expect(l.groupBy('month').map((g) => g.key)).toEqual(['2026-01', '2026-02'])
    expect(l.groupBy('counterparty')[0]?.key).toBe('0xc')
    expect(l.totals({ since: Date.UTC(2026, 0, 2), until: Date.UTC(2026, 1, 1) }).count).toBe(1)
  })
  it('stops spreadsheet formulas but keeps numbers', () => {
    expect(fill().toCsv()).toContain(`"'=HYPERLINK(""x"")"`)
    expect(toCsv(['a'], [['-1.5'], ['-cmd'], [' +1+1'], ['@x'], ['a,b']])).toBe(`a\r\n-1.5\r\n'-cmd\r\n' +1+1\r\n'@x\r\n"a,b"\r\n`)
  })
  it('serves the dashboard only with the token', async () => {
    const app = createActivityRouter(fill(), { token: 'dashboard-token-123' })
    const headers = { authorization: 'Bearer dashboard-token-123' }
    expect((await app.request('/summary')).status).toBe(401)
    expect(await (await app.request('/summary?direction=earn', { headers })).json()).toMatchObject({ earnedUsd: '5.00', count: 1 })
    expect((await app.request('/summary?since=nonsense', { headers })).status).toBe(400)
    expect(((await (await app.request('/groups/day', { headers })).json()) as unknown[]).length).toBe(3)
    const csv = await app.request('/export.csv', { headers })
    expect(csv.headers.get('content-type')).toMatch(/text\/csv/)
    expect((await csv.text()).split('\r\n')).toHaveLength(5)
  })
})

describe('auto top-up', () => {
  it('refills to the target, waits, and respects the daily limit', async () => {
    let now = 1e12
    let balance = 2n
    const sent: bigint[] = []
    const t = new AutoTopUp({ threshold: 5n, target: 10n, maxPerDay: 12n, cooldownMs: 100, now: () => now, getBalance: async () => balance, transfer: async (a) => { sent.push(a); return '0xhash' } })
    const [a, b] = await Promise.all([t.check(), t.check()])
    expect(a).toMatchObject({ status: 'sent', amount: 8n })
    expect(b).toMatchObject({ reason: 'in_progress' })
    expect(await t.check()).toMatchObject({ reason: 'cooldown' })
    now += 100
    expect(await t.check()).toMatchObject({ amount: 4n })
    now += 100
    expect(await t.check()).toMatchObject({ reason: 'daily_limit' })
    balance = 5n
    expect(await t.check()).toMatchObject({ reason: 'above_threshold' })
    expect(sent).toEqual([8n, 4n])
  })
  it('keeps counting a transfer that failed', async () => {
    let now = 1e12
    const t = new AutoTopUp({ threshold: 5n, target: 10n, maxPerDay: 10n, cooldownMs: 0, now: () => now, getBalance: async () => 0n, transfer: async () => { throw new Error('timeout') } })
    await expect(t.check()).rejects.toThrow('timeout')
    now += 1
    expect(await t.check()).toMatchObject({ reason: 'daily_limit' })
    expect(t.history()[0]?.status).toBe('unknown')
  })
})

describe('tax', () => {
  const day = (n: number) => new Date(Date.UTC(2024, 0, 1) + n * 86_400_000)
  const buy = (n: number, quantity: bigint, valueUsd: string): TaxEvent => ({ type: 'acquire', at: day(n), asset: 'ETH', quantity, valueUsd })
  const sell = (n: number, quantity: bigint, valueUsd: string, feeUsd = '0'): TaxEvent => ({ type: 'dispose', at: day(n), asset: 'ETH', quantity, valueUsd, feeUsd })
  const events = [buy(0, 10n, '100'), buy(10, 10n, '300'), buy(20, 10n, '200'), sell(400, 10n, '400', '1')]

  it('matches lots by method', () => {
    expect(computeGains(events, { method: 'FIFO' }).totals).toMatchObject({ costUsd: '100.00', gainUsd: '299.00', longTermGainUsd: '299.00' })
    expect(computeGains(events, { method: 'LIFO' }).totals.costUsd).toBe('200.00')
    expect(computeGains(events, { method: 'HIFO' }).totals.costUsd).toBe('300.00')
  })
  it('splits without losing a micro-dollar', () => {
    const r = computeGains([buy(0, 3n, '1'), sell(1, 1n, '0.5'), sell(2, 1n, '0.5'), sell(3, 1n, '0.5')], { method: 'FIFO' })
    expect(r.totals).toMatchObject({ costUsd: '1.00', proceedsUsd: '1.50', shortTermGainUsd: '0.50' })
    expect(r.openLots).toEqual([])
    expect(gainsToCsv(r).split('\r\n')).toHaveLength(5)
  })
  it('splits one sale over two lots, and shows a loss as negative', () => {
    const r = computeGains([buy(0, 1n, '10'), buy(1, 2n, '10'), sell(2, 3n, '7')], { method: 'FIFO' })
    expect(r.gains).toHaveLength(2)
    expect(r.totals.gainUsd).toBe('-13.00')
  })
  it('refuses a sale with no purchase', () => {
    expect(() => computeGains([buy(0, 1n, '1'), sell(1, 2n, '1')], { method: 'FIFO' })).toThrow(MissingCostBasisError)
  })
})

describe('audit log', () => {
  const file = () => join(mkdtempSync(join(tmpdir(), 'audit-')), 'log.jsonl')
  it('links entries, survives a reopen and proves inclusion at every size', () => {
    const path = file()
    const log = new AuditLog({ file: path })
    for (let i = 0; i < 9; i++) log.append('payment.sent', { i, amount: 10n, skip: undefined })
    const again = new AuditLog({ file: path })
    expect(again.size).toBe(9)
    const entries = again.list()
    for (let size = 1; size <= 9; size++) {
      const root = again.root(size)
      for (let seq = 0; seq < size; seq++) {
        expect(verifyInclusion(entries[seq]!, again.prove(seq, size), root)).toBe(true)
      }
    }
    expect(verifyInclusion({ ...entries[1]!, data: { i: 7 } }, again.prove(1), again.root())).toBe(false)
    expect(verifyInclusion(entries[1]!, again.prove(1), again.root(8))).toBe(false)
  })
  it('finds edits, removals and half-written lines', () => {
    const path = file()
    const log = new AuditLog({ file: path })
    for (let i = 0; i < 3; i++) log.append('e', { i })
    const good = readFileSync(path, 'utf8')
    const lines = good.trimEnd().split('\n')
    writeFileSync(path, good.replace('"i":1', '"i":5'))
    expect(() => log.verify()).toThrow(/Entry 1 was changed/)
    writeFileSync(path, [lines[0], lines[2], ''].join('\n'))
    expect(() => new AuditLog({ file: path })).toThrow(/removed or added/)
    writeFileSync(path, lines.slice(0, 2).join('\n') + '\n')
    expect(() => log.append('e', {})).toThrow(/lost or changed/)
    writeFileSync(path, good)
    appendFileSync(path, '{"seq":3')
    expect(() => new AuditLog({ file: path })).toThrow(/middle of an entry/)
  })
  it('merges writes from two processes', () => {
    const path = file()
    const [a, b] = [new AuditLog({ file: path }), new AuditLog({ file: path })]
    a.append('x', 1)
    b.append('x', 2)
    a.append('x', 3)
    expect(new AuditLog({ file: path }).list().map((e) => e.data)).toEqual([1, 2, 3])
  })
})

describe('SOC 2 evidence', () => {
  it('exports hashed evidence, lists gaps and claims nothing', () => {
    const audit = new AuditLog()
    audit.append('payment.denied', { why: 'limit' })
    const approvals = new ApprovalQueue()
    const budget = new BudgetEngine({ rootAgent: 'root', policy: { dailyLimitUsd: '1' } })
    const period = { from: new Date(0), to: new Date(Date.now() + 1000) }
    const bundle = exportSoc2Evidence({ audit, approvals, budget }, period)
    expect(bundle.notice).toBe(SOC2_NOTICE)
    expect(bundle.notice).toMatch(/does not state or imply/)
    expect(bundle.items.every((i) => /^[0-9a-f]{64}$/.test(i.sha256) && i.limits)).toBe(true)
    expect(bundle.gaps.join()).toContain('CC8.1')
    expect(() => exportSoc2Evidence({}, { from: period.to, to: period.from })).toThrow()
  })
})
