import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  PLUGINS, atomicAmount, configFromEnv, definePlugin, generateSite, parseLimit, stripeManifest, tool,
  toolJsonSchema, toJsonValue, validateManifest, validateRegistry,
} from '../index.js'
import type { PluginManifest } from '../index.js'

const manifest: PluginManifest = {
  name: 'demo', package: 'demo-plugin', version: '1.0.0', title: 'Demo', description: 'A demo.',
  capabilities: ['pay'],
  config: [{ key: 'apiKey', env: 'DEMO_KEY', required: true, secret: true, description: 'Key' }],
  tools: [
    { name: 'demo_read', description: 'Reads', movesFunds: false },
    { name: 'demo_send', description: 'Sends', movesFunds: true },
  ],
  limits: [], providerDocs: 'https://example.com',
}
const tools = (log: unknown[] = []) => [
  tool({ name: 'demo_read', input: z.object({}).strict(), execute: async () => 'ok' }),
  tool({ name: 'demo_send', input: z.object({ amount: atomicAmount }).strict(), execute: async ({ amount }) => { log.push(amount); return { amount } } }),
]

describe('definePlugin', () => {
  it('runs a read tool without an authorizer', async () => {
    await expect(definePlugin(manifest, tools()).call('demo_read', undefined)).resolves.toBe('ok')
  })
  it('refuses a fund-moving tool without an authorizer, and never runs it', async () => {
    const log: unknown[] = []
    await expect(definePlugin(manifest, tools(log)).call('demo_send', { amount: '5' })).rejects.toThrow(/no authorizer/)
    expect(log).toEqual([])
  })
  it('hands the authorizer the validated input and honours a refusal', async () => {
    const log: unknown[] = []
    const plugin = definePlugin(manifest, tools(log))
    const seen: unknown[] = []
    await plugin.call('demo_send', { amount: '5' }, { authorize: (intent) => { seen.push(intent) } })
    expect(seen).toEqual([{ plugin: 'demo', tool: 'demo_send', input: { amount: 5n } }])
    await expect(plugin.call('demo_send', { amount: '6' }, { authorize: async () => { throw new Error('over budget') } })).rejects.toThrow('over budget')
    expect(log).toEqual([5n])
  })
  it('rejects bad input before asking the authorizer', async () => {
    let asked = 0
    const plugin = definePlugin(manifest, tools())
    for (const amount of ['0', '-1', '1.5', '1e3', 5, '']) {
      await expect(plugin.call('demo_send', { amount }, { authorize: () => { asked++ } })).rejects.toThrow(/invalid input/)
    }
    expect(asked).toBe(0)
  })
  it('refuses to build when tools and manifest disagree', () => {
    expect(() => definePlugin(manifest, tools().slice(0, 1))).toThrow(/do not match the manifest/)
  })
  it('exposes input as JSON Schema', () => {
    expect(toolJsonSchema(definePlugin(manifest, tools()), 'demo_send')).toMatchObject({ type: 'object', required: ['amount'], properties: { amount: { type: 'string' } } })
  })
})

describe('helpers', () => {
  it('names missing variables but no values', () => {
    expect(() => configFromEnv(manifest, {})).toThrow(/set DEMO_KEY/)
    expect(configFromEnv(manifest, { DEMO_KEY: ' k ' })).toEqual({ apiKey: 'k' })
  })
  it('parses limits strictly', () => {
    expect(parseLimit('demo', 'max', '100')).toBe(100n)
    expect(parseLimit('demo', 'max', undefined)).toBeUndefined()
    for (const bad of ['0', '-1', '1.5', 'abc', '', 0n]) expect(() => parseLimit('demo', 'max', bad)).toThrow(/whole number/)
  })
  it('makes bigints JSON safe', () => {
    expect(JSON.stringify(toJsonValue({ a: 1n, b: [2n, { c: 3n }] }))).toBe('{"a":"1","b":["2",{"c":"3"}]}')
  })
})

describe('registry', () => {
  it('ships only valid, non-colliding manifests', () => {
    expect(validateRegistry([...PLUGINS])).toEqual({ ok: true, problems: [] })
    expect(PLUGINS.map((p) => p.name)).toEqual(['stripe', 'bitrefill', 'uniswap', 'bridge', 'paypal', 'lightning'])
  })
  it('reports collisions and bad entries', () => {
    expect(validateRegistry([stripeManifest, stripeManifest]).problems.join()).toContain('declared by both')
    expect(validateManifest({ ...manifest, providerDocs: 'javascript:alert(1)' }).ok).toBe(false)
    expect(validateManifest({ ...manifest, tools: [{ name: 'other_send', description: 'x', movesFunds: true }] }).ok).toBe(false)
  })
  it('escapes plugin text and has no scripts', () => {
    const html = generateSite([{ ...manifest, title: '<script>alert(1)</script>' }])['index.html']
    expect(html).not.toContain('<script')
    expect(html).toContain('&lt;script&gt;')
  })
  it('writes the same data as JSON', () => {
    const site = generateSite(PLUGINS)
    expect(JSON.parse(site['registry.json']).plugins).toHaveLength(PLUGINS.length)
    for (const p of PLUGINS) expect(site['index.html']).toContain(p.package)
  })
})
