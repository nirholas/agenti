/** Uses a stand-in fetch shaped after PayPal's OpenAPI documents. Not run against PayPal's sandbox or live API. */
import { describe, expect, it } from 'vitest'
import { fromPayPalValue, paypalPlugin, toPayPalValue } from '../index.js'
import type { PayPalConfig } from '../index.js'

const allow = { authorize: () => {} }
function setup(replies: Array<{ status?: number; body: unknown }>, config: Partial<PayPalConfig> = {}) {
  const calls: Array<{ url: string; body: string; headers: Record<string, string> }> = []
  let tokens = 0
  const fetchImpl = (async (url: string, init: RequestInit) => {
    if (url.endsWith('/v1/oauth2/token')) { tokens++; return new Response(JSON.stringify({ access_token: 'T', expires_in: 3600 })) }
    calls.push({ url, body: String(init.body ?? ''), headers: init.headers as Record<string, string> })
    const reply = replies.shift() ?? { status: 500, body: {} }
    return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200 })
  }) as unknown as typeof fetch
  return { plugin: paypalPlugin({ clientId: 'id', clientSecret: 'secret', fetch: fetchImpl, ...config }), calls, tokens: () => tokens }
}

describe('amounts', () => {
  it('converts exactly both ways', () => {
    for (const [minor, currency, value] of [[1999n, 'USD', '19.99'], [5n, 'EUR', '0.05'], [100n, 'USD', '1.00'], [500n, 'JPY', '500'], [9007199254740993n, 'USD', '90071992547409.93']] as const) {
      expect(toPayPalValue(minor, currency)).toBe(value)
      expect(fromPayPalValue(value, currency)).toBe(minor)
    }
    expect(() => fromPayPalValue('1.999', 'USD')).toThrow(/too many decimals/)
    expect(() => toPayPalValue(0n, 'USD')).toThrow(/above zero/)
  })
})

describe('orders', () => {
  it('creates an order in the sandbox by default and returns the approval link', async () => {
    const { plugin, calls } = setup([{ body: { id: '5O1', status: 'PAYER_ACTION_REQUIRED', links: [{ rel: 'self', href: 'x' }, { rel: 'payer-action', href: 'https://www.sandbox.paypal.com/checkoutnow?token=5O1' }] } }])
    const out = await plugin.call('paypal_create_order', { amountMinor: '1999', currency: 'usd', returnUrl: 'https://example.com/ok', requestId: 'sale-0001' })
    expect(out).toMatchObject({ id: '5O1', paid: false, approveUrl: 'https://www.sandbox.paypal.com/checkoutnow?token=5O1' })
    expect(calls[0]).toMatchObject({ url: 'https://api-m.sandbox.paypal.com/v2/checkout/orders', headers: { 'PayPal-Request-Id': 'sale-0001', Authorization: 'Bearer T' } })
    expect(JSON.parse(calls[0]?.body ?? '')).toMatchObject({ intent: 'CAPTURE', purchase_units: [{ amount: { currency_code: 'USD', value: '19.99' } }] })
  })
  it('does not call a pending capture paid', async () => {
    const order = (status: string) => ({ body: { id: '5O1', status: 'COMPLETED', purchase_units: [{ payments: { captures: [{ id: 'C1', status, amount: { currency_code: 'USD', value: '19.99' } }] } }] } })
    const { plugin } = setup([order('PENDING'), order('COMPLETED')])
    await expect(plugin.call('paypal_capture_order', { id: '5O1', requestId: 'capture-01' })).resolves.toMatchObject({ status: 'COMPLETED', paid: false })
    await expect(plugin.call('paypal_get_order', { id: '5O1' })).resolves.toMatchObject({ paid: true, captures: [{ amountMinor: 1999n }] })
  })
  it('signs in once for concurrent calls', async () => {
    const body = { id: 'A', status: 'CREATED' }
    const { plugin, tokens } = setup([{ body }, { body }, { body }])
    await Promise.all([1, 2, 3].map(() => plugin.client.getOrder('A')))
    expect(tokens()).toBe(1)
  })
  it('uses the live host only when asked', async () => {
    const { plugin, calls } = setup([{ body: { id: 'A', status: 'CREATED' } }], { environment: 'live' })
    await plugin.client.getOrder('A')
    expect(calls[0]?.url).toBe('https://api-m.paypal.com/v2/checkout/orders/A')
    expect(() => setup([], { environment: 'production' as 'live' })).toThrow(/sandbox/)
  })
})

