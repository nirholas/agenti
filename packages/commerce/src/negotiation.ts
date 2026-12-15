import { encodeAbiParameters, getAddress, isHex, keccak256, recoverMessageAddress, type Address, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import type { EVMWallet } from '@agenti/core'
import { atomic, canonicalize, sha256Hex } from './common.js'

/**
 * Two ways for agents to agree on a price.
 *
 * - Bargaining: offer, counter, accept, as a hash chain. The instrument design
 *   comes from github.com/nirholas/x402-negotiator (Apache-2.0). There a server
 *   signs with an HMAC only it can check. Here each agent signs with its own
 *   wallet, so anyone can verify the chain without trusting a server.
 * - Tender: a buyer asks for bids, agents bid in the open or sealed, and the
 *   lowest valid bid wins.
 */

/** What is being bought and how it will be paid. Fixed for a whole negotiation. */
export interface Subject {
  item: string
  chainId: number
  token: Address
}

export interface SignedDocument<T> {
  payload: T
  signature: Hex
}

const PREFIX = 'agenti negotiation v1'

async function signDocument<T>(wallet: EVMWallet, payload: T): Promise<SignedDocument<T>> {
  const signature = await privateKeyToAccount(wallet.privateKey).signMessage({ message: messageFor(payload) })
  return { payload, signature }
}

const messageFor = (payload: unknown): string => `${PREFIX}\n${sha256Hex(canonicalize(payload))}`

async function assertSignedBy(document: SignedDocument<unknown>, signer: Address, label: string): Promise<void> {
  const actual = await recoverMessageAddress({ message: messageFor(document.payload), signature: document.signature }).catch(() => undefined)
  if (actual !== getAddress(signer)) throw new Error(`${label} is not signed by ${signer}`)
}

const documentHash = (document: SignedDocument<unknown>): Hex => sha256Hex(canonicalize(document))

// ─── Bargaining ───────────────────────────────────────────────────────────────

export type InstrumentType = 'offer' | 'counter' | 'agreement' | 'rejection'

export interface InstrumentPayload {
  type: InstrumentType
  threadId: string
  /** 1-based position in the chain. */
  seq: number
  /** Hash of the previous signed instrument. Null on the opening offer. */
  prevHash: Hex | null
  from: Address
  buyer: Address
  seller: Address
  subject: Subject
  /** Total price in atomic units of `subject.token`. */
  amount: string
  /** Unix seconds. After this the instrument can no longer be answered. */
  expiresAt: number
  issuedAt: number
}

export type Instrument = SignedDocument<InstrumentPayload>

export interface Thread {
  status: 'open' | 'agreed' | 'rejected' | 'expired'
  buyer: Address
  seller: Address
  subject: Subject
  /** The price on the table, or the agreed price. */
  amount: bigint
}

const seconds = (now?: number): number => now ?? Math.floor(Date.now() / 1000)

export async function openOffer(
  wallet: EVMWallet,
  params: { threadId: string; buyer: Address; seller: Address; subject: Subject; amount: bigint; expiresAt: number; now?: number },
): Promise<Instrument[]> {
  const issuedAt = seconds(params.now)
  const buyer = getAddress(params.buyer)
  const seller = getAddress(params.seller)
  if (buyer === seller) throw new Error('Buyer and seller must differ')
  const offer = await signDocument<InstrumentPayload>(wallet, {
    type: 'offer',
    threadId: params.threadId,
    seq: 1,
    prevHash: null,
    from: getAddress(wallet.address),
    buyer,
    seller,
    subject: { ...params.subject, token: getAddress(params.subject.token) },
    amount: params.amount.toString(),
    expiresAt: params.expiresAt,
    issuedAt,
  })
  await verifyThread([offer], issuedAt)
  return [offer]
}

/** Answers the latest instrument: a new price, an acceptance of the price on the table, or a rejection. */
export async function respond(
  wallet: EVMWallet,
  chain: Instrument[],
  answer: { type: 'counter'; amount: bigint; expiresAt: number } | { type: 'agreement' } | { type: 'rejection' },
  now?: number,
): Promise<Instrument[]> {
  const issuedAt = seconds(now)
  const thread = await verifyThread(chain, issuedAt)
  if (thread.status !== 'open') throw new Error(`This negotiation is ${thread.status}`)
  const previous = chain[chain.length - 1]
  if (!previous) throw new Error('Empty negotiation')
  const next = await signDocument<InstrumentPayload>(wallet, {
    ...previous.payload,
    type: answer.type,
    seq: previous.payload.seq + 1,
    prevHash: documentHash(previous),
    from: getAddress(wallet.address),
    amount: answer.type === 'counter' ? answer.amount.toString() : previous.payload.amount,
    expiresAt: answer.type === 'counter' ? answer.expiresAt : previous.payload.expiresAt,
    issuedAt,
  })
  const extended = [...chain, next]
  await verifyThread(extended, issuedAt)
  return extended
}

/**
 * Checks every signature, hash link and rule of a negotiation and returns
 * where it stands. Throws on any defect. Works offline, for anyone.
 */
export async function verifyThread(chain: Instrument[], now?: number): Promise<Thread> {
  const opening = chain[0]
  const latest = chain[chain.length - 1]
  if (!opening || !latest) throw new Error('Empty negotiation')
  const { threadId, buyer, seller, subject } = opening.payload
  let previous: Instrument | undefined
  for (const instrument of chain) {
    const p = instrument.payload
    const label = `Instrument ${p.seq}`
    if (p.seq !== (previous?.payload.seq ?? 0) + 1) throw new Error(`${label} is out of order`)
    if (p.prevHash !== (previous ? documentHash(previous) : null)) throw new Error(`${label} does not follow the one before it`)
    if ((p.type === 'offer') !== (previous === undefined)) throw new Error(`${label} has the wrong type`)
    if (p.threadId !== threadId || p.buyer !== buyer || p.seller !== seller || canonicalize(p.subject) !== canonicalize(subject)) {
      throw new Error(`${label} changes the parties or the subject`)
    }
    if (p.from !== buyer && p.from !== seller) throw new Error(`${label} is from a third party`)
    if (atomic(p.amount) <= 0n) throw new Error(`${label} has no price`)
    if (p.expiresAt <= p.issuedAt) throw new Error(`${label} expired before it was issued`)
    if (previous) {
      const q = previous.payload
      if (q.type === 'agreement' || q.type === 'rejection') throw new Error(`${label} comes after the negotiation closed`)
      if (p.from === q.from) throw new Error(`${label} answers its own author`)
      if (p.issuedAt > q.expiresAt) throw new Error(`${label} answers an expired instrument`)
      if (p.issuedAt < q.issuedAt) throw new Error(`${label} is dated before the one it answers`)
      if (p.type !== 'counter' && p.amount !== q.amount) throw new Error(`${label} changes the price it closes on`)
    }
    await assertSignedBy(instrument, p.from, label)
    previous = instrument
  }
  const last = latest.payload
  const status =
    last.type === 'agreement' ? 'agreed' : last.type === 'rejection' ? 'rejected' : seconds(now) > last.expiresAt ? 'expired' : 'open'
  return { status, buyer, seller, subject, amount: atomic(last.amount) }
}

// ─── Tender ───────────────────────────────────────────────────────────────────

export interface TenderPayload {
  tenderId: string
  buyer: Address
  subject: Subject
  /** Bids above this are invalid. */
  maxAmount: string
  mode: 'open' | 'sealed'
  /** Unix seconds. Bids and commitments are accepted up to and including this second. */
  bidsCloseAt: number
  /** Sealed only: bids must be revealed by this second. Equal to `bidsCloseAt` for open tenders. */
  revealsCloseAt: number
}
export type Tender = SignedDocument<TenderPayload>

export interface BidPayload {
  tenderHash: Hex
  bidder: Address
  amount: string
  /** The bid binds the bidder until this second. Must not end before the reveal deadline. */
  expiresAt: number
}
export type Bid = SignedDocument<BidPayload>

export interface CommitmentPayload {
  tenderHash: Hex
  bidder: Address
  commitment: Hex
}
export type Commitment = SignedDocument<CommitmentPayload>

export interface SealedBid {
  commitment: Commitment
  /** Keep private until bidding closes, then send it as the reveal. */
  reveal: { bid: Bid; salt: Hex }
}

export interface AwardPayload {
  tenderHash: Hex
  /** Null when no valid bid was received. */
  winner: { bidder: Address; amount: string; bidHash: Hex } | null
  /** Every bid considered, in the order received, so a losing bidder can check it was counted. */
  bids: { bidder: Address; amount: string; bidHash: Hex }[]
  awardedAt: number
}
export type Award = SignedDocument<AwardPayload>

export async function createTender(
  wallet: EVMWallet,
  params: { tenderId: string; subject: Subject; maxAmount: bigint; mode: 'open' | 'sealed'; bidsCloseAt: number; revealsCloseAt?: number },
): Promise<Tender> {
  if (params.maxAmount <= 0n) throw new Error('maxAmount must be positive')
  const revealsCloseAt = params.mode === 'open' ? params.bidsCloseAt : params.revealsCloseAt
  if (revealsCloseAt === undefined || (params.mode === 'sealed' && revealsCloseAt <= params.bidsCloseAt)) {
    throw new Error('A sealed tender needs revealsCloseAt after bidsCloseAt')
  }
  return signDocument(wallet, {
    tenderId: params.tenderId,
    buyer: getAddress(wallet.address),
    subject: { ...params.subject, token: getAddress(params.subject.token) },
    maxAmount: params.maxAmount.toString(),
    mode: params.mode,
    bidsCloseAt: params.bidsCloseAt,
    revealsCloseAt,
  })
}

export async function createBid(wallet: EVMWallet, tender: Tender, amount: bigint, expiresAt: number): Promise<Bid> {
  await assertSignedBy(tender, tender.payload.buyer, 'Tender')
  const bid = await signDocument(wallet, {
    tenderHash: documentHash(tender),
    bidder: getAddress(wallet.address),
    amount: amount.toString(),
    expiresAt,
  })
  await assertBid(tender, bid)
  return bid
}

/** A bid for a sealed tender. Send `commitment` while bidding is open and `reveal` after it closes. */
export async function createSealedBid(wallet: EVMWallet, tender: Tender, amount: bigint, expiresAt: number): Promise<SealedBid> {
  const bid = await createBid(wallet, tender, amount, expiresAt)
  const salt = `0x${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex')}` as Hex
  const commitment = await signDocument(wallet, {
    tenderHash: bid.payload.tenderHash,
    bidder: bid.payload.bidder,
    commitment: commitmentOf(bid, salt),
  })
  return { commitment, reveal: { bid, salt } }
}

function commitmentOf(bid: Bid, salt: Hex): Hex {
  if (!isHex(salt) || salt.length !== 66) throw new Error('The salt must be 32 bytes')
  return keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'bytes32' }], [documentHash(bid), salt]))
}

