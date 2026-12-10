import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PolicyDeniedError, PolicyGuard, parsePolicy, policyGuardFromEnv, WRAPPED_SOL_MINT, type TradePolicy } from '../policy.js'

const MINT_A = 'THREEsynthetic1111111111111111111111111111'
const MINT_B = 'BSyntheticMint2222222222222222222222222222'
const RECIPIENT = 'RecipientSynthetic33333333333333333333333'

function guard(policy: TradePolicy, now = () => 1_000_000_000_000) {
  const lines: string[] = []
  return { g: new PolicyGuard(policy, { now, writeAudit: (l) => lines.push(l) }), lines }
}

describe('PolicyGuard rules (#92)', () => {
  it('denies tools outside allowedTools and inside deniedTools', () => {
    expect(guard({ allowedTools: ['pump_sell'] }).g.evaluate({ tool: 'pump_buy' })).toEqual({
      allowed: false, tool: 'pump_buy', reason: 'pump_buy is not in allowedTools',
    })
    expect(guard({ deniedTools: ['sign_message'] }).g.evaluate({ tool: 'sign_message' }).reason).toBe('sign_message is in deniedTools')
    expect(guard({ allowedTools: ['pump_sell'] }).g.evaluate({ tool: 'pump_sell' }).allowed).toBe(true)
  })

  it('caps SOL per trade', () => {
    const { g } = guard({ maxSolPerTrade: 0.5 })
    expect(g.evaluate({ tool: 'pump_buy', solSpent: 0.5 }).allowed).toBe(true)
    expect(g.evaluate({ tool: 'pump_buy', solSpent: 0.51 }).reason).toBe('spending 0.51 SOL exceeds maxSolPerTrade 0.5')
  })

  it('caps SOL over a rolling 24 hours and frees the budget once spends age out', () => {
    let now = 1_000_000_000_000
    const { g } = guard({ maxSolPerDay: 1 }, () => now)
    g.enforce({ tool: 'pump_buy', solSpent: 0.6 })
    g.enforce({ tool: 'solana_stake', solSpent: 0.4 })
    expect(g.spentInLastDay()).toBe(1)
    expect(() => g.enforce({ tool: 'pump_buy', solSpent: 0.01 })).toThrow(PolicyDeniedError)
    expect(() => g.enforce({ tool: 'pump_buy', solSpent: 0.01 })).toThrow(/over maxSolPerDay 1/)
    now += 24 * 60 * 60 * 1000 + 1
    expect(g.spentInLastDay()).toBe(0)
    expect(() => g.enforce({ tool: 'pump_buy', solSpent: 0.9 })).not.toThrow()
  })

  it('does not count a denied action against the daily budget', () => {
    const { g } = guard({ maxSolPerDay: 1, maxSlippageBps: 100 })
    expect(() => g.enforce({ tool: 'pump_buy', solSpent: 0.5, slippageBps: 500 })).toThrow(/slippage 500 bps exceeds maxSlippageBps 100/)
    expect(g.spentInLastDay()).toBe(0)
  })

  it('applies token allow and deny lists to every token touched, never to SOL', () => {
    const allow = guard({ allowedTokens: [MINT_A] }).g
    expect(allow.evaluate({ tool: 'jupiter_swap', tokens: [WRAPPED_SOL_MINT, MINT_A] }).allowed).toBe(true)
    expect(allow.evaluate({ tool: 'jupiter_swap', tokens: [WRAPPED_SOL_MINT, MINT_B] }).reason).toBe(`token ${MINT_B} is not in allowedTokens`)
    const deny = guard({ deniedTokens: [MINT_B] }).g
    expect(deny.evaluate({ tool: 'pump_sell', tokens: [MINT_B] }).reason).toBe(`token ${MINT_B} is in deniedTokens`)
  })

  it('compares EVM addresses case-insensitively and Solana mints exactly', () => {
    const { g } = guard({ allowedTokens: ['0x55D398326F99059FF775485246999027B3197955'] })
    expect(g.evaluate({ tool: 'bnb_transfer', tokens: ['0x55d398326f99059ff775485246999027b3197955'] }).allowed).toBe(true)
    const sol = guard({ allowedTokens: [MINT_A] }).g
    expect(sol.evaluate({ tool: 'pump_buy', tokens: [MINT_A.toLowerCase()] }).allowed).toBe(false)
  })

  it('caps the amount of a specific token spent in one action', () => {
    const { g } = guard({ maxTokenAmount: { [MINT_A]: 1000 } })
    expect(g.evaluate({ tool: 'pump_sell', tokenSpent: { token: MINT_A, amount: 1000 } }).allowed).toBe(true)
    expect(g.evaluate({ tool: 'pump_sell', tokenSpent: { token: MINT_A, amount: 1001 } }).reason).toBe(
      `spending 1001 of ${MINT_A} exceeds its maxTokenAmount 1000`,
    )
  })

  it('refuses an amount it cannot read instead of letting NaN pass the limits', () => {
    const { g } = guard({ maxTokenAmount: { [MINT_A]: 10 } })
    expect(g.evaluate({ tool: 'bnb_transfer', tokenSpent: { token: MINT_A, amount: Number('ten') } }).reason).toBe('the amount NaN is not a valid number')
    expect(g.evaluate({ tool: 'pump_buy', solSpent: -1 }).allowed).toBe(false)
  })

  it('restricts transfer recipients', () => {
    const { g } = guard({ allowedRecipients: [RECIPIENT] })
    expect(g.evaluate({ tool: 'solana_transfer', solSpent: 1, recipient: RECIPIENT }).allowed).toBe(true)
    expect(g.evaluate({ tool: 'solana_transfer', solSpent: 1, recipient: MINT_B }).reason).toBe(`recipient ${MINT_B} is not in allowedRecipients`)
  })

  it('caps x402 payments: keeps a smaller caller cap, fills in the policy cap, refuses a larger one', () => {
    const { g } = guard({ maxPaymentAmount: '500000' })
    expect(g.paymentCap('pay', '100000')).toBe('100000')
    expect(g.paymentCap('pay', undefined)).toBe('500000')
    expect(() => g.paymentCap('call_mcp_tool', '500001')).toThrow(/max_amount 500001 exceeds maxPaymentAmount 500000/)
    expect(guard({}).g.paymentCap('pay', undefined)).toBeUndefined()
  })

  it('writes an audit line for every decision, with the denial reason', () => {
    const { g, lines } = guard({ maxSolPerTrade: 0.1 })
    g.enforce({ tool: 'pump_buy', solSpent: 0.05 })
    expect(() => g.enforce({ tool: 'pump_buy', solSpent: 1 })).toThrow()
    expect(lines.map((l) => JSON.parse(l))).toEqual([
      { agenti_policy: 'allow', at: '2001-09-09T01:46:40.000Z', tool: 'pump_buy', intent: { tool: 'pump_buy', solSpent: 0.05 } },
      {
        agenti_policy: 'deny', at: '2001-09-09T01:46:40.000Z', tool: 'pump_buy',
        reason: 'spending 1 SOL exceeds maxSolPerTrade 0.1', intent: { tool: 'pump_buy', solSpent: 1 },
      },
    ])
  })

  it('keeps the daily spend across restarts when a ledger file is configured', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agenti-policy-'))
    const ledgerPath = join(dir, 'ledger.json')
    const now = () => 1_000_000_000_000
    const first = new PolicyGuard({ maxSolPerDay: 1 }, { ledgerPath, now, writeAudit: () => {} })
    first.enforce({ tool: 'pump_buy', solSpent: 0.8 })
    const second = new PolicyGuard({ maxSolPerDay: 1 }, { ledgerPath, now, writeAudit: () => {} })
    expect(second.spentInLastDay()).toBe(0.8)
    expect(() => second.enforce({ tool: 'pump_buy', solSpent: 0.3 })).toThrow(/over maxSolPerDay/)
    writeFileSync(ledgerPath, '{"not":"a ledger"}')
    expect(() => new PolicyGuard({ maxSolPerDay: 1 }, { ledgerPath })).toThrow(/not a valid spend ledger/)
  })
})

