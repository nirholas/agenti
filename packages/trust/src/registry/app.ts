import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { cors } from 'hono/cors'
import { parseUsd } from '../assets.js'
import { safeFetchJson, type SafeFetchOptions } from '../safe-fetch.js'
import { listingId, ListingError, searchListings, verifyListing, verifyRemoval, type RegistryEntry, type SearchHit, type SearchOptions, type SignedListing } from './listing.js'
import { ListingStore } from './store.js'

export interface RegistryAppOptions {
  store: ListingStore
  /** Extra unsigned entries to search, e.g. the latest `importBazaar` result. Called on every search. */
  bazaar?: () => readonly RegistryEntry[]
}

function queryOptions(query: Record<string, string | undefined>): SearchOptions {
  const options: SearchOptions = {}
  if (query['q']) options.q = query['q'].slice(0, 200)
  if (query['capability']) options.capability = query['capability']
  if (query['network']) options.network = query['network']
  if (query['signedOnly'] === 'true') options.signedOnly = true
  if (query['limit']) options.limit = Number(query['limit'])
  if (query['maxPrice']) {
    try {
      options.maxUsdMicros = parseUsd(query['maxPrice'])
    } catch (err) {
      throw new ListingError((err as Error).message)
    }
  }
  return options
}

/**
 * The public agent registry.
 *
 * Publishing needs a wallet signature and nothing else, so put a rate limit in
 * front of it before exposing it to the internet.
 */
export function createRegistryApp({ store, bazaar }: RegistryAppOptions): Hono {
  const app = new Hono()
  app.use('*', cors({ origin: '*', allowMethods: ['GET', 'POST', 'DELETE'] }))
  app.use('*', bodyLimit({ maxSize: 64 * 1024, onError: (c) => c.json({ error: 'Body is larger than 64 KB' }, 413) }))
  app.onError((err, c) => {
    if (err instanceof ListingError) return c.json({ error: err.message }, err.status)
    console.error('[agenti registry]', err)
    return c.json({ error: 'Internal error' }, 500)
  })
  const body = async (req: { json(): Promise<unknown> }): Promise<Record<string, unknown>> => {
    const value = await req.json().catch(() => null)
    if (value === null || typeof value !== 'object') throw new ListingError('Send a JSON object')
    return value as Record<string, unknown>
  }

  app.get('/health', (c) => c.json({ ok: true, listings: store.all().length }))

  app.get('/search', (c) => {
    const entries: RegistryEntry[] = [
      ...store.all().map(([id, signed]): RegistryEntry => ({ id, source: 'signed', ...signed })),
      ...(bazaar?.() ?? []),
    ]
    const results = searchListings(entries, queryOptions(c.req.query()))
    return c.json({ results })
  })

  app.get('/listings/:id', (c) => {
    const signed = store.get(c.req.param('id'))
    if (!signed) throw new ListingError('No such listing', 404)
    return c.json({ id: c.req.param('id'), ...signed })
  })

  app.post('/listings', async (c) => {
    const signed = await verifyListing(await body(c.req))
    const id = await store.put(signed)
    return c.json({ id }, 201)
  })

  app.delete('/listings/:id', async (c) => {
    const id = c.req.param('id')
    const { removal, signature } = (await body(c.req)) as { removal?: { id?: unknown; issuedAt?: unknown }; signature?: unknown }
    if (removal?.id !== id || !Number.isInteger(removal.issuedAt)) throw new ListingError('The removal does not match this listing')
    if ((removal.issuedAt as number) > Date.now() / 1000 + 300) throw new ListingError('The removal is dated in the future')
    const existing = store.get(id)
    if (!existing) throw new ListingError('No such listing', 404)
    const request = { id, issuedAt: removal.issuedAt as number }
    if (!(await verifyRemoval(request, String(signature), existing.listing.owner))) throw new ListingError('The removal is not signed by the owner', 401)
    await store.remove(request)
    return c.json({ id, removed: true })
  })

  return app
}

/** Reads a registry and checks every signature itself, so the registry cannot forge or edit a listing. */
export class RegistryClient {
  constructor(private readonly url: string, private readonly fetchOptions: SafeFetchOptions = {}) {}

  async search(options: Omit<SearchOptions, 'maxUsdMicros'> & { maxPrice?: string } = {}): Promise<SearchHit[]> {
    const url = new URL('search', this.url.endsWith('/') ? this.url : `${this.url}/`)
    for (const [key, value] of Object.entries(options)) if (value !== undefined) url.searchParams.set(key, String(value))
    const { json } = await safeFetchJson(url.href, { maxBytes: 4 * 1024 * 1024, ...this.fetchOptions })
    const results = (json as { results?: SearchHit[] } | null)?.results
    if (!Array.isArray(results)) throw new Error(`${this.url} is not an agent registry`)
    const kept: SearchHit[] = []
    for (const hit of results) {
      if (hit.source !== 'signed') {
        kept.push({ ...hit, source: 'bazaar' })
        continue
      }
      const signed = await verifyListing({ listing: hit.listing, signature: hit.signature }).catch(() => null)
      if (signed && listingId(signed.listing) === hit.id) kept.push(hit)
    }
    return kept
  }

  async publish(signed: SignedListing): Promise<{ id: string }> {
    const response = await fetch(new URL('listings', this.url.endsWith('/') ? this.url : `${this.url}/`), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(signed),
      signal: AbortSignal.timeout(15_000),
    })
    const reply = (await response.json().catch(() => ({}))) as { id?: string; error?: string }
    if (!response.ok || !reply.id) throw new Error(`Registry refused the listing: ${reply.error ?? response.status}`)
    return { id: reply.id }
  }
}
