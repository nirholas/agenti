import { z } from 'zod'
import { PluginError, atomicAmount, definePlugin, parseLimit, paypalManifest, tool } from '@agenti/plugins-registry'
import type { AgentiPlugin } from '@agenti/plugins-registry'

/**
 * PayPal REST client for Orders v2, Payouts v1 and webhook verification,
 * written against PayPal's published OpenAPI documents:
 * https://github.com/paypal/paypal-rest-api-specifications
 * The official server SDK has no Payouts API, so this calls REST directly.
 */

const NAME = 'paypal'
const HOSTS = { sandbox: 'https://api-m.sandbox.paypal.com', live: 'https://api-m.paypal.com' } as const
/** PayPal does not accept decimals for these: https://developer.paypal.com/reference/currency-codes/ */
const ZERO_DECIMAL = new Set(['HUF', 'JPY', 'TWD'])

export interface PayPalConfig {
  clientId: string
  clientSecret: string
  /** Defaults to 'sandbox', so nothing is live by accident. */
  environment?: 'sandbox' | 'live'
  webhookId?: string
  /** Largest total of one payout batch, in the currency's smallest unit. Payouts are refused until it is set. */
  maxPayoutMinor?: bigint | string
  /** For tests. */
  baseUrl?: string
  fetch?: typeof globalThis.fetch
}

export interface CreateOrderInput {
  amountMinor: bigint
  currency: string
  description?: string
  /** Your own reference for this sale. */
  customId?: string
  returnUrl?: string
  cancelUrl?: string
  /** Reuse the same id when retrying, so a retry cannot create a second order. */
  requestId: string
}

export interface PayoutItem {
  recipientType: 'EMAIL' | 'PHONE' | 'PAYPAL_ID'
  receiver: string
  amountMinor: bigint
  note?: string
}

export interface CreatePayoutInput {
  /** PayPal rejects a batch id it has seen before, which makes retries safe. */
  batchId: string
  currency: string
  items: PayoutItem[]
  emailSubject?: string
  emailMessage?: string
}

type Raw = Record<string, unknown>
const isRaw = (v: unknown): v is Raw => v !== null && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)
function compact<T extends object>(value: T): { [K in keyof T]: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as never
}

/** 1999n USD to "19.99". Integer arithmetic only. */
export function toPayPalValue(amountMinor: bigint, currency: string): string {
  if (amountMinor <= 0n) throw new PluginError(NAME, 'amount must be above zero', 'input')
  if (ZERO_DECIMAL.has(currency.toUpperCase())) return amountMinor.toString()
  return `${amountMinor / 100n}.${(amountMinor % 100n).toString().padStart(2, '0')}`
}

/** "19.99" USD to 1999n. Throws on anything it cannot represent exactly. */
export function fromPayPalValue(value: string, currency: string): bigint {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value)
  if (!match) throw new PluginError(NAME, `unreadable amount "${value}"`)
  const decimals = ZERO_DECIMAL.has(currency.toUpperCase()) ? 0 : 2
  const fraction = match[3] ?? ''
  if (/[1-9]/.test(fraction.slice(decimals))) throw new PluginError(NAME, `amount "${value}" has too many decimals for ${currency}`)
  const minor = BigInt(match[2] as string) * 10n ** BigInt(decimals) + BigInt(fraction.slice(0, decimals).padEnd(decimals, '0') || '0')
  return match[1] ? -minor : minor
}

export interface WebhookHeaders {
  'paypal-auth-algo'?: string | null
  'paypal-cert-url'?: string | null
  'paypal-transmission-id'?: string | null
  'paypal-transmission-sig'?: string | null
  'paypal-transmission-time'?: string | null
}

export class PayPalAgent {
  readonly environment: 'sandbox' | 'live'
  private readonly baseUrl: string
  private readonly fetchImpl: typeof globalThis.fetch
  private readonly maxPayout: bigint | undefined
  private token: { value: string; expiresAt: number } | undefined
  private pendingToken: Promise<string> | undefined

