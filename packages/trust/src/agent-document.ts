/**
 * `/.well-known/agent.json`: an A2A agent card plus what the agent charges for,
 * which wallets it is paid on and which on-chain identity it has.
 */

import type { AgentCard } from '@agenti/a2a'
import { buildWellKnown, getERC8004Chain, type RouteSpec } from '@agenti/sdk'
import type { DIDDocument } from 'did-resolver'
import { Hono } from 'hono'
import { normalizeNetwork, STABLE_ASSETS } from './assets.js'
import { safeFetchJson, type SafeFetchOptions } from './safe-fetch.js'
import { parseAccountId, requireWallet, sameWallet, signingText, verifyWalletSignature, type WalletSigner } from './wallet.js'

export interface PaymentOption {
  scheme: string
  /** CAIP-2 id. */
  network: string
  asset: string
  /** Atomic units, as a decimal string. */
  amount: string
  payTo: string
}

export interface PaidEndpoint {
  method: string
  url: string
  description?: string
  inputSchema?: Record<string, unknown>
  accepts: PaymentOption[]
}

/** An ERC-8004 identity: `agentRegistry` is `eip155:<chain id>:<identity registry>`. */
export interface AgentRegistration {
  agentId: string
  agentRegistry: string
}

export interface AgentDocument extends AgentCard {
  payments: {
    x402Version: 2
    /** CAIP-10 accounts the agent is paid on. */
    accounts: string[]
    endpoints: PaidEndpoint[]
  }
  registrations: AgentRegistration[]
  did?: string
  /** Signature by one of `payments.accounts`, over this document without `proof`. */
  proof?: { account: string; signature: string }
}

const DOCUMENT_PURPOSE = 'agent document'
const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])

/** Registration reference for an agent on a chain, in the form the ERC-8004 spec uses. */
export function agentRegistration(agentId: bigint, chain: string | number): AgentRegistration {
  const { viemChain, contracts } = getERC8004Chain(chain)
  return { agentId: agentId.toString(), agentRegistry: `eip155:${viemChain.id}:${contracts.identity}` }
}

function optionFor(payment: { amount: string; token?: string; network?: string; address: string }): PaymentOption {
  const network = normalizeNetwork(payment.network ?? 'eip155:8453')
  const asset = payment.token ?? STABLE_ASSETS.find((a) => a.network === network)?.asset
  if (!asset) throw new Error(`Set "token" for ${network}: there is no default asset there`)
  return { scheme: 'exact', network, asset, amount: payment.amount, payTo: payment.address }
}

/**
 * Build the document from the same route list `withDiscoveryExpress` and
 * `buildOpenAPI` take, so the prices shown are the prices charged.
 */
export function buildAgentDocument(params: {
  card: AgentCard
  routes: RouteSpec[]
  /** Public origin the routes are served from. Defaults to the origin of `card.url`. */
  baseUrl?: string
  registrations?: AgentRegistration[]
  did?: string
}): AgentDocument {
  const origin = new URL(params.baseUrl ?? params.card.url).origin
  const endpoints: PaidEndpoint[] = []
  for (const route of params.routes) {
    if (!('payment' in route)) continue
    const description = route.description ?? route.summary ?? route.payment.description
    endpoints.push({
      method: route.method,
      url: new URL(route.path, origin).href,
      ...(description ? { description } : {}),
      ...(route.inputSchema ? { inputSchema: route.inputSchema } : {}),
      accepts: [optionFor(route.payment)],
    })
  }
  const accounts = [...new Set(endpoints.flatMap((e) => e.accepts.map((a) => `${a.network}:${requireWallet(a.payTo, 'payment address').address}`)))]
  return parseAgentDocument(
    {
      ...params.card,
      payments: { x402Version: 2, accounts, endpoints },
      registrations: params.registrations ?? [],
      ...(params.did ? { did: params.did } : {}),
    },
    origin,
  )
}

function withoutProof(document: AgentDocument): Omit<AgentDocument, 'proof'> {
  const { proof: _proof, ...rest } = document
  return rest
}

