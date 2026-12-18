import { Hono } from 'hono'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { serve } from '@hono/node-server'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { z } from 'zod'
import { assertPayee, findChain } from '@agenti/core'
import { buildOpenAPI, buildWellKnown, withPaymentHono } from '@agenti/sdk'
import type { PaymentConfig, RouteSpec } from '@agenti/sdk'
import { attachFeed } from './feed.js'
import type { Feed, FeedOptions } from './feed.js'
import { DASHBOARD_HTML, DASHBOARD_CSP } from './dashboard.js'

export interface PaidOptions<S extends z.ZodType = z.ZodType> {
  /** Price in the token's smallest unit, e.g. "10000" for 0.01 USDC. */
  amount: string
  /** Checked before the payment is settled, so a bad request is never charged. */
  input?: S
  /** Defaults to the function's name. Also the last part of the URL. */
  name?: string
  description?: string
  /** Defaults to POST. GET reads the input from the query string, where every value is text. */
  method?: 'GET' | 'POST'
  /** Overrides of the server's payment settings for this function. */
  token?: string
  network?: string
  address?: string
}

export interface CallContext {
  /** Settlement receipt from the facilitator: transaction, network and payer. */
  payment: { transaction: string | null; network: string | null; payer: string | null } | null
  request: Request
}

export type PaidFunction<I, O> = (input: I, context: CallContext) => O | Promise<O>

const PAID = Symbol.for('agenti.paid')
type Marked = { [PAID]?: PaidOptions }

/**
 * Marks a function as paid. Works as a wrapper and as a method decorator:
 *
 *   const forecast = paid({ amount: '10000', input }, async ({ city }) => ...)
 *
 *   class Api {
 *     @paid({ amount: '10000', input })
 *     async forecast({ city }: { city: string }) { ... }
 *   }
 *
 * Calling a marked function directly still just runs it. The price applies to
 * requests that come in through a server.
 */
export function paid<S extends z.ZodType, O>(options: PaidOptions<S> & { input: S }, fn: PaidFunction<z.output<S>, O>): PaidFunction<z.output<S>, O>
export function paid<O>(options: PaidOptions, fn: PaidFunction<unknown, O>): PaidFunction<unknown, O>
export function paid(options: PaidOptions): <F extends (...args: never[]) => unknown>(fn: F, context?: ClassMethodDecoratorContext) => F
export function paid(options: PaidOptions, fn?: (...args: never[]) => unknown): unknown {
  const mark = <F extends (...args: never[]) => unknown>(target: F, context?: ClassMethodDecoratorContext): F => {
    const name = options.name ?? (context ? String(context.name) : target.name)
    ;(target as F & Marked)[PAID] = { ...options, ...(name ? { name } : {}) }
    return target
  }
  return fn ? mark(fn) : mark
}

export interface ServerOptions {
  title: string
  version?: string
  description?: string
  /** Where payments go: a 0x address on EVM, base58 on Solana. */
  address: string
  /** CAIP-2 id or x402 name. Defaults to Base. */
  network?: string
  /** Defaults to USDC on the chosen network. */
  token?: string
  /**
   * Service that verifies and settles payments. Required on mainnets: the
   * public x402.org facilitator only handles test networks.
   */
  facilitatorUrl?: string
  /** Largest request body. Defaults to 1 MiB. */
  maxBodyBytes?: number
  /** Called with the real error when a function throws. Callers only see a generic message. */
  onError?: (error: unknown, name: string) => void
  /** Turns on the live feed at /events and the page at /dashboard. */
  feed?: FeedOptions
}

export interface RunningServer {
  url: string
  port: number
  feed: Feed | null
  close(): Promise<void>
}

const X402_ORG = 'https://x402.org/facilitator'

function jsonSafe(value: unknown): string {
  return JSON.stringify(value === undefined ? null : value, (_key, v: unknown) => (typeof v === 'bigint' ? v.toString() : v))
}

async function readInput(c: Context, method: 'GET' | 'POST'): Promise<unknown> {
  if (method === 'GET') return c.req.query()
  const text = await c.req.text()
  return text === '' ? {} : JSON.parse(text)
}

export class PaidServer {
  readonly app = new Hono()
  private readonly routes: RouteSpec[] = []
  private readonly names = new Set<string>()

