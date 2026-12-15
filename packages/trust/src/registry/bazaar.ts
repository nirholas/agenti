/**
 * Optional import from an x402 Bazaar: the `/discovery/resources` endpoint some
 * facilitators run. See specs/extensions/bazaar.md in x402-foundation/x402.
 */

import { createHash } from 'node:crypto'
import { parsePaymentOption, type PaymentOption } from '../agent-document.js'
import { normalizeNetwork } from '../assets.js'
import { safeFetchJson, type SafeFetchOptions } from '../safe-fetch.js'
import { toAccountId } from '../wallet.js'
import { parseListing, type ListingResource, type RegistryEntry } from './listing.js'

/** Both answered without a key on 2026-12-15. */
export const BAZAAR_URLS = {
  coinbase: 'https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources',
  payai: 'https://facilitator.payai.network/discovery/resources',
} as const

interface BazaarItem {
  type?: string
  resource?: string
  description?: string | null
  serviceName?: string | null
  tags?: string[] | null
  metadata?: { description?: string }
  accepts?: Array<Record<string, unknown>>
  extensions?: { bazaar?: { info?: { input?: { method?: string } } } }
}

const clean = (value: string, max: number): string =>
  // eslint-disable-next-line no-control-regex
  value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]+/g, ' ').slice(0, max).trim()

/** Turns one bazaar item into a registry entry, or null when it cannot be used. */
export function fromBazaarItem(item: BazaarItem, now = Math.floor(Date.now() / 1000)): RegistryEntry | null {
  try {
    if (item.type !== undefined && item.type !== 'http') return null
    const url = new URL(String(item.resource))
    const accepts: PaymentOption[] = []
    for (const raw of item.accepts ?? []) {
      try {
        accepts.push(parsePaymentOption({
          scheme: raw['scheme'],
          network: normalizeNetwork(String(raw['network'])),
          asset: raw['asset'],
          // x402 v1 calls it maxAmountRequired.
          amount: raw['amount'] ?? raw['maxAmountRequired'],
          payTo: raw['payTo'],
        }, 'accepts'))
      } catch {
        // A network this package cannot read. Keep the options it can.
      }
    }
    const [first] = accepts
    if (!first) return null
    const description = clean(item.description || item.metadata?.description || `${url.host}${url.pathname}`, 1000)
    const listing = parseListing({
      version: 1,
      name: clean(item.serviceName || url.host, 80),
      description,
      url: url.origin,
      owner: toAccountId(first.payTo, first.network),
      capabilities: [...new Set((item.tags ?? []).map((t) => String(t).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)).filter(Boolean))].slice(0, 24),
      resources: [{
        method: (item.extensions?.bazaar?.info?.input?.method ?? 'GET') as ListingResource['method'],
        url: url.href,
        accepts: accepts.slice(0, 20),
      }],
      issuedAt: now,
      expiresAt: now + 7 * 86_400,
    })
    return { id: createHash('sha256').update(`bazaar ${url.href}`).digest('hex').slice(0, 32), source: 'bazaar', listing }
  } catch {
    return null
  }
}

/**
 * Read listings from a bazaar. They are unsigned: the facilitator vouches for
 * them, the seller does not. Prices can be stale, so the 402 is still the price.
 */
export async function importBazaar(
  endpoint: string,
  options: SafeFetchOptions & { limit?: number; pageSize?: number; fetchJson?: typeof safeFetchJson } = {},
): Promise<{ entries: RegistryEntry[]; skipped: number }> {
  const { limit = 200, pageSize = 100, fetchJson = safeFetchJson, ...fetchOptions } = options
  const entries = new Map<string, RegistryEntry>()
  let skipped = 0
  for (let offset = 0; entries.size < limit; offset += pageSize) {
    const url = new URL(endpoint)
    url.searchParams.set('limit', String(pageSize))
    url.searchParams.set('offset', String(offset))
    const { json } = await fetchJson(url.href, { maxBytes: 4 * 1024 * 1024, timeoutMs: 20_000, ...fetchOptions })
    const body = json as { items?: BazaarItem[]; resources?: BazaarItem[] } | null
    const items = body?.items ?? body?.resources
    if (!Array.isArray(items)) throw new Error(`${endpoint} did not return a list of resources`)
    for (const item of items) {
      const entry = fromBazaarItem(item)
      if (!entry) skipped++
      else if (entries.size < limit) entries.set(entry.id, entry)
    }
    if (items.length < pageSize) break
  }
  return { entries: [...entries.values()], skipped }
}
