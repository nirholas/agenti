// Cases marked (loxley) are ported from github.com/nirholas/loxley packages/sdk/test/router.test.ts.
import { describe, expect, it } from 'vitest'
import type { PaymentPayload, PaymentRequirements } from '@x402/core/types'
import { FacilitatorRouter, RouterError, type RouterEvent, type RouterOptions } from '../facilitator-router.js'

const payload = { x402Version: 2 } as unknown as PaymentPayload
const requirements = { network: 'eip155:8453', scheme: 'exact' } as unknown as PaymentRequirements
const A = { url: 'https://a.test', priority: 0 }
const B = { url: 'https://b.test/', priority: 1 }

type Handler = () => Response | Promise<Response>
const refused = () => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect'), { code: 'ECONNREFUSED' }) })
const json = (body: unknown, status = 200) => Response.json(body, { status })

function setup(handlers: Record<string, Handler>, options: RouterOptions = {}, endpoints = [A, B]) {
  let clock = 0
  const calls: string[] = []
  const events: RouterEvent[] = []
  const router = new FacilitatorRouter(endpoints, {
    fetch: (async (input: string) => {
      const { host, pathname } = new URL(input)
      calls.push(host + pathname)
      const handler = handlers[host]
      if (!handler) throw refused()
      return handler()
    }) as unknown as typeof fetch,
    now: () => (clock += 10),
    onEvent: (event) => events.push(event),
    ...options,
  })
  return { router, calls, events, advance: (ms: number) => (clock += ms) }
}

describe('FacilitatorRouter', () => {
  it('fails over verify when the preferred facilitator is down (loxley)', async () => {
    const { router, events } = setup({ 'b.test': () => json({ isValid: true, payer: '0xp' }) })
    expect((await router.verify(payload, requirements)).isValid).toBe(true)
    expect(events.map((e) => `${e.type}:${e.facilitator}`)).toEqual(['attempt:a.test', 'failure:a.test', 'attempt:b.test', 'success:b.test'])
  })

  it('benches a facilitator after consecutive failures and brings it back (loxley)', async () => {
    const { router, advance } = setup({ 'b.test': () => json({ isValid: true }) }, { failureThreshold: 2, cooldownMs: 1000 })
    await router.verify(payload, requirements)
    await router.verify(payload, requirements)
    expect(router.candidates()).toEqual(['b.test'])
    advance(2000)
    expect(router.candidates()).toEqual(['a.test', 'b.test'])
  })

  it('moves a settle on only when the first facilitator was never reached', async () => {
    const { router, calls } = setup({ 'b.test': () => json({ success: true, transaction: '0xtx', network: 'eip155:8453' }) })
    expect((await router.settle(payload, requirements)).transaction).toBe('0xtx')
    expect(calls).toEqual(['a.test/settle', 'b.test/settle'])
  })

  it.each<[string, Handler]>([
    ['a timeout', () => Promise.reject(Object.assign(new Error('timeout'), { name: 'TimeoutError' }))],
    ['a dropped connection', () => Promise.reject(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }))],
    ['a gateway error', () => new Response('bad gateway', { status: 502 })],
    ['an unreadable answer', () => new Response('<html>')],
    ['an unknown error', () => Promise.reject(new Error('?'))],
  ])('never retries a settle after %s', async (_name, handler) => {
    const { router, calls } = setup({ 'a.test': handler, 'b.test': () => json({ success: true }) })
    const error = await router.settle(payload, requirements).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(RouterError)
    expect((error as RouterError).ambiguous).toBe(true)
    expect(calls).toEqual(['a.test/settle'])
  })

  it('passes a refusal on instead of shopping for a facilitator that accepts', async () => {
    const refusal = setup({ 'a.test': () => json({ isValid: false, invalidReason: 'bad' }, 400), 'b.test': () => json({ isValid: true }) })
    expect(await refusal.router.verify(payload, requirements)).toMatchObject({ isValid: false, invalidReason: 'bad' })
    expect(refusal.calls).toEqual(['a.test/verify'])
    const opaque = setup({ 'a.test': () => json({ error: 'no' }, 403), 'b.test': () => json({ isValid: true }) })
    await expect(opaque.router.verify(payload, requirements)).rejects.toThrow('refused verify: HTTP 403')
    expect(opaque.calls).toEqual(['a.test/verify'])
  })

  it('asks everyone again when all are benched (loxley)', async () => {
    const { router, calls } = setup({}, { failureThreshold: 1, cooldownMs: 1e9 })
    await expect(router.verify(payload, requirements)).rejects.toThrow('every facilitator')
    expect(router.candidates()).toEqual([])
    await expect(router.verify(payload, requirements)).rejects.toThrow('every facilitator')
    expect(calls).toHaveLength(4)
  })

  it('merges /supported and then skips facilitators that do not serve the network', async () => {
    const kind = (network: string) => ({ x402Version: 2, scheme: 'exact', network })
    const { router } = setup({
      'a.test': () => json({ kinds: [kind('eip155:1')], extensions: ['x'], signers: { 'eip155:*': ['0x1'] } }),
      'b.test': () => json({ kinds: [kind('eip155:8453'), kind('eip155:1')], extensions: ['x', 'y'], signers: { 'eip155:*': ['0x1', '0x2'] } }),
    })
    const supported = await router.getSupported()
    expect(supported.kinds).toHaveLength(2)
    expect(supported.extensions.sort()).toEqual(['x', 'y'])
    expect(supported.signers).toEqual({ 'eip155:*': ['0x1', '0x2'] })
    expect(router.candidates('eip155:8453')).toEqual(['b.test'])
  })

  it('rejects ambiguous configuration', () => {
    expect(() => new FacilitatorRouter([])).toThrow('at least one')
    expect(() => new FacilitatorRouter([A, A])).toThrow('share the name')
  })
})