async function assertBid(tender: Tender, bid: Bid): Promise<void> {
  const { tenderHash, bidder, amount, expiresAt } = bid.payload
  if (tenderHash !== documentHash(tender)) throw new Error('The bid is for another tender')
  const value = atomic(amount, 'bid')
  if (value <= 0n) throw new Error('A bid must be positive')
  if (value > atomic(tender.payload.maxAmount)) throw new Error('The bid is above the tender maximum')
  if (expiresAt < tender.payload.revealsCloseAt) throw new Error('The bid expires before the tender can be awarded')
  if (bidder === tender.payload.buyer) throw new Error('The buyer cannot bid on its own tender')
  await assertSignedBy(bid, bidder, 'Bid')
}

/**
 * Collects bids for one tender and awards it.
 *
 * Rules: the lowest valid bid wins. Equal bids go to the one received first;
 * in a sealed tender that is the order of the commitments. Each bidder has one
 * bid. In an open tender a new bid replaces the old one and takes a new place
 * in the order. In a sealed tender the commitment is final, and a commitment
 * that is not revealed in time does not count.
 */
export class TenderBook {
  private readonly hash: Hex
  private readonly bids = new Map<Address, Bid>()
  private readonly commitments = new Map<Address, Hex>()
  private readonly now: () => number