describe('payouts', () => {
  const payout = { batchId: 'batch-0001', currency: 'USD', items: [{ recipientType: 'EMAIL', receiver: 'a@example.com', amountMinor: '600' }, { recipientType: 'EMAIL', receiver: 'b@example.com', amountMinor: '500' }] }
  it('caps the batch total, not each item', async () => {
    await expect(setup([]).plugin.call('paypal_create_payout', payout, allow)).rejects.toThrow(/set maxPayoutMinor/)
    const { plugin, calls } = setup([], { maxPayoutMinor: '1099' })
    await expect(plugin.call('paypal_create_payout', payout, allow)).rejects.toThrow(/1100 is over the limit of 1099/)
    await expect(plugin.call('paypal_create_payout', payout)).rejects.toThrow(/no authorizer/)
    expect(calls).toHaveLength(0)
  })
  it('sends the batch and reports PayPal\'s status, then each item', async () => {
    const { plugin, calls } = setup([
      { status: 201, body: { batch_header: { payout_batch_id: 'PB1', batch_status: 'PENDING' } } },
      { body: { batch_header: { payout_batch_id: 'PB1', batch_status: 'SUCCESS' }, items: [{ payout_item_id: 'I1', transaction_status: 'SUCCESS' }, { payout_item_id: 'I2', transaction_status: 'FAILED', errors: { message: 'Receiver is invalid' } }] } },
    ], { maxPayoutMinor: 1100n })
    await expect(plugin.call('paypal_create_payout', payout, allow)).resolves.toEqual({ batchId: 'PB1', status: 'PENDING', items: [] })
    expect(JSON.parse(calls[0]?.body ?? '')).toMatchObject({ sender_batch_header: { sender_batch_id: 'batch-0001' }, items: [{ receiver: 'a@example.com', amount: { currency: 'USD', value: '6.00' } }, { amount: { value: '5.00' } }] })
    await expect(plugin.call('paypal_get_payout', { batchId: 'PB1' })).resolves.toMatchObject({ items: [{ status: 'SUCCESS', error: null }, { status: 'FAILED', error: 'Receiver is invalid' }] })
  })
  it('surfaces a refusal', async () => {
    const { plugin } = setup([{ status: 403, body: { name: 'AUTHORIZATION_ERROR', message: 'not enabled', debug_id: 'd1' } }], { maxPayoutMinor: 1100n })
    await expect(plugin.call('paypal_create_payout', payout, allow)).rejects.toThrow(/403 \(AUTHORIZATION_ERROR, not enabled, d1\)/)
  })
})

describe('webhooks', () => {
  const headers = { 'paypal-auth-algo': 'SHA256withRSA', 'paypal-cert-url': 'https://api.paypal.com/cert', 'paypal-transmission-id': 't1', 'paypal-transmission-sig': 's1', 'paypal-transmission-time': '2026-12-15T00:00:00Z' }
  const raw = '{"id":"WH-1",  "amount": 1.10}'
  it('forwards the raw body untouched and trusts only SUCCESS', async () => {
    const { plugin, calls } = setup([{ body: { verification_status: 'SUCCESS' } }, { body: { verification_status: 'FAILURE' } }, { body: {} }], { webhookId: 'W1' })
    await expect(plugin.client.verifyWebhook(raw, new Headers(headers))).resolves.toMatchObject({ id: 'WH-1' })
    expect(calls[0]?.body.endsWith(`"webhook_event":${raw}}`)).toBe(true)
    expect(JSON.parse(calls[0]?.body ?? '')).toMatchObject({ webhook_id: 'W1', transmission_sig: 's1' })
    await expect(plugin.client.verifyWebhook(raw, headers)).rejects.toThrow(/not valid/)
    await expect(plugin.client.verifyWebhook(raw, headers)).rejects.toThrow(/not valid/)
  })
  it('refuses missing headers, bad JSON and a missing webhook id', async () => {
    const { plugin, calls } = setup([], { webhookId: 'W1' })
    await expect(plugin.client.verifyWebhook(raw, { ...headers, 'paypal-transmission-sig': null })).rejects.toThrow(/transmission-sig header is missing/)
    await expect(plugin.client.verifyWebhook('{"a":1},"webhook_id":"x"', headers)).rejects.toThrow(/not JSON/)
    await expect(setup([]).plugin.client.verifyWebhook(raw, headers)).rejects.toThrow(/PAYPAL_WEBHOOK_ID/)
    expect(calls).toHaveLength(0)
  })
})
