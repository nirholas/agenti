import { describe, expect, it } from 'vitest'
import { buildReputation, scoreReviews, signReview, verifyReview, type Outcome, type VerifiedReview } from '../reputation.js'
import type { VerifiedPayment } from '../evidence.js'
import { ledger, newSigner, NOW, payment } from './helpers.js'

const seller = newSigner()
const review = (p: VerifiedPayment, outcome: Outcome, reviewedAt = NOW): VerifiedReview => ({
  payment: p,
  review: { network: p.network, transaction: p.transaction, payer: p.payer, payee: p.payee, asset: p.asset, outcome, reviewedAt },
})

describe('signed reviews', () => {
  it('counts a review only when the paying wallet signed it and the chain agrees', async () => {
    const buyer = newSigner()
    const stranger = newSigner()
    const paid = payment(buyer.address, seller.address)
    const { network, transaction, payee, asset } = paid
    const good = await signReview({ network, transaction, payee, asset, outcome: 'fulfilled', reviewedAt: NOW }, buyer)
    const forged = { review: { ...good.review, outcome: 'failed' as const }, signature: good.signature }
    const neverPaid = await signReview({ network, transaction, payee, asset, outcome: 'fulfilled', reviewedAt: NOW }, stranger)

    const { report, rejected } = await buildReputation(seller.address, [good, forged, neverPaid], ledger(paid), { now: NOW })
    expect(report).toMatchObject({ score: 100, payments: 1, reviewers: 1, confidence: 'low', volumeUsd: '$0.01' })
    expect(rejected.map((r) => r.reason).sort()).toEqual(['The review is not signed by the wallet that paid', 'not on chain'])
  })

  it('fails instead of scoring when the chain cannot be read', async () => {
    const buyer = newSigner()
    const paid = payment(buyer.address, seller.address)
    const signed = await signReview({ network: paid.network, transaction: paid.transaction, payee: paid.payee, asset: paid.asset, outcome: 'failed', reviewedAt: NOW }, buyer)
    await expect(buildReputation(seller.address, [signed], async () => { throw new Error('RPC down') }, { now: NOW })).rejects.toThrow('RPC down')
  })

  it('refuses reviews dated before the payment or in the future', async () => {
    const buyer = newSigner()
    const paid = payment(buyer.address, seller.address)
    const base = { network: paid.network, transaction: paid.transaction, payee: paid.payee, asset: paid.asset, outcome: 'fulfilled' as const }
    await expect(verifyReview(await signReview({ ...base, reviewedAt: paid.paidAt - 1000 }, buyer), ledger(paid), NOW)).rejects.toThrow(/before the payment/)
    await expect(verifyReview(await signReview({ ...base, reviewedAt: NOW + 1000 }, buyer), ledger(paid), NOW)).rejects.toThrow(/future/)
  })
})

describe('scoring', () => {
  it('has no score without evidence', () => {
    expect(scoreReviews(seller.address, [], NOW)).toMatchObject({ score: null, grade: null, confidence: 'none' })
  })

  it('counts a payment once and keeps the latest review of it', () => {
    const p = payment(newSigner().address, seller.address)
    const report = scoreReviews(seller.address, [review(p, 'fulfilled', NOW), review(p, 'failed', NOW + 1), review(p, 'fulfilled', NOW - 1)], NOW)
    expect(report).toMatchObject({ payments: 1, score: 0 })
  })

  it('caps how far one wallet can move a score', () => {
    const loud = newSigner().address
    const honest = Array.from({ length: 5 }, () => review(payment(newSigner().address, seller.address), 'fulfilled'))
    const spam = Array.from({ length: 50 }, () => review(payment(loud, seller.address), 'failed'))
    expect(scoreReviews(seller.address, [...honest, ...spam], NOW).score).toBeLessThan(50)
    const capped = scoreReviews(seller.address, [...Array.from({ length: 50 }, () => review(payment(newSigner().address, seller.address), 'fulfilled')), ...spam], NOW)
    expect(capped.score).toBeGreaterThan(60)
  })

  it('forgets old outcomes by the payment date, not the review date', () => {
    const old = review(payment(newSigner().address, seller.address, { paidAt: NOW - 300 * 86_400 }), 'failed')
    const recent = review(payment(newSigner().address, seller.address), 'fulfilled')
    const more = Array.from({ length: 4 }, () => review(payment(newSigner().address, seller.address), 'fulfilled'))
    expect(scoreReviews(seller.address, [old, recent, ...more], NOW).score).toBe(100)
  })

  it('ignores reviews about other wallets', () => {
    expect(scoreReviews(seller.address, [review(payment(newSigner().address, newSigner().address), 'fulfilled')], NOW).payments).toBe(0)
  })
})
