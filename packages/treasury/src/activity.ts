/**
 * One ledger of money in and money out, with summaries and CSV export. The
 * shape follows the ledger in nirholas/x402-receipts (Apache-2.0).
 */
import { randomUUID } from 'node:crypto'
import { Hono } from 'hono'
import { z } from 'zod'
import { normalizeAddress, secretEquals } from './canonical.js'
import type { PaidDetails } from './guarded-pay.js'
import { formatMicros, toMicros, type Usd } from './money.js'
import { FileStore, MemoryStore, type StateStore } from './store.js'

const activitySchema = z.object({
  id: z.string(),
  direction: z.enum(['spend', 'earn']),
  at: z.number(),
  agent: z.string(),
  micros: z.string().regex(/^\d+$/),
  counterparty: z.string(),
  network: z.string(),
  asset: z.string().optional(),
  txHash: z.string().optional(),
  merchant: z.string().optional(),
  resource: z.string().optional(),
  category: z.string().optional(),
  confirmed: z.boolean(),
})
export type Activity = z.infer<typeof activitySchema>
const stateSchema = z.object({ version: z.literal(1), items: z.array(activitySchema) })
export type ActivityState = z.infer<typeof stateSchema>

export interface ActivityInput {
  direction: 'spend' | 'earn'
  agent: string
  amountUsd: Usd
  counterparty: string
  network: string
  asset?: string
  txHash?: string
  merchant?: string
  resource?: string
  category?: string
  /** True when a transaction hash or the provider confirmed it. */
  confirmed: boolean
  at?: number
}

export interface ActivityFilter {
  direction?: 'spend' | 'earn'
  agent?: string
  category?: string
  /** Unix milliseconds, inclusive. */
  since?: number
  /** Unix milliseconds, exclusive. */
  until?: number
}

export type GroupBy = 'counterparty' | 'merchant' | 'category' | 'network' | 'agent' | 'day' | 'month'

export interface Group {
  key: string
  count: number
  spentUsd: string
  earnedUsd: string
  netUsd: string
}

export class ActivityLedger {
  private readonly store: StateStore<ActivityState>

  constructor(options: { file?: string; store?: StateStore<ActivityState> } = {}) {
    const initial = (): ActivityState => ({ version: 1, items: [] })
    this.store =
      options.store ??
      (options.file ? new FileStore({ path: options.file, initial, parse: (raw) => stateSchema.parse(raw) }) : new MemoryStore(initial()))
  }

  /** Record money in or out. A second record with the same transaction, direction and counterparty is ignored. */
  record(input: ActivityInput): Activity {
    const { amountUsd, at, ...rest } = input
    const item = activitySchema.parse({
      ...rest,
      id: randomUUID(),
      at: at ?? Date.now(),
      micros: toMicros(amountUsd).toString(),
      counterparty: normalizeAddress(input.counterparty),
    })
    return this.store.transact((state) => {
      const same = item.txHash
        ? state.items.find(
            (i) =>
              i.txHash === item.txHash && i.network === item.network && i.direction === item.direction &&
              i.counterparty === item.counterparty && i.micros === item.micros && i.resource === item.resource,
          )
        : undefined
      if (same) return same
      state.items.push(item)
      return item
    })
  }

  /** Pass as `onPaid` to `createGuardedPay`. */
  readonly recordPaid = (paid: PaidDetails): void => {
    this.record({
      direction: 'spend',
      agent: paid.agent,
      amountUsd: paid.amountMicros,
      counterparty: paid.recipient,
      network: paid.network,
      asset: paid.asset,
      merchant: paid.merchant,
      resource: paid.url,
      confirmed: paid.confirmed,
      at: paid.at,
      ...(paid.txHash ? { txHash: paid.txHash } : {}),
      ...(paid.category ? { category: paid.category } : {}),
    })
  }

  /** Newest first. */
  list(filter: ActivityFilter = {}): Activity[] {
    return this.store
      .read()
      .items.filter(
        (i) =>
          (filter.direction === undefined || i.direction === filter.direction) &&
          (filter.agent === undefined || i.agent === filter.agent) &&
          (filter.category === undefined || i.category === filter.category) &&
          (filter.since === undefined || i.at >= filter.since) &&
          (filter.until === undefined || i.at < filter.until),
      )
      .sort((a, b) => b.at - a.at)
  }

  totals(filter: ActivityFilter = {}): Omit<Group, 'key'> & { unconfirmed: number } {
    const items = this.list(filter)
    return { ...tally(items), unconfirmed: items.filter((i) => !i.confirmed).length }
  }