  constructor(private readonly config: PayPalConfig) {
    if (!config.clientId || !config.clientSecret) throw new PluginError(NAME, 'clientId and clientSecret are required', 'config')
    const environment = config.environment ?? 'sandbox'
    if (environment !== 'sandbox' && environment !== 'live') throw new PluginError(NAME, 'environment must be "sandbox" or "live"', 'config')
    this.environment = environment
    this.baseUrl = config.baseUrl ?? HOSTS[environment]
    this.fetchImpl = config.fetch ?? globalThis.fetch
    this.maxPayout = parseLimit(NAME, 'maxPayoutMinor', config.maxPayoutMinor)
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now()) return this.token.value
    this.pendingToken ??= (async () => {
      const res = await this.fetchImpl(`${this.baseUrl}/v1/oauth2/token`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${this.config.clientId}:${this.config.clientSecret}`).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: 'grant_type=client_credentials',
        signal: AbortSignal.timeout(30_000),
      })
      const json: unknown = await res.json().catch(() => undefined)
      const value = isRaw(json) ? str(json['access_token']) : undefined
      if (!res.ok || !value) throw new PluginError(NAME, `sign-in to the ${this.environment} API failed with ${res.status}`, 'config')
      const lifetime = isRaw(json) ? Number(json['expires_in'] ?? 0) : 0
      this.token = { value, expiresAt: Date.now() + Math.max(0, lifetime - 60) * 1000 }
      return value
    })().finally(() => { this.pendingToken = undefined })
    return this.pendingToken
  }

  private async request(method: 'GET' | 'POST', path: string, body?: string, requestId?: string): Promise<Raw> {
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${await this.accessToken()}`,
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
        ...(requestId ? { 'PayPal-Request-Id': requestId } : {}),
      },
      ...(body === undefined ? {} : { body }),
      signal: AbortSignal.timeout(30_000),
    })
    const json: unknown = await res.json().catch(() => undefined)
    if (!res.ok) {
      const issue = isRaw(json) && Array.isArray(json['details']) && isRaw(json['details'][0]) ? str(json['details'][0]['issue']) : undefined
      const detail = isRaw(json) ? [str(json['name']), issue, str(json['message']), str(json['debug_id'])].filter(Boolean).join(', ') : ''
      throw new PluginError(NAME, `${method} ${path.split('?')[0]} failed with ${res.status}${detail ? ` (${detail})` : ''}`)
    }
    if (!isRaw(json)) throw new PluginError(NAME, `${path} returned no JSON`)
    return json
  }

  /** Creates an order. Nothing is charged until the buyer approves it and captureOrder() succeeds. */
  async createOrder(input: CreateOrderInput) {
    const currency = input.currency.toUpperCase()
    const raw = await this.request('POST', '/v2/checkout/orders', JSON.stringify({
      intent: 'CAPTURE',
      purchase_units: [compact({ amount: { currency_code: currency, value: toPayPalValue(input.amountMinor, currency) }, description: input.description, custom_id: input.customId })],
      ...(input.returnUrl || input.cancelUrl
        ? { payment_source: { paypal: { experience_context: compact({ return_url: input.returnUrl, cancel_url: input.cancelUrl, user_action: 'PAY_NOW' }) } } }
        : {}),
    }), input.requestId)
    return this.orderView(raw)
  }

  /** Collects an approved order. Pass the same requestId when retrying. */
  async captureOrder(id: string, requestId: string) {
    return this.orderView(await this.request('POST', `/v2/checkout/orders/${encodeURIComponent(id)}/capture`, '{}', requestId))
  }

  async getOrder(id: string) {
    return this.orderView(await this.request('GET', `/v2/checkout/orders/${encodeURIComponent(id)}`))
  }

  private orderView(raw: Raw) {
    const id = str(raw['id'])
    const status = str(raw['status'])
    if (!id || !status) throw new PluginError(NAME, 'the API returned an order without an id or status')
    const links = Array.isArray(raw['links']) ? raw['links'].filter(isRaw) : []
    const units = Array.isArray(raw['purchase_units']) ? raw['purchase_units'].filter(isRaw) : []
    const captures = units.flatMap((u) => {
      const payments = isRaw(u['payments']) ? u['payments'] : {}
      return Array.isArray(payments['captures']) ? payments['captures'].filter(isRaw) : []
    }).map((c) => {
      const amount = isRaw(c['amount']) ? c['amount'] : {}
      const currency = String(amount['currency_code'])
      return { id: String(c['id']), status: String(c['status']), currency, amountMinor: fromPayPalValue(String(amount['value']), currency) }
    })
    return {
      id,
      /** CREATED, SAVED, APPROVED, VOIDED, COMPLETED or PAYER_ACTION_REQUIRED */
      status,
      approveUrl: str(links.find((l) => l['rel'] === 'payer-action' || l['rel'] === 'approve')?.['href']) ?? null,
      /** True only when every capture completed. An order can be COMPLETED while its capture is still PENDING. */
      paid: captures.length > 0 && captures.every((c) => c.status === 'COMPLETED'),
      captures,
    }
  }

  /**
   * Sends money from the PayPal balance. PayPal processes batches in the
   * background, so the result is a batch to follow with getPayout().
   */
  async createPayout(input: CreatePayoutInput) {
    if (this.maxPayout === undefined) throw new PluginError(NAME, 'set maxPayoutMinor (PAYPAL_MAX_PAYOUT_MINOR) to allow payouts', 'limit')
    if (input.items.length === 0) throw new PluginError(NAME, 'a payout needs at least one item', 'input')
    const currency = input.currency.toUpperCase()
    const items = input.items.map((item, index) =>
      compact({
        recipient_type: item.recipientType,
        receiver: item.receiver,
        amount: { currency, value: toPayPalValue(item.amountMinor, currency) },
        note: item.note,
        sender_item_id: `${input.batchId}-${index}`.slice(-63),
      }),
    )
    const total = input.items.reduce((sum, item) => sum + item.amountMinor, 0n)
    if (total > this.maxPayout) throw new PluginError(NAME, `payout of ${total} is over the limit of ${this.maxPayout}`, 'limit')
    const raw = await this.request('POST', '/v1/payments/payouts', JSON.stringify({
      sender_batch_header: compact({ sender_batch_id: input.batchId, email_subject: input.emailSubject, email_message: input.emailMessage }),
      items,
    }), input.batchId)
    return this.batchView(raw)
  }

  async getPayout(batchId: string) {
    return this.batchView(await this.request('GET', `/v1/payments/payouts/${encodeURIComponent(batchId)}`))
  }

  private batchView(raw: Raw) {
    const header = isRaw(raw['batch_header']) ? raw['batch_header'] : {}
    const id = str(header['payout_batch_id'])
    const status = str(header['batch_status'])
    if (!id || !status) throw new PluginError(NAME, 'the API returned a payout without an id or status')
    const items = Array.isArray(raw['items']) ? raw['items'].filter(isRaw) : []
    return {
      batchId: id,
      /** DENIED, PENDING, PROCESSING, SUCCESS or CANCELED. SUCCESS means processed, so check each item. */
      status,
      items: items.map((item) => {
        const error = isRaw(item['errors']) ? item['errors'] : {}
        return {
          id: String(item['payout_item_id']),
          /** Only SUCCESS means the recipient was credited. UNCLAIMED money returns after 30 days. */
          status: String(item['transaction_status']),
          error: str(error['message']) ?? null,
        }
      }),
    }
  }

  /**
   * Asks PayPal whether a webhook is genuine and returns the event. Pass the
   * raw body as received: it is forwarded byte for byte, because re-encoding
   * it would break the signature.
   */
  async verifyWebhook(rawBody: string, headers: WebhookHeaders | Headers): Promise<Raw> {
    if (!this.config.webhookId) throw new PluginError(NAME, 'set webhookId (PAYPAL_WEBHOOK_ID) to verify webhooks', 'config')
    const read = (name: keyof WebhookHeaders): string => {
      const value = headers instanceof Headers ? headers.get(name) : headers[name]
      if (!value) throw new PluginError(NAME, `the ${name} header is missing`, 'input')
      return value
    }
    let event: unknown
    try { event = JSON.parse(rawBody) } catch { throw new PluginError(NAME, 'the webhook body is not JSON', 'input') }
    if (!isRaw(event)) throw new PluginError(NAME, 'the webhook body is not an object', 'input')
    const fields = JSON.stringify({
      auth_algo: read('paypal-auth-algo'),
      cert_url: read('paypal-cert-url'),
      transmission_id: read('paypal-transmission-id'),
      transmission_sig: read('paypal-transmission-sig'),
      transmission_time: read('paypal-transmission-time'),
      webhook_id: this.config.webhookId,
    })
    const result = await this.request('POST', '/v1/notifications/verify-webhook-signature', `${fields.slice(0, -1)},"webhook_event":${rawBody}}`)
    if (result['verification_status'] !== 'SUCCESS') throw new PluginError(NAME, 'the webhook signature is not valid', 'input')
    return event
  }
}

