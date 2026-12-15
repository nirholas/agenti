/**
 * GET a document from a host an agent was told about, without letting that host
 * point the request at the local network.
 *
 * The address check runs inside the socket's own DNS lookup, so the address that
 * is checked is the address that is connected to. A check before `fetch` would
 * leave room for the name to resolve differently the second time.
 */

import { lookup as dnsLookup } from 'node:dns'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'

export interface SafeFetchOptions {
  timeoutMs?: number
  maxBytes?: number
  maxRedirects?: number
  headers?: Record<string, string>
  /** Allow http and private addresses. For local development and tests only. */
  allowPrivate?: boolean
}

export interface SafeResponse {
  status: number
  /** URL after redirects. */
  url: string
  body: string
}

export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UnsafeUrlError'
  }
}

const blockedV4 = new BlockList()
for (const [net, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blockedV4.addSubnet(net, prefix, 'ipv4')

// IPv6 is an allowlist: global unicast, minus the ranges that tunnel to IPv4 or are reserved.
const globalV6 = new BlockList()
globalV6.addSubnet('2000::', 3, 'ipv6')
const blockedV6 = new BlockList()
blockedV6.addSubnet('2001::', 23, 'ipv6')
blockedV6.addSubnet('2001:db8::', 32, 'ipv6')
blockedV6.addSubnet('2002::', 16, 'ipv6')

/** True for an address on the public internet. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address)
  if (family === 4) return !blockedV4.check(address, 'ipv4')
  if (family === 6) return globalV6.check(address, 'ipv6') && !blockedV6.check(address, 'ipv6')
  return false
}

const guardedLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, '', 0)
    const bad = addresses.find((a) => !isPublicAddress(a.address))
    const first = addresses[0]
    if (bad || !first) {
      return callback(new UnsafeUrlError(`${hostname} resolves to ${bad?.address ?? 'nothing'}, which is not a public address`), '', 0)
    }
    if ((options as { all?: boolean }).all) (callback as unknown as (e: null, a: typeof addresses) => void)(null, addresses)
    else callback(null, first.address, first.family)
  })
}

/** Parses and checks a URL before any request is made. */
export function assertSafeUrl(input: string, allowPrivate = false): URL {
  let url: URL
  try {
    url = new URL(input)
  } catch {
    throw new UnsafeUrlError(`Not a URL: ${input.slice(0, 200)}`)
  }
  if (url.username || url.password) throw new UnsafeUrlError('URLs with credentials are refused')
  if (allowPrivate) {
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new UnsafeUrlError(`Refusing ${url.protocol} URL`)
    return url
  }
  if (url.protocol !== 'https:') throw new UnsafeUrlError(`Only https URLs are fetched, got ${url.protocol}`)
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (isIP(host) && !isPublicAddress(host)) throw new UnsafeUrlError(`${host} is not a public address`)
  return url
}

function once(url: URL, options: SafeFetchOptions, signal: AbortSignal): Promise<SafeResponse & { location?: string }> {
  const maxBytes = options.maxBytes ?? 256 * 1024
  return new Promise((resolve, reject) => {
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest
    const req = send(
      url,
      {
        method: 'GET',
        agent: false,
        signal,
        headers: { accept: 'application/json', 'accept-encoding': 'identity', 'user-agent': 'agenti', ...options.headers },
        ...(options.allowPrivate ? {} : { lookup: guardedLookup }),
      },
      (res) => {
        const chunks: Buffer[] = []
        let size = 0
        res.on('data', (chunk: Buffer) => {
          size += chunk.length
          if (size > maxBytes) {
            // Reject first: after destroy the stream can still end as if it were whole.
            reject(new Error(`${url.host} sent more than ${maxBytes} bytes`))
            req.destroy()
            return
          }
          chunks.push(chunk)
        })
        res.on('error', reject)
        res.on('end', () => {
          if (!res.complete) return reject(new Error(`${url.host} closed the connection early`))
          resolve({
            status: res.statusCode ?? 0,
            url: url.href,
            body: Buffer.concat(chunks).toString('utf8'),
            ...(res.headers.location ? { location: res.headers.location } : {}),
          })
        })
      },
    )
    req.on('error', reject)
    req.end()
  })
}

/** GET a URL from an untrusted source. Every redirect is checked like the first request. */
export async function safeFetch(input: string, options: SafeFetchOptions = {}): Promise<SafeResponse> {
  const signal = AbortSignal.timeout(options.timeoutMs ?? 10_000)
  let url = assertSafeUrl(input, options.allowPrivate)
  for (let hop = 0; ; hop++) {
    const { location, ...response } = await once(url, options, signal)
    if (response.status < 300 || response.status >= 400 || !location) return response
    if (hop >= (options.maxRedirects ?? 3)) throw new Error(`Too many redirects from ${input}`)
    url = assertSafeUrl(new URL(location, url).href, options.allowPrivate)
  }
}

export async function safeFetchJson(input: string, options: SafeFetchOptions = {}): Promise<{ url: string; json: unknown }> {
  const response = await safeFetch(input, options)
  if (response.status !== 200) throw new Error(`${input} answered ${response.status}`)
  try {
    return { url: response.url, json: JSON.parse(response.body) as unknown }
  } catch {
    throw new Error(`${input} did not return JSON`)
  }
}
