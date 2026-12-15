/**
 * Remembers payments that were already spent, so one payment buys one request.
 *
 * `claim` must be atomic: of any number of concurrent calls with the same key,
 * exactly one returns true. Back it with a database unique constraint or Redis
 * `SET NX` when several processes share a payTo address.
 */
export interface ReplayStore {
  /** Returns true the first time a key is seen, false every time after. */
  claim(key: string, ttlSeconds: number): boolean | Promise<boolean>
  /** True when the key is already claimed. Must not claim it. */
  has(key: string): boolean | Promise<boolean>
}

/**
 * In-process store. It forgets everything on restart, which is why verifiers
 * also refuse payments older than their freshness window.
 */
export class MemoryReplayStore implements ReplayStore {
  private readonly entries = new Map<string, number>()
  private nextSweep = 0

  constructor(private readonly now: () => number = Date.now) {}

  has(key: string): boolean {
    const expiry = this.entries.get(key)
    return expiry !== undefined && expiry > this.now()
  }

  claim(key: string, ttlSeconds: number): boolean {
    this.sweep()
    if (this.has(key)) return false
    this.entries.set(key, this.now() + ttlSeconds * 1000)
    return true
  }

  private sweep(): void {
    const now = this.now()
    if (now < this.nextSweep) return
    this.nextSweep = now + 60_000
    for (const [key, expiry] of this.entries) if (expiry <= now) this.entries.delete(key)
  }
}
