/**
 * Cost basis and realised gains. This is arithmetic, not tax advice: which
 * method you may use, and what counts as a disposal, depends on your country.
 */
import { toCsv } from './activity.js'
import { formatMicros, toMicros, type Usd } from './money.js'

export type CostBasisMethod = 'FIFO' | 'LIFO' | 'HIFO'

export interface TaxEvent {
  /** "acquire" adds a lot. "dispose" covers selling, swapping and paying with the asset. */
  type: 'acquire' | 'dispose'
  at: Date
  asset: string
  /** Atomic units. */
  quantity: bigint
  /** Dollar value of the whole quantity at that time. */
  valueUsd: Usd
  /** Fee paid for this event. It raises the cost of an acquisition and lowers the proceeds of a disposal. */
  feeUsd?: Usd
  reference?: string
}

export interface RealizedGain {
  asset: string
  quantity: bigint
  acquiredAt: Date
  disposedAt: Date
  proceedsMicros: bigint
  costMicros: bigint
  gainMicros: bigint
  /** True when held for longer than `longTermAfterDays`. */
  longTerm: boolean
  reference?: string
}

export interface OpenLot {
  asset: string
  quantity: bigint
  costMicros: bigint
  acquiredAt: Date
}

export interface TaxReport {
  method: CostBasisMethod
  gains: RealizedGain[]
  openLots: OpenLot[]
  totals: { proceedsUsd: string; costUsd: string; gainUsd: string; shortTermGainUsd: string; longTermGainUsd: string }
}

export class MissingCostBasisError extends Error {
  constructor(asset: string, missing: bigint, at: Date) {
    super(`${asset}: ${missing} units disposed on ${at.toISOString()} have no recorded purchase. Add the missing acquisition first; guessing a cost of zero would overstate the gain.`)
    this.name = 'MissingCostBasisError'
  }
}

/**
 * Match disposals with lots. At the same instant, acquisitions are applied
 * first. Amounts split exactly: the parts always add up to the whole.
 */
export function computeGains(events: TaxEvent[], options: { method: CostBasisMethod; longTermAfterDays?: number }): TaxReport {
  const longTermMs = (options.longTermAfterDays ?? 365) * 86_400_000
  const lots: OpenLot[] = []
  const gains: RealizedGain[] = []

  const sorted = events
    .map((event, index) => ({ event, index }))
    .sort((a, b) => a.event.at.getTime() - b.event.at.getTime() || Number(a.event.type === 'dispose') - Number(b.event.type === 'dispose') || a.index - b.index)

  for (const { event } of sorted) {
    if (Number.isNaN(event.at.getTime())) throw new Error('Every event needs a valid date')
    if (event.quantity <= 0n) throw new Error(`${event.asset}: quantity must be above zero`)
    const value = toMicros(event.valueUsd)
    const fee = event.feeUsd === undefined ? 0n : toMicros(event.feeUsd)
    if (event.type === 'acquire') {
      lots.push({ asset: event.asset, quantity: event.quantity, costMicros: value + fee, acquiredAt: event.at })
      continue
    }

    let left = event.quantity
    let proceedsLeft = value - fee
    while (left > 0n) {
      const lot = pick(lots, event.asset, options.method)
      if (!lot) throw new MissingCostBasisError(event.asset, left, event.at)
      const quantity = lot.quantity < left ? lot.quantity : left
      // Taking shares from what remains, not from the original total, leaves no rounding residue.
      const costMicros = (lot.costMicros * quantity) / lot.quantity
      const proceedsMicros = (proceedsLeft * quantity) / left
      lot.quantity -= quantity
      lot.costMicros -= costMicros
      left -= quantity
      proceedsLeft -= proceedsMicros
      if (lot.quantity === 0n) lots.splice(lots.indexOf(lot), 1)
      gains.push({
        asset: event.asset,
        quantity,
        acquiredAt: lot.acquiredAt,
        disposedAt: event.at,
        proceedsMicros,
        costMicros,
        gainMicros: proceedsMicros - costMicros,
        longTerm: event.at.getTime() - lot.acquiredAt.getTime() > longTermMs,
        ...(event.reference ? { reference: event.reference } : {}),
      })
    }
  }

  const total = (pickValue: (g: RealizedGain) => bigint, list = gains): string => formatMicros(list.reduce((sum, g) => sum + pickValue(g), 0n))
  return {
    method: options.method,
    gains,
    openLots: lots,
    totals: {
      proceedsUsd: total((g) => g.proceedsMicros),
      costUsd: total((g) => g.costMicros),
      gainUsd: total((g) => g.gainMicros),
      shortTermGainUsd: total((g) => g.gainMicros, gains.filter((g) => !g.longTerm)),
      longTermGainUsd: total((g) => g.gainMicros, gains.filter((g) => g.longTerm)),
    },
  }
}

function pick(lots: OpenLot[], asset: string, method: CostBasisMethod): OpenLot | undefined {
  const own = lots.filter((l) => l.asset === asset)
  if (method === 'FIFO') return own[0]
  if (method === 'LIFO') return own.at(-1)
  // Highest cost per unit, compared by cross-multiplying so nothing is rounded.
  return own.reduce<OpenLot | undefined>((best, l) => (!best || l.costMicros * best.quantity > best.costMicros * l.quantity ? l : best), undefined)
}

/** CSV with one row per matched lot. Quantities are atomic units. */
export function gainsToCsv(report: TaxReport): string {
  return toCsv(
    ['asset', 'quantity_atomic', 'acquired', 'disposed', 'proceeds_usd', 'cost_usd', 'gain_usd', 'term', 'method', 'reference'],
    report.gains.map((g) => [
      g.asset, g.quantity.toString(), g.acquiredAt.toISOString(), g.disposedAt.toISOString(), formatMicros(g.proceedsMicros),
      formatMicros(g.costMicros), formatMicros(g.gainMicros), g.longTerm ? 'long' : 'short', report.method, g.reference,
    ]),
  )
}
