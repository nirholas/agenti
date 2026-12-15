import { NWCClient } from '@getalby/sdk/nwc'
import { decodeInvoice, validatePreimage } from '@getalby/lightning-tools/bolt11'
import { fetchWithL402 } from '@getalby/lightning-tools/402/l402'
import { z } from 'zod'
import { PluginError, atomicAmount, definePlugin, lightningManifest, parseLimit, tool } from '@agenti/plugins-registry'
import type { AgentiPlugin } from '@agenti/plugins-registry'

const NAME = 'lightning'

/** The part of NWCClient this plugin uses. Amounts are millisatoshis. */
export type NwcWallet = Pick<NWCClient, 'getBalance' | 'payInvoice' | 'makeInvoice' | 'lookupInvoice' | 'close'>

export interface LightningConfig {
  /** nostr+walletconnect:// string from the wallet. */
  connectionString?: string
  /** An existing client, used instead of connectionString. */
  client?: NwcWallet
  /** Largest single payment in satoshis, before routing fees. Payments are refused until it is set. */
  maxPaymentSats?: bigint | string
}

export interface DecodedInvoice {
  paymentHash: string
  /** 0n when the invoice leaves the amount to the payer. */
  amountMsat: bigint
  description: string | null
  createdAt: string
  expiresAt: string
  expired: boolean
}

export interface PaymentResult {
  paymentHash: string
  /** Proof of payment. Its SHA-256 is the payment hash, which was checked. */
  preimage: string
  amountMsat: bigint
  feesPaidMsat: bigint
}

/** A response, with `payment` set when an L402 challenge was paid to get it. */
export type L402Response = Response & { payment?: { paid: boolean; amountSat: number; feesPaidMsat?: number; preimage?: string } }

/** The payment was sent, but the outcome is unknown. Look the invoice up before paying again. */
export class LightningPaymentUnknownError extends PluginError {
  constructor(readonly paymentHash: string, cause: unknown) {
    super(NAME, `no confirmation for payment ${paymentHash} (${cause instanceof Error ? cause.message : String(cause)}). It may still settle. Look it up before paying again`)
    this.name = 'LightningPaymentUnknownError'
    this.cause = cause
  }
}

/** BOLT11: an invoice without an expiry field is valid for one hour. */
const DEFAULT_EXPIRY_SECONDS = 3600

export function decodeBolt11(invoice: string): DecodedInvoice {
  const decoded = decodeInvoice(invoice.trim().replace(/^lightning:/i, ''))
  if (!decoded || !/^[0-9a-f]{64}$/i.test(decoded.paymentHash)) throw new PluginError(NAME, 'that is not a readable BOLT11 invoice', 'input')
  if (!Number.isSafeInteger(decoded.millisatoshi) || decoded.millisatoshi < 0) {
    // A fractional or unreadable amount must never pass as "no amount".
    throw new PluginError(NAME, 'the invoice amount could not be read exactly', 'input')
  }
  const expiresAt = (decoded.timestamp + (decoded.expiry ?? DEFAULT_EXPIRY_SECONDS)) * 1000
  return {
    paymentHash: decoded.paymentHash.toLowerCase(),
    amountMsat: BigInt(decoded.millisatoshi),
    description: decoded.description ?? null,
    createdAt: new Date(decoded.timestamp * 1000).toISOString(),
    expiresAt: new Date(expiresAt).toISOString(),
    expired: Date.now() >= expiresAt,
  }
}

function toMsatNumber(value: bigint): number {
  if (value <= 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) throw new PluginError(NAME, 'amount is out of range', 'input')
  return Number(value)
}

export class LightningWallet {
  private readonly client: NwcWallet
  private readonly maxMsat: bigint | undefined
  /** Payment hashes being paid right now, so two callers cannot pay one invoice at once. */
  private readonly inFlight = new Set<string>()

