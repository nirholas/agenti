/**
 * The wallet here is a FAKE that holds known preimages. Invoices are real
 * BOLT11 encodings with a blank signature. Nothing here has been run against a
 * Lightning wallet or a live L402 service.
 */
import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { bech32 } from '@scure/base'
import { describe, expect, it } from 'vitest'
import { decodeBolt11, lightningPlugin } from '../index.js'
import type { NwcWallet } from '../index.js'

const words = (value: number, length: number) => Array.from({ length }, (_, i) => Math.floor(value / 32 ** (length - 1 - i)) % 32)
function makeInvoice(hash: Buffer, amount: string, ageSeconds = 0): string {
  const p = bech32.toWords(hash)
  const d = bech32.toWords(new TextEncoder().encode('test'))
  return bech32.encode(`lnbc${amount}`, [
    ...words(Math.floor(Date.now() / 1000) - ageSeconds, 7),
    1, ...words(p.length, 2), ...p,
    13, ...words(d.length, 2), ...d,
    ...Array<number>(104).fill(0),
  ], false)
}
function setup(config: { maxPaymentSats?: string } = { maxPaymentSats: '300' }, override: Partial<NwcWallet> = {}) {
  const preimage = randomBytes(32)
  const hash = createHash('sha256').update(preimage).digest()
  const paid: unknown[] = []
  const client = {
    getBalance: async () => ({ balance: 12345 }),
    payInvoice: async (req: unknown) => { paid.push(req); return { preimage: preimage.toString('hex'), fees_paid: 7 } },
    makeInvoice: async () => ({ invoice: makeInvoice(hash, '2500n') }),
    lookupInvoice: async () => ({ payment_hash: hash.toString('hex'), type: 'incoming', state: 'pending', amount: 250_000, fees_paid: 0 }),
    close: () => {},
    ...override,
  } as unknown as NwcWallet
  return { plugin: lightningPlugin({ client, ...config }), hash, paid, preimage, invoice: makeInvoice(hash, '2500n') } // 2500n = 250 sats
}
const allow = { authorize: () => {} }

describe('decoding', () => {
  it('reads the example from the BOLT11 specification', () => {
    const spec = 'lnbc2500u1pvjluezpp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdq5xysxxatsyp3k7enxv4jsxqzpuaztrnwngzn3kdzw5hydlzf03qdgm2hdq27cqv3agm2awhz5se903vruatfhq77w3ls4evs3ch9zw97j25emudupq63nyw24cg27h2rspfj9srp'
    expect(decodeBolt11(spec)).toMatchObject({ paymentHash: '0001020304050607080900010203040506070809000102030405060708090102', amountMsat: 250_000_000n, description: '1 cup coffee', expired: true })
  })
  it('rejects junk', () => {
    for (const bad of ['hello', 'lnbc1', '']) expect(() => decodeBolt11(bad)).toThrow()
  })
})

