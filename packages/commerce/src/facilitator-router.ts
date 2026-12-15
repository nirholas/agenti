/**
 * Spreads an x402 resource server across several facilitators.
 *
 * Ported from github.com/nirholas/loxley (packages/sdk/src/router.ts, commit
 * 6675e86, Apache-2.0). One behaviour is stricter here: the original also moved
 * a settle to the next facilitator on any HTTP 5xx. A gateway can return 502
 * after the facilitator broadcast the payment, so this version treats every
 * settle failure as ambiguous except the ones that prove the request never
 * reached the facilitator (DNS failure, connection refused).
 */
import type { FacilitatorClient } from '@x402/core/server'
import type { PaymentPayload, PaymentRequirements, SettleResponse, VerifyResponse } from '@x402/core/types'

export type SupportedResponse = Awaited<ReturnType<FacilitatorClient['getSupported']>>

export interface FacilitatorEndpoint {
  /** Base URL, for example https://facilitator.example.com */
  url: string
  /** Name used in events and stats. Defaults to the URL host. Must be unique. */
  name?: string
  /** Extra headers, such as an API key. */
  headers?: Record<string, string>
  /** Lower is preferred. Latency decides between equal priorities. Default 0. */
  priority?: number
}

type Operation = 'verify' | 'settle' | 'supported'

export type RouterEvent =
  | { type: 'attempt'; op: Operation; facilitator: string }
  | { type: 'success'; op: Operation; facilitator: string; latencyMs: number }
  | { type: 'failure'; op: Operation; facilitator: string; latencyMs: number; error: string }
  | { type: 'benched'; facilitator: string; untilMs: number }

export interface RouterOptions {
  /** Default 15000. */
  verifyTimeoutMs?: number
  /** Default 60000. */
  settleTimeoutMs?: number
  /** How long a facilitator is skipped after repeated failures. Default 30000. */
  cooldownMs?: number
  /** Consecutive failures before it is skipped. Default 2. */
  failureThreshold?: number
  onEvent?: (event: RouterEvent) => void
  fetch?: typeof globalThis.fetch
  now?: () => number
}

interface Endpoint {
  url: string
  name: string
  priority: number
  headers: Record<string, string>
}

interface Health {
  consecutiveFailures: number
  benchedUntil: number
  ewmaLatencyMs: number
  successes: number
  failures: number
  supported?: SupportedResponse
}

export interface RouterAttempt {
  facilitator: string
  error: string
}

export class RouterError extends Error {
  constructor(
    message: string,
    readonly attempts: RouterAttempt[],
    /** True when a settle may have reached the chain. Look the payment up before charging again. */
    readonly ambiguous = false,
  ) {
    super(message)
    this.name = 'RouterError'
  }
}

/** The facilitator answered and refused. Another facilitator must not be asked instead. */
class DefinitiveError extends Error {}

const NEVER_CONNECTED = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT'])

function neverReached(error: unknown): boolean {
  for (let cause: unknown = error, depth = 0; cause && depth < 5; depth++) {
    const { code, errors } = cause as { code?: unknown; errors?: unknown }
    if (typeof code === 'string') return NEVER_CONNECTED.has(code)
    if (Array.isArray(errors) && errors.length > 0) return errors.every(neverReached)
    cause = (cause as { cause?: unknown }).cause
  }
  return false
}

export class FacilitatorRouter implements FacilitatorClient {
  private readonly endpoints: Endpoint[]
  private readonly health = new Map<string, Health>()
  private readonly verifyTimeoutMs: number
  private readonly settleTimeoutMs: number
  private readonly cooldownMs: number
  private readonly failureThreshold: number
  private readonly onEvent: (event: RouterEvent) => void
  private readonly fetch: typeof globalThis.fetch
  private readonly now: () => number

