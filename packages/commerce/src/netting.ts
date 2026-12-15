import { getAddress, recoverTypedDataAddress, type Address, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import type { EVMWallet } from '@agenti/core'
import { transferToken, canonicalize, sha256Hex, type EvmConnection, type TokenTransfer } from './common.js'

/**
 * Multilateral netting: agents that owe each other many small amounts settle
 * the difference with as few transfers as possible.
 *
 * 1. Every party signs a statement listing what it owes and is owed.
 * 2. {@link netStatements} requires all statements and requires both sides of
 *    every debt to state the same figure.
 * 3. Every party signs the resulting plan. A debtor's transfers are only sent
 *    once all signatures are in.
 */

export interface NettingTerms {
  /** Names the settlement round. Use a new one each time. */
  periodId: string
  chainId: number
  token: Address
}

export interface StatementEntry {
  counterparty: Address
  /** Atomic units this party owes the counterparty. */
  owes: bigint
  /** Atomic units the counterparty owes this party. */
  owed: bigint
}

export interface SignedStatement {
  terms: NettingTerms
  party: Address
  entries: StatementEntry[]
  signature: Hex
}

export interface PlannedTransfer {
  from: Address
  to: Address
  amount: bigint
}

export interface NettingPlan {
  terms: NettingTerms
  parties: Address[]
  /** Positive: receives. Negative: pays. Sums to zero. */
  balances: { party: Address; balance: bigint }[]
  transfers: PlannedTransfer[]
  /** Sum of all gross debts, to compare with what actually moves. */
  grossAmount: bigint
  /** True when `transfers` is proven to be the smallest possible set. */
  minimal: boolean
  hash: Hex
}

export interface PlanSignature {
  party: Address
  signature: Hex
}

const STATEMENT_TYPES = {
  Statement: [
    { name: 'periodId', type: 'string' },
    { name: 'token', type: 'address' },
    { name: 'party', type: 'address' },
    { name: 'entries', type: 'Entry[]' },
  ],
  Entry: [
    { name: 'counterparty', type: 'address' },
    { name: 'owes', type: 'uint256' },
    { name: 'owed', type: 'uint256' },
  ],
} as const

const PLAN_TYPES = { Plan: [{ name: 'planHash', type: 'bytes32' }] } as const

/** Above this many parties with a balance, the exact search is too large and a greedy plan is used. */
const EXACT_LIMIT = 16

const domain = (chainId: number) => ({ name: 'agenti netting', version: '1', chainId }) as const

function normalizeTerms(terms: NettingTerms): NettingTerms {
  return { periodId: terms.periodId, chainId: terms.chainId, token: getAddress(terms.token) }
}

const sameTerms = (a: NettingTerms, b: NettingTerms): boolean => canonicalize(normalizeTerms(a)) === canonicalize(normalizeTerms(b))

function statementTypedData(terms: NettingTerms, party: Address, entries: StatementEntry[]) {
  return {
    domain: domain(terms.chainId),
    types: STATEMENT_TYPES,
    primaryType: 'Statement',
    message: { periodId: terms.periodId, token: terms.token, party, entries },
  } as const
}

/** Signs what `wallet` owes and is owed for one round. */
export async function signStatement(wallet: EVMWallet, rawTerms: NettingTerms, rawEntries: StatementEntry[]): Promise<SignedStatement> {
  const terms = normalizeTerms(rawTerms)
  const party = getAddress(wallet.address)
  const entries = rawEntries
    .map((entry) => ({ counterparty: getAddress(entry.counterparty), owes: entry.owes, owed: entry.owed }))
    .sort((a, b) => (a.counterparty.toLowerCase() < b.counterparty.toLowerCase() ? -1 : 1))
  assertEntries(party, entries)
  const signature = await privateKeyToAccount(wallet.privateKey).signTypedData(statementTypedData(terms, party, entries))
  return { terms, party, entries, signature }
}

function assertEntries(party: Address, entries: StatementEntry[]): void {
  const seen = new Set<Address>()
  for (const { counterparty, owes, owed } of entries) {
    if (counterparty === party) throw new Error(`${party} lists itself as a counterparty`)
    if (seen.has(counterparty)) throw new Error(`${party} lists ${counterparty} twice`)
    if (owes < 0n || owed < 0n) throw new Error(`${party} states a negative amount`)
    seen.add(counterparty)
  }
}

/**
 * Checks every statement and computes the transfers that settle them.
 * Throws when a signature is wrong, a party is missing, or two parties
 * disagree about a debt.
 */
export async function netStatements(statements: SignedStatement[]): Promise<NettingPlan> {
  const first = statements[0]
  if (!first) throw new Error('Netting needs at least one statement')
  const terms = normalizeTerms(first.terms)
  const byParty = new Map<Address, Map<Address, StatementEntry>>()
  for (const statement of statements) {
    if (!sameTerms(statement.terms, terms)) throw new Error('Statements are for different rounds, chains or tokens')
    const party = getAddress(statement.party)
    if (byParty.has(party)) throw new Error(`${party} submitted two statements`)
    const entries = statement.entries.map((entry) => ({ ...entry, counterparty: getAddress(entry.counterparty) }))
    assertEntries(party, entries)
    const signer = await recoverTypedDataAddress({ ...statementTypedData(terms, party, entries), signature: statement.signature })
    if (signer !== party) throw new Error(`Statement of ${party} is signed by ${signer}`)
    byParty.set(party, new Map(entries.map((entry) => [entry.counterparty, entry])))
  }

  let grossAmount = 0n
  const balances = new Map<Address, bigint>([...byParty.keys()].map((party) => [party, 0n]))
  for (const [party, entries] of byParty) {
    for (const [counterparty, { owes, owed }] of entries) {
      const theirs = byParty.get(counterparty)
      if (!theirs) throw new Error(`${party} lists ${counterparty}, which sent no statement`)
      const mirror = theirs.get(party)
      if ((mirror?.owed ?? 0n) !== owes || (mirror?.owes ?? 0n) !== owed) {
        throw new Error(`${party} and ${counterparty} disagree about what they owe each other`)
      }
      grossAmount += owes
      balances.set(party, (balances.get(party) ?? 0n) + owed - owes)
    }
  }

  const parties = [...byParty.keys()].sort(byAddress)
  const { transfers, minimal } = minimalTransfers(parties.map((party) => ({ party, balance: balances.get(party) ?? 0n })))
  const plan = {
    terms,
    parties,
    balances: parties.map((party) => ({ party, balance: balances.get(party) ?? 0n })),
    transfers,
    grossAmount,
    minimal,
  }
  return { ...plan, hash: planHash(plan) }
}

function byAddress(a: Address, b: Address): number {
  return a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0
}

function planHash(plan: Omit<NettingPlan, 'hash'>): Hex {
  return sha256Hex(canonicalize({ terms: plan.terms, parties: plan.parties, balances: plan.balances, transfers: plan.transfers, grossAmount: plan.grossAmount }))
}

/**
 * Fewest transfers that bring every balance to zero.
 *
 * n parties with a balance need n - k transfers, where k is the largest number
 * of groups that each sum to zero. Finding k is a subset problem, solved
 * exactly for up to 16 parties. Larger sets use largest-debtor to
 * largest-creditor matching, which needs at most n - 1.
 */
export function minimalTransfers(balances: { party: Address; balance: bigint }[]): { transfers: PlannedTransfer[]; minimal: boolean } {
  const open = balances.filter(({ balance }) => balance !== 0n)
  if (open.reduce((sum, { balance }) => sum + balance, 0n) !== 0n) throw new Error('Balances do not sum to zero')
  if (open.length > EXACT_LIMIT) return { transfers: matchGroup(open), minimal: false }
  const transfers = zeroSumGroups(open).flatMap(matchGroup)
  return { transfers, minimal: true }
}

function zeroSumGroups<T extends { balance: bigint }>(open: T[]): T[][] {
  const size = 1 << open.length
  const sums = new Array<bigint>(size).fill(0n)
  // groups[mask]: most zero-sum prefixes reachable when adding the parties of mask one at a time.
  const groups = new Int32Array(size)
  const last = new Int32Array(size)
  for (let mask = 1; mask < size; mask++) {
    const low = 31 - Math.clz32(mask & -mask)
    sums[mask] = (sums[mask & (mask - 1)] ?? 0n) + (open[low]?.balance ?? 0n)
    let best = -1
    for (let i = 0; i < open.length; i++) {
      if (!(mask & (1 << i))) continue
      const before = groups[mask ^ (1 << i)] ?? 0
      if (before > best) {
        best = before
        last[mask] = i
      }
    }
    groups[mask] = best + (sums[mask] === 0n ? 1 : 0)
  }
  const result: T[][] = []
  let current: T[] = []
  for (let mask = size - 1; mask > 0; ) {
    if (sums[mask] === 0n && current.length > 0) {
      result.push(current)
      current = []
    }
    const i = last[mask] ?? 0
    const member = open[i]
    if (member) current.push(member)
    mask ^= 1 << i
  }
  if (current.length > 0) result.push(current)
  return result
}

function matchGroup(group: { party: Address; balance: bigint }[]): PlannedTransfer[] {
  const order = (a: { party: Address; left: bigint }, b: { party: Address; left: bigint }) =>
    a.left > b.left ? -1 : a.left < b.left ? 1 : byAddress(a.party, b.party)
  const debtors = group.filter((g) => g.balance < 0n).map((g) => ({ party: g.party, left: -g.balance }))
  const creditors = group.filter((g) => g.balance > 0n).map((g) => ({ party: g.party, left: g.balance }))
  const transfers: PlannedTransfer[] = []
  for (;;) {
    const debtor = debtors.sort(order)[0]
    const creditor = creditors.sort(order)[0]
    if (!debtor || !creditor || debtor.left === 0n) return transfers
    const amount = debtor.left < creditor.left ? debtor.left : creditor.left
    transfers.push({ from: debtor.party, to: creditor.party, amount })
    debtor.left -= amount
    creditor.left -= amount
  }
}

/** Signs the plan. Recomputes it from the statements first, so a party never approves figures it did not check. */
export async function signPlan(wallet: EVMWallet, plan: NettingPlan, statements: SignedStatement[]): Promise<PlanSignature> {
  const own = await netStatements(statements)
  if (own.hash !== plan.hash || planHash(plan) !== plan.hash) throw new Error('The plan does not follow from the statements')
  const party = getAddress(wallet.address)
  if (!own.parties.includes(party)) throw new Error(`${party} is not part of this round`)
  const signature = await privateKeyToAccount(wallet.privateKey).signTypedData({
    domain: domain(own.terms.chainId),
    types: PLAN_TYPES,
    primaryType: 'Plan',
    message: { planHash: own.hash },
  })
  return { party, signature }
}

/** Throws unless every party of the plan signed exactly this plan. */
export async function assertPlanApproved(plan: NettingPlan, signatures: PlanSignature[]): Promise<void> {
  if (planHash(plan) !== plan.hash) throw new Error('The plan was changed after it was hashed')
  const digest = { domain: domain(plan.terms.chainId), types: PLAN_TYPES, primaryType: 'Plan', message: { planHash: plan.hash } } as const
  const approved = new Set<Address>()
  for (const { signature } of signatures) approved.add(await recoverTypedDataAddress({ ...digest, signature }))
  const missing = plan.parties.filter((party) => !approved.has(party))
  if (missing.length > 0) throw new Error(`Missing plan signatures from ${missing.join(', ')}`)
}

/** Remembers which transfers of which round were sent. A durable implementation must make `claim` atomic. */
export interface NettingLedger {
  /** Returns false when `key` was claimed before. */
  claim(key: string): boolean | Promise<boolean>
  release(key: string): void | Promise<void>
}

export function memoryNettingLedger(): NettingLedger {
  const keys = new Set<string>()
  return {
    claim: (key) => !keys.has(key) && Boolean(keys.add(key)),
    release: (key) => void keys.delete(key),
  }
}

/**
 * Sends the transfers `wallet` owes under an approved plan. Each transfer is
 * claimed in the ledger before it is sent and only released when nothing was
 * broadcast, so a rerun cannot pay twice.
 */
export async function settleOwnTransfers(params: {
  plan: NettingPlan
  signatures: PlanSignature[]
  wallet: EVMWallet
  rpcUrl: string
  ledger: NettingLedger
}): Promise<TokenTransfer[]> {
  const { plan, signatures, wallet, rpcUrl, ledger } = params
  await assertPlanApproved(plan, signatures)
  const connection: EvmConnection = { chainId: plan.terms.chainId, rpcUrl }
  const self = getAddress(wallet.address)
  const sent: TokenTransfer[] = []
  for (const transfer of plan.transfers) {
    if (transfer.from !== self) continue
    const key = `${plan.hash}:${transfer.from}:${transfer.to}`
    if (!(await ledger.claim(key))) continue
    let broadcast = false
    try {
      sent.push(
        await transferToken({
          connection,
          wallet,
          token: plan.terms.token,
          to: transfer.to,
          amount: transfer.amount,
          onBroadcast: () => {
            broadcast = true
          },
        }),
      )
    } catch (error) {
      if (!broadcast) await ledger.release(key)
      throw error
    }
  }
  return sent
}
