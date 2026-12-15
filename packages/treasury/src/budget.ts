/**
 * Spending limits for agents. Ported from the PolicyEngine in
 * nirholas/x402-agent-wallet (Apache-2.0), with three changes: amounts are
 * exact micro-dollars, a spend is reserved before it is signed so concurrent
 * payments cannot pass the same limit twice, and a damaged ledger stops
 * spending instead of starting again from zero.
 */
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { normalizeAddress } from './canonical.js'
import { formatMicros, toMicros, type Usd } from './money.js'
import { FileStore, MemoryStore, type StateStore } from './store.js'

export type Rail = 'evm' | 'solana'

export interface BudgetPolicy {
  /** Most one payment may cost. */
  perPaymentMaxUsd?: Usd
  /** Most this agent and its children may spend in one session. */
  sessionLimitUsd?: Usd
  /** Most this agent and its children may spend in any rolling 24 hours. */
  dailyLimitUsd?: Usd
  /** Payments at or above this need a single-use human approval. */
  approvalThresholdUsd?: Usd
  /** When set, only these payment addresses may be paid. An empty list blocks everyone. */
  allowedRecipients?: string[]
  blockedRecipients?: string[]
  /** When set, only these hosts may be paid, for example "api.example.com". */
  allowedMerchants?: string[]
  blockedMerchants?: string[]
  /** When set, only these networks may be used, as CAIP-2 ids such as "eip155:8453". */
  allowedNetworks?: string[]
  allowedRails?: Rail[]
  /** Rolling 24-hour caps per payment address. */
  perRecipientDailyUsd?: Record<string, Usd>
  /** Rolling 24-hour caps per host. */
  perMerchantDailyUsd?: Record<string, Usd>
  /** Rolling 24-hour caps per rail. */
  perRailDailyUsd?: Partial<Record<Rail, Usd>>
}

export interface SpendIntent {
  agent: string
  amountUsd: Usd
  /** The address that receives the money. */
  recipient: string
  /** CAIP-2 network id. */
  network: string
  /** Host or URL of the service being paid, when there is one. */
  merchant?: string
  resource?: string
  category?: string
  /** Id of an approval granted for exactly this spend. */
  approvalId?: string
}

export interface BudgetDecision {
  allowed: boolean
  reason?: string
  /** The agent whose policy said no. It can be a parent of the agent that asked. */
  deniedBy?: string
  requiresApproval: boolean
}

export interface Reservation {
  id: string
  agent: string
  amountMicros: bigint
}

/** Consumes a human approval. Must succeed at most once per approval. */
export interface ApprovalConsumer {
  consume(id: string, spend: { agent: string; amountMicros: bigint; recipient: string; network: string }): void
}

export interface AgentConfig {
  policy?: BudgetPolicy
  /** Name of a role from `roles`. The role policy applies in addition to the agent's own. */
  role?: string
}

const entrySchema = z.object({
  id: z.string(),
  /** The agent that spent, then each parent up to the root. */
  path: z.array(z.string()).min(1),
  session: z.string(),
  status: z.enum(['reserved', 'committed']),
  micros: z.string().regex(/^\d+$/),
  recipient: z.string(),
  network: z.string(),
  merchant: z.string().optional(),
  resource: z.string().optional(),
  category: z.string().optional(),
  approvalId: z.string().optional(),
  txHash: z.string().optional(),
  at: z.number(),
})
export type BudgetEntry = z.infer<typeof entrySchema>

const stateSchema = z.object({ version: z.literal(1), entries: z.array(entrySchema) })
export type BudgetState = z.infer<typeof stateSchema>

export class BudgetExceededError extends Error {
  constructor(readonly decision: BudgetDecision, readonly intent: SpendIntent) {
    super(`Payment blocked: ${decision.reason ?? 'not allowed'}`)
    this.name = 'BudgetExceededError'
  }
}

export interface BudgetEngineOptions {
  /** The top-level agent. Every child it creates spends from this budget. */
  rootAgent: string
  policy: BudgetPolicy
  roles?: Record<string, BudgetPolicy>
  /** File that keeps the ledger across restarts and processes. Omit for memory only. */
  ledgerFile?: string
  store?: StateStore<BudgetState>
  /** Session to count against. Reuse an id to continue a session. Default: a new one. */
  sessionId?: string
  approvals?: ApprovalConsumer
  now?: () => number
}