  constructor(endpoints: FacilitatorEndpoint[], options: RouterOptions = {}) {
    if (endpoints.length === 0) throw new Error('FacilitatorRouter needs at least one facilitator')
    this.endpoints = endpoints.map((endpoint) => ({
      url: endpoint.url.replace(/\/+$/, ''),
      name: endpoint.name ?? new URL(endpoint.url).host,
      priority: endpoint.priority ?? 0,
      headers: endpoint.headers ?? {},
    }))
    for (const { name } of this.endpoints) {
      if (this.health.has(name)) throw new Error(`Two facilitators share the name ${name}; set "name" on each`)
      this.health.set(name, { consecutiveFailures: 0, benchedUntil: 0, ewmaLatencyMs: 0, successes: 0, failures: 0 })
    }
    this.verifyTimeoutMs = options.verifyTimeoutMs ?? 15_000
    this.settleTimeoutMs = options.settleTimeoutMs ?? 60_000
    this.cooldownMs = options.cooldownMs ?? 30_000
    this.failureThreshold = options.failureThreshold ?? 2
    this.onEvent = options.onEvent ?? (() => {})
    this.fetch = options.fetch ?? globalThis.fetch
    this.now = options.now ?? Date.now
  }

  /** Facilitators that are healthy and, once /supported is known, serve `network`. Best first. */
  candidates(network?: string): string[] {
    return this.ranked(network).map((endpoint) => endpoint.name)
  }

  /** Counters per facilitator, for logs and dashboards. */
  snapshot(): Record<string, Omit<Health, 'supported'>> {
    return Object.fromEntries([...this.health].map(([name, { supported: _supported, ...rest }]) => [name, { ...rest }]))
  }

  verify(paymentPayload: PaymentPayload, paymentRequirements: PaymentRequirements): Promise<VerifyResponse> {
    return this.route<VerifyResponse>('verify', paymentPayload, paymentRequirements)
  }

  settle(paymentPayload: PaymentPayload, paymentRequirements: PaymentRequirements): Promise<SettleResponse> {
    return this.route<SettleResponse>('settle', paymentPayload, paymentRequirements)
  }

  /** The union of what every reachable facilitator supports. Also teaches the router which networks each serves. */
  async getSupported(): Promise<SupportedResponse> {
    const results = await Promise.all(
      this.endpoints.map(async (endpoint) => {
        try {
          return await this.fetchSupported(endpoint)
        } catch (error) {
          return { facilitator: endpoint.name, error: messageOf(error) }
        }
      }),
    )
    const merged: SupportedResponse = { kinds: [], extensions: [], signers: {} }
    const attempts: RouterAttempt[] = []
    const seen = new Set<string>()
    for (const result of results) {
      if ('error' in result) {
        attempts.push(result)
        continue
      }
      for (const kind of result.kinds) {
        const key = `${kind.x402Version}:${kind.scheme}:${kind.network}`
        if (seen.has(key)) continue
        seen.add(key)
        merged.kinds.push(kind)
      }
      for (const extension of result.extensions ?? []) {
        if (!merged.extensions.includes(extension)) merged.extensions.push(extension)
      }
      for (const [family, addresses] of Object.entries(result.signers ?? {})) {
        merged.signers[family] = [...new Set([...(merged.signers[family] ?? []), ...addresses])]
      }
    }
    if (merged.kinds.length === 0) throw new RouterError('No facilitator answered /supported', attempts)
    return merged
  }

  private ranked(network?: string): Endpoint[] {
    const now = this.now()
    return this.endpoints
      .filter(({ name }) => {
        const health = this.healthOf(name)
        if (health.benchedUntil > now) return false
        return !network || !health.supported || health.supported.kinds.some((kind) => kind.network === network)
      })
      .sort((a, b) => a.priority - b.priority || this.healthOf(a.name).ewmaLatencyMs - this.healthOf(b.name).ewmaLatencyMs)
  }

  private healthOf(name: string): Health {
    const health = this.health.get(name)
    if (!health) throw new Error(`Unknown facilitator ${name}`)
    return health
  }

