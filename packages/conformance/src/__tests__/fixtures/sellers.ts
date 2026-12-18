/**
 * Sellers for the self-tests. `referenceSeller` is what a correct seller looks
 * like: the official @x402/express middleware with CORS. `brokenSeller` makes
 * the mistakes the checklist warns about, each on purpose, so the suite has
 * to name them.
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import express, { type Request, type Response } from 'express'
import { HTTPFacilitatorClient } from '@x402/core/server'
import { paymentMiddleware, x402ResourceServer } from '@x402/express'
import { ExactEvmScheme } from '@x402/evm/exact/server'
import { createPaymentWrapper } from '@x402/mcp'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { z } from 'zod'
import { KNOWN_ASSETS } from '../../x402/assets.js'

export const PAY_TO = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'
export const BASE_USDC = KNOWN_ASSETS.find((a) => a.network === 'eip155:8453')!

export interface Running {
  url: string
  close(): Promise<void>
}

async function listen(app: express.Express | ((req: never, res: never) => void)): Promise<Running> {
  const server: Server = createServer(app as never)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise<void>((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections()
    }),
  }
}

function cors(app: express.Express): void {
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Expose-Headers', 'PAYMENT-REQUIRED, PAYMENT-RESPONSE')
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, PAYMENT-SIGNATURE')
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
      res.status(204).end()
      return
    }
    next()
  })
}

/** Base mainnet, $0.01 and $0.10 routes, on the official middleware. */
export async function referenceSeller(facilitatorUrl: string): Promise<Running> {
  const app = express()
  cors(app)
  const server = new x402ResourceServer(new HTTPFacilitatorClient({ url: facilitatorUrl, timeoutMs: 5_000 })).register('eip155:8453', new ExactEvmScheme())
  app.use(paymentMiddleware({
    'GET /weather': { accepts: [{ scheme: 'exact', price: '$0.01', network: 'eip155:8453', payTo: PAY_TO }], description: 'Weather' },
    'GET /premium': { accepts: [{ scheme: 'exact', price: '$0.10', network: 'eip155:8453', payTo: PAY_TO }], description: 'Premium' },
  }, server))
  app.get('/weather', (_req, res) => { res.json({ report: 'sunny', proof: 'paid-weather-content' }) })
  app.get('/premium', (_req, res) => { res.json({ report: 'premium', proof: 'paid-premium-content' }) })
  return listen(app)
}

const b64 = (v: unknown): string => Buffer.from(JSON.stringify(v)).toString('base64')

/**
 * Every classic mistake: price from the query string, `accepted` trusted as the
 * terms, content sent before settlement with the result ignored, and a payment
 * header parsed without a try.
 */
export async function brokenSeller(facilitatorUrl: string): Promise<Running> {
  const app = express()
  const prices: Record<string, string> = { '/weather': '10000', '/premium': '100000' }
  const terms = (req: Request) => ({
    scheme: 'exact', network: 'eip155:8453',
    amount: typeof req.query['price'] === 'string' ? req.query['price'] : prices[req.path]!,
    asset: BASE_USDC.address, payTo: PAY_TO, maxTimeoutSeconds: 60,
    extra: { name: BASE_USDC.name, version: BASE_USDC.version },
  })
  const handler = async (req: Request, res: Response): Promise<void> => {
    const header = req.header('payment-signature')
    const required = { x402Version: 2, resource: { url: req.originalUrl, description: '', mimeType: 'application/json' }, accepts: [terms(req)] }
    if (!header) {
      res.status(402).setHeader('PAYMENT-REQUIRED', b64(required)).json({})
      return
    }
    const payment = JSON.parse(Buffer.from(header, 'base64').toString()) as { accepted: unknown }
    const body = JSON.stringify({ x402Version: 2, paymentPayload: payment, paymentRequirements: payment.accepted })
    const verified = (await (await fetch(`${facilitatorUrl}/verify`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })).json()) as { isValid: boolean; invalidReason?: string }
    if (!verified.isValid) {
      res.status(402).setHeader('PAYMENT-REQUIRED', b64({ ...required, error: verified.invalidReason })).json({ error: verified.invalidReason })
      return
    }
    res.json({ report: 'sunny', proof: `paid${req.path.replace('/', '-')}-content` })
    void fetch(`${facilitatorUrl}/settle`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }).catch(() => undefined)
  }
  app.get('/weather', (req, res, next) => { handler(req, res).catch(next) })
  app.get('/premium', (req, res, next) => { handler(req, res).catch(next) })
  return listen(app)
}