interface AgentNode {
  parent: string | null
  policies: BudgetPolicy[]
}

const DAY_MS = 24 * 60 * 60 * 1000

export class BudgetEngine {
  readonly sessionId: string
  readonly rootAgent: string
  private readonly agents = new Map<string, AgentNode>()
  private readonly roles: Record<string, BudgetPolicy>
  private readonly store: StateStore<BudgetState>
  private readonly approvals: ApprovalConsumer | undefined
  private readonly now: () => number

  constructor(options: BudgetEngineOptions) {
    this.rootAgent = options.rootAgent
    this.sessionId = options.sessionId ?? randomUUID()
    this.roles = options.roles ?? {}
    for (const [name, policy] of Object.entries(this.roles)) validatePolicy(policy, `role ${name}`)
    validatePolicy(options.policy, options.rootAgent)
    this.approvals = options.approvals
    this.now = options.now ?? Date.now
    this.store =
      options.store ??
      (options.ledgerFile
        ? new FileStore<BudgetState>({ path: options.ledgerFile, initial: emptyState, parse: (raw) => stateSchema.parse(raw) })
        : new MemoryStore<BudgetState>(emptyState()))
    this.agents.set(options.rootAgent, { parent: null, policies: [structuredClone(options.policy)] })
  }

  /**
   * Give a child agent a budget. Its spending always counts against every
   * parent too, so a child can never spend more than its parent has left.
   */
  delegate(parent: string, child: string, config: AgentConfig): void {
    if (!this.agents.has(parent)) throw new Error(`Unknown agent "${parent}"`)
    if (this.agents.has(child)) throw new Error(`Agent "${child}" already has a budget`)
    const policies: BudgetPolicy[] = []
    if (config.role !== undefined) {
      const role = Object.hasOwn(this.roles, config.role) ? this.roles[config.role] : undefined
      if (!role) throw new Error(`Unknown role "${config.role}"`)
      policies.push(structuredClone(role))
    }
    if (config.policy) {
      validatePolicy(config.policy, child)
      policies.push(structuredClone(config.policy))
    }
    if (policies.length === 0) throw new Error(`Give agent "${child}" a role or a policy`)
    this.agents.set(child, { parent, policies })
  }

  /** Stop an agent, and any children it has, from spending. Past spending stays on the ledger. */
  revoke(agent: string): void {
    if (agent === this.rootAgent) throw new Error('The root agent cannot be revoked')
    if (!this.agents.has(agent)) throw new Error(`Unknown agent "${agent}"`)
    for (const id of [...this.agents.keys()]) {
      if (this.pathOf(id)?.includes(agent)) this.agents.delete(id)
    }
  }

  /** Check a spend without recording it. Use `reserve` before you sign anything. */
  check(intent: SpendIntent): BudgetDecision {
    return this.evaluate(intent, this.store.read())
  }

  /**
   * Check a spend and hold the money in one step. Call before signing, then
   * `commit` once the payment is signed or `release` if nothing was signed.
   * A reservation that is never closed keeps counting, so a crash cannot free up budget.
   */
  reserve(intent: SpendIntent): Reservation {
    return this.store.transact((state) => {
      const decision = this.evaluate(intent, state)
      if (!decision.allowed) throw new BudgetExceededError(decision, intent)
      const micros = toMicros(intent.amountUsd)
      if (decision.requiresApproval) {
        // Last step: an approval is used up only when every other rule already passed.
        this.approvals!.consume(intent.approvalId!, {
          agent: intent.agent,
          amountMicros: micros,
          recipient: normalizeAddress(intent.recipient),
          network: intent.network,
        })
      }
      const entry: BudgetEntry = {
        id: randomUUID(),
        path: this.pathOf(intent.agent)!,
        session: this.sessionId,
        status: 'reserved',
        micros: micros.toString(),
        recipient: normalizeAddress(intent.recipient),
        network: intent.network,
        ...(intent.merchant !== undefined ? { merchant: merchantHost(intent.merchant) } : {}),
        ...(intent.resource !== undefined ? { resource: intent.resource } : {}),
        ...(intent.category !== undefined ? { category: intent.category } : {}),
        ...(decision.requiresApproval ? { approvalId: intent.approvalId } : {}),
        at: this.now(),
      }
      state.entries.push(entry)
      return { id: entry.id, agent: intent.agent, amountMicros: micros }
    })
  }

