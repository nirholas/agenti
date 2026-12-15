import Stripe from 'stripe'
import { z } from 'zod'
import { PluginError, atomicAmount, definePlugin, parseLimit, stripeManifest, tool } from '@agenti/plugins-registry'
import type { AgentiPlugin } from '@agenti/plugins-registry'

export interface StripeAgentConfig {
  secretKey: string
  /** Signing secret of the webhook endpoint ("whsec_..."). */
  webhookSecret?: string
  /** Largest single payout, in the currency's smallest unit. Payouts are refused until it is set. */
  maxPayoutMinor?: bigint | string
  /** Passed to the Stripe SDK. Tests point it at a local server. */
  stripeOptions?: Stripe.StripeConfig
}

export interface SaleInput {
  /** Price in the currency's smallest unit (cents for USD). */
  amountMinor: bigint
  /** ISO 4217 code. */
  currency: string
  /** What the buyer sees. */
  name: string
  quantity?: number
  metadata?: Record<string, string>
  /** Reuse the same key when retrying, so a retry cannot create a second object. */
  idempotencyKey: string
}

export interface CheckoutInput extends SaleInput {
  successUrl: string
  cancelUrl?: string
}

export interface PayoutInput {
  amountMinor: bigint
  currency: string
  description?: string
  /** 'instant' costs more and needs an eligible account. Defaults to 'standard'. */
  method?: 'standard' | 'instant'
  idempotencyKey: string
}

export interface Funds { currency: string; amountMinor: bigint }

const NAME = 'stripe'

/** Stripe's API takes JSON numbers, so refuse anything a double cannot hold exactly. */
function toStripeAmount(amount: bigint): number {
  if (amount <= 0n) throw new PluginError(NAME, 'amount must be above zero', 'input')
  if (amount > BigInt(Number.MAX_SAFE_INTEGER)) throw new PluginError(NAME, 'amount is too large', 'input')
  return Number(amount)
}

export class StripeAgent {
  readonly stripe: Stripe
  private readonly webhookSecret: string | undefined
  private readonly maxPayout: bigint | undefined

  constructor(config: StripeAgentConfig) {
    if (!config.secretKey) throw new PluginError(NAME, 'secretKey is required', 'config')
    this.stripe = new Stripe(config.secretKey, config.stripeOptions)
    this.webhookSecret = config.webhookSecret
    this.maxPayout = parseLimit(NAME, 'maxPayoutMinor', config.maxPayoutMinor)
  }

  private lineItem(input: SaleInput) {
    return {
      quantity: input.quantity ?? 1,
      price_data: {
        currency: input.currency.toLowerCase(),
        unit_amount: toStripeAmount(input.amountMinor),
        product_data: { name: input.name },
      },
    }
  }

  /** A one-time Checkout page. The payment happens when the buyer completes it, not when this returns. */
  async createCheckout(input: CheckoutInput) {
    const session = await this.stripe.checkout.sessions.create(
      {
        mode: 'payment',
        line_items: [this.lineItem(input)],
        success_url: input.successUrl,
        ...(input.cancelUrl ? { cancel_url: input.cancelUrl } : {}),
        ...(input.metadata ? { metadata: input.metadata } : {}),
      },
      { idempotencyKey: input.idempotencyKey },
    )
    if (!session.url) throw new PluginError(NAME, `Checkout Session ${session.id} came back without a URL`)
    return { id: session.id, url: session.url, paymentStatus: session.payment_status }
  }

  async createPaymentLink(input: SaleInput) {
    const link = await this.stripe.paymentLinks.create(
      { line_items: [this.lineItem(input)], ...(input.metadata ? { metadata: input.metadata } : {}) },
      { idempotencyKey: input.idempotencyKey },
    )
    return { id: link.id, url: link.url, active: link.active }
  }

  async getCheckout(id: string) {
    const s = await this.stripe.checkout.sessions.retrieve(id)
    return {
      id: s.id,
      status: s.status,
      paymentStatus: s.payment_status,
      /** True only when Stripe reports the money as collected. */
      paid: s.payment_status === 'paid',
      amountMinor: s.amount_total === null ? null : BigInt(s.amount_total),
      currency: s.currency,
    }
  }

  async getBalance(): Promise<{ available: Funds[]; pending: Funds[] }> {
    const balance = await this.stripe.balance.retrieve()
    const map = (rows: Array<{ amount: number; currency: string }>): Funds[] =>
      rows.map((r) => ({ currency: r.currency, amountMinor: BigInt(r.amount) }))
    return { available: map(balance.available), pending: map(balance.pending) }
  }

