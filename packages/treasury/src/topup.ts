import { z } from 'zod'
import { FileStore, MemoryStore, type StateStore } from './store.js'

const stateSchema = z.object({
  version: z.literal(1),
  transfers: z.array(z.object({ at: z.number(), amount: z.string().regex(/^\d+$/), status: z.enum(['started', 'sent', 'unknown']), txHash: z.string().optional() })),
})
export type TopUpState = z.infer<typeof stateSchema>

export interface TopUpOptions {
  /** Refill when the balance is below this. All amounts are atomic units of one token. */
  threshold: bigint
  /** Balance to refill up to. */
  target: bigint
  /** Most to move in any rolling 24 hours. */
  maxPerDay: bigint
  /** Least time between two transfers. Default 10 minutes. */
  cooldownMs?: number
  getBalance: () => Promise<bigint>
  /** Move funds from your treasury to the agent. Return the transaction hash. */
  transfer: (amount: bigint) => Promise<string>
  file?: string
  store?: StateStore<TopUpState>
  now?: () => number
}

export type TopUpResult =
  | { status: 'sent'; amount: bigint; txHash: string }
  | { status: 'skipped'; reason: 'above_threshold' | 'cooldown' | 'daily_limit' | 'in_progress' }

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Refills an agent wallet when it runs low. A transfer that fails keeps
 * counting against the daily limit, because an error does not prove that the
 * money did not move.
 */
export class AutoTopUp {
  private readonly store: StateStore<TopUpState>
  private running = false
  private readonly now: () => number

  constructor(private readonly options: TopUpOptions) {
    if (options.target <= options.threshold) throw new Error('target must be above threshold')
    if (options.maxPerDay <= 0n) throw new Error('maxPerDay must be above zero')
    this.now = options.now ?? Date.now
    const initial = (): TopUpState => ({ version: 1, transfers: [] })
    this.store =
      options.store ??
      (options.file ? new FileStore({ path: options.file, initial, parse: (raw) => stateSchema.parse(raw) }) : new MemoryStore(initial()))
  }

  async check(): Promise<TopUpResult> {
    if (this.running) return { status: 'skipped', reason: 'in_progress' }
    this.running = true
    try {
      const balance = await this.options.getBalance()
      if (balance >= this.options.threshold) return { status: 'skipped', reason: 'above_threshold' }

      const at = this.now()
      const claim = this.store.transact((state): TopUpResult | { amount: bigint } => {
        const last = state.transfers.at(-1)
        if (last && at - last.at < (this.options.cooldownMs ?? 600_000)) return { status: 'skipped', reason: 'cooldown' }
        const used = state.transfers.filter((t) => t.at > at - DAY_MS).reduce((total, t) => total + BigInt(t.amount), 0n)
        const left = this.options.maxPerDay - used
        const wanted = this.options.target - balance
        const amount = wanted < left ? wanted : left
        if (amount <= 0n) return { status: 'skipped', reason: 'daily_limit' }
        state.transfers.push({ at, amount: amount.toString(), status: 'started' })
        return { amount }
      })
      if ('status' in claim) return claim

      const finish = (status: 'sent' | 'unknown', txHash?: string): void =>
        this.store.transact((state) => {
          const entry = state.transfers.find((t) => t.at === at && t.status === 'started')
          if (entry) Object.assign(entry, { status, ...(txHash ? { txHash } : {}) })
        })
      try {
        const txHash = await this.options.transfer(claim.amount)
        if (!txHash) throw new Error('transfer returned no transaction hash')
        finish('sent', txHash)
        return { status: 'sent', amount: claim.amount, txHash }
      } catch (err) {
        finish('unknown')
        throw err
      }
    } finally {
      this.running = false
    }
  }

  /** Check on a timer. Returns a function that stops it. */
  start(intervalMs: number, onError: (err: unknown) => void): () => void {
    const timer = setInterval(() => void this.check().catch(onError), intervalMs)
    timer.unref()
    return () => clearInterval(timer)
  }

  history(): TopUpState['transfers'] {
    return this.store.read().transfers
  }
}