  constructor(
    readonly tender: Tender,
    options: { now?: () => number } = {},
  ) {
    this.hash = documentHash(tender)
    this.now = options.now ?? (() => Math.floor(Date.now() / 1000))
  }

  async submit(bid: Bid): Promise<void> {
    if (this.tender.payload.mode !== 'open') throw new Error('This tender takes sealed commitments')
    this.assertBidding()
    await assertBid(this.tender, bid)
    this.assertBidding()
    this.bids.delete(bid.payload.bidder)
    this.bids.set(bid.payload.bidder, bid)
  }

  async commit(commitment: Commitment): Promise<void> {
    if (this.tender.payload.mode !== 'sealed') throw new Error('This tender takes open bids')
    this.assertBidding()
    const { tenderHash, bidder } = commitment.payload
    if (tenderHash !== this.hash) throw new Error('The commitment is for another tender')
    await assertSignedBy(commitment, bidder, 'Commitment')
    if (this.commitments.has(bidder)) throw new Error(`${bidder} already committed a bid`)
    this.commitments.set(bidder, commitment.payload.commitment)
  }

  async reveal(reveal: SealedBid['reveal']): Promise<void> {
    const now = this.now()
    const { mode, bidsCloseAt, revealsCloseAt } = this.tender.payload
    if (mode !== 'sealed') throw new Error('This tender takes open bids')
    if (now <= bidsCloseAt) throw new Error('Bidding is still open; revealing now would show your price')
    if (now > revealsCloseAt) throw new Error('The reveal window is over')
    await assertBid(this.tender, reveal.bid)
    const { bidder } = reveal.bid.payload
    if (this.commitments.get(bidder) !== commitmentOf(reveal.bid, reveal.salt)) throw new Error('The bid does not match its commitment')
    this.bids.set(bidder, reveal.bid)
  }

