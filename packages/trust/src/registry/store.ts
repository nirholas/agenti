import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { open, rename } from 'node:fs/promises'
import { dirname } from 'node:path'
import { listingId, ListingError, type ListingRemoval, type SignedListing } from './listing.js'

interface Snapshot {
  version: 1
  listings: Record<string, SignedListing>
  /** id to the time it was removed, so an old signed listing cannot be posted again. */
  removed: Record<string, number>
}

export interface StoreLimits {
  /** Default 20. */
  perOwner?: number
  /** Default 50,000. */
  total?: number
}

/**
 * Listings in one JSON file, held in memory and written whole.
 *
 * One process may own the file. Writes run one at a time through a temporary
 * file and a rename, so a crash leaves the old file or the new one. A file that
 * cannot be read stops the registry instead of starting it empty.
 */
export class ListingStore {
  private state: Snapshot = { version: 1, listings: {}, removed: {} }
  private queue: Promise<unknown> = Promise.resolve()

  /** Omit `file` to keep listings in memory only. */
  constructor(private readonly file?: string, private readonly limits: StoreLimits = {}) {
    if (!file || !existsSync(file)) return
    let parsed: Snapshot
    try {
      parsed = JSON.parse(readFileSync(file, 'utf8')) as Snapshot
    } catch (err) {
      throw new Error(`Registry file ${file} is not valid JSON: ${(err as Error).message}`)
    }
    if (parsed?.version !== 1 || !parsed.listings || !parsed.removed) throw new Error(`Registry file ${file} has an unknown format`)
    this.state = parsed
  }

  get(id: string): SignedListing | undefined {
    return Object.hasOwn(this.state.listings, id) ? this.state.listings[id] : undefined
  }

  all(): Array<[string, SignedListing]> {
    return Object.entries(this.state.listings)
  }

  /** Store a listing that {@link verifyListing} has accepted. */
  put(signed: SignedListing, now = Math.floor(Date.now() / 1000)): Promise<string> {
    return this.mutate((state) => {
      const { listing } = signed
      const id = listingId(listing)
      const newest = Math.max(state.listings[id]?.listing.issuedAt ?? 0, state.removed[id] ?? 0)
      if (listing.issuedAt <= newest) throw new ListingError('A newer version of this listing was already published', 409)
      for (const [key, existing] of Object.entries(state.listings)) if (existing.listing.expiresAt <= now) delete state.listings[key]
      if (!state.listings[id]) {
        const values = Object.values(state.listings)
        const ownerKey = listing.owner.split(':').pop()?.toLowerCase()
        if (values.filter((v) => v.listing.owner.split(':').pop()?.toLowerCase() === ownerKey).length >= (this.limits.perOwner ?? 20)) throw new ListingError('This wallet has reached its listing limit', 429)
        if (values.length >= (this.limits.total ?? 50_000)) throw new ListingError('The registry is full', 429)
      }
      state.listings[id] = signed
      delete state.removed[id]
      return id
    })
  }

  /** Remove a listing after {@link verifyRemoval} has accepted the owner's signature. */
  remove(removal: ListingRemoval): Promise<void> {
    return this.mutate((state) => {
      const existing = state.listings[removal.id]
      if (!existing) throw new ListingError('No such listing', 404)
      if (removal.issuedAt < existing.listing.issuedAt) throw new ListingError('The listing was updated after this removal was signed', 409)
      delete state.listings[removal.id]
      state.removed[removal.id] = removal.issuedAt
    })
  }

  private mutate<T>(change: (state: Snapshot) => T): Promise<T> {
    const run = this.queue.then(async () => {
      const next = structuredClone(this.state)
      const result = change(next)
      await this.write(next)
      this.state = next
      return result
    })
    this.queue = run.catch(() => undefined)
    return run
  }

  private async write(state: Snapshot): Promise<void> {
    if (!this.file) return
    mkdirSync(dirname(this.file), { recursive: true })
    const temporary = `${this.file}.tmp`
    const handle = await open(temporary, 'w', 0o600)
    try {
      await handle.writeFile(JSON.stringify(state))
      await handle.sync()
    } finally {
      await handle.close()
    }
    await rename(temporary, this.file)
  }
}
