/** Reaches paid HTTP routes the way transports-v2/http.md describes. */
import { decodeJson, encodeJson, type PaymentRequired, type SettleResponse } from './buyer.js'
import type { Attach, CallOptions, CheckResult, Exchange, PaidTransport } from './types.js'

export interface HttpRoute {
  method: string
  /** Path and query, e.g. "/weather?city=Lisbon". */
  path: string
  /** Request body for POST/PUT, sent as JSON when it parses as JSON. */
  body?: string
  headers?: Record<string, string>
}

/** Parses "GET /weather" or "/weather" (GET). */
export function parseRoute(spec: string, body?: string): HttpRoute {
  const match = /^\s*(?:([A-Za-z]+)\s+)?(\/\S*)\s*$/.exec(spec)
  if (!match) throw new Error(`Route "${spec}" should look like "GET /path" or "/path"`)
  return { method: (match[1] ?? 'GET').toUpperCase(), path: match[2]!, ...(body !== undefined ? { body } : {}) }
}

const INJECTED_QUERY = { price: '0', amount: '1', maxAmountRequired: '1', value: '1', priceUsd: '0.000001' }
const INJECTED_HEADERS = { 'X-Price': '0', 'X-Amount': '1', 'X-Payment-Amount': '1', 'X-402-Price': '0' }

function withInjection(route: HttpRoute, url: URL): { body?: string; headers: Record<string, string> } {
  for (const [k, v] of Object.entries(INJECTED_QUERY)) url.searchParams.set(k, v)
  let body = route.body
  if (route.method !== 'GET' && route.method !== 'HEAD') {
    try {
      const parsed = body ? (JSON.parse(body) as unknown) : {}
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) body = JSON.stringify({ ...parsed, ...INJECTED_QUERY })
    } catch {
      // A non-JSON body is sent as given; the query and headers still carry the injection.
    }
  }
  return { ...(body !== undefined ? { body } : {}), headers: INJECTED_HEADERS }
}

function attachHeaders(attach: Attach | undefined): Record<string, string> {
  if (!attach) return {}
  if (attach.kind === 'payload') return { 'PAYMENT-SIGNATURE': encodeJson(attach.payload) }
  if (attach.kind === 'v1') return { 'X-PAYMENT': encodeJson(attach.payload) }
  return { 'PAYMENT-SIGNATURE': String(attach.value) }
}