describe('paying', () => {
  it('pays within the cap and checks the proof', async () => {
    const { plugin, invoice, hash, paid } = setup()
    const out = await plugin.call('lightning_pay_invoice', { invoice }, allow)
    expect(out).toMatchObject({ paymentHash: hash.toString('hex'), amountMsat: 250_000n, feesPaidMsat: 7n })
    expect(paid).toEqual([{ invoice }])
  })
  it('refuses without a cap, over the cap, over a per-call cap, and will not let a call raise the cap', async () => {
    const { plugin, invoice, paid } = setup({})
    await expect(plugin.call('lightning_pay_invoice', { invoice }, allow)).rejects.toThrow(/set maxPaymentSats/)
    const low = setup({ maxPaymentSats: '249' })
    await expect(low.plugin.call('lightning_pay_invoice', { invoice: low.invoice }, allow)).rejects.toThrow(/over the limit/)
    await expect(low.plugin.call('lightning_pay_invoice', { invoice: low.invoice, maxMsat: '999999999' }, allow)).rejects.toThrow(/over the limit/)
    const ok = setup()
    await expect(ok.plugin.call('lightning_pay_invoice', { invoice: ok.invoice, maxMsat: '1000' }, allow)).rejects.toThrow(/limit of 1000 msat/)
    await expect(ok.plugin.call('lightning_pay_invoice', { invoice: ok.invoice })).rejects.toThrow(/no authorizer/)
    expect([...paid, ...low.paid, ...ok.paid]).toEqual([])
  })
  it('needs an explicit amount for an open invoice and caps that too', async () => {
    const { plugin, hash, paid } = setup()
    const open = makeInvoice(hash, '')
    await expect(plugin.call('lightning_pay_invoice', { invoice: open }, allow)).rejects.toThrow(/has no amount/)
    await expect(plugin.call('lightning_pay_invoice', { invoice: open, amountMsat: '300001' }, allow)).rejects.toThrow(/over the limit/)
    await expect(plugin.call('lightning_pay_invoice', { invoice: open, amountMsat: '1000' }, allow)).resolves.toMatchObject({ amountMsat: 1000n })
    expect(paid).toEqual([{ invoice: open, amount: 1000 }])
  })
  it('refuses a mismatched amount and an expired invoice', async () => {
    const { plugin, invoice, hash, paid } = setup()
    await expect(plugin.call('lightning_pay_invoice', { invoice, amountMsat: '5' }, allow)).rejects.toThrow(/asks for 250000/)
    await expect(plugin.call('lightning_pay_invoice', { invoice: makeInvoice(hash, '2500n', 4000) }, allow)).rejects.toThrow(/expired/)
    expect(paid).toEqual([])
  })
  it('never reports success without a matching preimage, or after a wallet error', async () => {
    const wrong = setup(undefined, { payInvoice: async () => ({ preimage: 'ab'.repeat(32), fees_paid: 0 }) })
    await expect(wrong.plugin.client.payInvoice(wrong.invoice)).rejects.toMatchObject({ name: 'LightningPaymentUnknownError', paymentHash: wrong.hash.toString('hex') })
    const timeout = setup(undefined, { payInvoice: async () => { throw new Error('reply timeout') } })
    await expect(timeout.plugin.client.payInvoice(timeout.invoice)).rejects.toThrow(/may still settle/)
  })
  it('blocks a second concurrent payment of the same invoice', async () => {
    const { plugin, invoice, paid } = setup()
    const results = await Promise.allSettled([plugin.client.payInvoice(invoice), plugin.client.payInvoice(invoice)])
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(paid).toHaveLength(1)
  })
})

describe('receiving', () => {
  it('rejects an invoice the wallet made for another amount', async () => {
    const { plugin } = setup()
    await expect(plugin.call('lightning_make_invoice', { amountMsat: '250000' })).resolves.toMatchObject({ amountMsat: 250_000n })
    await expect(plugin.call('lightning_make_invoice', { amountMsat: '1000' })).rejects.toThrow(/different amount/)
  })
  it('reports pending as not settled', async () => {
    const { plugin, invoice } = setup()
    await expect(plugin.call('lightning_lookup_invoice', { invoice })).resolves.toMatchObject({ settled: false, state: 'pending' })
    await expect(plugin.call('lightning_lookup_invoice', {})).rejects.toThrow(/either invoice or paymentHash/)
  })
})

describe('L402', () => {
  async function withServer(invoice: string, preimage: Buffer, run: (url: string, hits: string[]) => Promise<void>) {
    const hits: string[] = []
    const server = createServer((req, res) => {
      const auth = req.headers.authorization ?? ''
      hits.push(auth)
      if (auth === `L402 bWFj:${preimage.toString('hex')}`) { res.end('paid content'); return }
      res.writeHead(402, { 'www-authenticate': `L402 macaroon="bWFj", invoice="${invoice}"` }); res.end('pay first')
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    try { await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, hits) } finally { await new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections() }) }
  }
  it('pays the challenge once and returns the content', async () => {
    const { plugin, invoice, preimage, paid } = setup()
    await withServer(invoice, preimage, async (url, hits) => {
      await expect(plugin.call('lightning_fetch', { url }, allow)).resolves.toEqual({ status: 200, paid: true, amountSat: 250, body: 'paid content' })
      expect(hits).toHaveLength(2)
      expect(paid).toHaveLength(1)
    })
  })
  it('does not pay a challenge over the cap', async () => {
    const { plugin, invoice, preimage, paid } = setup({ maxPaymentSats: '10' })
    await withServer(invoice, preimage, async (url) => {
      await expect(plugin.call('lightning_fetch', { url }, allow)).rejects.toThrow(/over the limit/)
      expect(paid).toHaveLength(0)
    })
  })
})

it('needs a connection', () => {
  expect(() => lightningPlugin({})).toThrow(/NWC_URL/)
})
