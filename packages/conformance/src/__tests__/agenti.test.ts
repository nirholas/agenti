/**
 * agenti's own sellers and facilitator, put through the same attacks as any
 * other repo. The seller suites use the reference facilitator; the facilitator
 * suite talks to a fake JSON-RPC node that answers like USDC does for an empty
 * wallet, so nothing here touches a real chain.
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import express from 'express'
import { serve } from '@hono/node-server'
import { encodeErrorResult, parseAbi } from 'viem'
import { generatePrivateKey } from 'viem/accounts'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { z } from 'zod'
import { afterEach, describe, expect, it } from 'vitest'
import { paywall, mcpPaywall } from '@agenti/gateway'
import { withPaymentExpress } from '@agenti/sdk'
import { createPaidServer } from '@agenti/server'
import { createFacilitator } from '@agenti/facilitator'
import { startReferenceFacilitator } from '../x402/facilitator.js'
import { runFacilitatorSuite } from '../x402/facilitator-suite.js'
import { httpTransport, parseRoute } from '../x402/http.js'
import { mcpTransport } from '../x402/mcp.js'
import { formatReport } from '../x402/report.js'
import { runSellerSuite } from '../x402/seller-suite.js'
import type { CheckResult } from '../x402/types.js'

const PAY_TO = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'
const failing = (results: CheckResult[]): string[] => [...new Set(results.filter((r) => r.status === 'fail').map((r) => r.id))].sort()
const status = (results: CheckResult[], id: string): string | undefined => results.find((r) => r.id === id)?.status

const cleanup: Array<() => Promise<void>> = []
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()!()
})

async function listen(handler: Parameters<typeof createServer>[1]): Promise<string> {
  const server: Server = createServer(handler)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cleanup.push(() => new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections() }))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

async function referenceFacilitator() {
  const f = await startReferenceFacilitator()
  cleanup.push(() => f.close())
  return f
}

const routes = [parseRoute('GET /weather'), parseRoute('GET /premium')]

describe('agenti sellers', () => {
  it('@agenti/gateway paywall (HTTP)', async () => {
    const f = await referenceFacilitator()
    const app = express()
    app.use(paywall({ routes: { 'GET /weather': '$0.01', 'GET /premium': '$0.10' }, payTo: { evm: PAY_TO }, networks: ['base'], facilitator: f.url }))
    app.get('/weather', (_req, res) => { res.json({ report: 'sunny' }) })
    app.get('/premium', (_req, res) => { res.json({ report: 'premium' }) })
    const url = await listen(app)
    const results = await runSellerSuite(httpTransport(url, routes), f, { hangMs: 3_000 })
    expect(failing(results), formatReport('@agenti/gateway paywall', results)).toEqual([])
    expect(status(results, 'P1')).toBe('pass')
  })

  it('@agenti/gateway mcpPaywall (MCP)', async () => {
    const f = await referenceFacilitator()
    const pw = mcpPaywall({ payTo: { evm: PAY_TO }, networks: ['base'], facilitator: f.url })
    const server = new McpServer({ name: 'gateway-test', version: '1.0.0' })
    server.tool('forecast', 'Paid', { city: z.string().optional() }, pw.charge('forecast', '$0.01', async () => ({ content: [{ type: 'text', text: 'paid forecast' }] })))
    server.tool('deep', 'Paid', { city: z.string().optional() }, pw.charge('deep', '$0.10', async () => ({ content: [{ type: 'text', text: 'paid deep' }] })))
    const [a, b] = InMemoryTransport.createLinkedPair()
    await server.connect(a)
    const client = new Client({ name: 'conformance', version: '1.0.0' })
    await client.connect(b)
    cleanup.push(async () => { await client.close(); await server.close() })
    const results = await runSellerSuite(mcpTransport(client, [{ name: 'forecast' }, { name: 'deep' }]), f, { hangMs: 3_000 })
    expect(failing(results), formatReport('@agenti/gateway mcpPaywall', results)).toEqual([])
    expect(status(results, 'P1')).toBe('pass')
  })

  it('@agenti/sdk withPaymentExpress', async () => {
    const f = await referenceFacilitator()
    const app = express()
    const config = { address: PAY_TO, network: 'eip155:8453', facilitatorUrl: f.url }
    app.get('/weather', withPaymentExpress((_req, res) => { res.json({ report: 'sunny' }) }, { ...config, amount: '10000' }) as never)
    app.get('/premium', withPaymentExpress((_req, res) => { res.json({ report: 'premium' }) }, { ...config, amount: '100000' }) as never)
    const url = await listen(app)
    const results = await runSellerSuite(httpTransport(url, routes), f, { hangMs: 3_000 })
    const report = formatReport('@agenti/sdk withPaymentExpress', results)
    expect(failing(results), report).toEqual([])
    // Stricter than the official middleware: week-long authorizations and v1 payments are refused by the seller itself.
    for (const id of ['P1', 'W1', 'A8c', 'A10', 'A12', 'A13']) expect(status(results, id), `${id}\n${report}`).toBe('pass')
  })

  it('@agenti/server paid functions', async () => {
    const f = await referenceFacilitator()
    const paid = createPaidServer({ title: 'Test', address: PAY_TO, network: 'eip155:8453', facilitatorUrl: f.url })
    paid.paid({ amount: '10000', name: 'forecast', input: z.object({ city: z.string() }) }, async ({ city }) => ({ city, forecast: 'sunny' }))
    paid.paid({ amount: '100000', name: 'deep', input: z.object({ city: z.string() }) }, async ({ city }) => ({ city, forecast: 'very sunny' }))
    const running = await paid.listen(0)
    cleanup.push(() => running.close())
    const body = JSON.stringify({ city: 'Lisbon' })
    const results = await runSellerSuite(httpTransport(running.url, [parseRoute('POST /forecast', body), parseRoute('POST /deep', body)]), f, { hangMs: 3_000 })
    const report = formatReport('@agenti/server', results)
    expect(failing(results), report).toEqual([])
    expect(status(results, 'P1'), report).toBe('pass')
  })
})

/** A JSON-RPC node for one chain where every transferWithAuthorization reverts for lack of balance. */
async function emptyWalletRpc(chainId: number): Promise<string> {
  const data = encodeErrorResult({ abi: parseAbi(['error Error(string)']), errorName: 'Error', args: ['ERC20: transfer amount exceeds balance'] })
  return listen((req, res) => {
    let raw = ''
    req.on('data', (c: Buffer) => { raw += c.toString() })
    req.on('end', () => {
      const calls = JSON.parse(raw) as { id: number; method: string } | Array<{ id: number; method: string }>
      const answer = ({ id, method }: { id: number; method: string }) =>
        method === 'eth_chainId' ? { jsonrpc: '2.0', id, result: `0x${chainId.toString(16)}` }
          : method === 'eth_getTransactionCount' ? { jsonrpc: '2.0', id, result: '0x0' }
            : method === 'eth_call' || method === 'eth_estimateGas' ? { jsonrpc: '2.0', id, error: { code: 3, message: 'execution reverted: ERC20: transfer amount exceeds balance', data } }
              : { jsonrpc: '2.0', id, error: { code: -32601, message: `${method} is not modelled` } }
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(Array.isArray(calls) ? calls.map(answer) : answer(calls)))
    })
  })
}

describe('agenti facilitator', () => {
  it('@agenti/facilitator passes every check it can without a fork', async () => {
    const rpcUrls = { 'eip155:8453': await emptyWalletRpc(8453), 'eip155:84532': await emptyWalletRpc(84532) }
    const app = createFacilitator({ settlerPrivateKey: generatePrivateKey(), rpcUrls, networks: Object.keys(rpcUrls) })
    const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }) as Server
    await new Promise<void>((resolve) => server.once('listening', () => resolve()))
    cleanup.push(() => new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections() }))
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const results = await runFacilitatorSuite({ url, networks: Object.keys(rpcUrls), settle: true })
    const report = formatReport('@agenti/facilitator', results)
    expect(failing(results), report).toEqual([])
    expect(results.filter((r) => r.id === 'F2').map((r) => r.status), report).toEqual(['pass', 'pass'])
    expect(results.filter((r) => r.id === 'F5').map((r) => r.status), report).toEqual(['pass', 'pass'])
  })
})
