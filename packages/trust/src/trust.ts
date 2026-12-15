/**
 * Should this agent be paid?
 *
 * Combines blocklist, on-chain identity, verified payment reputation and fraud
 * checks into one score with every point accounted for. Same inputs, same answer:
 * it makes no network calls and uses no model.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { paymentId, type VerifiedPayment } from './evidence.js'
import type { ReputationReport } from './reputation.js'
import { parseAccountId, parseWallet, sameWallet } from './wallet.js'

// ─── Blocklist ───────────────────────────────────────────────────────────────

export interface BlocklistEntry {
  /** `agent` is `<agentRegistry>:<agentId>`. A domain also covers its subdomains. */
  kind: 'wallet' | 'domain' | 'agent'
  value: string
  reason: string
  /** Who says so. */
  source: string
  /** Unix seconds. */
  addedAt: number
}

function normalizeEntry(kind: BlocklistEntry['kind'], value: string): string {
  if (kind === 'wallet') {
    const wallet = parseAccountId(value) ?? parseWallet(value)
    if (!wallet) throw new Error(`Not a wallet address: ${value.slice(0, 80)}`)
    // An EVM key controls the same address on every chain, so the chain is dropped.
    return wallet.address
  }
  if (kind === 'domain') {
    const host = value.includes('://') ? new URL(value).hostname : new URL(`https://${value}`).hostname
    return host.replace(/\.$/, '')
  }
  if (!/^eip155:\d+:0x[0-9a-fA-F]{40}:\d+$/.test(value)) throw new Error('An agent is written eip155:<chain>:<registry>:<agent id>')
  return value.toLowerCase()
}

/** Wallets, domains and agents never to pay. Kept in a JSON file when a path is given. */
export class Blocklist {
  private entries = new Map<string, BlocklistEntry>()

  constructor(private readonly file?: string) {
    if (!file || !existsSync(file)) return
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as BlocklistEntry[]
    if (!Array.isArray(parsed)) throw new Error(`Blocklist ${file} has an unknown format`)
    for (const entry of parsed) this.set(entry)
  }

  private set(entry: BlocklistEntry): void {
    const value = normalizeEntry(entry.kind, entry.value)
    this.entries.set(`${entry.kind} ${value}`, { ...entry, value })
  }

  add(entry: Omit<BlocklistEntry, 'addedAt'> & { addedAt?: number }): void {
    this.set({ ...entry, addedAt: entry.addedAt ?? Math.floor(Date.now() / 1000) })
    this.save()
  }

  remove(kind: BlocklistEntry['kind'], value: string): boolean {
    const removed = this.entries.delete(`${kind} ${normalizeEntry(kind, value)}`)
    if (removed) this.save()
    return removed
  }

  list(): BlocklistEntry[] {
    return [...this.entries.values()]
  }

  /** The entry that blocks this subject, if any. A malformed value throws: it must not read as "not blocked". */
  find(subject: TrustSubject): BlocklistEntry | undefined {
    for (const wallet of subject.wallets) {
      const hit = this.entries.get(`wallet ${normalizeEntry('wallet', wallet)}`)
      if (hit) return hit
    }
    if (subject.agent) {
      const hit = this.entries.get(`agent ${normalizeEntry('agent', `${subject.agent.agentRegistry}:${subject.agent.agentId}`)}`)
      if (hit) return hit
    }
    if (subject.domain) {
      const labels = normalizeEntry('domain', subject.domain).split('.')
      for (let i = 0; i < labels.length; i++) {
        const hit = this.entries.get(`domain ${labels.slice(i).join('.')}`)
        if (hit) return hit
      }
    }
    return undefined
  }

  private save(): void {
    if (!this.file) return
    mkdirSync(dirname(this.file), { recursive: true })
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.list(), null, 2), { mode: 0o600 })
    renameSync(`${this.file}.tmp`, this.file)
  }
}

// ─── Fraud checks ────────────────────────────────────────────────────────────

export interface FraudSignal {
  id: 'round-trip' | 'single-payer' | 'burst'
  severity: 'high' | 'medium'
  detail: string
}