  constructor(config: LightningConfig) {
    if (config.client) this.client = config.client
    else if (config.connectionString) this.client = new NWCClient({ nostrWalletConnectUrl: config.connectionString })
    else throw new PluginError(NAME, 'set connectionString (NWC_URL) to a Nostr Wallet Connect string', 'config')
    const max = parseLimit(NAME, 'maxPaymentSats', config.maxPaymentSats)
    this.maxMsat = max === undefined ? undefined : max * 1000n
  }

  async getBalance(): Promise<{ balanceMsat: bigint }> {
    const { balance } = await this.client.getBalance()
    return { balanceMsat: BigInt(balance) }
  }

  async makeInvoice(input: { amountMsat: bigint; description?: string; expirySeconds?: number }) {
    const made = await this.client.makeInvoice({
      amount: toMsatNumber(input.amountMsat),
      ...(input.description ? { description: input.description } : {}),
      ...(input.expirySeconds ? { expiry: input.expirySeconds } : {}),
    })
    // Trust the invoice itself, not the wallet's summary of it.
    const decoded = decodeBolt11(made.invoice)
    if (decoded.amountMsat !== input.amountMsat) throw new PluginError(NAME, 'the wallet returned an invoice for a different amount')
    return { invoice: made.invoice, ...decoded }
  }

  async lookupInvoice(by: { invoice?: string; paymentHash?: string }) {
    if (!by.invoice === !by.paymentHash) throw new PluginError(NAME, 'give either invoice or paymentHash', 'input')
    const found = await this.client.lookupInvoice(by.invoice ? { invoice: by.invoice } : { payment_hash: by.paymentHash as string })
    return {
      paymentHash: found.payment_hash,
      direction: found.type,
      state: found.state,
      settled: found.state === 'settled' || Boolean(found.settled_at),
      amountMsat: BigInt(found.amount),
      feesPaidMsat: BigInt(found.fees_paid ?? 0),
      settledAt: found.settled_at ? new Date(found.settled_at * 1000).toISOString() : null,
    }
  }

  /**
   * Pays an invoice. The cap is checked against the amount inside the signed
   * invoice, not against anything the caller or the seller says about it.
   */
  async payInvoice(invoice: string, options: { amountMsat?: bigint; maxMsat?: bigint } = {}): Promise<PaymentResult> {
    if (this.maxMsat === undefined) {
      throw new PluginError(NAME, 'set maxPaymentSats (LIGHTNING_MAX_PAYMENT_SATS) to allow payments', 'limit')
    }
    const decoded = decodeBolt11(invoice)
    if (decoded.expired) throw new PluginError(NAME, `the invoice expired at ${decoded.expiresAt}`, 'input')
    const fixed = decoded.amountMsat > 0n
    if (!fixed && options.amountMsat === undefined) throw new PluginError(NAME, 'the invoice has no amount, so give amountMsat', 'input')
    if (fixed && options.amountMsat !== undefined && options.amountMsat !== decoded.amountMsat) {
      throw new PluginError(NAME, `the invoice asks for ${decoded.amountMsat} msat, not ${options.amountMsat}`, 'input')
    }
    const amount = fixed ? decoded.amountMsat : (options.amountMsat as bigint)
    const cap = options.maxMsat !== undefined && options.maxMsat < this.maxMsat ? options.maxMsat : this.maxMsat
    if (amount > cap) throw new PluginError(NAME, `the payment of ${amount} msat is over the limit of ${cap} msat`, 'limit')

    if (this.inFlight.has(decoded.paymentHash)) throw new PluginError(NAME, 'this invoice is already being paid', 'input')
    this.inFlight.add(decoded.paymentHash)
    try {
      let paid: Awaited<ReturnType<NwcWallet['payInvoice']>>
      try {
        paid = await this.client.payInvoice({ invoice: invoice.trim().replace(/^lightning:/i, ''), ...(fixed ? {} : { amount: toMsatNumber(amount) }) })
      } catch (err) {
        throw new LightningPaymentUnknownError(decoded.paymentHash, err)
      }
      if (!/^[0-9a-f]{64}$/i.test(paid.preimage ?? '') || !validatePreimage(paid.preimage, decoded.paymentHash)) {
        throw new LightningPaymentUnknownError(decoded.paymentHash, new Error('the wallet returned no valid proof of payment'))
      }
      return { paymentHash: decoded.paymentHash, preimage: paid.preimage, amountMsat: amount, feesPaidMsat: BigInt(paid.fees_paid ?? 0) }
    } finally {
      this.inFlight.delete(decoded.paymentHash)
    }
  }

