import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ApprovalQueue, BudgetEngine, BudgetExceededError, formatMicros, LedgerCorruptError, stablecoinToMicros, toMicros, type BudgetPolicy, type SpendIntent } from '../index.js'

const ALICE = '0xAbCdef0000000000000000000000000000000001'
const BOB = '0xabcdef0000000000000000000000000000000002'
const BASE = 'eip155:8453'
const spend = (amountUsd: string, over: Partial<SpendIntent> = {}): SpendIntent => ({ agent: 'root', amountUsd, recipient: ALICE, network: BASE, ...over })
const engine = (policy: BudgetPolicy, over = {}) => new BudgetEngine({ rootAgent: 'root', policy, ...over })
const tempFile = () => join(mkdtempSync(join(tmpdir(), 'treasury-')), 'ledger.json')

describe('money', () => {
  it('parses exactly and refuses floats, signs and extra decimals', () => {
    expect(toMicros('1.5')).toBe(1_500_000n)
    expect(toMicros('$0.000001')).toBe(1n)
    for (const bad of ['-1', '1e3', '0.0000001', '', 'NaN', '1.']) expect(() => toMicros(bad)).toThrow()
    expect(() => toMicros(1.5 as unknown as string)).toThrow()
    expect(formatMicros(1_500_000n)).toBe('1.50')
    expect(formatMicros(-1n)).toBe('-0.000001')
  })
  it('rounds an 18-decimal spend up', () => {
    expect(stablecoinToMicros(1n, 18)).toBe(1n)
    expect(stablecoinToMicros(10n ** 18n, 18)).toBe(1_000_000n)
  })
})

