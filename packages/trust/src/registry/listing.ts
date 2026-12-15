/**
 * Registry listings: what an agent offers, at what price, signed by its wallet.
 *
 * Search ranking is ported from nirholas/x402-skill-registry (src/listing.ts,
 * Apache-2.0). Two things differ: the publisher's wallet signs the listing
 * instead of the server, so a reader can check it without trusting the registry,
 * and prices are atomic units per asset instead of a dollar string.
 */

import { createHash } from 'node:crypto'
import { parsePaymentOption, type PaymentOption } from '../agent-document.js'
import { usdMicros } from '../assets.js'
import { canonicalJson, parseAccountId, signingText, verifyWalletSignature, type WalletSigner } from '../wallet.js'

export interface ListingResource {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  url: string
  description?: string
  accepts: PaymentOption[]
}

/** Exactly what the publisher signs. */
export interface AgentListing {
  version: 1
  name: string
  description: string
  /** The agent's site. Its `/.well-known/agent.json` should agree with this listing. */
  url: string
  /** CAIP-10 account that owns and signs the listing. */
  owner: string
  /** What it can do, e.g. `translate` or `price-feed`. */
  capabilities: string[]
  resources: ListingResource[]
  /** ERC-8004 identity, when it has one. */
  agent?: { agentId: string; agentRegistry: string }
  /** Unix seconds. An update must be newer than the listing it replaces. */
  issuedAt: number
  expiresAt: number
}

export interface SignedListing {
  listing: AgentListing
  signature: string
}

export interface ListingRemoval {
  id: string
  issuedAt: number
}

export class ListingError extends Error {
  constructor(message: string, readonly status: 400 | 401 | 404 | 409 | 429 = 400) {
    super(message)
    this.name = 'ListingError'
  }
}

const LISTING_PURPOSE = 'registry listing'
const REMOVAL_PURPOSE = 'registry removal'
const MAX_LIFETIME = 366 * 86_400
const SKEW = 300
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']

/** Same wallet and same name is the same listing, so an id cannot be taken by someone else. */
export function listingId(listing: Pick<AgentListing, 'owner' | 'name'>): string {
  const owner = parseAccountId(listing.owner)
  if (!owner) throw new ListingError('owner must be a CAIP-10 account id')
  return createHash('sha256').update(canonicalJson([owner.rail, owner.address, listing.name.toLowerCase()])).digest('hex').slice(0, 32)
}

const bad = (message: string): never => {
  throw new ListingError(message)
}

function object(value: unknown, field: string, keys: readonly string[]): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return bad(`${field} must be an object`)
  const unknown = Object.keys(value).find((key) => !keys.includes(key))
  if (unknown !== undefined) return bad(`${field} has an unknown field "${unknown.slice(0, 40)}"`)
  return value as Record<string, unknown>
}

// Names and tags are shown in lists and fed to models, so control characters are refused.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/

function text(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > max || value !== value.trim()) {
    return bad(`${field} must be trimmed text of 1 to ${max} characters`)
  }
  return CONTROL.test(value) ? bad(`${field} contains control characters`) : value
}

function httpsUrl(value: unknown, field: string): string {
  const url = text(value, field, 2000)
  if (!URL.canParse(url)) return bad(`${field} must be a URL`)
  const parsed = new URL(url)
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return bad(`${field} must be an https URL without credentials`)
  return url
}