  /**
   * Requests a URL and pays its L402 challenge once, if it sends one. The
   * protocol work is done by `@getalby/lightning-tools`; payments go through
   * payInvoice() above, so the same cap applies.
   */
  async fetchL402(url: string, init: RequestInit = {}, options: { maxMsat?: bigint } = {}): Promise<L402Response> {
    let refusal: PluginError | undefined
    try {
      return await fetchWithL402(url, init, {
        wallet: {
          payInvoice: async ({ invoice }) => {
            try {
              const paid = await this.payInvoice(invoice, options.maxMsat === undefined ? {} : { maxMsat: options.maxMsat })
              return { preimage: paid.preimage, fees_paid: Number(paid.feesPaidMsat) }
            } catch (err) {
              if (err instanceof PluginError && err.code !== 'provider') refusal = err
              throw err
            }
          },
        },
      })
    } catch (err) {
      // The library reports every failed payment as "may have settled". A
      // refusal happened before anything was sent, so say that instead.
      throw refusal ?? err
    }
  }

  close(): void {
    this.client.close()
  }
}

const invoiceInput = z.string().min(20).max(4000)
const compactOptions = <T extends object>(value: T) =>
  Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as { [K in keyof T]: Exclude<T[K], undefined> }

export function lightningPlugin(config: LightningConfig): AgentiPlugin & { client: LightningWallet } {
  const client = new LightningWallet(config)
  const maxMsat = atomicAmount.optional().describe('Lower cap for this call only. It cannot raise the configured cap.')
  const plugin = definePlugin(lightningManifest, [
    tool({ name: 'lightning_get_balance', input: z.object({}).strict(), execute: () => client.getBalance() }),
    tool({ name: 'lightning_decode_invoice', input: z.object({ invoice: invoiceInput }).strict(), execute: async ({ invoice }) => decodeBolt11(invoice) }),
    tool({
      name: 'lightning_make_invoice',
      input: z.object({ amountMsat: atomicAmount, description: z.string().max(639).optional(), expirySeconds: z.number().int().min(60).max(31_536_000).optional() }).strict(),
      execute: (input) => client.makeInvoice(compactOptions(input) as Parameters<LightningWallet['makeInvoice']>[0]),
    }),
    tool({
      name: 'lightning_lookup_invoice',
      input: z.object({ invoice: invoiceInput.optional(), paymentHash: z.string().regex(/^[0-9a-f]{64}$/i).optional() }).strict(),
      execute: (input) => client.lookupInvoice(compactOptions(input) as Parameters<LightningWallet['lookupInvoice']>[0]),
    }),
    tool({
      name: 'lightning_pay_invoice',
      input: z.object({ invoice: invoiceInput, amountMsat: atomicAmount.optional(), maxMsat }).strict(),
      execute: ({ invoice, ...options }) => client.payInvoice(invoice, compactOptions(options) as Parameters<LightningWallet['payInvoice']>[1]),
    }),
    tool({
      name: 'lightning_fetch',
      input: z.object({ url: z.url({ protocol: /^https?$/ }), method: z.enum(['GET', 'POST']).optional(), body: z.string().max(100_000).optional(), maxMsat }).strict(),
      execute: async ({ url, method, body, maxMsat: cap }) => {
        const init: RequestInit = { method: method ?? 'GET', ...(body === undefined ? {} : { body, headers: { 'content-type': 'application/json' } }) }
        const response = await client.fetchL402(url, init, cap === undefined ? {} : { maxMsat: cap })
        return {
          status: response.status,
          paid: response.payment?.paid ?? false,
          amountSat: response.payment?.amountSat ?? 0,
          body: (await response.text()).slice(0, 100_000),
        }
      },
    }),
  ])
  return Object.assign(plugin, { client })
}
