import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { describe, expect, it } from 'vitest'
import { loadPlugins } from '../plugins.js'
import { createServer } from '../server.js'

const none = (): undefined => undefined
const LIGHTNING = { AGENTI_PLUGINS: 'lightning', NWC_URL: `nostr+walletconnect://${'a'.repeat(64)}?relay=wss://relay.example&secret=${'b'.repeat(64)}`, LIGHTNING_MAX_PAYMENT_SATS: '100' }
// First example invoice of the BOLT11 specification.
const INVOICE = 'lnbc1pvjluezsp5zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zygspp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdpl2pkx2ctnv5sxxmmwwd5kgetjypeh2ursdae8g6twvus8g6rfwvs8qun0dfjkxaq9qrsgq357wnc5r2ueh7ck6q93dj32dlqnls087fxdwk8qakdyafkq3yap9us6v52vjjsrvywa6rt52cm9r9zqt8r2t7mlcwspyetp5h2tztugp9lfyql'

async function connect(env: NodeJS.ProcessEnv) {
  const server = createServer({ policy: null, budget: null, plugins: await loadPlugins(none, env) })
  const client = new Client({ name: 'plugins-test', version: '1.0.0' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(b), client.connect(a)])
  return client
}

describe('MCP plugins', () => {
  it('loads nothing unless asked', async () => {
    expect((await loadPlugins(none, {})).plugins).toEqual([])
  })

  it('names what is wrong with a bad setup', async () => {
    await expect(loadPlugins(none, { AGENTI_PLUGINS: 'venmo' })).rejects.toThrow(/unknown plugin "venmo"/)
    await expect(loadPlugins(none, { AGENTI_PLUGINS: 'stripe' })).rejects.toThrow(/STRIPE_SECRET_KEY/)
    await expect(loadPlugins(none, { ...LIGHTNING, AGENTI_PLUGIN_FUND_TOOLS: 'stripe_create_payout' })).rejects.toThrow(/not a fund-moving tool/)
  })

  it('refuses a fund-moving tool the operator did not allow', async () => {
    const client = await connect(LIGHTNING)
    const result = await client.callTool({ name: 'lightning_pay_invoice', arguments: { invoice: INVOICE, maxMsat: '1000' } })
    expect(result.isError).toBe(true)
    expect((result.content as Array<{ text: string }>)[0]?.text).toContain('AGENTI_PLUGIN_FUND_TOOLS')
  })

  it('runs read-only tools and advertises their schema', async () => {
    const client = await connect(LIGHTNING)
    const tool = (await client.listTools()).tools.find((t) => t.name === 'lightning_decode_invoice')
    expect(tool?.inputSchema.required).toContain('invoice')
    const result = await client.callTool({ name: 'lightning_decode_invoice', arguments: { invoice: INVOICE } })
    expect(result.isError).not.toBe(true)
  })
})