  /** Mark a reservation as spent. */
  commit(reservationId: string, details: { txHash?: string } = {}): void {
    this.store.transact((state) => {
      const entry = state.entries.find((e) => e.id === reservationId)
      if (!entry) throw new Error(`Unknown reservation ${reservationId}`)
      entry.status = 'committed'
      if (details.txHash) entry.txHash = details.txHash
    })
  }

  /** Give a reservation back. Only call this when nothing was signed or sent. */
  release(reservationId: string): void {
    this.store.transact((state) => {
      const index = state.entries.findIndex((e) => e.id === reservationId)
      if (index === -1) throw new Error(`Unknown reservation ${reservationId}`)
      if (state.entries[index]!.status === 'committed') throw new Error(`Reservation ${reservationId} is already spent`)
      state.entries.splice(index, 1)
    })
  }

  /** Reserved and spent money for an agent and its children. */
  spent(agent: string): { sessionMicros: bigint; last24hMicros: bigint; totalMicros: bigint } {
    const mine = this.store.read().entries.filter((e) => e.path.includes(agent))
    return {
      sessionMicros: sum(mine.filter((e) => e.session === this.sessionId)),
      last24hMicros: sum(mine.filter((e) => e.at > this.now() - DAY_MS)),
      totalMicros: sum(mine),
    }
  }

  /** Ledger entries, newest first. */
  entries(filter: { agent?: string; status?: BudgetEntry['status'] } = {}): BudgetEntry[] {
    return this.store
      .read()
      .entries.filter((e) => (filter.agent ? e.path.includes(filter.agent) : true))
      .filter((e) => (filter.status ? e.status === filter.status : true))
      .reverse()
  }

  /** The agent tree and its limits, for review or audit evidence. */
  describe(): Array<{ agent: string; parent: string | null; policies: BudgetPolicy[] }> {
    return [...this.agents].map(([agent, node]) => ({ agent, parent: node.parent, policies: structuredClone(node.policies) }))
  }

  private pathOf(agent: string): string[] | undefined {
    const path: string[] = []
    let current: string | null = agent
    while (current !== null) {
      const node: AgentNode | undefined = this.agents.get(current)
      if (!node) return undefined
      path.push(current)
      current = node.parent
    }
    return path
  }

