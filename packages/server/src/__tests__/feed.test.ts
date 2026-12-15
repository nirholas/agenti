import { Script } from 'node:vm'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { emitEvent } from '@agenti/sdk'
import type { Balance } from '@agenti/core'
import { createPaidServer, feedProtocols, redactEvent } from '../index.js'
import type { FeedMessage, FeedOptions, RunningServer } from '../index.js'

const token = 'a-feed-token-for-tests-only-0123456789'
const wallet = { evm: '0x1111111111111111111111111111111111111111', solana: '11111111111111111111111111111111' }
let running: RunningServer | undefined
const sockets: WebSocket[] = []
afterEach(async () => { sockets.splice(0).forEach((s) => s.terminate()); await running?.close(); running = undefined })

async function start(feed: Partial<FeedOptions> = {}) {
  running = await createPaidServer({ title: 't', address: wallet.evm, feed: { token, ...feed } }).listen(0)
  return running
}
/** Connects and collects messages. Resolves with the HTTP status when refused. */
function connect(options: { token?: string; origin?: string; browser?: boolean; path?: string } = {}) {
  const url = `ws://127.0.0.1:${running?.port}${options.path ?? '/events'}`
  const headers: Record<string, string> = { ...(options.origin ? { origin: options.origin } : {}) }
  const t = options.token ?? token
  const ws = options.browser ? new WebSocket(url, feedProtocols(t), { headers }) : new WebSocket(url, { headers: { ...headers, ...(t ? { authorization: `Bearer ${t}` } : {}) } })
  sockets.push(ws)
  const messages: FeedMessage[] = []
  ws.on('message', (data) => messages.push(JSON.parse(String(data)) as FeedMessage))
  return new Promise<{ status: number; ws: WebSocket; messages: FeedMessage[] }>((resolve) => {
    ws.on('open', () => resolve({ status: 101, ws, messages }))
    ws.on('unexpected-response', (_req, res) => { res.resume(); resolve({ status: res.statusCode ?? 0, ws, messages }) })
    ws.on('error', () => {})
  })
}
async function until<T>(check: () => T | undefined, ms = 5000): Promise<T> {
  const end = Date.now() + ms
  for (;;) {
    const value = check()
    if (value) return value
    if (Date.now() > end) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 10))
  }
}

describe('who may connect', () => {
  it('needs the token, as a header or a subprotocol', async () => {
    await start()
    expect((await connect()).status).toBe(101)
    const browser = await connect({ browser: true })
    expect([browser.status, browser.ws.protocol]).toEqual([101, 'agenti.feed.v1'])
    expect((await connect({ token: 'wrong' })).status).toBe(401)
    expect((await connect({ token: '' })).status).toBe(401)
    expect((await connect({ token: 'wrong', browser: true })).status).toBe(401)
  })
  it('refuses other origins even with the token', async () => {
    const { port } = await start({ allowedOrigins: ['https://ops.example.com'] })
    expect((await connect({ origin: 'https://evil.example' })).status).toBe(403)
    expect((await connect({ origin: 'null' })).status).toBe(403)
    expect((await connect({ origin: 'https://ops.example.com' })).status).toBe(101)
    expect((await connect({ origin: `http://127.0.0.1:${port}` })).status).toBe(101)
  })
  it('refuses other paths, too many clients and a weak token', async () => {
    await start({ maxClients: 1 })
    expect((await connect({ path: '/other' })).status).toBe(404)
    expect((await connect()).status).toBe(101)
    expect((await connect()).status).toBe(503)
    await running?.close(); running = undefined
    await expect(start({ token: 'short' })).rejects.toThrow(/24 characters/)
  })
})

describe('what it sends', () => {
  it('streams events, redacts URLs, and replays history to late clients', async () => {
    await start()
    const first = await connect()
    emitEvent({ type: 'pay', url: 'https://user:pw@api.example.com/data?key=SECRET', amount: '10000', network: 'eip155:8453', ts: 1 })
    const message = await until(() => first.messages.find((m) => m.type === 'event'))
    expect(message).toMatchObject({ event: { url: 'https://api.example.com/data', amount: '10000' } })
    const late = await connect()
    expect(await until(() => late.messages.find((m) => m.type === 'hello'))).toMatchObject({ history: [{ type: 'pay', url: 'https://api.example.com/data' }] })
  })
  it('sends balances on connect and again after a payment', async () => {
    let reads = 0
    await start({ wallet, readBalances: async () => [{ token: 'USDC', amount: String(++reads), chain: 'base' } satisfies Balance] })
    const { messages } = await connect()
    const amounts = () => messages.flatMap((m) => (m.type === 'balances' ? [m.balances[0]?.amount] : []))
    await until(() => amounts().includes('1'))
    emitEvent({ type: 'pay', url: 'https://x.example/', amount: '1', network: 'eip155:8453', ts: 1 })
    await until(() => amounts().includes('2'))
  })
  it('reports a failed read without leaking the cause or inventing a zero', async () => {
    await start({ wallet, readBalances: async () => { throw new Error('https://rpc.example/?api-key=SECRET failed') } })
    const { messages } = await connect()
    const error = await until(() => messages.find((m) => m.type === 'balance_error'))
    expect(JSON.stringify(messages)).not.toContain('SECRET')
    expect(error).toMatchObject({ message: 'Balances could not be read' })
    expect(messages.some((m) => m.type === 'balances')).toBe(false)
  })
  it('hides unreadable URLs', () => {
    expect(redactEvent({ type: 'pay', url: 'nonsense?key=1', amount: '1', network: 'x', ts: 1 })).toMatchObject({ url: '(unreadable URL)' })
  })
})

it('serves the dashboard with a policy that allows only its own script', async () => {
  const { url } = await start()
  const res = await fetch(`${url}/dashboard`)
  const html = await res.text()
  expect(res.status).toBe(200)
  expect(res.headers.get('content-security-policy')).toMatch(/^default-src 'none'; script-src 'sha256-/)
  expect(html).not.toContain(token)
  // The inline script is a plain string in the source, so at least prove it parses.
  expect(() => new Script(/<script>([\s\S]*)<\/script>/.exec(html)?.[1] ?? 'missing(')).not.toThrow()
})