  /** Totals per group. Days and months are UTC and come in order; other groups come largest first. */
  groupBy(by: GroupBy, filter: ActivityFilter = {}): Group[] {
    const groups = new Map<string, Activity[]>()
    for (const item of this.list(filter)) {
      const day = new Date(item.at).toISOString()
      const key = by === 'day' ? day.slice(0, 10) : by === 'month' ? day.slice(0, 7) : (item[by] ?? '(none)')
      groups.set(key, [...(groups.get(key) ?? []), item])
    }
    const size = (items: Activity[]): bigint => items.reduce((total, i) => total + BigInt(i.micros), 0n)
    const timed = by === 'day' || by === 'month'
    return [...groups]
      .sort(([a, x], [b, y]) => (timed ? a.localeCompare(b) : size(y) > size(x) ? 1 : size(y) < size(x) ? -1 : a.localeCompare(b)))
      .map(([key, items]) => ({ key, ...tally(items) }))
  }

  toCsv(filter: ActivityFilter = {}): string {
    return toCsv(
      ['time', 'direction', 'agent', 'amount_usd', 'counterparty', 'merchant', 'category', 'network', 'asset', 'transaction', 'resource', 'confirmed'],
      this.list(filter).map((i) => [
        new Date(i.at).toISOString(), i.direction, i.agent, formatMicros(BigInt(i.micros)), i.counterparty, i.merchant, i.category,
        i.network, i.asset, i.txHash, i.resource, i.confirmed ? 'yes' : 'no',
      ]),
    )
  }
}

function tally(items: Activity[]): Omit<Group, 'key'> {
  const total = (direction: Activity['direction']): bigint =>
    items.filter((i) => i.direction === direction).reduce((sum, i) => sum + BigInt(i.micros), 0n)
  const spent = total('spend')
  const earned = total('earn')
  return { count: items.length, spentUsd: formatMicros(spent), earnedUsd: formatMicros(earned), netUsd: formatMicros(earned - spent) }
}

/**
 * RFC 4180 CSV. Text that a spreadsheet would run as a formula gets a leading
 * apostrophe, since resource names and categories can come from strangers.
 * Plain numbers, including negative ones, stay numbers.
 */
export function toCsv(header: string[], rows: Array<Array<string | undefined>>): string {
  const cell = (value: string | undefined): string => {
    let text = value ?? ''
    if (/^[=+\-@\t\r\n]/.test(text.trimStart() || text) && !/^-?\d+(\.\d+)?$/.test(text)) text = `'${text}`
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
  }
  return [header, ...rows].map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n'
}

/**
 * Read-only HTTP routes for an earnings and spending dashboard:
 * GET /summary, /groups/:by, /items and /export.csv. Each takes `since`,
 * `until` (ISO dates), `direction`, `agent` and `category`.
 */
export function createActivityRouter(ledger: ActivityLedger, options: { token: string }): Hono {
  if (options.token.length < 16) throw new Error('The dashboard token must be at least 16 characters')
  const app = new Hono()
  app.use('*', async (c, next) => {
    const given = /^Bearer (.+)$/.exec(c.req.header('authorization') ?? '')?.[1]
    if (!given || !secretEquals(given, options.token)) return c.json({ error: 'unauthorized' }, 401)
    c.header('Cache-Control', 'no-store')
    return next()
  })

  const filterOf = (query: Record<string, string | undefined>): ActivityFilter => {
    const filter: ActivityFilter = {}
    for (const key of ['since', 'until'] as const) {
      const raw = query[key]
      if (raw === undefined) continue
      const at = Date.parse(raw)
      if (Number.isNaN(at)) throw new RangeError(`${key} must be an ISO date`)
      filter[key] = at
    }
    const { direction, agent, category } = query
    if (direction !== undefined) {
      if (direction !== 'spend' && direction !== 'earn') throw new RangeError('direction must be spend or earn')
      filter.direction = direction
    }
    if (agent !== undefined) filter.agent = agent
    if (category !== undefined) filter.category = category
    return filter
  }
  app.onError((err, c) => (err instanceof RangeError ? c.json({ error: err.message }, 400) : c.json({ error: 'internal error' }, 500)))

  app.get('/summary', (c) => c.json(ledger.totals(filterOf(c.req.query()))))
  app.get('/groups/:by{counterparty|merchant|category|network|agent|day|month}', (c) =>
    c.json(ledger.groupBy(c.req.param('by') as GroupBy, filterOf(c.req.query()))),
  )
  app.get('/items', (c) => {
    const limit = Math.min(Math.max(Number.parseInt(c.req.query('limit') ?? '100', 10) || 100, 1), 1000)
    return c.json(ledger.list(filterOf(c.req.query())).slice(0, limit).map(({ micros, ...i }) => ({ ...i, amountUsd: formatMicros(BigInt(micros)) })))
  })
  app.get('/export.csv', (c) => {
    const csv = ledger.toCsv(filterOf(c.req.query()))
    return c.body(csv, 200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="agenti-activity.csv"' })
  })
  return app
}