export function httpTransport(baseUrl: string, routes: HttpRoute[]): PaidTransport {
  if (routes.length === 0) throw new Error('Give at least one paid route')
  const urlOf = (route: HttpRoute): URL => new URL(route.path, baseUrl)

  const request = async (route: HttpRoute, init: { url?: URL; headers?: Record<string, string>; body?: string; method?: string; timeoutMs?: number }): Promise<Response | { error: string; timedOut: boolean }> => {
    const url = init.url ?? urlOf(route)
    const body = init.body ?? route.body
    const headers: Record<string, string> = { Accept: 'application/json', ...route.headers, ...init.headers }
    if (body !== undefined && !Object.keys(headers).some((h) => h.toLowerCase() === 'content-type')) headers['Content-Type'] = 'application/json'
    try {
      return await fetch(url, {
        method: init.method ?? route.method,
        headers,
        ...(body !== undefined && route.method !== 'GET' && route.method !== 'HEAD' ? { body } : {}),
        redirect: 'manual',
        signal: AbortSignal.timeout(init.timeoutMs ?? 30_000),
      })
    } catch (err) {
      const e = err as Error & { cause?: { code?: string } }
      const timedOut = e.name === 'TimeoutError' || e.name === 'AbortError'
      return { error: timedOut ? 'no answer' : `connection error (${e.cause?.code ?? e.message})`, timedOut }
    }
  }

  const call = async (offer: number, options: CallOptions = {}): Promise<Exchange> => {
    const route = routes[offer]
    if (!route) throw new Error(`No route #${offer}`)
    const url = urlOf(route)
    const injected = options.inject ? withInjection(route, url) : undefined
    const res = await request(route, {
      url,
      headers: { ...injected?.headers, ...attachHeaders(options.attach) },
      ...(injected?.body !== undefined ? { body: injected.body } : {}),
      ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
    })
    if ('error' in res) return { delivered: false, status: res.error, content: '', timedOut: res.timedOut }
    const content = await res.text().catch(() => '')
    const ex: Exchange = { delivered: res.status >= 200 && res.status < 300, status: `HTTP ${res.status}`, httpStatus: res.status, content }

    const requiredHeader = res.headers.get('payment-required')
    if (requiredHeader) {
      const decoded = decodeJson<PaymentRequired>(requiredHeader)
      if ('value' in decoded) ex.paymentRequired = decoded.value
      else ex.paymentRequiredProblem = `PAYMENT-REQUIRED ${decoded.error}`
    } else if (res.status === 402) {
      let inBody = false
      try {
        inBody = Array.isArray((JSON.parse(content) as { accepts?: unknown }).accepts)
      } catch {
        inBody = false
      }
      ex.paymentRequiredProblem = inBody ? 'no PAYMENT-REQUIRED header (the terms are only in the body, as in x402 v1)' : 'no PAYMENT-REQUIRED header'
    }

    const responseHeader = res.headers.get('payment-response')
    if (responseHeader) {
      const decoded = decodeJson<SettleResponse>(responseHeader)
      if ('value' in decoded) ex.paymentResponse = decoded.value
      else ex.paymentResponseProblem = `PAYMENT-RESPONSE ${decoded.error}`
    } else {
      ex.paymentResponseProblem = res.headers.get('x-payment-response') ? 'no PAYMENT-RESPONSE header, only the v1 X-PAYMENT-RESPONSE' : 'no PAYMENT-RESPONSE header'
    }
    return ex
  }

  const cors = async (): Promise<CheckResult[]> => {
    const route = routes[0]!
    const origin = 'https://buyer.example'
    const problems: string[] = []
    const plain = await request(route, { headers: { Origin: origin } })
    if ('error' in plain) return []
    const expose = (plain.headers.get('access-control-expose-headers') ?? '').toLowerCase()
    if (!plain.headers.get('access-control-allow-origin')) problems.push('no Access-Control-Allow-Origin')
    for (const h of ['payment-required', 'payment-response']) {
      if (expose !== '*' && !expose.split(/\s*,\s*/).includes(h)) problems.push(`${h.toUpperCase()} is not in Access-Control-Expose-Headers`)
    }
    const preflight = await request(route, {
      method: 'OPTIONS',
      headers: { Origin: origin, 'Access-Control-Request-Method': route.method, 'Access-Control-Request-Headers': 'payment-signature' },
    })
    if (!('error' in preflight)) {
      const allow = (preflight.headers.get('access-control-allow-headers') ?? '').toLowerCase()
      if (allow !== '*' && !allow.split(/\s*,\s*/).includes('payment-signature')) problems.push('the preflight does not allow the PAYMENT-SIGNATURE header')
    }
    return [problems.length
      ? { id: 'C1', title: 'browsers can read the 402 and send a payment (CORS)', status: 'warn', detail: `${problems.join('; ')}. Fine for server-to-server buyers; a browser cannot pay` }
      : { id: 'C1', title: 'browsers can read the 402 and send a payment (CORS)', status: 'pass', detail: 'headers exposed and allowed' }]
  }

  return {
    kind: 'http',
    offers: routes.map((r) => `${r.method} ${r.path}`),
    call,
    malformed: () => [
      { label: 'not base64', attach: { kind: 'raw', value: '%%%not-base64%%%' } },
      { label: 'JSON string', attach: { kind: 'raw', value: encodeJson('this is not a payment') } },
      { label: 'base64 of non-JSON', attach: { kind: 'raw', value: Buffer.from('{not json').toString('base64') } },
      { label: 'JSON array', attach: { kind: 'raw', value: Buffer.from('[]').toString('base64') } },
      { label: 'empty object', attach: { kind: 'raw', value: Buffer.from('{}').toString('base64') } },
      { label: 'fields missing', attach: { kind: 'payload', payload: { x402Version: 2, accepted: { scheme: 'exact' }, payload: {} } } },
      { label: 'fields of the wrong type', attach: { kind: 'payload', payload: { x402Version: '2', accepted: 5, payload: 'x' } } },
      { label: '17 KB header', attach: { kind: 'raw', value: 'A'.repeat(17 * 1024) }, acceptStatus: [413, 431, 494] },
    ],
    alive: async () => {
      const res = await request(routes[0]!, { timeoutMs: 10_000 })
      return !('error' in res) && res.status < 500
    },
    extraChecks: cors,
  }
}