/**
 * Patterns in verified payments that suggest a wallet is paying itself.
 * Pass payments in both directions: the round-trip check needs to see money
 * the wallet sent back out.
 */
export function detectPaymentFraud(wallet: string, payments: readonly VerifiedPayment[]): FraudSignal[] {
  const unique = [...new Map(payments.map((p) => [paymentId(p), p])).values()]
  const incoming = unique.filter((p) => sameWallet(p.payee, wallet))
  const signals: FraudSignal[] = []

  const received = new Map<string, bigint>()
  for (const p of incoming) received.set(p.payer, (received.get(p.payer) ?? 0n) + p.usdMicros)
  const total = [...received.values()].reduce((sum, v) => sum + v, 0n)
  let returned = 0n
  for (const [payer, amount] of received) {
    const back = unique.filter((p) => sameWallet(p.payer, wallet) && sameWallet(p.payee, payer)).reduce((sum, p) => sum + p.usdMicros, 0n)
    returned += back < amount ? back : amount
  }
  if (total > 0n && returned * 2n >= total) {
    signals.push({ id: 'round-trip', severity: 'high', detail: `${(returned * 100n) / total}% of the money received went back to the wallets that sent it` })
  }

  if (incoming.length >= 5) {
    const counts = new Map<string, number>()
    for (const p of incoming) counts.set(p.payer, (counts.get(p.payer) ?? 0) + 1)
    const top = Math.max(...counts.values())
    if (top / incoming.length >= 0.8) signals.push({ id: 'single-payer', severity: 'medium', detail: `One wallet made ${top} of ${incoming.length} payments` })
  }

  const times = incoming.map((p) => p.paidAt).sort((a, b) => a - b)
  if (times.length >= 10) {
    let most = 0
    for (let start = 0, end = 0; end < times.length; end++) {
      while ((times[end] as number) - (times[start] as number) > 60) start++
      most = Math.max(most, end - start + 1)
    }
    if (most >= 10 && most / times.length >= 0.5) signals.push({ id: 'burst', severity: 'medium', detail: `${most} of ${times.length} payments landed within one minute` })
  }
  return signals
}

// ─── Trust report ────────────────────────────────────────────────────────────

export interface TrustSubject {
  /** Addresses or CAIP-10 ids that would be paid. */
  wallets: string[]
  domain?: string
  agent?: { agentId: string; agentRegistry: string }
}

export interface TrustInput {
  subject: TrustSubject
  blocklist?: Blocklist
  /** From `buildReputation`, for the wallet being paid. */
  reputation?: ReputationReport
  /** Verified payments in both directions, for the fraud checks. */
  payments?: readonly VerifiedPayment[]
  /** From `getAgentIdentity` and `getAgentWallet`. `null` means looked up and not registered. */
  identity?: { agentWallet: string | null } | null
  /** From `fetchAgentDocument(...).signed`. */
  documentSigned?: boolean
  /** From `getValidationSummary`, with validators you trust. */
  validation?: { count: bigint; averageResponse: number }
}

export interface TrustFactor {
  id: string
  points: number
  detail: string
}

export interface TrustReport {
  /** 0 to 100. The factor points, summed and clamped. */
  score: number
  /** `allow` pay, `review` ask a person, `block` do not pay. */
  verdict: 'allow' | 'review' | 'block'
  factors: TrustFactor[]
}

/** An unknown agent lands in `review`: not knowing someone is not a reason to pay them. */
const BASELINE = 40
const ALLOW_AT = 70
const BLOCK_BELOW = 25
const REPUTATION_WEIGHT = { none: 0, low: 5, medium: 25, high: 40 } as const

