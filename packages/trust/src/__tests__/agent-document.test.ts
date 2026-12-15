import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import type { RouteSpec } from '@agenti/sdk'
import { agentRegistration, buildAgentDocument, createWellKnownApp, fetchAgentDocument, parseAgentDocument, signAgentDocument, siteClaimsAgent, verifyAgentDocument } from '../agent-document.js'
import { newSigner, USDC } from './helpers.js'

const signer = newSigner()
const routes: RouteSpec[] = [
  { path: '/quote', method: 'POST', summary: 'A quote', payment: { amount: '10000', address: signer.address } },
  { path: '/health', method: 'GET' },
]
const card = (url: string) => ({ name: 'Quote agent', description: 'Quotes', url, version: '1.0.0', capabilities: { extensions: [] } })

let server: Server | undefined
afterEach(() => void server?.close())

async function serve(build: (origin: string) => ReturnType<typeof createWellKnownApp> | Promise<ReturnType<typeof createWellKnownApp>>): Promise<string> {
  let app: ReturnType<typeof createWellKnownApp>
  server = createServer(async (req, res) => {
    const reply = await app.request(req.url ?? '/')
    res.writeHead(reply.status, Object.fromEntries(reply.headers)).end(await reply.text())
  })
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  app = await build(origin)
  return origin
}

describe('agent.json', () => {
  it('lists the paid routes at the prices the gate charges', () => {
    const doc = buildAgentDocument({ card: card('https://agent.example'), routes })
    expect(doc.payments.endpoints).toEqual([{
      method: 'POST', url: 'https://agent.example/quote', description: 'A quote',
      accepts: [{ scheme: 'exact', network: 'eip155:8453', asset: USDC, amount: '10000', payTo: signer.address }],
    }])
    expect(doc.payments.accounts).toEqual([`eip155:8453:${signer.address}`])
  })

  it('serves, fetches and verifies over HTTP', async () => {
    const registration = agentRegistration(7n, 'base')
    const origin = await serve(async (url) =>
      createWellKnownApp(await signAgentDocument(buildAgentDocument({ card: card(url), routes, registrations: [registration] }), signer), { routes }))
    const fetched = await fetchAgentDocument(`${origin}/anything`, { allowPrivate: true })
    expect(fetched).toMatchObject({ origin, signed: true })
    expect(await siteClaimsAgent(origin, registration, { allowPrivate: true })).toBe(true)
    expect(await siteClaimsAgent(origin, agentRegistration(8n, 'base'), { allowPrivate: true })).toBe(false)
    await expect(fetchAgentDocument(origin)).rejects.toThrow(/https/)
  })

  it('refuses a changed document and a signer it does not list', async () => {
    const doc = await signAgentDocument(buildAgentDocument({ card: card('https://agent.example'), routes }), signer)
    expect(await verifyAgentDocument(doc)).toBe(true)
    expect(await verifyAgentDocument({ ...doc, description: 'Other' })).toBe(false)
    await expect(signAgentDocument(doc, newSigner())).rejects.toThrow(/not one of the accounts/)
  })

  it('refuses endpoints on other sites, unlisted payees and bad amounts', () => {
    const doc = buildAgentDocument({ card: card('https://agent.example'), routes })
    const change = (edit: (d: any) => void) => {
      const copy = structuredClone(doc)
      edit(copy)
      return () => parseAgentDocument(copy, 'https://agent.example')
    }
    expect(change(() => {})).not.toThrow()
    expect(change((d) => (d.payments.endpoints[0].url = 'https://other.example/quote'))).toThrow(/must be on/)
    expect(change((d) => (d.payments.endpoints[0].accepts[0].payTo = newSigner().address))).toThrow(/not in payments.accounts/)
    expect(change((d) => (d.payments.endpoints[0].accepts[0].amount = '1.5'))).toThrow(/whole number/)
    expect(change((d) => delete d.payments)).toThrow(/payments/)
  })
})