/** Sign the document with one of the wallets it lists, so readers know the wallet agreed to it. */
export async function signAgentDocument(document: AgentDocument, signer: WalletSigner): Promise<AgentDocument> {
  const account = document.payments.accounts.find((id) => sameWallet(parseAccountId(id)?.address, signer.address))
  if (!account) throw new Error(`${signer.address} is not one of the accounts in this document`)
  const body = withoutProof(document)
  return { ...body, proof: { account, signature: await signer.signMessage(signingText(DOCUMENT_PURPOSE, body)) } }
}

/** True when the document is signed by one of its own payment accounts. */
export async function verifyAgentDocument(document: AgentDocument): Promise<boolean> {
  const { proof } = document
  if (!proof || !document.payments.accounts.includes(proof.account)) return false
  const account = parseAccountId(proof.account)
  if (!account) return false
  return verifyWalletSignature({ address: account.address, message: signingText(DOCUMENT_PURPOSE, withoutProof(document)), signature: proof.signature })
}

// ─── Parsing ─────────────────────────────────────────────────────────────────

const bad = (message: string): never => {
  throw new Error(`Invalid agent document: ${message}`)
}

function record(value: unknown, field: string): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : bad(`${field} must be an object`)
}

function text(value: unknown, field: string, max: number): string {
  return typeof value === 'string' && value.length > 0 && value.length <= max ? value : bad(`${field} must be text of 1 to ${max} characters`)
}

function list(value: unknown, field: string, max: number): unknown[] {
  return Array.isArray(value) && value.length <= max ? value : bad(`${field} must be a list of at most ${max}`)
}

export function parsePaymentOption(value: unknown, field: string): PaymentOption {
  const option = record(value, field)
  const network = text(option['network'], `${field}.network`, 64)
  const payTo = text(option['payTo'], `${field}.payTo`, 64)
  const amount = text(option['amount'], `${field}.amount`, 40)
  if (!/^\d+$/.test(amount)) bad(`${field}.amount must be a whole number in atomic units`)
  if (!parseAccountId(`${network}:${payTo}`)) bad(`${field}.payTo is not an account on ${network}`)
  return { scheme: text(option['scheme'], `${field}.scheme`, 32), network, asset: text(option['asset'], `${field}.asset`, 64), amount, payTo }
}

/**
 * Validate a document fetched from `origin`. Paid endpoints must live on that
 * origin: a site may price its own routes, not someone else's.
 */
export function parseAgentDocument(input: unknown, origin: string): AgentDocument {
  const doc = record(input, 'document')
  text(doc['name'], 'name', 200)
  text(doc['description'], 'description', 4000)
  text(doc['url'], 'url', 2000)
  text(doc['version'], 'version', 64)
  const capabilities = record(doc['capabilities'], 'capabilities')
  list(capabilities['extensions'] ?? [], 'capabilities.extensions', 50)

  const payments = record(doc['payments'], 'payments')
  if (payments['x402Version'] !== 2) bad('payments.x402Version must be 2')
  const accounts = list(payments['accounts'], 'payments.accounts', 50).map((id) => {
    if (!parseAccountId(id)) bad('payments.accounts must hold CAIP-10 account ids')
    return id as string
  })
  const endpoints = list(payments['endpoints'], 'payments.endpoints', 500).map((value, i): PaidEndpoint => {
    const field = `payments.endpoints[${i}]`
    const endpoint = record(value, field)
    const method = text(endpoint['method'], `${field}.method`, 10)
    if (!METHODS.has(method)) bad(`${field}.method is not supported`)
    const url = text(endpoint['url'], `${field}.url`, 2000)
    if (!URL.canParse(url) || new URL(url).origin !== origin) bad(`${field}.url must be on ${origin}`)
    const accepts = list(endpoint['accepts'], `${field}.accepts`, 20).map((option, j) => parsePaymentOption(option, `${field}.accepts[${j}]`))
    if (accepts.length === 0) bad(`${field}.accepts is empty`)
    for (const option of accepts) {
      const known = accounts.some((id) => {
        const account = parseAccountId(id)
        return account?.network === option.network && sameWallet(account.address, option.payTo)
      })
      if (!known) bad(`${field} pays ${option.payTo}, which is not in payments.accounts`)
    }
    return {
      method,
      url,
      ...(endpoint['description'] !== undefined ? { description: text(endpoint['description'], `${field}.description`, 4000) } : {}),
      ...(endpoint['inputSchema'] !== undefined ? { inputSchema: record(endpoint['inputSchema'], `${field}.inputSchema`) } : {}),
      accepts,
    }
  })
  const registrations = list(doc['registrations'] ?? [], 'registrations', 50).map((value, i): AgentRegistration => {
    const entry = record(value, `registrations[${i}]`)
    const agentId = String(entry['agentId'])
    const agentRegistry = text(entry['agentRegistry'], `registrations[${i}].agentRegistry`, 100)
    if (!/^\d{1,78}$/.test(agentId) || parseAccountId(agentRegistry)?.rail !== 'evm') bad(`registrations[${i}] is not an ERC-8004 reference`)
    return { agentId, agentRegistry }
  })
  if (doc['did'] !== undefined) text(doc['did'], 'did', 500)
  if (doc['proof'] !== undefined) {
    const proof = record(doc['proof'], 'proof')
    text(proof['account'], 'proof.account', 200)
    text(proof['signature'], 'proof.signature', 400)
  }
  return { ...(doc as unknown as AgentDocument), payments: { x402Version: 2, accounts, endpoints }, registrations }
}