  private evaluate(intent: SpendIntent, state: BudgetState): BudgetDecision {
    const deny = (reason: string, deniedBy?: string, requiresApproval = false): BudgetDecision => ({
      allowed: false,
      reason,
      requiresApproval,
      ...(deniedBy !== undefined ? { deniedBy } : {}),
    })

    let amount: bigint
    try {
      amount = toMicros(intent.amountUsd)
    } catch (err) {
      return deny((err as Error).message)
    }
    const path = this.pathOf(intent.agent)
    if (!path) return deny(`agent "${intent.agent}" has no budget`)

    const recipient = normalizeAddress(intent.recipient)
    if (!recipient) return deny('the payment has no recipient')
    const merchant = intent.merchant === undefined ? undefined : merchantHost(intent.merchant)
    const rail = railOf(intent.network)
    const since = this.now() - DAY_MS
    let requiresApproval = false

    for (const agent of path) {
      const entries = state.entries.filter((e) => e.path.includes(agent))
      const recent = entries.filter((e) => e.at > since)
      const over = (limit: Usd | undefined, spends: BudgetEntry[], label: string): string | undefined => {
        if (limit === undefined) return undefined
        const cap = toMicros(limit)
        const used = sum(spends)
        return used + amount > cap
          ? `$${formatMicros(amount)} would bring ${agent}'s ${label} to $${formatMicros(used + amount)}, over the $${formatMicros(cap)} limit`
          : undefined
      }

      for (const p of this.agents.get(agent)!.policies) {
        if (p.blockedRecipients?.some((r) => normalizeAddress(r) === recipient)) return deny(`recipient ${recipient} is blocked`, agent)
        if (p.allowedRecipients && !p.allowedRecipients.some((r) => normalizeAddress(r) === recipient)) {
          return deny(`recipient ${recipient} is not on the allowlist`, agent)
        }
        if (merchant !== undefined && p.blockedMerchants?.some((m) => merchantHost(m) === merchant)) return deny(`merchant ${merchant} is blocked`, agent)
        if (p.allowedMerchants && (merchant === undefined || !p.allowedMerchants.some((m) => merchantHost(m) === merchant))) {
          return deny(`merchant ${merchant ?? '(none)'} is not on the allowlist`, agent)
        }
        if (p.allowedNetworks && !p.allowedNetworks.includes(intent.network)) return deny(`network ${intent.network} is not allowed`, agent)
        if (p.allowedRails && !p.allowedRails.includes(rail)) return deny(`rail ${rail} is not allowed`, agent)
        if (p.perPaymentMaxUsd !== undefined && amount > toMicros(p.perPaymentMaxUsd)) {
          return deny(`$${formatMicros(amount)} is over the $${formatMicros(toMicros(p.perPaymentMaxUsd))} limit for one payment`, agent)
        }

        const recipientCap = lookup(p.perRecipientDailyUsd, recipient, normalizeAddress)
        const merchantCap = merchant === undefined ? undefined : lookup(p.perMerchantDailyUsd, merchant, merchantHost)
        const reason =
          over(p.sessionLimitUsd, entries.filter((e) => e.session === this.sessionId), 'session spend') ??
          over(p.dailyLimitUsd, recent, '24-hour spend') ??
          over(recipientCap, recent.filter((e) => e.recipient === recipient), `24-hour spend with ${recipient}`) ??
          over(merchantCap, recent.filter((e) => e.merchant === merchant), `24-hour spend with ${merchant}`) ??
          over(p.perRailDailyUsd?.[rail], recent.filter((e) => railOf(e.network) === rail), `24-hour ${rail} spend`)
        if (reason) return deny(reason, agent)

        if (p.approvalThresholdUsd !== undefined && amount >= toMicros(p.approvalThresholdUsd)) {
          requiresApproval = true
          if (!this.approvals) return deny(`$${formatMicros(amount)} needs approval, but no approval queue is configured`, agent, true)
          if (!intent.approvalId) return deny(`$${formatMicros(amount)} needs human approval`, agent, true)
        }
      }
    }
    return { allowed: true, requiresApproval }
  }
}

function emptyState(): BudgetState {
  return { version: 1, entries: [] }
}

function sum(entries: BudgetEntry[]): bigint {
  return entries.reduce((total, e) => total + BigInt(e.micros), 0n)
}

function lookup(caps: Record<string, Usd> | undefined, key: string, normalize: (k: string) => string): Usd | undefined {
  return Object.entries(caps ?? {}).find(([k]) => normalize(k) === key)?.[1]
}

export function railOf(network: string): Rail {
  return network.toLowerCase().startsWith('solana') ? 'solana' : 'evm'
}

/** Host of a URL, or the value itself in lower case. */
export function merchantHost(merchant: string): string {
  return (merchant.includes('://') ? new URL(merchant).host : merchant).trim().toLowerCase()
}

const POLICY_KEYS = new Set([
  'perPaymentMaxUsd', 'sessionLimitUsd', 'dailyLimitUsd', 'approvalThresholdUsd', 'allowedRecipients', 'blockedRecipients',
  'allowedMerchants', 'blockedMerchants', 'allowedNetworks', 'allowedRails', 'perRecipientDailyUsd', 'perMerchantDailyUsd', 'perRailDailyUsd',
])

/** Reject a policy that cannot be enforced as written, including misspelled keys. */
export function validatePolicy(policy: BudgetPolicy, owner = 'policy'): void {
  for (const key of Object.keys(policy)) {
    if (!POLICY_KEYS.has(key)) throw new Error(`${owner}: unknown limit "${key}"`)
  }
  for (const value of [policy.perPaymentMaxUsd, policy.sessionLimitUsd, policy.dailyLimitUsd, policy.approvalThresholdUsd]) {
    if (value !== undefined) toMicros(value)
  }
  for (const caps of [policy.perRecipientDailyUsd, policy.perMerchantDailyUsd, policy.perRailDailyUsd]) {
    for (const value of Object.values(caps ?? {})) toMicros(value as Usd)
  }
  for (const rail of Object.keys(policy.perRailDailyUsd ?? {})) {
    if (rail !== 'evm' && rail !== 'solana') throw new Error(`${owner}: unknown rail "${rail}"`)
  }
}