/** Validates a listing without changing it: what is checked is what was signed. */
export function parseListing(input: unknown): AgentListing {
  const value = object(input, 'listing', ['version', 'name', 'description', 'url', 'owner', 'capabilities', 'resources', 'agent', 'issuedAt', 'expiresAt'])
  if (value['version'] !== 1) bad('listing.version must be 1')
  text(value['name'], 'name', 80)
  text(value['description'], 'description', 1000)
  const url = httpsUrl(value['url'], 'url')
  if (!parseAccountId(value['owner'])) bad('owner must be a CAIP-10 account id')
  const capabilities = value['capabilities']
  if (!Array.isArray(capabilities) || capabilities.length > 24 || capabilities.some((c) => typeof c !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(c))) {
    bad('capabilities must be at most 24 lowercase tags like "price-feed"')
  }
  const resources = value['resources']
  if (!Array.isArray(resources) || resources.length === 0 || resources.length > 50) return bad('resources must list 1 to 50 routes')
  resources.forEach((entry, i) => {
    const field = `resources[${i}]`
    const resource = object(entry, field, ['method', 'url', 'description', 'accepts'])
    if (!METHODS.includes(resource['method'] as string)) bad(`${field}.method is not supported`)
    if (new URL(httpsUrl(resource['url'], `${field}.url`)).origin !== new URL(url).origin) bad(`${field}.url must be on the same site as the listing`)
    if (resource['description'] !== undefined) text(resource['description'], `${field}.description`, 400)
    const accepts = resource['accepts']
    if (!Array.isArray(accepts) || accepts.length > 20) return bad(`${field}.accepts must be a list of at most 20 (empty means free)`)
    accepts.forEach((option, j) => {
      object(option, `${field}.accepts[${j}]`, ['scheme', 'network', 'asset', 'amount', 'payTo'])
      try {
        parsePaymentOption(option, `${field}.accepts[${j}]`)
      } catch (err) {
        bad((err as Error).message.replace('Invalid agent document: ', ''))
      }
    })
  })
  if (value['agent'] !== undefined) {
    const agent = object(value['agent'], 'agent', ['agentId', 'agentRegistry'])
    if (typeof agent['agentId'] !== 'string' || !/^\d{1,78}$/.test(agent['agentId']) || parseAccountId(agent['agentRegistry'])?.rail !== 'evm') bad('agent is not an ERC-8004 reference')
  }
  const { issuedAt, expiresAt } = value as { issuedAt: unknown; expiresAt: unknown }
  if (!Number.isInteger(issuedAt) || !Number.isInteger(expiresAt)) bad('issuedAt and expiresAt must be unix seconds')
  if ((expiresAt as number) <= (issuedAt as number) || (expiresAt as number) - (issuedAt as number) > MAX_LIFETIME) bad('a listing must expire within 366 days of being issued')
  return value as unknown as AgentListing
}

export async function signListing(
  input: Omit<AgentListing, 'version' | 'issuedAt' | 'expiresAt'> & { issuedAt?: number; expiresAt?: number },
  signer: WalletSigner,
): Promise<SignedListing> {
  const issuedAt = input.issuedAt ?? Math.floor(Date.now() / 1000)
  const listing = parseListing({ ...input, version: 1, issuedAt, expiresAt: input.expiresAt ?? issuedAt + 90 * 86_400 })
  return { listing, signature: await signer.signMessage(signingText(LISTING_PURPOSE, listing)) }
}

/** Checks shape, owner signature and dates. Use it on anything read from a registry you do not run. */
export async function verifyListing(input: unknown, now = Math.floor(Date.now() / 1000)): Promise<SignedListing> {
  const signed = object(input, 'body', ['listing', 'signature'])
  const listing = parseListing(signed['listing'])
  const owner = parseAccountId(listing.owner) as NonNullable<ReturnType<typeof parseAccountId>>
  const ok = await verifyWalletSignature({ address: owner.address, message: signingText(LISTING_PURPOSE, listing), signature: String(signed['signature']) })
  if (!ok) throw new ListingError('The listing is not signed by its owner', 401)
  if (listing.issuedAt > now + SKEW) throw new ListingError('The listing is dated in the future')
  if (listing.expiresAt <= now) throw new ListingError('The listing has expired')
  return { listing, signature: String(signed['signature']) }
}

export async function signRemoval(listing: Pick<AgentListing, 'owner' | 'name'>, signer: WalletSigner, issuedAt = Math.floor(Date.now() / 1000)): Promise<{ removal: ListingRemoval; signature: string }> {
  const removal = { id: listingId(listing), issuedAt }
  return { removal, signature: await signer.signMessage(signingText(REMOVAL_PURPOSE, removal)) }
}