const currency = z.string().regex(/^[A-Za-z]{3}$/, 'must be a 3-letter currency code')
const requestId = z.string().min(8).max(108).describe('Unique per action. Reuse it only to retry the same request.')
const orderId = z.string().regex(/^[A-Z0-9]{1,36}$/)

export function paypalPlugin(config: PayPalConfig): AgentiPlugin & { client: PayPalAgent } {
  const client = new PayPalAgent(config)
  const plugin = definePlugin(paypalManifest, [
    tool({
      name: 'paypal_create_order',
      input: z
        .object({ amountMinor: atomicAmount.describe('Price in the smallest unit, e.g. "1999" for $19.99'), currency, description: z.string().min(1).max(127).optional(), customId: z.string().min(1).max(127).optional(), returnUrl: z.url().optional(), cancelUrl: z.url().optional(), requestId })
        .strict(),
      execute: (input) => client.createOrder(compact(input) as CreateOrderInput),
    }),
    tool({ name: 'paypal_capture_order', input: z.object({ id: orderId, requestId }).strict(), execute: (input) => client.captureOrder(input.id, input.requestId) }),
    tool({ name: 'paypal_get_order', input: z.object({ id: orderId }).strict(), execute: ({ id }) => client.getOrder(id) }),
    tool({
      name: 'paypal_create_payout',
      input: z
        .object({
          batchId: z.string().min(8).max(60).describe('Unique per payout. Reuse it only to retry the same payout.'),
          currency,
          items: z.array(z.object({ recipientType: z.enum(['EMAIL', 'PHONE', 'PAYPAL_ID']), receiver: z.string().min(1).max(127), amountMinor: atomicAmount, note: z.string().max(1000).optional() }).strict()).min(1).max(500),
          emailSubject: z.string().max(255).optional(),
          emailMessage: z.string().max(1000).optional(),
        })
        .strict(),
      execute: (input) => client.createPayout({ ...compact(input), items: input.items.map((i) => compact(i)) } as CreatePayoutInput),
    }),
    tool({ name: 'paypal_get_payout', input: z.object({ batchId: z.string().regex(/^[A-Z0-9]{1,30}$/) }).strict(), execute: ({ batchId }) => client.getPayout(batchId) }),
  ])
  return Object.assign(plugin, { client })
}
