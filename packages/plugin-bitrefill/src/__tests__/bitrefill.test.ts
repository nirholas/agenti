/** Uses a stand-in fetch whose replies copy the examples in docs.bitrefill.com. Not run against a Bitrefill account. */
import { describe, expect, it } from 'vitest'
import { bitrefillPlugin } from '../index.js'

const allow = { authorize: () => {} }
function setup(replies: Array<{ status?: number; body: unknown }>) {
  const calls: Array<{ url: string; method: string; body: unknown; auth: string }> = []
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, method: init.method ?? 'GET', body: init.body ? JSON.parse(String(init.body)) : undefined, auth: (init.headers as Record<string, string>)['Authorization'] ?? '' })
    const reply = replies.shift() ?? { status: 500, body: {} }
    return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200 })
  }) as unknown as typeof fetch
  return { plugin: bitrefillPlugin({ apiKey: 'k', fetch: fetchImpl }), calls }
}
const unpaid = { id: 'inv_1', status: 'unpaid', payment: { method: 'usdc_base', address: '0xabc', price: 50.12, currency: 'USDC' }, orders: [{ id: 'ord_1', status: 'created', product: { id: 'amazon-us' } }] }

describe('bitrefill', () => {
  it('searches with q and reads the data envelope', async () => {
    const { plugin, calls } = setup([{ body: { data: [
      { id: 'amazon-us', name: 'Amazon US', country_code: 'US', packages: [{ package_id: 'amazon-us<&>25', value: 25 }], range: { min: 10, max: 200, step: 1 } },
      { id: 'amazon-uk', name: 'Amazon UK', country_code: 'GB', packages: [{ id: 'amazon-uk<&>10', value: '10', price: 12 }] },
    ] } }])
    const found = await plugin.client.search('amazon', { country: 'us' })
    expect(calls[0]).toMatchObject({ url: 'https://api.bitrefill.com/v2/products/search?q=amazon&limit=50', auth: 'Bearer k' })
    expect(found).toEqual([{ id: 'amazon-us', name: 'Amazon US', countryCode: 'US', packages: [{ id: 'amazon-us<&>25', value: '25' }], range: { min: 10, max: 200, step: 1 } }])
  })
  it('orders a gift card in crypto and returns where to pay', async () => {
    const { plugin, calls } = setup([{ body: { data: unpaid } }])
    const out = await plugin.call('bitrefill_create_invoice', { products: [{ productId: 'amazon-us', value: 50 }], paymentMethod: 'usdc_base', refundAddress: '0xme' }, allow)
    expect(calls[0]).toMatchObject({ method: 'POST', url: 'https://api.bitrefill.com/v2/invoices', body: { products: [{ product_id: 'amazon-us', value: 50, quantity: 1 }], payment_method: 'usdc_base', refund_address: '0xme' } })
    expect(out).toMatchObject({ id: 'inv_1', status: 'unpaid', payment: { address: '0xabc', price: '50.12' } })
  })
  it('sends top-ups with a phone number and eSIMs to their own endpoint', async () => {
    const { plugin, calls } = setup([{ body: { data: unpaid } }, { body: { data: unpaid } }])
    await plugin.client.createInvoice({ products: [{ productId: 'at-t-usa', packageId: 'at-t-usa<&>25', phoneNumber: '+15551234567' }], paymentMethod: 'balance', autoPay: true })
    await plugin.client.createInvoice({ kind: 'esim', products: [{ productId: 'bitrefill-esim-europe', value: '3GB, 30 Days' }], paymentMethod: 'lightning' })
    expect(calls[0]?.body).toEqual({ products: [{ product_id: 'at-t-usa', package_id: 'at-t-usa<&>25', quantity: 1, phone_number: '+15551234567' }], payment_method: 'balance', auto_pay: true })
    expect(calls[1]?.url).toBe('https://api.bitrefill.com/v2/esims')
  })
  it('needs an authorizer to order and rejects bad orders before any request', async () => {
    const { plugin, calls } = setup([])
    const order = { products: [{ productId: 'a', value: 5 }], paymentMethod: 'balance' }
    await expect(plugin.call('bitrefill_create_invoice', order)).rejects.toThrow(/no authorizer/)
    await expect(plugin.call('bitrefill_create_invoice', { ...order, paymentMethod: 'usdc' }, allow)).rejects.toThrow(/invalid input/)
    await expect(plugin.call('bitrefill_create_invoice', { products: [{ productId: 'a' }], paymentMethod: 'balance' }, allow)).rejects.toThrow(/either packageId or value/)
    await expect(plugin.call('bitrefill_create_invoice', { ...order, paymentMethod: 'bitcoin', autoPay: true }, allow)).rejects.toThrow(/autoPay/)
    expect(calls).toHaveLength(0)
  })
  it('refuses a crypto invoice that has no payment details', async () => {
    const { plugin } = setup([{ body: { data: { ...unpaid, payment: {} } } }])
    await expect(plugin.client.createInvoice({ products: [{ productId: 'a', value: 5 }], paymentMethod: 'bitcoin' })).rejects.toThrow(/without payment details/)
  })
  it('waits for completion and fetches the codes', async () => {
    const { plugin } = setup([
      { body: { data: { ...unpaid, status: 'payment_detected' } } },
      { body: { data: { ...unpaid, status: 'complete' } } },
      { body: { data: { id: 'ord_1', status: 'delivered', redemption_info: { code: 'ABCD' } } } },
    ])
    const { orders } = await plugin.client.waitForInvoice('inv_1', { intervalMs: 1 })
    expect(orders).toEqual([{ id: 'ord_1', status: 'delivered', redemptionInfo: { code: 'ABCD' } }])
  })
  it('fails on a denied payment and on timeout', async () => {
    await expect(setup([{ body: { data: { ...unpaid, status: 'denied' } } }]).plugin.client.waitForInvoice('inv_1')).rejects.toThrow(/ended as denied/)
    await expect(setup([{ body: { data: unpaid } }]).plugin.client.waitForInvoice('inv_1', { timeoutMs: 0 })).rejects.toThrow(/still unpaid/)
  })
  it('reports API errors with their code', async () => {
    const { plugin } = setup([{ status: 400, body: { message: 'Bad number', error_code: 'invalid_phone_number' } }])
    await expect(plugin.client.getInvoice('x')).rejects.toThrow(/400 \(invalid_phone_number: Bad number\)/)
  })
})