export async function verifyRemoval(removal: ListingRemoval, signature: string, owner: string): Promise<boolean> {
  const account = parseAccountId(owner)
  return account !== null && verifyWalletSignature({
    address: account.address,
    message: signingText(REMOVAL_PURPOSE, { id: removal.id, issuedAt: removal.issuedAt }),
    signature,
  })
}

// ─── Search ──────────────────────────────────────────────────────────────────

/** A listing as search sees it. Bazaar imports have no signature, so they are marked unsigned. */
export interface RegistryEntry {
  id: string
  source: 'signed' | 'bazaar'
  listing: AgentListing
  signature?: string
}

export interface SearchOptions {
  q?: string
  capability?: string
  /** CAIP-2 id. */
  network?: string
  /** Highest price in millionths of a dollar. Only routes priced in a known dollar token can match. */
  maxUsdMicros?: bigint
  /** Leave out unsigned bazaar imports. */
  signedOnly?: boolean
  limit?: number
}

export interface SearchHit extends RegistryEntry {
  score: number
  /** Which fields matched, so a caller can see why something ranked. */
  matched: string[]
  /** Cheapest matching route in dollars, or null when it cannot be priced. */
  fromUsdMicros: string | null
}

/** Cheapest matching route: 0 for a free one, undefined when nothing matches or can be priced. */
function cheapest(listing: AgentListing, network: string | undefined): bigint | undefined {
  let best: bigint | undefined
  for (const resource of listing.resources) {
    const prices = resource.accepts.length === 0
      ? [0n]
      : resource.accepts.filter((a) => !network || a.network === network).map((a) => usdMicros(a.network, a.asset, BigInt(a.amount)))
    for (const price of prices) if (price !== undefined && (best === undefined || price < best)) best = price
  }
  return best
}

export function searchListings(entries: Iterable<RegistryEntry>, options: SearchOptions = {}, now = Math.floor(Date.now() / 1000)): SearchHit[] {
  const terms = (options.q ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean).slice(0, 10)
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? 10) || 10, 1), 50)
  const hits: SearchHit[] = []
  for (const entry of entries) {
    const { listing } = entry
    if (listing.expiresAt <= now) continue
    if (options.signedOnly && entry.source !== 'signed') continue
    if (options.capability && !listing.capabilities.includes(options.capability.toLowerCase())) continue
    if (options.network && !listing.resources.some((r) => r.accepts.some((a) => a.network === options.network))) continue
    const price = cheapest(listing, options.network)
    if (options.maxUsdMicros !== undefined && (price === undefined || price > options.maxUsdMicros)) continue

    const name = listing.name.toLowerCase()
    const description = listing.description.toLowerCase()
    const routes = listing.resources.map((r) => `${r.url} ${r.description ?? ''}`).join(' ').toLowerCase()
    const matched = new Set<string>()
    let score = terms.length === 0 ? 1 : 0
    for (const term of terms) {
      if (name === term) { score += 10; matched.add('name') }
      else if (name.includes(term)) { score += 5; matched.add('name') }
      if (listing.capabilities.some((c) => c.includes(term))) { score += 3; matched.add('capability') }
      if (description.includes(term)) { score += 2; matched.add('description') }
      if (routes.includes(term)) { score += 1; matched.add('resource') }
    }
    if (score === 0) continue
    hits.push({ ...entry, score, matched: [...matched], fromUsdMicros: price?.toString() ?? null })
  }
  // Signed listings win ties, because someone stands behind them.
  const rank = (hit: SearchHit): number => (hit.source === 'signed' ? 0 : 1)
  hits.sort((a, b) => b.score - a.score || rank(a) - rank(b) || (a.listing.name < b.listing.name ? -1 : a.listing.name > b.listing.name ? 1 : a.id < b.id ? -1 : 1))
  return hits.slice(0, limit)
}
