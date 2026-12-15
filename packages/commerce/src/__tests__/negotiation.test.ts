import { beforeEach, describe, expect, it } from 'vitest'
import { generateEVMWallet } from '@agenti/core'
import { createBid, createSealedBid, createTender, openOffer, respond, TenderBook, verifyAward, verifyThread } from '../negotiation.js'

const buyer = generateEVMWallet()
const seller = generateEVMWallet()
const rival = generateEVMWallet()
const subject = { item: '200 GPU hours', chainId: 8453, token: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' as const }
const T0 = 1_800_000_000

describe('bargaining', () => {
  const open = () => openOffer(buyer, { threadId: 't1', buyer: buyer.address, seller: seller.address, subject, amount: 100n, expiresAt: T0 + 60, now: T0 })

  it('runs offer, counter, counter, agreement and verifies offline', async () => {
    let chain = await open()
    chain = await respond(seller, chain, { type: 'counter', amount: 200n, expiresAt: T0 + 120 }, T0 + 10)
    chain = await respond(buyer, chain, { type: 'counter', amount: 150n, expiresAt: T0 + 120 }, T0 + 20)
    expect(await verifyThread(chain, T0 + 21)).toMatchObject({ status: 'open', amount: 150n })
    chain = await respond(seller, chain, { type: 'agreement' }, T0 + 30)
    expect(await verifyThread(JSON.parse(JSON.stringify(chain)) as typeof chain, T0 + 9999)).toMatchObject({ status: 'agreed', amount: 150n })
    await expect(respond(buyer, chain, { type: 'rejection' }, T0 + 31)).rejects.toThrow('agreed')
  })

  it('detects an edited price, a reordered chain and a forged author', async () => {
    const chain = await respond(seller, await open(), { type: 'counter', amount: 200n, expiresAt: T0 + 120 }, T0 + 10)
    const edited = structuredClone(chain)
    edited[0]!.payload.amount = '1'
    await expect(verifyThread(edited, T0 + 11)).rejects.toThrow('not signed by')
    await expect(verifyThread([chain[1]!, chain[0]!], T0 + 11)).rejects.toThrow('out of order')
    const other = await openOffer(buyer, { threadId: 't1', buyer: buyer.address, seller: seller.address, subject, amount: 101n, expiresAt: T0 + 60, now: T0 })
    await expect(verifyThread([other[0]!, chain[1]!], T0 + 11)).rejects.toThrow('does not follow')
    await expect(respond(rival, chain, { type: 'agreement' }, T0 + 11)).rejects.toThrow('third party')
  })

  it('does not let a side accept its own offer or answer a lapsed one', async () => {
    const chain = await open()
    await expect(respond(buyer, chain, { type: 'agreement' }, T0 + 1)).rejects.toThrow('its own author')
    await expect(respond(seller, chain, { type: 'agreement' }, T0 + 61)).rejects.toThrow('expired')
    expect((await verifyThread(chain, T0 + 61)).status).toBe('expired')
  })
})

describe('tender', () => {
  let now = T0
  beforeEach(() => void (now = T0))
  const clock = { now: () => now }
  const until = T0 + 1000

  it('awards an open tender to the lowest bid, first received on a tie', async () => {
    const tender = await createTender(buyer, { tenderId: 'x', subject, maxAmount: 500n, mode: 'open', bidsCloseAt: T0 + 100 })
    const book = new TenderBook(tender, clock)
    const first = await createBid(seller, tender, 300n, until)
    await book.submit(first)
    await book.submit(await createBid(rival, tender, 300n, until))
    await expect(book.award(buyer)).rejects.toThrow('still open')
    now = T0 + 101
    await expect(book.submit(first)).rejects.toThrow('closed')
    await expect(book.award(seller)).rejects.toThrow('Only the buyer')
    const award = await book.award(buyer)
    expect(award.payload.winner).toMatchObject({ bidder: seller.address, amount: '300' })
    expect(award.payload.bids).toHaveLength(2)
    await expect(verifyAward(tender, award, first)).resolves.toBeUndefined()
  })

  it('lets a bidder lower its open bid but lose its place in a tie', async () => {
    const tender = await createTender(buyer, { tenderId: 'x', subject, maxAmount: 500n, mode: 'open', bidsCloseAt: T0 + 100 })
    const book = new TenderBook(tender, clock)
    await book.submit(await createBid(seller, tender, 400n, until))
    await book.submit(await createBid(rival, tender, 250n, until))
    await book.submit(await createBid(seller, tender, 250n, until))
    now = T0 + 101
    expect((await book.award(buyer)).payload.winner?.bidder).toBe(rival.address)
  })

  it('refuses invalid bids', async () => {
    const tender = await createTender(buyer, { tenderId: 'x', subject, maxAmount: 500n, mode: 'open', bidsCloseAt: T0 + 100 })
    await expect(createBid(seller, tender, 501n, until)).rejects.toThrow('above')
    await expect(createBid(seller, tender, 0n, until)).rejects.toThrow('positive')
    await expect(createBid(seller, tender, 5n, T0 + 99)).rejects.toThrow('expires before')
    await expect(createBid(buyer, tender, 5n, until)).rejects.toThrow('own tender')
    const bid = await createBid(seller, tender, 5n, until)
    await expect(new TenderBook(tender, clock).submit({ ...bid, payload: { ...bid.payload, amount: '4' } })).rejects.toThrow('not signed by')
  })

  it('keeps sealed bids secret, binding, and void when not revealed', async () => {
    const tender = await createTender(buyer, { tenderId: 'x', subject, maxAmount: 500n, mode: 'sealed', bidsCloseAt: T0 + 100, revealsCloseAt: T0 + 200 })
    const book = new TenderBook(tender, clock)
    const s = await createSealedBid(seller, tender, 300n, until)
    const r = await createSealedBid(rival, tender, 100n, until)
    expect(JSON.stringify(s.commitment)).not.toContain('300')
    await book.commit(s.commitment)
    await book.commit(r.commitment)
    await expect(book.commit(s.commitment)).rejects.toThrow('already')
    await expect(book.reveal(s.reveal)).rejects.toThrow('still open')
    now = T0 + 150
    const changed = await createBid(seller, tender, 200n, until)
    await expect(book.reveal({ bid: changed, salt: s.reveal.salt })).rejects.toThrow('does not match')
    await book.reveal(s.reveal)
    now = T0 + 201
    await expect(book.reveal(r.reveal)).rejects.toThrow('over')
    expect((await book.award(buyer)).payload.winner).toMatchObject({ bidder: seller.address, amount: '300' })
  })

  it('exposes a buyer that skips the lowest bid or hides one', async () => {
    const tender = await createTender(buyer, { tenderId: 'x', subject, maxAmount: 500n, mode: 'open', bidsCloseAt: T0 + 100 })
    const cheap = await createBid(rival, tender, 10n, until)
    const book = new TenderBook(tender, clock)
    await book.submit(await createBid(seller, tender, 300n, until))
    now = T0 + 101
    const award = await book.award(buyer)
    await expect(verifyAward(tender, award, cheap)).rejects.toThrow('missing')
    await expect(verifyAward(tender, { ...award, payload: { ...award.payload, winner: null } })).rejects.toThrow('not signed by')
    const empty = await new TenderBook(tender, clock).award(buyer)
    expect(empty.payload.winner).toBeNull()
  })
})
