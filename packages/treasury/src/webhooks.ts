import { randomUUID } from 'node:crypto'
import { lookup as dnsLookup } from 'node:dns'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import { Webhook } from 'standardwebhooks'
import { onAgentiEvent } from '@agenti/sdk'

export type WebhookEventType = 'payment.sent' | 'payment.received' | 'balance.low' | 'earn'

export interface WebhookEvent<T = Record<string, unknown>> {
  /** Stays the same across retries. Receivers should use it to ignore repeats. */
  id: string
  type: WebhookEventType
  timestamp: string
  data: T
}

export interface WebhookEndpoint {
  url: string
  /** Shared secret in Standard Webhooks form: "whsec_" followed by base64. */
  secret: string
  /** Only send these events. Default: all. */
  events?: WebhookEventType[]
}

export interface DeliveryResult {
  url: string
  eventId: string
  delivered: boolean
  attempts: number
  status?: number
  error?: string
}

export interface WebhookOptions {
  endpoints: WebhookEndpoint[]
  /** Total tries, including the first. Default 5. */
  maxAttempts?: number
  /** First wait between tries. It doubles each time, with jitter. Default 1 second. */
  retryBaseMs?: number
  timeoutMs?: number
  /** Allow http and private addresses. Only for local development. */
  allowPrivateNetworks?: boolean
  /** Told about every delivery that ended, including the ones that gave up. Keep failures here if you must not lose them. */
  onResult?: (result: DeliveryResult, event: WebhookEvent) => void
  sleep?: (ms: number) => Promise<void>
}

const blocked = new BlockList()
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(net, bits, 'ipv4')
// Only 2000::/3 is public IPv6. These are the ranges inside it that can wrap a private IPv4 address or are reserved.
const publicV6 = new BlockList()
publicV6.addSubnet('2000::', 3, 'ipv6')
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16]] as const) blocked.addSubnet(net, bits, 'ipv6')

/** True for addresses on the public internet. Loopback, private, link-local and wrapped addresses are not. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address)
  if (family === 4) return !blocked.check(address, 'ipv4')
  if (family === 6) return publicV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6')
  return false
}

/** Resolves a name and refuses it when any answer is private. The socket then uses the checked address, so DNS cannot change in between. */
const publicLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, '', 0)
    const bad = addresses.find((a) => !isPublicAddress(a.address))
    if (bad || addresses.length === 0) return callback(new Error(`${hostname} resolves to a private address`), '', 0)
    if (options.all) return callback(null, addresses)
    callback(null, addresses[0]!.address, addresses[0]!.family)
  })
}

export class WebhookDispatcher {
  private readonly endpoints: Array<{ endpoint: WebhookEndpoint; signer: Webhook }>

  constructor(private readonly options: WebhookOptions) {
    this.endpoints = options.endpoints.map((endpoint) => {
      assertEndpointUrl(endpoint.url, options.allowPrivateNetworks ?? false)
      if (!endpoint.secret) throw new Error(`The webhook endpoint ${endpoint.url} needs a secret`)
      return { endpoint, signer: new Webhook(endpoint.secret) }
    })
  }

  /** Send an event to every endpoint that wants it. Resolves when all deliveries ended; never rejects. */
  async send(type: WebhookEventType, data: Record<string, unknown>): Promise<DeliveryResult[]> {
    const event: WebhookEvent = { id: `evt_${randomUUID()}`, type, timestamp: new Date().toISOString(), data }
    const body = JSON.stringify(event, (_key, value: unknown) => (typeof value === 'bigint' ? value.toString() : value))
    const wanted = this.endpoints.filter(({ endpoint }) => !endpoint.events || endpoint.events.includes(type))
    return Promise.all(
      wanted.map(async ({ endpoint, signer }) => {
        const result = await this.deliver(endpoint, signer, event.id, body)
        try {
          this.options.onResult?.(result, event)
        } catch {
          // A broken listener must not stop other deliveries.
        }
        return result
      }),
    )
  }

