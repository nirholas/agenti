/**
 * Human approval for larger payments. The idea comes from
 * nirholas/x402-approval-page (Apache-2.0). Here a person approves with a
 * token instead of paying, and each approval covers one exact spend, once.
 */
import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import type { ApprovalConsumer } from './budget.js'
import { normalizeAddress } from './canonical.js'
import { formatMicros, toMicros, type Usd } from './money.js'
import { FileStore, MemoryStore, type StateStore } from './store.js'

const approvalSchema = z.object({
  id: z.string(),
  status: z.enum(['pending', 'approved', 'denied', 'expired', 'used']),
  agent: z.string(),
  micros: z.string().regex(/^\d+$/),
  recipient: z.string(),
  network: z.string(),
  reason: z.string(),
  resource: z.string().optional(),
  createdAt: z.number(),
  expiresAt: z.number(),
  decidedAt: z.number().optional(),
  decidedBy: z.string().optional(),
  note: z.string().optional(),
  usedAt: z.number().optional(),
})
export type Approval = z.infer<typeof approvalSchema>

const stateSchema = z.object({ version: z.literal(1), approvals: z.array(approvalSchema) })
export type ApprovalState = z.infer<typeof stateSchema>

export interface ApprovalRequest {
  agent: string
  amountUsd: Usd
  recipient: string
  network: string
  /** Why the agent wants to spend this. The person deciding sees it. */
  reason: string
  resource?: string
}

export class ApprovalError extends Error {
  constructor(readonly code: 'not_found' | 'not_pending' | 'not_approved' | 'mismatch' | 'invalid', message: string) {
    super(message)
    this.name = 'ApprovalError'
  }
}

export interface ApprovalQueueOptions {
  /** File that keeps requests across restarts. Omit for memory only. */
  file?: string
  store?: StateStore<ApprovalState>
  /** How long a request stays open, and how long an approval stays usable. Default 1 hour. */
  ttlMs?: number
  /** Tell someone a request is waiting. Errors here do not block the request. */
  onRequest?: (approval: Approval) => void | Promise<void>
  now?: () => number
}

export class ApprovalQueue implements ApprovalConsumer {
  private readonly store: StateStore<ApprovalState>
  private readonly ttlMs: number
  private readonly now: () => number

  constructor(private readonly options: ApprovalQueueOptions = {}) {
    this.ttlMs = options.ttlMs ?? 60 * 60 * 1000
    this.now = options.now ?? Date.now
    const initial = (): ApprovalState => ({ version: 1, approvals: [] })
    this.store =
      options.store ??
      (options.file ? new FileStore({ path: options.file, initial, parse: (raw) => stateSchema.parse(raw) }) : new MemoryStore(initial()))
  }

  request(input: ApprovalRequest): Approval {
    const reason = input.reason.trim()
    if (!reason) throw new ApprovalError('invalid', 'Say why the payment is needed: a person has to decide')
    if (!input.recipient.trim()) throw new ApprovalError('invalid', 'An approval needs a recipient')
    const at = this.now()
    const approval: Approval = {
      id: `apr_${randomBytes(16).toString('hex')}`,
      status: 'pending',
      agent: input.agent,
      micros: toMicros(input.amountUsd).toString(),
      recipient: normalizeAddress(input.recipient),
      network: input.network,
      reason: reason.slice(0, 2000),
      ...(input.resource ? { resource: input.resource.slice(0, 2000) } : {}),
      createdAt: at,
      expiresAt: at + this.ttlMs,
    }
    this.store.transact((state) => void state.approvals.push(approval))
    void Promise.resolve().then(() => this.options.onRequest?.(structuredClone(approval))).catch(() => undefined)
    return structuredClone(approval)
  }

  approve(id: string, decidedBy: string, note?: string): Approval {
    return this.decide(id, 'approved', decidedBy, note)
  }

  deny(id: string, decidedBy: string, note?: string): Approval {
    return this.decide(id, 'denied', decidedBy, note)
  }

  get(id: string): Approval | undefined {
    return this.list().find((a) => a.id === id)
  }

  /** Newest first. Requests past their deadline read as expired. */
  list(status?: Approval['status']): Approval[] {
    return this.store
      .read()
      .approvals.map((a) => this.settle(a))
      .filter((a) => status === undefined || a.status === status)
      .reverse()
  }

  /** Use an approval for the exact spend it was granted for. Throws when it does not match or was used before. */
  consume(id: string, spend: { agent: string; amountMicros: bigint; recipient: string; network: string }): void {
    this.store.transact((state) => {
      const approval = this.find(state, id)
      if (approval.status !== 'approved') throw new ApprovalError('not_approved', `Approval ${id} is ${approval.status}`)
      const differs =
        approval.agent !== spend.agent ||
        approval.micros !== spend.amountMicros.toString() ||
        approval.recipient !== normalizeAddress(spend.recipient) ||
        approval.network !== spend.network
      if (differs) {
        throw new ApprovalError(
          'mismatch',
          `Approval ${id} covers $${formatMicros(BigInt(approval.micros))} from ${approval.agent} to ${approval.recipient} on ${approval.network}, not this payment`,
        )
      }
      approval.status = 'used'
      approval.usedAt = this.now()
    })
  }

  private decide(id: string, status: 'approved' | 'denied', decidedBy: string, note?: string): Approval {
    return this.store.transact((state) => {
      const approval = this.find(state, id)
      if (approval.status !== 'pending') throw new ApprovalError('not_pending', `Approval ${id} is already ${approval.status}`)
      const at = this.now()
      approval.status = status
      approval.decidedAt = at
      approval.decidedBy = decidedBy
      if (status === 'approved') approval.expiresAt = at + this.ttlMs
      if (note?.trim()) approval.note = note.trim().slice(0, 2000)
      return structuredClone(approval)
    })
  }

  private find(state: ApprovalState, id: string): Approval {
    const approval = state.approvals.find((a) => a.id === id)
    if (!approval) throw new ApprovalError('not_found', `No approval ${id}`)
    return this.settle(approval)
  }

  private settle(approval: Approval): Approval {
    if ((approval.status === 'pending' || approval.status === 'approved') && approval.expiresAt <= this.now()) approval.status = 'expired'
    return approval
  }
}