  /** Closes the tender. The buyer signs the result together with every bid that was considered. */
  async award(buyer: EVMWallet): Promise<Award> {
    const now = this.now()
    const { revealsCloseAt } = this.tender.payload
    if (getAddress(buyer.address) !== this.tender.payload.buyer) throw new Error('Only the buyer can award this tender')
    await assertSignedBy(this.tender, this.tender.payload.buyer, 'Tender')
    if (now <= revealsCloseAt) throw new Error('The tender is still open')
    const order = this.tender.payload.mode === 'sealed' ? [...this.commitments.keys()] : [...this.bids.keys()]
    const bids = order.flatMap((bidder) => {
      const bid = this.bids.get(bidder)
      return bid && bid.payload.expiresAt >= now ? [{ bidder, amount: bid.payload.amount, bidHash: documentHash(bid) }] : []
    })
    return signDocument(buyer, { tenderHash: this.hash, winner: lowest(bids), bids, awardedAt: now })
  }

  private assertBidding(): void {
    if (this.now() > this.tender.payload.bidsCloseAt) throw new Error('Bidding is closed')
  }
}

function lowest<T extends { amount: string }>(bids: T[]): T | null {
  return bids.reduce<T | null>((best, bid) => (best === null || atomic(bid.amount) < atomic(best.amount) ? bid : best), null)
}

/** Lets a bidder check an award: signed by the buyer, for this tender, lowest listed bid wins, own bid listed. */
export async function verifyAward(tender: Tender, award: Award, ownBid?: Bid): Promise<void> {
  await assertSignedBy(tender, tender.payload.buyer, 'Tender')
  await assertSignedBy(award, tender.payload.buyer, 'Award')
  if (award.payload.tenderHash !== documentHash(tender)) throw new Error('The award is for another tender')
  if (canonicalize(award.payload.winner) !== canonicalize(lowest(award.payload.bids))) throw new Error('The award does not go to the lowest bid')
  if (ownBid && !award.payload.bids.some((bid) => bid.bidHash === documentHash(ownBid))) throw new Error('Your bid is missing from the award')
}
