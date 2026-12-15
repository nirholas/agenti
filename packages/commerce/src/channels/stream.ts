import { decodePaymentSignatureHeader } from '@x402/core/http'
import { SETTLEMENT_OVERRIDES_HEADER } from '@x402/core/server'
import type { ChannelBuyer } from './buyer.js'

/**
 * Pay per second, over a payment channel.
 *
 * The buyer calls a route again and again. Each call authorizes at most
 * `maxTickSeconds` worth of time, and the seller charges only the seconds that
 * passed since the previous call. Nobody pays in advance: if the buyer stops
 * calling, the seller loses at most one tick, and the buyer owes nothing more.
 */
export interface StreamMeterOptions {
  /** Atomic units per second. */
  ratePerSecond: bigint
  /** The longest gap one call can pay for. A longer gap ends the stream and is not charged. */
  maxTickSeconds: number
  /** Streams remembered at once. The least recently used is dropped first. Default 10000. */
  maxStreams?: number
  /** Milliseconds, for tests. */
  now?: () => number
}

export interface Tick {
  /** False on the first call of a stream, and on the first call after a gap that ended the previous one. */
  running: boolean
  /** Time charged for. */
  milliseconds: number
  /** Atomic units to charge, rounded down. */
  amount: bigint
  /** Set this header on the response so the x402 middleware charges `amount` instead of the ceiling. */
  header: [name: string, value: string]
}

export class StreamMeter {
  private readonly streams = new Map<string, number>()
  private readonly maxTickMs: number
  private readonly now: () => number

  constructor(private readonly options: StreamMeterOptions) {
    if (options.ratePerSecond <= 0n) throw new Error('ratePerSecond must be positive')
    if (!Number.isSafeInteger(options.maxTickSeconds) || options.maxTickSeconds < 1) throw new Error('maxTickSeconds must be a whole number of seconds')
    this.maxTickMs = options.maxTickSeconds * 1000
    this.now = options.now ?? Date.now
  }

  /** The price to put on the route: the most one call can cost. */
  get ceiling(): bigint {
    return this.options.ratePerSecond * BigInt(this.options.maxTickSeconds)
  }

  /** Call once per verified request, with {@link streamId} of that request. */
  tick(id: string): Tick {
    const now = this.now()
    const previous = this.streams.get(id)
    const elapsed = previous === undefined ? undefined : Math.max(0, now - previous)
    const running = elapsed !== undefined && elapsed <= this.maxTickMs
    const milliseconds = running ? elapsed : 0
    const rate = this.options.ratePerSecond
    const amount = (rate * BigInt(milliseconds)) / 1000n
    this.streams.delete(id)
    // Advance by the time that was charged, rounded up. Time too short to cost a whole unit
    // stays on the clock, so frequent calls cost the same as rare ones.
    this.streams.set(id, running && previous !== undefined ? previous + Number((amount * 1000n + rate - 1n) / rate) : now)
    const oldest = this.streams.keys().next().value
    if (this.streams.size > (this.options.maxStreams ?? 10_000) && oldest !== undefined) this.streams.delete(oldest)
    return { running, milliseconds, amount, header: [SETTLEMENT_OVERRIDES_HEADER, JSON.stringify({ amount: amount.toString() })] }
  }

  end(id: string): void {
    this.streams.delete(id)
  }
}

/**
 * The channel a verified request was paid through, which identifies the
 * stream. Only call this behind the x402 middleware: the header is trusted
 * because the middleware already checked its signature.
 */
export function streamId(paymentSignatureHeader: string): string {
  const { payload } = decodePaymentSignatureHeader(paymentSignatureHeader)
  const voucher = (payload as { voucher?: { channelId?: unknown } }).voucher
  if (typeof voucher?.channelId !== 'string') throw new Error('This request was not paid through a channel')
  return voucher.channelId.toLowerCase()
}

export interface StreamChunk {
  response: Response
  /** What this call cost. */
  charged: bigint
  /** What the stream has cost so far. */
  total: bigint
}

/**
 * The buyer's side: yields one response per tick until the cap would be
 * reached, the seller stops answering, or `signal` aborts. Breaking out of the
 * loop stops the stream at once. Afterwards call `buyer.refund(url)` to get
 * the unused deposit back.
 */
export async function* streamPayments(params: {
  buyer: ChannelBuyer
  url: string
  intervalMs: number
  /** Stop before the stream can cost more than this. */
  cap: bigint
  /** The route's ceiling per call, from the seller's 402. */
  ceiling: bigint
  init?: RequestInit
  signal?: AbortSignal
}): AsyncGenerator<StreamChunk, void, void> {
  const { buyer, url, intervalMs, cap, ceiling, signal } = params
  let total = 0n
  while (!signal?.aborted && total + ceiling <= cap) {
    const response = await buyer.fetch(url, params.init)
    if (!response.ok) throw new Error(`The stream ended with HTTP ${response.status}`)
    const charged = buyer.chargeOf(response)
    if (charged === undefined) throw new Error('The seller sent no receipt; stopping the stream')
    if (charged > ceiling) throw new Error(`The seller charged ${charged} for one tick, over the ceiling of ${ceiling}`)
    total += charged
    yield { response, charged, total }
    await pause(intervalMs, signal)
  }
}

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve()
    const done = (): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal?.addEventListener('abort', done)
  })
}
