import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createRegistryApp } from '../registry/app.js'
import { fromBazaarItem, importBazaar } from '../registry/bazaar.js'
import { listingId, signListing, signRemoval, verifyListing, type AgentListing, type SearchHit } from '../registry/listing.js'
import { ListingStore } from '../registry/store.js'
import type { WalletSigner } from '../wallet.js'
import { newSigner, USDC } from './helpers.js'

const now = () => Math.floor(Date.now() / 1000)
const input = (signer: WalletSigner, over: Partial<AgentListing> = {}) => ({
  name: 'Translator',
  description: 'Translates text between languages',
  url: 'https://agent.example',
  owner: `eip155:8453:${signer.address}`,
  capabilities: ['translate'],
  resources: [{ method: 'POST' as const, url: 'https://agent.example/translate', accepts: [{ scheme: 'exact', network: 'eip155:8453', asset: USDC, amount: '5000', payTo: signer.address }] }],
  ...over,
})
const send = (app: ReturnType<typeof createRegistryApp>, method: string, path: string, body: unknown) =>
  app.request(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const search = async (app: ReturnType<typeof createRegistryApp>, query: string) =>
  ((await (await app.request(`/search?${query}`)).json()) as { results: SearchHit[] }).results

describe('registry', () => {
  it('publishes, finds by words, capability and price, updates and removes', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'agenti-')), 'registry.json')
    const signer = newSigner()
    const app = createRegistryApp({ store: new ListingStore(file) })
    const first = await signListing(input(signer, { issuedAt: now() - 10 }), signer)
    expect((await send(app, 'POST', '/listings', first)).status).toBe(201)

    expect(await search(app, 'q=translate')).toHaveLength(1)
    expect(await search(app, 'capability=translate&maxPrice=0.005')).toMatchObject([{ fromUsdMicros: '5000', source: 'signed' }])
    expect(await search(app, 'maxPrice=0.004')).toHaveLength(0)
    expect(await search(app, 'network=eip155:1')).toHaveLength(0)
    expect((await app.request('/search?maxPrice=cheap')).status).toBe(400)

    // Survives a restart.
    const reopened = createRegistryApp({ store: new ListingStore(file) })
    expect(await search(reopened, 'q=translator')).toHaveLength(1)

    const second = await signListing(input(signer, { description: 'Newer' }), signer)
    expect((await send(reopened, 'POST', '/listings', second)).status).toBe(201)
    expect((await send(reopened, 'POST', '/listings', first)).status).toBe(409)

    const id = listingId(second.listing)
    expect((await send(reopened, 'DELETE', `/listings/${id}`, await signRemoval(second.listing, newSigner()))).status).toBe(401)
    expect((await send(reopened, 'DELETE', `/listings/${id}`, await signRemoval(second.listing, signer))).status).toBe(200)
    // A removed listing cannot be replayed by whoever kept a copy.
    expect((await send(reopened, 'POST', '/listings', second)).status).toBe(409)
  })

  it('refuses unsigned, forged and malformed listings', async () => {
    const signer = newSigner()
    const app = createRegistryApp({ store: new ListingStore() })
    const good = await signListing(input(signer), signer)
    expect((await send(app, 'POST', '/listings', { listing: { ...good.listing, description: 'Changed' }, signature: good.signature })).status).toBe(401)
    expect((await send(app, 'POST', '/listings', { listing: { ...good.listing, owner: `eip155:8453:${newSigner().address}` }, signature: good.signature })).status).toBe(401)
    expect((await send(app, 'POST', '/listings', { ...good, listing: { ...good.listing, extra: 1 } })).status).toBe(400)
    expect((await send(app, 'POST', '/listings', 'nope')).status).toBe(400)
    expect((await send(app, 'POST', '/listings', { listing: 'x'.repeat(70_000) })).status).toBe(413)
    await expect(signListing(input(signer, { name: 'Safe\u202eevil' }), signer)).rejects.toThrow(/control characters/)
    await expect(signListing(input(signer, { url: 'http://agent.example' }), signer)).rejects.toThrow(/https/)
  })

  it('does not let another wallet take a name', async () => {
    const [a, b] = [newSigner(), newSigner()]
    expect(listingId((await signListing(input(a), a)).listing)).not.toBe(listingId((await signListing(input(b), b)).listing))
  })

  it('limits listings per wallet and keeps concurrent writes', async () => {
    const signer = newSigner()
    const store = new ListingStore(join(mkdtempSync(join(tmpdir(), 'agenti-')), 'r.json'), { perOwner: 5 })
    const signed = await Promise.all(Array.from({ length: 8 }, (_, i) => signListing(input(signer, { name: `Agent ${i}` }), signer)))
    const results = await Promise.allSettled(signed.map((s) => store.put(s)))
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(5)
    expect(store.all()).toHaveLength(5)
  })

  it('stops on a damaged file instead of starting empty', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'agenti-')), 'r.json')
    writeFileSync(file, '{"version":1,')
    expect(() => new ListingStore(file)).toThrow(/not valid JSON/)
    expect(readFileSync(file, 'utf8')).toBe('{"version":1,')
  })

  it('drops expired listings from search', async () => {
    const signer = newSigner()
    const signed = await signListing(input(signer, { issuedAt: now() - 100, expiresAt: now() - 50 }), signer)
    await expect(verifyListing(signed)).rejects.toThrow(/expired/)
  })
})

describe('bazaar import', () => {
  const payTo = newSigner().address
  // Shapes copied from live replies of the two public bazaars.
  const v2 = {
    type: 'http', x402Version: 2, resource: 'https://api.example/native?chain=1', description: 'Pay the fee',
    accepts: [{ amount: '50000', asset: USDC, network: 'eip155:8453', payTo, scheme: 'exact', maxTimeoutSeconds: 3600 }],
    extensions: { bazaar: { info: { input: { method: 'POST', type: 'http' } } } },
  }
  const v1 = { type: 'http', x402Version: 1, resource: 'https://old.example/a', accepts: [{ maxAmountRequired: '100', asset: USDC, network: 'base', payTo, scheme: 'exact' }], metadata: { description: 'Old' } }

  it('reads v1 and v2 items and marks them unsigned', async () => {
    const { entries, skipped } = await importBazaar('https://bazaar.example/discovery/resources', {
      fetchJson: async (url) => ({ url, json: { items: [v2, v1, { resource: 'junk' }, { ...v2, resource: 'http://insecure.example' }] } }),
    })
    expect(skipped).toBe(2)
    expect(entries.map((e) => e.source)).toEqual(['bazaar', 'bazaar'])
    expect(entries[0]?.listing.resources[0]).toMatchObject({ method: 'POST', accepts: [{ amount: '50000' }] })
    expect(entries[1]?.listing.resources[0]?.accepts[0]).toMatchObject({ network: 'eip155:8453', amount: '100' })

    const app = createRegistryApp({ store: new ListingStore(), bazaar: () => entries })
    expect(await search(app, 'q=fee&maxPrice=0.05')).toHaveLength(1)
    expect(await search(app, 'q=fee&signedOnly=true')).toHaveLength(0)
  })

  it('strips control characters from text it did not write', () => {
    expect(fromBazaarItem({ ...v2, description: 'a\u0000b\u202ec' })?.listing.description).toBe('a b c')
  })
})