  constructor(private readonly options: ServerOptions) {
    assertPayee(options.address, 'address')
    this.app.use('*', bodyLimit({ maxSize: options.maxBodyBytes ?? 1_048_576, onError: (c) => c.json({ error: 'Request body is too large' }, 413) }))
    this.app.get('/health', (c) => c.json({ status: 'ok', functions: [...this.names] }))
    this.app.get('/openapi.json', (c) =>
      c.json(buildOpenAPI(this.routes, {
        title: options.title,
        ...(options.version ? { version: options.version } : {}),
        ...(options.description ? { description: options.description } : {}),
      })),
    )
    this.app.get('/.well-known/x402', (c) => c.json(buildWellKnown(this.routes)))
    if (options.feed) {
      this.app.get('/dashboard', (c) => c.html(DASHBOARD_HTML, 200, { 'Content-Security-Policy': DASHBOARD_CSP, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' }))
    }
  }

  private facilitatorFor(network: string): string {
    const url = this.options.facilitatorUrl ?? process.env['AGENTI_FACILITATOR_URL']
    if (url) return url.replace(/\/+$/, '')
    const chain = findChain(network)
    if (chain?.testnet) return X402_ORG
    throw new Error(`Set facilitatorUrl or AGENTI_FACILITATOR_URL to take payments on ${network}. The public x402.org facilitator only settles test networks`)
  }

  /** Adds one function. Returns it unchanged, so a server can wrap functions where they are defined. */
  add<F extends (...args: never[]) => unknown>(fn: F, override?: PaidOptions, thisArg?: unknown): F {
    const options = override ?? (fn as F & Marked)[PAID]
    if (!options) throw new Error(`${fn.name || 'That function'} is not marked with paid()`)
    const name = options.name ?? fn.name
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(name)) throw new Error(`"${name}" cannot be used in a URL. Give the function a name`)
    if (this.names.has(name)) throw new Error(`Two paid functions are named "${name}"`)
    if (!/^[1-9][0-9]*$/.test(options.amount)) throw new Error(`${name}: amount must be a whole number above zero, in the token's smallest unit`)

    if (options.address !== undefined) assertPayee(options.address, `${name}: address`)
    const method = options.method ?? 'POST'
    const network = options.network ?? this.options.network ?? 'eip155:8453'
    const token = options.token ?? (network === (this.options.network ?? 'eip155:8453') ? this.options.token : undefined) ?? findUsdc(network)
    const payment: PaymentConfig = {
      amount: options.amount,
      address: options.address ?? this.options.address,
      network,
      facilitatorUrl: this.facilitatorFor(network),
      ...(token ? { token } : {}),
      ...(options.description ? { description: options.description } : {}),
    }
    const path = `/${name}`

    const gated = withPaymentHono(async (c) => {
      const context = c as unknown as Context
      const header = context.res.headers.get('X-PAYMENT-RESPONSE')
      const receipt = header ? (JSON.parse(Buffer.from(header, 'base64').toString('utf8')) as CallContext['payment']) : null
      try {
        const result = await fn.apply(thisArg, [context.get('agentiInput' as never), { payment: receipt, request: context.req.raw }] as never)
        return result instanceof Response ? result : context.body(jsonSafe(result), 200, { 'Content-Type': 'application/json' })
      } catch (err) {
        ;(this.options.onError ?? ((e: unknown, n: string) => console.error(`[agenti-server] ${n} failed:`, e)))(err, name)
        // The payment has already settled. Say so, so the buyer can claim it back.
        return context.json({ error: `${name} failed after payment`, paid: true, payment: receipt }, 500)
      }
    }, payment)

    this.app.on(method, path, async (c) => {
      const isPaying = c.req.header('payment-signature') ?? c.req.header('x-payment')
      if (isPaying) {
        let raw: unknown
        try { raw = await readInput(c, method) } catch { return c.json({ error: 'The request body is not valid JSON', paid: false }, 400) }
        let input = raw
        if (options.input) {
          const parsed = await options.input.safeParseAsync(raw)
          if (!parsed.success) {
            return c.json({ error: 'Invalid input', paid: false, issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) }, 400)
          }
          input = parsed.data
        }
        c.set('agentiInput' as never, input as never)
      }
      return (await gated(c as never, async () => {})) as Response
    })

    this.names.add(name)
    this.routes.push({
      path, method, payment,
      summary: name,
      ...(options.description ? { description: options.description } : {}),
      ...(options.input && method === 'POST' ? { inputSchema: z.toJSONSchema(options.input, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown> } : {}),
    })
    return fn
  }

  /** Marks and adds a function in one step. */
  paid<S extends z.ZodType, O>(options: PaidOptions<S> & { input: S }, fn: PaidFunction<z.output<S>, O>): PaidFunction<z.output<S>, O>
  paid<O>(options: PaidOptions, fn: PaidFunction<unknown, O>): PaidFunction<unknown, O>
  paid(options: PaidOptions, fn: (...args: never[]) => unknown): unknown {
    return this.add(fn, options)
  }

  /** Adds every method decorated with `@paid()` on an object. */
  mount(instance: object): this {
    let found = 0
    for (let proto: object | null = Object.getPrototypeOf(instance) as object | null; proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto) as object | null) {
      for (const key of Reflect.ownKeys(proto)) {
        const value: unknown = Object.getOwnPropertyDescriptor(proto, key)?.value
        if (typeof value !== 'function' || !(value as Marked)[PAID]) continue
        // An override in a subclass wins over the method it replaces.
        if ((instance as Record<PropertyKey, unknown>)[key] !== value) continue
        this.add(value as (...args: never[]) => unknown, undefined, instance)
        found++
      }
    }
    if (found === 0) throw new Error('No method on that object is decorated with @paid()')
    return this
  }

  async listen(port = 3000, hostname = '127.0.0.1'): Promise<RunningServer> {
    const server = await new Promise<Server>((resolve, reject) => {
      const s = serve({ fetch: this.app.fetch, port, hostname }, () => resolve(s as Server)) as Server
      s.once('error', reject)
    })
    let feed: Feed | null = null
    try {
      feed = this.options.feed ? attachFeed(server, this.options.feed) : null
    } catch (err) {
      server.close()
      throw err
    }
    const actual = (server.address() as AddressInfo).port
    return {
      url: `http://${hostname.includes(':') ? `[${hostname}]` : hostname}:${actual}`,
      port: actual,
      feed,
      close: async () => {
        await feed?.close()
        await new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections() })
      },
    }
  }
}

/** USDC on a known chain. The SDK defaults to Base's contract on every EVM network, so name the right one here. */
function findUsdc(network: string): string | undefined {
  return findChain(network)?.tokens.find((t) => t.symbol === 'USDC' && !t.bridged)?.address
}

export function createPaidServer(options: ServerOptions): PaidServer {
  return new PaidServer(options)
}