  /**
   * Forward agenti SDK events: payments become `payment.sent`, and a balance
   * check that finds a token under its limit becomes `balance.low`, once per
   * drop. Keys of `lowBalance` are "TOKEN" or "TOKEN@chain", for example
   * `{ 'USDC@base': '5' }`. Returns a function that stops forwarding.
   */
  listen(options: { lowBalance?: Record<string, string> } = {}): () => void {
    const low = new Set<string>()
    return onAgentiEvent((event) => {
      if (event.type === 'pay') {
        const { type: _type, ts, ...data } = event
        void this.send('payment.sent', { ...data, at: new Date(ts).toISOString() })
      }
      if (event.type !== 'balance') return
      for (const balance of event.balances) {
        const key = `${balance.token}@${balance.chain}`
        const limit = options.lowBalance?.[key] ?? options.lowBalance?.[balance.token]
        if (limit === undefined) continue
        const id = `${event.address}:${key}`
        if (compareDecimals(balance.amount, limit) >= 0) low.delete(id)
        else if (!low.has(id)) {
          low.add(id)
          void this.send('balance.low', { address: event.address, token: balance.token, chain: balance.chain, balance: balance.amount, threshold: limit })
        }
      }
    })
  }

  private async deliver(endpoint: WebhookEndpoint, signer: Webhook, id: string, body: string): Promise<DeliveryResult> {
    const max = this.options.maxAttempts ?? 5
    const sleep = this.options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
    const result: DeliveryResult = { url: endpoint.url, eventId: id, delivered: false, attempts: 0 }
    while (result.attempts < max) {
      result.attempts += 1
      const at = new Date()
      try {
        const status = await this.post(endpoint.url, body, {
          'content-type': 'application/json',
          'content-length': String(Buffer.byteLength(body)),
          'user-agent': 'agenti-webhooks/1',
          'webhook-id': id,
          'webhook-timestamp': String(Math.floor(at.getTime() / 1000)),
          'webhook-signature': signer.sign(id, at, body),
        })
        result.status = status
        delete result.error
        if (status >= 200 && status < 300) return { ...result, delivered: true }
        result.error = `the endpoint answered ${status}`
        // The receiver understood and refused, or moved: trying again will not help. Redirects are never followed.
        if (status < 500 && status !== 408 && status !== 429) return result
      } catch (err) {
        result.error = err instanceof Error ? err.message : String(err)
      }
      if (result.attempts < max) {
        const wait = (this.options.retryBaseMs ?? 1000) * 2 ** (result.attempts - 1)
        await sleep(wait / 2 + (Math.random() * wait) / 2)
      }
    }
    return result
  }

  private post(url: string, body: string, headers: Record<string, string>): Promise<number> {
    const target = new URL(url)
    const open = this.options.allowPrivateNetworks ?? false
    return new Promise((resolve, reject) => {
      const send = target.protocol === 'https:' ? httpsRequest : httpRequest
      const req = send(
        target,
        { method: 'POST', headers, signal: AbortSignal.timeout(this.options.timeoutMs ?? 10_000), ...(open ? {} : { lookup: publicLookup }) },
        (res) => {
          res.resume()
          resolve(res.statusCode ?? 0)
        },
      )
      req.on('error', reject)
      req.end(body)
    })
  }
}

function assertEndpointUrl(value: string, allowPrivate: boolean): void {
  const url = new URL(value)
  if (allowPrivate) return
  if (url.protocol !== 'https:') throw new Error(`Webhook endpoints must use https: ${value}`)
  if (url.username || url.password) throw new Error('Webhook URLs must not contain a user name or password')
  const host = url.hostname.replace(/^\[|\]$/g, '')
  // A literal IP never goes through DNS, so it is checked here.
  if (isIP(host) && !isPublicAddress(host)) throw new Error(`Webhook endpoint ${value} points to a private address`)
}

/** Compare two non-negative decimal strings without floats. */
export function compareDecimals(a: string, b: string): number {
  const parts = [a, b].map((text) => {
    if (!/^\d+(\.\d+)?$/.test(text)) throw new Error(`Not a decimal amount: ${text}`)
    const [whole = '0', fraction = ''] = text.split('.')
    return { whole, fraction }
  })
  const width = Math.max(...parts.map((p) => p.fraction.length))
  const [x, y] = parts.map((p) => BigInt(p.whole + p.fraction.padEnd(width, '0'))) as [bigint, bigint]
  return x < y ? -1 : x > y ? 1 : 0
}