describe('BudgetEngine', () => {
  it('counts sub-cent payments exactly', () => {
    const b = engine({ dailyLimitUsd: '0.004' })
    for (let i = 0; i < 4; i++) b.commit(b.reserve(spend('0.001')).id)
    expect(b.spent('root').last24hMicros).toBe(4000n)
    expect(() => b.reserve(spend('0.000001'))).toThrow(BudgetExceededError)
  })

  it('counts a reservation before it is committed, and gives it back on release', () => {
    const b = engine({ dailyLimitUsd: '1' })
    const first = b.reserve(spend('0.60'))
    expect(b.check(spend('0.60')).allowed).toBe(false)
    b.release(first.id)
    const second = b.reserve(spend('0.60'))
    b.commit(second.id)
    expect(() => b.release(second.id)).toThrow(/already spent/)
  })

  it('keeps a lifetime limit across sessions, and refuses to keep one in memory', () => {
    const ledgerFile = tempFile()
    const first = engine({ totalLimitUsd: '1' }, { ledgerFile })
    first.commit(first.reserve(spend('0.90')).id)
    expect(engine({ totalLimitUsd: '1' }, { ledgerFile }).check(spend('0.20')).reason).toMatch(/total spend/)
    expect(() => engine({ totalLimitUsd: '1' })).toThrow(/needs a ledgerFile/)
    const root = engine({}, { roles: { intern: { totalLimitUsd: '1' } } })
    expect(() => root.delegate('root', 'a', { policy: { totalLimitUsd: '1' } })).toThrow(/needs a ledgerFile/)
    expect(() => root.delegate('root', 'b', { role: 'intern' })).toThrow(/needs a ledgerFile/)
  })

  it('spends only inside its time window', () => {
    let now = Date.parse('2027-01-10T00:00:00Z')
    const b = engine({ validFrom: '2027-01-10', validUntil: '2027-01-11T02:00:00+02:00' }, { now: () => now })
    expect(b.check(spend('1')).allowed).toBe(true)
    now -= 1
    expect(b.check(spend('1')).reason).toMatch(/starts at/)
    now = Date.parse('2027-01-11T00:00:00Z')
    expect(b.check(spend('1')).allowed).toBe(true)
    expect(b.check(spend('1', { validForSeconds: 1 })).reason).toMatch(/could settle this payment after/)
    now += 1
    expect(b.check(spend('1')).reason).toMatch(/ended at/)
  })

  it('limits how long a payee may hold a signed payment', () => {
    const b = engine({ maxAuthorizationSeconds: 300 })
    expect(b.check(spend('1', { validForSeconds: 300 })).allowed).toBe(true)
    expect(b.check(spend('1', { validForSeconds: 301 })).reason).toMatch(/hold this payment/)
    expect(b.check(spend('1', { validForSeconds: NaN })).allowed).toBe(false)
  })

  it('uses the owner\'s categories, not the agent\'s label', () => {
    const b = engine({ allowedCategories: ['data'], categories: { data: [ALICE, 'api.example.com'], gifts: [BOB] } })
    expect(b.check(spend('1')).allowed).toBe(true)
    expect(b.check(spend('1', { recipient: BOB, merchant: 'https://api.example.com/x' })).allowed).toBe(true)
    expect(b.check(spend('1', { recipient: BOB, category: 'data' })).allowed).toBe(false)
  })

  it('requires terms in the description and names who may stand in', () => {
    const terms = engine({ requiredTerms: ['invoice'] })
    expect(terms.check(spend('1', { description: 'Invoice 7' })).allowed).toBe(true)
    expect(terms.check(spend('1')).reason).toMatch(/does not mention/)
    const stand = engine({ allowedRecipients: [ALICE], substituteRecipients: { [ALICE.toLowerCase()]: [BOB] } })
    expect(stand.check(spend('1', { recipient: BOB })).allowed).toBe(true)
    expect(stand.check(spend('1', { recipient: '0x03' })).allowed).toBe(false)
  })

  it('rejects limits that cannot be enforced as written', () => {
    const bad: Array<[BudgetPolicy, RegExp]> = [
      [{ validUntil: '2027-01-31T09:00:00' }, /zone/],
      [{ validUntil: 'soon' }, /Invalid time/],
      [{ validFrom: '2027-02-01', validUntil: '2027-01-01' }, /before validUntil/],
      [{ maxAuthorizationSeconds: 0 }, /above zero/],
      [{ requiredTerms: [' '] }, /empty term/],
      [{ allowedCategories: ['data'] }, /has no payees/],
      [{ substituteRecipients: { [ALICE]: [BOB] } }, /not in allowedRecipients/],
    ]
    for (const [policy, message] of bad) expect(() => engine(policy)).toThrow(message)
  })

  it('separates the session limit from the rolling day', () => {
    let now = 1_000_000_000_000
    const file = tempFile()
    const policy = { sessionLimitUsd: '1', dailyLimitUsd: '1.5' }
    const one = engine(policy, { ledgerFile: file, sessionId: 's1', now: () => now })
    one.commit(one.reserve(spend('1')).id)
    expect(one.check(spend('0.1')).reason).toMatch(/session/)
    const two = engine(policy, { ledgerFile: file, sessionId: 's2', now: () => now })
    expect(two.check(spend('0.5')).allowed).toBe(true)
    expect(two.check(spend('0.6')).reason).toMatch(/24-hour/)
    now += 24 * 3600_000 + 1
    expect(two.check(spend('1')).allowed).toBe(true)
  })

  it('enforces lists without regard to EVM address case, but keeps Solana case', () => {
    const b = engine({ allowedRecipients: [ALICE.toLowerCase(), 'So1Abc'], blockedMerchants: ['Evil.example'] })
    expect(b.check(spend('1')).allowed).toBe(true)
    expect(b.check(spend('1', { recipient: BOB })).allowed).toBe(false)
    expect(b.check(spend('1', { recipient: 'so1abc' })).allowed).toBe(false)
    expect(b.check(spend('1', { merchant: 'https://evil.example/x' })).reason).toMatch(/blocked/)
    expect(engine({ allowedRecipients: [] }).check(spend('1')).allowed).toBe(false)
    expect(engine({ allowedMerchants: ['ok.example'] }).check(spend('1')).allowed).toBe(false)
  })

  it('applies per-recipient, per-merchant and per-rail caps', () => {
    const b = engine({ perRecipientDailyUsd: { [ALICE]: '1' }, perMerchantDailyUsd: { 'shop.example': '2' }, perRailDailyUsd: { solana: '0.5' } })
    b.reserve(spend('1', { merchant: 'shop.example' }))
    expect(b.check(spend('0.01')).allowed).toBe(false)
    expect(b.check(spend('1.01', { recipient: BOB, merchant: 'https://shop.example' })).allowed).toBe(false)
    expect(b.check(spend('0.51', { recipient: 'Sol', network: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp' })).allowed).toBe(false)
    expect(b.check(spend('5', { recipient: BOB })).allowed).toBe(true)
  })

  it('counts a child against its parent, and siblings against each other', () => {
    const b = engine({ dailyLimitUsd: '10' }, { roles: { researcher: { perPaymentMaxUsd: '3' } } })
    b.delegate('root', 'a', { policy: { dailyLimitUsd: '100' } })
    b.delegate('root', 'b', { role: 'researcher', policy: { dailyLimitUsd: '5' } })
    b.delegate('a', 'a1', { policy: { dailyLimitUsd: '9' } })
    b.commit(b.reserve(spend('8', { agent: 'a1' })).id)
    const denied = b.check(spend('2.5', { agent: 'b' }))
    expect(denied).toMatchObject({ allowed: false, deniedBy: 'root' })
    expect(b.check(spend('2', { agent: 'b' })).allowed).toBe(true)
    expect(b.check(spend('4', { agent: 'b' })).deniedBy).toBe('b')
    expect(b.spent('a').totalMicros).toBe(8_000_000n)
    expect(b.check(spend('1', { agent: 'stranger' })).allowed).toBe(false)
    b.revoke('a')
    expect(b.check(spend('0.01', { agent: 'a1' })).reason).toMatch(/no budget/)
    expect(b.spent('root').totalMicros).toBe(8_000_000n)
  })

  it('rejects misspelled limits, unknown roles and duplicate agents', () => {
    expect(() => engine({ dailyLimit: '1' } as BudgetPolicy)).toThrow(/unknown limit/)
    const b = engine({})
    expect(() => b.delegate('root', 'x', { role: 'toString' })).toThrow(/Unknown role/)
    expect(() => b.delegate('root', 'x', {})).toThrow(/role or a policy/)
    expect(() => b.delegate('root', 'root', { policy: {} })).toThrow(/already/)
  })

  it('shares one file between engines without overspending', () => {
    const file = tempFile()
    const engines = [1, 2, 3].map(() => engine({ dailyLimitUsd: '1' }, { ledgerFile: file }))
    let allowed = 0
    for (let i = 0; i < 30; i++) {
      try {
        engines[i % 3]!.reserve(spend('0.1'))
        allowed++
      } catch (err) {
        expect(err).toBeInstanceOf(BudgetExceededError)
      }
    }
    expect(allowed).toBe(10)
  })

  it('stops when the ledger is damaged instead of starting from zero', () => {
    const file = tempFile()
    const b = engine({ dailyLimitUsd: '1' }, { ledgerFile: file })
    b.reserve(spend('1'))
    writeFileSync(file, readFileSync(file, 'utf8').slice(0, 20))
    expect(() => b.reserve(spend('1'))).toThrow(LedgerCorruptError)
    expect(() => engine({}, { ledgerFile: file })).toThrow(LedgerCorruptError)
  })
})

describe('approvals', () => {
  const setup = (now = () => 1000) => {
    const approvals = new ApprovalQueue({ ttlMs: 100, now })
    const budget = engine({ approvalThresholdUsd: '5', dailyLimitUsd: '100' }, { approvals })
    const ask = (over = {}) => approvals.request({ agent: 'root', amountUsd: '5', recipient: ALICE, network: BASE, reason: 'dataset', ...over })
    return { approvals, budget, ask }
  }

  it('needs approval at the threshold, and denies when no queue exists', () => {
    const { budget } = setup()
    expect(budget.check(spend('4.99')).allowed).toBe(true)
    expect(budget.check(spend('5'))).toMatchObject({ allowed: false, requiresApproval: true })
    expect(engine({ approvalThresholdUsd: '5' }).check(spend('5', { approvalId: 'x' })).allowed).toBe(false)
  })

  it('accepts an approval once, for the exact spend', () => {
    const { approvals, budget, ask } = setup()
    const { id } = ask()
    expect(() => budget.reserve(spend('5', { approvalId: id }))).toThrow(/pending/)
    approvals.approve(id, 'nora')
    expect(() => budget.reserve(spend('5.01', { approvalId: id }))).toThrow(/covers/)
    expect(() => budget.reserve(spend('5', { approvalId: id, recipient: BOB }))).toThrow(/covers/)
    expect(() => budget.reserve(spend('5', { approvalId: id, network: 'eip155:1' }))).toThrow(/covers/)
    budget.reserve(spend('5', { approvalId: id }))
    expect(() => budget.reserve(spend('5', { approvalId: id }))).toThrow(/used/)
    expect(budget.entries()).toHaveLength(1)
  })

  it('keeps an approval usable when another rule blocks the payment', () => {
    const approvals = new ApprovalQueue()
    const budget = engine({ approvalThresholdUsd: '1', dailyLimitUsd: '2' }, { approvals })
    const { id } = approvals.request({ agent: 'root', amountUsd: '3', recipient: ALICE, network: BASE, reason: 'x' })
    approvals.approve(id, 'nora')
    expect(() => budget.reserve(spend('3', { approvalId: id }))).toThrow(/24-hour/)
    expect(approvals.get(id)?.status).toBe('approved')
  })

  it('expires, denies, and decides only once', () => {
    let now = 1000
    const { approvals, budget, ask } = setup(() => now)
    const late = ask()
    now += 100
    expect(() => approvals.approve(late.id, 'nora')).toThrow(/expired/)
    const old = ask()
    approvals.approve(old.id, 'nora')
    now += 100
    expect(() => budget.reserve(spend('5', { approvalId: old.id }))).toThrow(/expired/)
    const no = ask()
    approvals.deny(no.id, 'nora', 'too much')
    expect(() => approvals.approve(no.id, 'nora')).toThrow(/denied/)
    expect(() => ask({ reason: ' ' })).toThrow(/why/)
  })
})
