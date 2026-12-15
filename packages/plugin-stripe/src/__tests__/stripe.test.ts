/**
 * These tests run the official Stripe SDK against a FAKE local HTTP server that
 * stands in for api.stripe.com. They prove what this plugin sends and how it
 * reads replies. They do not prove that Stripe accepts it: nothing here has
 * been run against a Stripe account.
 */
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import Stripe from 'stripe'
import { stripePlugin } from '../index.js'

interface Seen { method: string; path: string; form: Record<string, string>; key: string | undefined }
let server: Server
let port = 0
let seen: Seen[] = []
let replies: Record<string, { status?: number; body: unknown }> = {}

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => { raw += c })
    req.on('end', () => {
      const path = req.url ?? ''
      seen.push({ method: req.method ?? '', path, form: Object.fromEntries(new URLSearchParams(raw)), key: req.headers['idempotency-key'] as string | undefined })
      const reply = replies[`${req.method} ${path}`] ?? { status: 404, body: { error: { type: 'invalid_request_error', message: 'not found' } } }
      res.writeHead(reply.status ?? 200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(reply.body))
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  port = (server.address() as AddressInfo).port
})
afterAll(() => new Promise<void>((r) => { server.close(() => r()) }))
beforeEach(() => { seen = []; replies = {} })

const make = (extra = {}) =>
  stripePlugin({ secretKey: 'sk_test_local', stripeOptions: { host: '127.0.0.1', port, protocol: 'http', maxNetworkRetries: 0 }, ...extra })
const allow = { authorize: () => {} }

describe('selling', () => {
  it('creates a checkout with an inline price and the idempotency key', async () => {
    replies['POST /v1/checkout/sessions'] = { body: { id: 'cs_1', object: 'checkout.session', url: 'https://checkout.stripe.com/c/1', payment_status: 'unpaid' } }
    const out = await make().call('stripe_create_checkout', { amountMinor: '1999', currency: 'USD', name: 'Report', successUrl: 'https://example.com/ok', idempotencyKey: 'order-0001' })
    expect(out).toEqual({ id: 'cs_1', url: 'https://checkout.stripe.com/c/1', paymentStatus: 'unpaid' })
    expect(seen[0]).toMatchObject({
      key: 'order-0001',
      form: { mode: 'payment', 'line_items[0][quantity]': '1', 'line_items[0][price_data][currency]': 'usd', 'line_items[0][price_data][unit_amount]': '1999', 'line_items[0][price_data][product_data][name]': 'Report' },
    })
  })
  it('creates a payment link', async () => {
    replies['POST /v1/payment_links'] = { body: { id: 'plink_1', object: 'payment_link', url: 'https://buy.stripe.com/1', active: true } }
    await expect(make().call('stripe_create_payment_link', { amountMinor: '500', currency: 'eur', name: 'Tip', idempotencyKey: 'link-0001' })).resolves.toEqual({ id: 'plink_1', url: 'https://buy.stripe.com/1', active: true })
  })
  it('reports a checkout as paid only when Stripe says so', async () => {
    replies['GET /v1/checkout/sessions/cs_1'] = { body: { id: 'cs_1', status: 'complete', payment_status: 'unpaid', amount_total: 1999, currency: 'usd' } }
    await expect(make().call('stripe_get_checkout', { id: 'cs_1' })).resolves.toMatchObject({ paid: false, status: 'complete', amountMinor: 1999n })
  })
  it('refuses float and oversized amounts', async () => {
    const base = { currency: 'usd', name: 'x', idempotencyKey: 'order-0002' }
    await expect(make().call('stripe_create_payment_link', { ...base, amountMinor: '19.99' })).rejects.toThrow(/invalid input/)
    await expect(make().call('stripe_create_payment_link', { ...base, amountMinor: '90071992547409930' })).rejects.toThrow(/too large/)
    expect(seen).toHaveLength(0)
  })
})

describe('payouts', () => {
  const payout = { amountMinor: '5000', currency: 'usd', idempotencyKey: 'payout-0001' }
  it('needs an authorizer, then a configured limit, then stays under it', async () => {
    await expect(make({ maxPayoutMinor: '9000' }).call('stripe_create_payout', payout)).rejects.toThrow(/no authorizer/)
    await expect(make().call('stripe_create_payout', payout, allow)).rejects.toThrow(/set maxPayoutMinor/)
    await expect(make({ maxPayoutMinor: '4999' }).call('stripe_create_payout', payout, allow)).rejects.toThrow(/over the limit/)
    expect(seen).toHaveLength(0)
  })
  it('sends the payout and returns Stripe\'s own status', async () => {
    replies['POST /v1/payouts'] = { body: { id: 'po_1', status: 'pending', amount: 5000, currency: 'usd', arrival_date: 1_800_000_000, failure_message: null } }
    await expect(make({ maxPayoutMinor: 5000n }).call('stripe_create_payout', payout, allow)).resolves.toMatchObject({ id: 'po_1', status: 'pending', amountMinor: 5000n })
    expect(seen[0]).toMatchObject({ key: 'payout-0001', form: { amount: '5000', currency: 'usd', method: 'standard' } })
  })
  it('surfaces a Stripe error instead of a result', async () => {
    replies['POST /v1/payouts'] = { status: 400, body: { error: { type: 'invalid_request_error', code: 'balance_insufficient', message: 'You have insufficient funds' } } }
    await expect(make({ maxPayoutMinor: 5000n }).call('stripe_create_payout', payout, allow)).rejects.toThrow(/insufficient funds/)
  })
  it('reads balances as bigint', async () => {
    replies['GET /v1/balance'] = { body: { available: [{ amount: 100, currency: 'usd' }], pending: [{ amount: -5, currency: 'usd' }] } }
    await expect(make().call('stripe_get_balance', {})).resolves.toEqual({ available: [{ currency: 'usd', amountMinor: 100n }], pending: [{ currency: 'usd', amountMinor: -5n }] })
  })
})

describe('webhooks', () => {
  const payload = JSON.stringify({ id: 'evt_1', object: 'event', type: 'checkout.session.completed', data: { object: {} } })
  const secret = 'whsec_test_local'
  it('accepts a signed body and rejects a changed one, an old one and a missing header', async () => {
    const { client } = make({ webhookSecret: secret })
    const header = Stripe.webhooks.generateTestHeaderString({ payload, secret })
    await expect(client.verifyWebhook(payload, header)).resolves.toMatchObject({ id: 'evt_1' })
    await expect(client.verifyWebhook(new TextEncoder().encode(payload), header)).resolves.toMatchObject({ id: 'evt_1' })
    await expect(client.verifyWebhook(payload.replace('evt_1', 'evt_2'), header)).rejects.toThrow()
    const old = Stripe.webhooks.generateTestHeaderString({ payload, secret, timestamp: Math.floor(Date.now() / 1000) - 3600 })
    await expect(client.verifyWebhook(payload, old)).rejects.toThrow(/tolerance/)
    await expect(client.verifyWebhook(payload, undefined)).rejects.toThrow(/header is missing/)
  })
  it('refuses to verify without a secret', async () => {
    await expect(make().client.verifyWebhook(payload, 'x')).rejects.toThrow(/STRIPE_WEBHOOK_SECRET/)
  })
})