/**
 * Hono app that serves the document and the other discovery files built from it:
 * `agent.json`, `agent-card.json` (the current A2A name), `agent-registration.json`
 * (ERC-8004 domain proof), `x402` and, when given, `did.json`.
 */
export function createWellKnownApp(document: AgentDocument, options: { routes?: RouteSpec[]; didDocument?: DIDDocument } = {}): Hono {
  const files: Record<string, unknown> = {
    'agent.json': document,
    'agent-card.json': document,
    'agent-registration.json': { registrations: document.registrations },
    x402: options.routes
      ? buildWellKnown(options.routes)
      : { version: 1, resources: document.payments.endpoints.map((e) => `${e.method} ${new URL(e.url).pathname}`) },
    ...(options.didDocument ? { 'did.json': options.didDocument } : {}),
  }
  const app = new Hono()
  for (const [name, body] of Object.entries(files)) {
    const payload = JSON.stringify(body)
    app.get(`/.well-known/${name}`, (c) =>
      c.body(payload, 200, {
        'content-type': name === 'did.json' ? 'application/did+json' : 'application/json',
        'cache-control': 'public, max-age=300',
        'access-control-allow-origin': '*',
      }),
    )
  }
  return app
}

export interface FetchedAgentDocument {
  origin: string
  document: AgentDocument
  /** The document is signed by one of its own payment accounts. */
  signed: boolean
}

/**
 * Fetch and validate an agent's document. Private addresses, non-https URLs,
 * oversized bodies and redirects off the host are refused.
 */
export async function fetchAgentDocument(site: string, options: SafeFetchOptions = {}): Promise<FetchedAgentDocument> {
  const { origin } = new URL(site)
  const { url, json } = await safeFetchJson(`${origin}/.well-known/agent.json`, options)
  if (new URL(url).origin !== origin) throw new Error(`${origin} redirected its agent document to ${new URL(url).origin}`)
  const document = parseAgentDocument(json, origin)
  if (document.proof && !(await verifyAgentDocument(document))) throw new Error(`The agent document at ${origin} has a bad signature`)
  return { origin, document, signed: document.proof !== undefined }
}

/**
 * ERC-8004 endpoint check: does this site claim the given agent in
 * `/.well-known/agent-registration.json`?
 */
export async function siteClaimsAgent(site: string, agent: AgentRegistration, options: SafeFetchOptions = {}): Promise<boolean> {
  const { origin } = new URL(site)
  const { url, json } = await safeFetchJson(`${origin}/.well-known/agent-registration.json`, options)
  if (new URL(url).origin !== origin) return false
  const registrations = (json as { registrations?: unknown } | null)?.registrations
  return (
    Array.isArray(registrations) &&
    registrations.some((r: Partial<AgentRegistration> | null) =>
      String(r?.agentId) === agent.agentId && String(r?.agentRegistry).toLowerCase() === agent.agentRegistry.toLowerCase())
  )
}