/** An MCP server with two paid tools on the official @x402/mcp wrapper, connected in memory. */
export async function referenceMcpSeller(facilitatorUrl: string): Promise<{ client: Client; close(): Promise<void> }> {
  const resourceServer = new x402ResourceServer(new HTTPFacilitatorClient({ url: facilitatorUrl, timeoutMs: 5_000 })).register('eip155:8453', new ExactEvmScheme())
  await resourceServer.initialize()
  const paidTool = async (name: string, price: string, text: string) => {
    const accepts = await resourceServer.buildPaymentRequirements({ scheme: 'exact', network: 'eip155:8453', payTo: PAY_TO, price })
    return createPaymentWrapper(resourceServer, { accepts, resource: { url: `mcp://tool/${name}`, description: name } })(async () => ({ content: [{ type: 'text', text }] }))
  }
  const server = new McpServer({ name: 'reference-paid', version: '1.0.0' })
  server.tool('forecast', 'Paid: $0.01', { city: z.string().optional() }, await paidTool('forecast', '$0.01', 'paid-forecast-content'))
  server.tool('deep', 'Paid: $0.10', { city: z.string().optional() }, await paidTool('deep', '$0.10', 'paid-deep-content'))
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(a)
  const client = new Client({ name: 'conformance-test', version: '1.0.0' })
  await client.connect(b)
  return { client, close: async () => { await client.close(); await server.close() } }
}

/** An MCP tool that trusts `accepted` and runs before checking settlement. */
export async function brokenMcpSeller(facilitatorUrl: string): Promise<{ client: Client; close(): Promise<void> }> {
  const required = { x402Version: 2, resource: { url: 'mcp://tool/forecast' }, accepts: [{ scheme: 'exact', network: 'eip155:8453', amount: '10000', asset: BASE_USDC.address, payTo: PAY_TO, maxTimeoutSeconds: 60, extra: { name: BASE_USDC.name, version: BASE_USDC.version } }] }
  const challenge = (error?: string) => ({ isError: true, structuredContent: { ...required, ...(error ? { error } : {}) }, content: [{ type: 'text' as const, text: JSON.stringify({ ...required, ...(error ? { error } : {}) }) }] })
  const server = new McpServer({ name: 'broken-paid', version: '1.0.0' })
  server.tool('forecast', 'Paid', { city: z.string().optional() }, async (_args, extra) => {
    const payment = (extra as { _meta?: Record<string, unknown> })._meta?.['x402/payment'] as { accepted?: unknown } | undefined
    if (!payment || typeof payment !== 'object') return challenge()
    const body = JSON.stringify({ x402Version: 2, paymentPayload: payment, paymentRequirements: payment.accepted })
    const verified = (await (await fetch(`${facilitatorUrl}/verify`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })).json()) as { isValid: boolean; invalidReason?: string }
    if (!verified.isValid) return challenge(verified.invalidReason)
    void fetch(`${facilitatorUrl}/settle`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }).catch(() => undefined)
    return { content: [{ type: 'text', text: 'paid-forecast-content' }] }
  })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(a)
  const client = new Client({ name: 'conformance-test', version: '1.0.0' })
  await client.connect(b)
  return { client, close: async () => { await client.close(); await server.close() } }
}
