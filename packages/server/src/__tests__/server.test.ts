/**
 * The facilitator here is a FAKE that accepts or refuses on command and moves
 * no money. These tests cover the order of checks around it. A real settlement
 * is covered by scripts/fork-check.mjs.
 */
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { createPaidServer, paid } from '../index.js'
import type { PaidServer, ServerOptions } from '../index.js'

let facilitator: Server
let facilitatorUrl = ''
let calls: string[] = []
let accept = true
beforeAll(async () => {
  facilitator = createServer((req, res) => {
    calls.push(req.url ?? '')
    req.resume()
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify(req.url === '/verify' ? { isValid: true, valid: true } : accept ? { success: true, settled: true, transaction: '0xfeed', txHash: '0xfeed', network: 'eip155:84532', payer: '0xbuyer' } : { success: false, settled: false, errorReason: 'insufficient_funds', error: 'insufficient_funds' }))
  })
  await new Promise<void>((r) => facilitator.listen(0, '127.0.0.1', r))
  facilitatorUrl = `http://127.0.0.1:${(facilitator.address() as AddressInfo).port}`
})
afterAll(() => new Promise<void>((r) => { facilitator.close(() => r()); facilitator.closeAllConnections() }))
beforeEach(() => { calls = []; accept = true })

const address = '0x1111111111111111111111111111111111111111'
const make = (over: Partial<ServerOptions> = {}): PaidServer => createPaidServer({ title: 'Test', address, network: 'eip155:84532', facilitatorUrl, ...over })
let nonce = 0
/** A fresh x402 v2 payment for `amount` of USDC on Base Sepolia. The facilitator is fake, so the signature is not checked. */
const payment = (amount: string) => {
  nonce += 1
  const accepted = { scheme: 'exact', network: 'eip155:84532', amount, asset: '0x036CbD53842c5426634e7929541eC2318f3dCF7e', payTo: address, maxTimeoutSeconds: 60, extra: { name: 'USDC', version: '2' } }
  const authorization = { from: address, to: address, value: amount, validAfter: '0', validBefore: String(Math.floor(Date.now() / 1000) + 60), nonce: `0x${nonce.toString(16).padStart(64, '0')}` }
  return Buffer.from(JSON.stringify({ x402Version: 2, accepted, payload: { signature: `0x${'01'.repeat(65)}`, authorization } })).toString('base64')
}
const post = (server: PaidServer, path: string, body: unknown, amount: string | false = '10000') =>
  server.app.request(path, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'content-type': 'application/json', ...(amount ? { 'payment-signature': payment(amount) } : {}) } })

describe('a paid function', () => {
  const input = z.object({ city: z.string().min(2) })
  it('answers 402 with its price until paid, then runs once with the receipt', async () => {
    const server = make()
    const seen: unknown[] = []
    const forecast = server.paid({ amount: '10000', input, name: 'forecast' }, async ({ city }, { payment: receipt }) => { seen.push(receipt); return { city, big: 5n } })
    const unpaid = await post(server, '/forecast', { city: 'Oslo' }, false)
    expect(unpaid.status).toBe(402)
    expect(JSON.stringify(await unpaid.json())).toContain('0x036CbD53842c5426634e7929541eC2318f3dCF7e') // USDC on Base Sepolia
    expect(calls).toEqual([])
    const ok = await post(server, '/forecast', { city: 'Oslo' })
    expect(ok.status).toBe(200)
    expect(await ok.json()).toEqual({ city: 'Oslo', big: '5' })
    expect(ok.headers.get('payment-response')).toBeTruthy()
    expect(ok.headers.get('x-payment-response')).toBe(ok.headers.get('payment-response'))
    expect(seen).toMatchObject([{ transaction: '0xfeed' }])
    expect(calls).toEqual(['/verify', '/settle'])
    // Still an ordinary function in the same process.
    await expect(forecast({ city: 'Rome' }, { payment: null, request: new Request('http://x') })).resolves.toMatchObject({ city: 'Rome' })
  })
  it('does not charge for bad input', async () => {
    const server = make()
    server.paid({ amount: '10000', input, name: 'forecast' }, async () => 'ok')
    for (const body of [{ city: 'O' }, {}, 'not json', '']) {
      const res = await post(server, '/forecast', body)
      expect(res.status).toBe(400)
      expect(await res.json()).toMatchObject({ paid: false })
    }
    expect(calls).toEqual([])
  })
  it('does not run when settlement fails', async () => {
    accept = false
    let ran = 0
    const server = make()
    server.paid({ amount: '10000', input, name: 'forecast' }, async () => { ran++ })
    expect((await post(server, '/forecast', { city: 'Oslo' })).status).toBe(402)
    expect(ran).toBe(0)
  })
  it('admits the buyer paid when the function fails, without leaking the error', async () => {
    const errors: unknown[] = []
    const server = make({ onError: (e, name) => errors.push([name, (e as Error).message]) })
    server.paid({ amount: '10000', input, name: 'forecast' }, async () => { throw new Error('db password is hunter2') })
    const res = await post(server, '/forecast', { city: 'Oslo' })
    expect(res.status).toBe(500)
    const text = await res.text()
    expect(text).not.toContain('hunter2')
    expect(JSON.parse(text)).toMatchObject({ paid: true, payment: { transaction: '0xfeed' } })
    expect(errors).toEqual([['forecast', 'db password is hunter2']])
  })
  it('reads GET input from the query and limits body size', async () => {
    const server = make({ maxBodyBytes: 50 })
    server.paid({ amount: '1', method: 'GET', name: 'square', input: z.object({ n: z.coerce.number().int() }) }, ({ n }) => n * n)
    server.paid({ amount: '1', name: 'big', input: z.unknown() }, () => 1)
    const res = await server.app.request('/square?n=7', { headers: { 'payment-signature': payment('1') } })
    expect(await res.json()).toBe(49)
    expect((await post(server, '/big', { a: 'x'.repeat(100) }, '1')).status).toBe(413)
  })
})