  private async fetchSupported(endpoint: Endpoint): Promise<SupportedResponse> {
    const started = this.now()
    this.onEvent({ type: 'attempt', op: 'supported', facilitator: endpoint.name })
    try {
      const response = await this.fetch(`${endpoint.url}/supported`, {
        headers: { accept: 'application/json', ...endpoint.headers },
        signal: AbortSignal.timeout(this.verifyTimeoutMs),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const supported = (await response.json()) as SupportedResponse
      if (!Array.isArray(supported?.kinds)) throw new Error('malformed /supported answer')
      this.healthOf(endpoint.name).supported = supported
      this.succeeded(endpoint.name, 'supported', started)
      return supported
    } catch (error) {
      this.failed(endpoint.name, 'supported', started, messageOf(error))
      throw error
    }
  }

  private async route<T>(op: 'verify' | 'settle', paymentPayload: PaymentPayload, paymentRequirements: PaymentRequirements): Promise<T> {
    const attempts: RouterAttempt[] = []
    const healthy = this.ranked(paymentRequirements.network)
    // Everyone benched: ask anyway rather than fail a paying customer on a stale bench.
    const order = healthy.length > 0 ? healthy : this.endpoints
    for (const endpoint of order) {
      const started = this.now()
      this.onEvent({ type: 'attempt', op, facilitator: endpoint.name })
      try {
        const result = await this.post<T>(endpoint, op, paymentPayload, paymentRequirements)
        this.succeeded(endpoint.name, op, started)
        return result
      } catch (error) {
        if (error instanceof DefinitiveError) {
          this.succeeded(endpoint.name, op, started)
          throw error
        }
        this.failed(endpoint.name, op, started, messageOf(error))
        attempts.push({ facilitator: endpoint.name, error: messageOf(error) })
        if (op === 'settle' && !neverReached(error)) {
          throw new RouterError(`settle at ${endpoint.name} gave no clear answer; not retrying because the payment may have settled`, attempts, true)
        }
      }
    }
    throw new RouterError(`${op} failed at every facilitator`, attempts)
  }

  private async post<T>(
    endpoint: Endpoint,
    op: 'verify' | 'settle',
    paymentPayload: PaymentPayload,
    paymentRequirements: PaymentRequirements,
  ): Promise<T> {
    const response = await this.fetch(`${endpoint.url}/${op}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', ...endpoint.headers },
      body: JSON.stringify(
        { x402Version: paymentPayload.x402Version, paymentPayload, paymentRequirements },
        (_key, value: unknown) => (typeof value === 'bigint' ? value.toString() : value),
      ),
      signal: AbortSignal.timeout(op === 'verify' ? this.verifyTimeoutMs : this.settleTimeoutMs),
    })
    if (response.status >= 500) throw new Error(`HTTP ${response.status}`)
    const body = (await response.json().catch(() => undefined)) as Record<string, unknown> | undefined
    // Facilitators may answer a refusal with a 4xx that still carries the x402 verdict.
    if (body && typeof body[op === 'verify' ? 'isValid' : 'success'] === 'boolean') return body as T
    if (!response.ok) throw new DefinitiveError(`${endpoint.name} refused ${op}: HTTP ${response.status}`)
    throw new Error(`malformed ${op} answer`)
  }

  private succeeded(name: string, op: Operation, started: number): void {
    const health = this.healthOf(name)
    const latencyMs = this.now() - started
    health.consecutiveFailures = 0
    health.successes += 1
    health.ewmaLatencyMs = health.ewmaLatencyMs === 0 ? latencyMs : health.ewmaLatencyMs * 0.7 + latencyMs * 0.3
    this.onEvent({ type: 'success', op, facilitator: name, latencyMs })
  }

  private failed(name: string, op: Operation, started: number, error: string): void {
    const health = this.healthOf(name)
    health.consecutiveFailures += 1
    health.failures += 1
    this.onEvent({ type: 'failure', op, facilitator: name, latencyMs: this.now() - started, error })
    if (health.consecutiveFailures >= this.failureThreshold) {
      health.benchedUntil = this.now() + this.cooldownMs
      this.onEvent({ type: 'benched', facilitator: name, untilMs: health.benchedUntil })
    }
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