export function evaluateTrust(input: TrustInput): TrustReport {
  const { subject } = input
  if (subject.wallets.length === 0) throw new Error('Name at least one wallet that would be paid')
  for (const wallet of subject.wallets) if (!parseAccountId(wallet) && !parseWallet(wallet)) throw new Error(`Not a wallet address: ${wallet.slice(0, 80)}`)

  const blocked = input.blocklist?.find(subject)
  if (blocked) {
    return { score: 0, verdict: 'block', factors: [{ id: 'blocklist', points: -100, detail: `${blocked.kind} ${blocked.value} is blocked by ${blocked.source}: ${blocked.reason}` }] }
  }

  const factors: TrustFactor[] = [{ id: 'baseline', points: BASELINE, detail: 'Starting point for an agent with no history' }]
  const add = (id: string, points: number, detail: string): void => void factors.push({ id, points, detail })
  let needsReview = false
  const isPaid = (address: string | undefined): boolean =>
    subject.wallets.some((w) => sameWallet(parseAccountId(w)?.address ?? w, address))

  const { reputation } = input
  if (reputation && !isPaid(reputation.payee)) throw new Error('The reputation report is about a different wallet')
  if (reputation && reputation.score !== null) {
    const weight = REPUTATION_WEIGHT[reputation.confidence]
    add('reputation', Math.round(((reputation.score - 50) / 50) * weight),
      `Scored ${reputation.score} from ${reputation.payments} verified payments by ${reputation.reviewers} wallets (${reputation.confidence} confidence)`)
  } else {
    add('reputation', 0, 'No verified payment reviews')
  }

  if (input.identity) {
    add('identity', 5, 'Registered on ERC-8004')
    const linked = input.identity.agentWallet
    if (linked === null) add('agent-wallet', 0, 'The identity has no verified wallet')
    else if (subject.wallets.every((w) => sameWallet(parseAccountId(w)?.address ?? w, linked))) add('agent-wallet', 10, 'The wallet to pay is the one the identity has verified')
    else {
      const evm = subject.wallets.some((w) => (parseAccountId(w) ?? parseWallet(w))?.rail === 'evm' && !sameWallet(parseAccountId(w)?.address ?? w, linked))
      if (evm) {
        needsReview = true
        add('agent-wallet', -30, `The identity has verified ${linked}, not the wallet to pay`)
      } else add('agent-wallet', 0, 'ERC-8004 verifies EVM wallets only, so the Solana wallet is not covered')
    }
  } else if (input.identity === null) {
    add('identity', 0, 'Not registered on ERC-8004')
  }

  if (input.documentSigned !== undefined) {
    add('agent-document', input.documentSigned ? 5 : 0, input.documentSigned ? 'The site is signed by the wallet to pay' : 'The site does not sign its agent document')
  }

  if (input.validation && input.validation.count > 0n) {
    const passed = input.validation.averageResponse >= 80
    add('validation', passed ? 5 : input.validation.averageResponse < 50 ? -15 : 0, `${input.validation.count} trusted validations averaging ${input.validation.averageResponse} of 100`)
  }

  if (input.payments) {
    for (const wallet of subject.wallets) {
      for (const signal of detectPaymentFraud(parseAccountId(wallet)?.address ?? wallet, input.payments)) {
        if (signal.severity === 'high') needsReview = true
        add(`fraud:${signal.id}`, signal.severity === 'high' ? -40 : -15, signal.detail)
      }
    }
  }

  const score = Math.max(0, Math.min(100, factors.reduce((sum, f) => sum + f.points, 0)))
  const verdict = score < BLOCK_BELOW ? 'block' : score >= ALLOW_AT && !needsReview ? 'allow' : 'review'
  return { score, verdict, factors }
}

export class TrustError extends Error {
  constructor(readonly report: TrustReport) {
    super(`Refusing to pay: ${report.verdict} (${report.score}/100). ${report.factors.filter((f) => f.points < 0).map((f) => f.detail).join('. ') || 'Not enough history'}`)
    this.name = 'TrustError'
  }
}

/** Throw unless the report allows payment. Call it before `pay()`. */
export function assertTrusted(report: TrustReport, options: { allowReview?: boolean } = {}): void {
  if (report.verdict === 'allow' || (options.allowReview && report.verdict === 'review')) return
  throw new TrustError(report)
}