describe('the decorator', () => {
  it('works on methods, keeps `this`, and mounts an object', async () => {
    class Api {
      private readonly suffix = '!'
      async shout({ text }: { text: string }) { return text.toUpperCase() + this.suffix }
      async free() { return 'not for sale' }
    }
    // Applied the way a compiled `@paid({...})` is: the method plus its context.
    paid({ amount: '500', input: z.object({ text: z.string() }), description: 'Shouts' })(Api.prototype.shout, { kind: 'method', name: 'shout' } as ClassMethodDecoratorContext)
    const server = make().mount(new Api())
    expect(await (await post(server, '/shout', { text: 'hi' }, '500')).json()).toBe('HI!')
    expect((await post(server, '/free', {})).status).toBe(404)
    expect(() => make().mount({})).toThrow(/No method/)
  })
})

describe('configuration', () => {
  afterEach(() => { delete process.env['AGENTI_FACILITATOR_URL'] })
  it('refuses a mainnet without a facilitator', () => {
    const server = createPaidServer({ title: 't', address, network: 'eip155:8453' })
    expect(() => server.paid({ amount: '1', name: 'x' }, () => 1)).toThrow(/AGENTI_FACILITATOR_URL/)
    expect(() => createPaidServer({ title: 't', address, network: 'eip155:84532' }).paid({ amount: '1', name: 'x' }, () => 1)).not.toThrow()
  })
  it('has no default payee and refuses the burned one', () => {
    expect(() => createPaidServer({ title: 't', address: '' })).toThrow(/required/)
    expect(() => createPaidServer({ title: 't', address: '0x40252CFDF8B20Ed757D61ff157719F33Ec332402' })).toThrow(/burned/)
    expect(() => make().paid({ amount: '1', name: 'x', address: '0x40252cfdf8b20ed757d61ff157719f33ec332402' }, () => 1)).toThrow(/burned/)
  })
  it('refuses bad prices, names and duplicates', () => {
    const server = make()
    for (const amount of ['0', '0.01', '$1', '-1']) expect(() => server.paid({ amount, name: 'x' }, () => 1)).toThrow(/whole number/)
    expect(() => server.paid({ amount: '1' }, (() => () => 1)())).toThrow(/Give the function a name/)
    server.paid({ amount: '1', name: 'x' }, () => 1)
    expect(() => server.paid({ amount: '1', name: 'x' }, () => 1)).toThrow(/Two paid functions/)
    expect(() => server.add(function plain() { return 1 })).toThrow(/not marked/)
  })
  it('describes itself to agents', async () => {
    const server = make()
    server.paid({ amount: '10000', name: 'forecast', description: 'Weather', input: z.object({ city: z.string() }) }, () => 1)
    const spec = (await (await server.app.request('/openapi.json')).json()) as { paths: Record<string, { post: { requestBody: unknown } }> }
    expect(spec.paths['/forecast']?.post.requestBody).toMatchObject({ content: { 'application/json': { schema: { required: ['city'] } } } })
    expect(await (await server.app.request('/.well-known/x402')).json()).toEqual({ version: 1, resources: ['POST /forecast'] })
  })
})