  /**
   * Sends available balance to the bank account on the Stripe account. The
   * result is Stripe's status, usually 'pending': the bank has not been
   * credited yet, so follow it with getPayout() or the payout webhooks.
   */
  async createPayout(input: PayoutInput) {
    if (this.maxPayout === undefined) {
      throw new PluginError(NAME, 'set maxPayoutMinor (STRIPE_MAX_PAYOUT_MINOR) to allow payouts', 'limit')
    }
    if (input.amountMinor > this.maxPayout) {
      throw new PluginError(NAME, `payout of ${input.amountMinor} is over the limit of ${this.maxPayout}`, 'limit')
    }
    const payout = await this.stripe.payouts.create(
      {
        amount: toStripeAmount(input.amountMinor),
        currency: input.currency.toLowerCase(),
        method: input.method ?? 'standard',
        ...(input.description ? { description: input.description } : {}),
      },
      { idempotencyKey: input.idempotencyKey },
    )
    return this.payoutView(payout)
  }

  async getPayout(id: string) {
    return this.payoutView(await this.stripe.payouts.retrieve(id))
  }

  private payoutView(p: Stripe.Payout) {
    return {
      id: p.id,
      status: p.status,
      amountMinor: BigInt(p.amount),
      currency: p.currency,
      arrivalDate: new Date(p.arrival_date * 1000).toISOString(),
      failureMessage: p.failure_message,
    }
  }

  /**
   * Verifies a webhook and returns the event. Pass the raw request body exactly
   * as received. Parsed and re-serialized JSON does not verify.
   */
  async verifyWebhook(rawBody: string | Uint8Array, signatureHeader: string | null | undefined): Promise<Stripe.Event> {
    if (!this.webhookSecret) throw new PluginError(NAME, 'set webhookSecret (STRIPE_WEBHOOK_SECRET) to verify webhooks', 'config')
    if (!signatureHeader) throw new PluginError(NAME, 'the Stripe-Signature header is missing', 'input')
    const body = typeof rawBody === 'string' ? rawBody : Buffer.from(rawBody)
    return this.stripe.webhooks.constructEventAsync(body, signatureHeader, this.webhookSecret)
  }
}

const currency = z.string().regex(/^[A-Za-z]{3}$/, 'must be a 3-letter currency code')
const idempotencyKey = z.string().min(8).max(255).describe('Unique per purchase. Reuse it only to retry the same request.')
const sale = {
  amountMinor: atomicAmount.describe('Price in the smallest unit, e.g. "1999" for $19.99'),
  currency,
  name: z.string().min(1).max(250),
  quantity: z.number().int().min(1).max(999).optional(),
  metadata: z.record(z.string().max(40), z.string().max(500)).optional(),
  idempotencyKey,
}
/** Drops undefined values so optional fields satisfy exactOptionalPropertyTypes. */
function compact<T extends object>(value: T): { [K in keyof T]: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as never
}

export function stripePlugin(config: StripeAgentConfig): AgentiPlugin & { client: StripeAgent } {
  const client = new StripeAgent(config)
  const plugin = definePlugin(stripeManifest, [
    tool({
      name: 'stripe_create_checkout',
      input: z.object({ ...sale, successUrl: z.url(), cancelUrl: z.url().optional() }).strict(),
      execute: (input) => client.createCheckout(compact(input) as CheckoutInput),
    }),
    tool({ name: 'stripe_create_payment_link', input: z.object(sale).strict(), execute: (input) => client.createPaymentLink(compact(input) as SaleInput) }),
    tool({ name: 'stripe_get_checkout', input: z.object({ id: z.string().startsWith('cs_') }).strict(), execute: ({ id }) => client.getCheckout(id) }),
    tool({ name: 'stripe_get_balance', input: z.object({}).strict(), execute: () => client.getBalance() }),
    tool({
      name: 'stripe_create_payout',
      input: z
        .object({ amountMinor: atomicAmount, currency, description: z.string().max(500).optional(), method: z.enum(['standard', 'instant']).optional(), idempotencyKey })
        .strict(),
      execute: (input) => client.createPayout(compact(input) as PayoutInput),
    }),
    tool({ name: 'stripe_get_payout', input: z.object({ id: z.string().startsWith('po_') }).strict(), execute: ({ id }) => client.getPayout(id) }),
  ])
  return Object.assign(plugin, { client })
}
