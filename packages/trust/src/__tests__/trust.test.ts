import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ReputationReport } from '../reputation.js'
import { assertTrusted, Blocklist, detectPaymentFraud, evaluateTrust, TrustError } from '../trust.js'
import { newSigner, NOW, payment } from './helpers.js'

const seller = newSigner().address
const subject = { wallets: [seller] }
const reputation = (score: number, confidence: ReputationReport['confidence']): ReputationReport => ({
  payee: seller, score, grade: 'A', confidence, payments: 20, reviewers: 8, outcomes: { fulfilled: 20, partial: 0, refunded: 0, failed: 0 }, volumeUsd: '$1.00', firstPaidAt: NOW, lastPaidAt: NOW,
})

describe('trust decisions', () => {
  it('sends an unknown agent to review, even with a fresh identity', () => {
    expect(evaluateTrust({ subject }).verdict).toBe('review')
    expect(evaluateTrust({ subject, identity: { agentWallet: seller }, documentSigned: true }).verdict).toBe('review')
  })

  it('allows a good record and blocks a bad one', () => {
    expect(evaluateTrust({ subject, reputation: reputation(95, 'high') }).verdict).toBe('allow')
    expect(evaluateTrust({ subject, reputation: reputation(5, 'high') }).verdict).toBe('block')
    expect(evaluateTrust({ subject, reputation: reputation(100, 'low'), identity: { agentWallet: seller }, documentSigned: true }).verdict).toBe('review')
  })

  it('accounts for every point and gives the same answer twice', () => {
    const input = { subject, reputation: reputation(80, 'medium'), identity: { agentWallet: seller }, documentSigned: true, validation: { count: 3n, averageResponse: 90 } }
    const report = evaluateTrust(input)
    expect(report.factors.reduce((sum, f) => sum + f.points, 0)).toBe(report.score)
    expect(evaluateTrust(input)).toEqual(report)
  })

  it('never allows a wallet the identity has not verified', () => {
    const report = evaluateTrust({ subject, reputation: reputation(100, 'high'), identity: { agentWallet: newSigner().address }, documentSigned: true, validation: { count: 9n, averageResponse: 100 } })
    expect(report.verdict).toBe('review')
    expect(() => assertTrusted(report)).toThrow(TrustError)
    expect(() => assertTrusted(report, { allowReview: true })).not.toThrow()
  })

  it('refuses to apply another wallet\'s reputation', () => {
    expect(() => evaluateTrust({ subject: { wallets: [newSigner().address] }, reputation: reputation(100, 'high') })).toThrow(/different wallet/)
  })
})

describe('blocklist', () => {
  it('matches wallets on any chain, subdomains and agents, and survives a restart', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'agenti-')), 'block.json')
    const agent = { agentId: '7', agentRegistry: 'eip155:8453:0x8004A169FB4a3325136EB29fA0ceB6D2e539a432' }
    const list = new Blocklist(file)
    list.add({ kind: 'wallet', value: `eip155:1:${seller}`, reason: 'took payment, no delivery', source: 'me' })
    list.add({ kind: 'domain', value: 'Evil.example', reason: 'phishing', source: 'me' })
    list.add({ kind: 'agent', value: `${agent.agentRegistry}:7`, reason: 'fake', source: 'me' })

    const blocklist = new Blocklist(file)
    const other = [newSigner().address]
    expect(evaluateTrust({ subject: { wallets: [`eip155:8453:${seller.toLowerCase()}`] }, blocklist, reputation: reputation(100, 'high') })).toMatchObject({ score: 0, verdict: 'block' })
    expect(blocklist.find({ wallets: other, domain: 'https://pay.evil.example/x' })?.reason).toBe('phishing')
    expect(blocklist.find({ wallets: other, domain: 'notevil.example' })).toBeUndefined()
    expect(blocklist.find({ wallets: other, agent })?.reason).toBe('fake')
    expect(() => blocklist.find({ wallets: ['typo'] })).toThrow(/Not a wallet/)
    expect(blocklist.remove('domain', 'evil.example')).toBe(true)
    expect(new Blocklist(file).list()).toHaveLength(2)
  })
})

describe('fraud checks', () => {
  const spread = (n: number) => Array.from({ length: n }, (_, i) => payment(newSigner().address, seller, { paidAt: NOW - i * 3600 }))

  it('is quiet on ordinary traffic', () => {
    expect(detectPaymentFraud(seller, spread(12))).toEqual([])
  })

  it('finds money going in a circle', () => {
    const friend = newSigner().address
    const signals = detectPaymentFraud(seller, [payment(friend, seller, { amount: 1000n, usdMicros: 1000n }), payment(seller, friend, { amount: 900n, usdMicros: 900n })])
    expect(signals).toMatchObject([{ id: 'round-trip', severity: 'high' }])
  })

  it('finds one wallet doing all the buying, and bursts', () => {
    const fan = newSigner().address
    const ids = detectPaymentFraud(seller, Array.from({ length: 12 }, (_, i) => payment(fan, seller, { paidAt: NOW + i }))).map((s) => s.id)
    expect(ids).toEqual(['single-payer', 'burst'])
  })

  it('counts a repeated payment once', () => {
    const p = payment(newSigner().address, seller)
    expect(detectPaymentFraud(seller, Array.from({ length: 20 }, () => p))).toEqual([])
  })

  it('stops a round trip from being allowed whatever the reviews say', () => {
    const friend = newSigner().address
    const payments = [payment(friend, seller), payment(seller, friend)]
    expect(evaluateTrust({ subject, reputation: reputation(100, 'high'), payments, identity: { agentWallet: seller } }).verdict).not.toBe('allow')
  })
})