describe('policy configuration fails closed (#92)', () => {
  it('rejects invalid JSON, unknown keys and unknown tool names with the exact problem', () => {
    expect(() => parsePolicy('{', 'AGENTI_POLICY')).toThrow(/AGENTI_POLICY is not valid JSON/)
    expect(() => parsePolicy('{"maxSolPerTrad":1}', 'AGENTI_POLICY')).toThrow(/not a valid policy/)
    expect(() => parsePolicy('{"allowedTools":["pump_buyy"]}', 'AGENTI_POLICY')).toThrow(/allowedTools\.0/)
    expect(() => parsePolicy('{"maxSolPerTrade":-1}', 'AGENTI_POLICY')).toThrow(/maxSolPerTrade/)
    expect(() => parsePolicy('{"maxPaymentAmount":"1.5"}', 'AGENTI_POLICY')).toThrow(/smallest unit/)
  })

  it('returns no guard when nothing is configured, and loads inline or file policies', () => {
    expect(policyGuardFromEnv({})).toBeNull()
    expect(policyGuardFromEnv({ AGENTI_POLICY: '{"maxSolPerTrade":0.25}' })?.policy).toEqual({ maxSolPerTrade: 0.25 })
    const dir = mkdtempSync(join(tmpdir(), 'agenti-policy-'))
    const file = join(dir, 'policy.json')
    writeFileSync(file, JSON.stringify({ deniedTools: ['solana_deploy_token'] }))
    expect(policyGuardFromEnv({ AGENTI_POLICY_FILE: file })?.policy).toEqual({ deniedTools: ['solana_deploy_token'] })
    expect(() => policyGuardFromEnv({ AGENTI_POLICY_FILE: join(dir, 'missing.json') })).toThrow(/does not exist/)
  })

  it('appends audit lines to AGENTI_POLICY_AUDIT_LOG', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agenti-policy-'))
    const auditLogPath = join(dir, 'audit.jsonl')
    const g = new PolicyGuard({ deniedTools: ['pump_buy'] }, { auditLogPath, writeAudit: () => {} })
    expect(() => g.enforceTool('pump_buy')).toThrow(PolicyDeniedError)
    expect(JSON.parse(readFileSync(auditLogPath, 'utf8').trim())).toMatchObject({ agenti_policy: 'deny', tool: 'pump_buy' })
  })
})
