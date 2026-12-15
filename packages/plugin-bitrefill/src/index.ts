import { z } from 'zod'
import { PluginError, bitrefillManifest, definePlugin, tool } from '@agenti/plugins-registry'
import type { AgentiPlugin } from '@agenti/plugins-registry'

/**
 * Client for the Bitrefill v2 API, written against https://docs.bitrefill.com
 * as of December 2026.
 */

const NAME = 'bitrefill'
const BASE_URL = 'https://api.bitrefill.com/v2'

/** Payment codes from https://docs.bitrefill.com/docs/crypto-payments, plus the account balance. */
export const PAYMENT_METHODS = [
  'balance', 'bitcoin', 'lightning', 'ethereum', 'eth_base', 'eth_arbitrum',
  'usdc_erc20', 'usdc_polygon', 'usdc_solana', 'usdc_base', 'usdc_arbitrum',
  'usdt_trc20', 'usdt_erc20', 'usdt_polygon', 'litecoin', 'dogecoin', 'dash', 'solana',
] as const
export type PaymentMethod = (typeof PAYMENT_METHODS)[number]

export interface BitrefillConfig {
  apiKey: string
  /** For tests. */
  baseUrl?: string
  fetch?: typeof globalThis.fetch
}

/** One line of an order. Give `packageId`, or `value` for products with a range. */
export interface OrderLine {
  productId: string
  packageId?: string
  /** A number for gift cards and top-ups, a plan such as "3GB, 30 Days" for eSIMs. */
  value?: number | string
  quantity?: number
  /** E.164, for top-ups. */
  phoneNumber?: string
  /** Adds data to an eSIM you already bought. */
  esimId?: string
}

export interface CreateInvoiceInput {
  products: OrderLine[]
  paymentMethod: PaymentMethod
  /** 'esim' orders go to a separate endpoint. */
  kind?: 'standard' | 'esim'
  /** Where Bitrefill returns crypto when an order fails. */
  refundAddress?: string
  /** Pays at once from the Bitrefill balance. Only valid with paymentMethod 'balance'. */
  autoPay?: boolean
  webhookUrl?: string
  email?: string
}

export interface Product {
  id: string
  name: string
  type?: string
  countryCode?: string
  currency?: string
  inStock?: boolean
  recipientType?: string
  packages: Array<{ id: string; value: string; price?: number }>
  range?: { min: number; max: number; step?: number }
}

export interface InvoiceOrder { id: string; status: string; productId?: string }

export interface Invoice {
  id: string
  /** unpaid, payment_detected, payment_confirmed, pending, complete, blocked, denied, payment_error */
  status: string
  payment: {
    method?: string
    /** Crypto address, or the BOLT11 invoice for Lightning. */
    address?: string
    currency?: string
    /** The exact amount to send, as the API gave it. */
    price?: string
    status?: string
  }
  orders: InvoiceOrder[]
}

export interface Order {
  id: string
  /** created, payment_detected, processing, delivered, failed, refunded */
  status: string
  product?: Record<string, unknown>
  /** Present once delivered. Treat it like cash. */
  redemptionInfo?: Record<string, unknown>
}

const FINAL_FAILURES = new Set(['blocked', 'denied', 'payment_error'])

type Raw = Record<string, unknown>
const isRaw = (v: unknown): v is Raw => v !== null && typeof v === 'object' && !Array.isArray(v)
const text = (v: unknown): string | undefined => (v === undefined || v === null ? undefined : String(v))
function compact<T extends Raw>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T
}

function product(raw: Raw): Product {
  const packages = Array.isArray(raw['packages']) ? raw['packages'].filter(isRaw) : []
  const range = isRaw(raw['range']) ? raw['range'] : undefined
  return compact({
    id: String(raw['id']),
    name: String(raw['name'] ?? raw['id']),
    type: text(raw['type']),
    countryCode: text(raw['country_code'] ?? raw['country']),
    currency: text(raw['currency']),
    inStock: typeof raw['in_stock'] === 'boolean' ? raw['in_stock'] : undefined,
    recipientType: text(raw['recipient_type']),
    // The reference names this `id`, the guides `package_id`. Accept both.
    packages: packages.map((p) => compact({ id: String(p['package_id'] ?? p['id']), value: String(p['value']), price: typeof p['price'] === 'number' ? p['price'] : undefined })),
    range: range ? compact({ min: Number(range['min']), max: Number(range['max']), step: range['step'] === undefined ? undefined : Number(range['step']) }) : undefined,
  }) as unknown as Product
}

function invoice(raw: Raw): Invoice {
  const id = text(raw['id'])
  const status = text(raw['status'])
  if (!id || !status) throw new PluginError(NAME, 'the API returned an invoice without an id or status')
  const payment = isRaw(raw['payment']) ? raw['payment'] : {}
  const orders = Array.isArray(raw['orders']) ? raw['orders'].filter(isRaw) : []
  return {
    id,
    status,
    payment: compact({ method: text(payment['method']), address: text(payment['address']), currency: text(payment['currency']), price: text(payment['price']), status: text(payment['status']) }) as Invoice['payment'],
    orders: orders.map((o) => compact({ id: String(o['id']), status: String(o['status']), productId: isRaw(o['product']) ? text(o['product']['id']) : undefined }) as InvoiceOrder),
  }
}

export class BitrefillClient {
  private readonly baseUrl: string
  private readonly fetchImpl: typeof globalThis.fetch

  constructor(private readonly config: BitrefillConfig) {
    if (!config.apiKey) throw new PluginError(NAME, 'apiKey is required', 'config')
    this.baseUrl = (config.baseUrl ?? BASE_URL).replace(/\/+$/, '')
    this.fetchImpl = config.fetch ?? globalThis.fetch
  }

  private async request(method: 'GET' | 'POST', path: string, body?: unknown): Promise<unknown> {
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${this.config.apiKey}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(30_000),
    })
    const json: unknown = await res.json().catch(() => undefined)
    if (!res.ok) {
      const detail = isRaw(json) ? [text(json['error_code']), text(json['message'])].filter(Boolean).join(': ') : ''
      throw new PluginError(NAME, `${method} ${path.split('?')[0]} failed with ${res.status}${detail ? ` (${detail})` : ''}`)
    }
    if (!isRaw(json) || json['data'] === undefined) throw new PluginError(NAME, `${path.split('?')[0]} returned no data`)
    return json['data']
  }

  private async list(path: string): Promise<Product[]> {
    const data = await this.request('GET', path)
    if (!Array.isArray(data)) throw new PluginError(NAME, 'expected a product list')
    return data.filter(isRaw).map(product)
  }

  private async one(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Raw> {
    const data = await this.request(method, path, body)
    if (!isRaw(data)) throw new PluginError(NAME, 'expected an object')
    return data
  }

  /** Search by keyword. `country` (ISO code) is filtered here, because the search endpoint has no such parameter. */
  async search(query: string, options: { country?: string; limit?: number; includeTestProducts?: boolean } = {}): Promise<Product[]> {
    const params = new URLSearchParams({ q: query, limit: String(options.limit ?? 50) })
    if (options.includeTestProducts) params.set('include_test_products', 'true')
    const found = await this.list(`/products/search?${params}`)
    const country = options.country?.toUpperCase()
    return country ? found.filter((p) => p.countryCode?.toUpperCase() === country) : found
  }

  async listEsims(limit = 50): Promise<Product[]> {
    return this.list(`/products/esims?limit=${limit}`)
  }

  async getProduct(id: string, kind: 'standard' | 'esim' = 'standard'): Promise<Product> {
    return product(await this.one('GET', `/products/${kind === 'esim' ? 'esims/' : ''}${encodeURIComponent(id)}`))
  }

  async checkPhoneNumber(phoneNumber: string): Promise<unknown> {
    return this.request('GET', `/check_phone_number?phone_number=${encodeURIComponent(phoneNumber)}`)
  }

  async getBalance(): Promise<unknown> {
    return this.request('GET', '/accounts/balance')
  }

  async createInvoice(input: CreateInvoiceInput): Promise<Invoice> {
    if (input.products.length === 0) throw new PluginError(NAME, 'order at least one product', 'input')
    if (input.autoPay && input.paymentMethod !== 'balance') throw new PluginError(NAME, 'autoPay needs paymentMethod "balance"', 'input')
    for (const line of input.products) {
      if ((line.packageId === undefined) === (line.value === undefined)) {
        throw new PluginError(NAME, `${line.productId}: give either packageId or value`, 'input')
      }
    }
    const body = compact({
      products: input.products.map((p) =>
        compact({ product_id: p.productId, package_id: p.packageId, value: p.value, quantity: p.quantity ?? 1, phone_number: p.phoneNumber, esim_id: p.esimId }),
      ),
      payment_method: input.paymentMethod,
      auto_pay: input.autoPay,
      refund_address: input.refundAddress,
      webhook_url: input.webhookUrl,
      email: input.email,
    })
    const created = invoice(await this.one('POST', input.kind === 'esim' ? '/esims' : '/invoices', body))
    if (input.paymentMethod !== 'balance' && (!created.payment.address || !created.payment.price)) {
      throw new PluginError(NAME, `invoice ${created.id} came back without payment details`)
    }
    return created
  }

  async getInvoice(id: string): Promise<Invoice> {
    return invoice(await this.one('GET', `/invoices/${encodeURIComponent(id)}`))
  }

  async getOrder(id: string): Promise<Order> {
    const raw = await this.one('GET', `/orders/${encodeURIComponent(id)}`)
    return compact({
      id: String(raw['id']),
      status: String(raw['status']),
      product: isRaw(raw['product']) ? raw['product'] : undefined,
      redemptionInfo: isRaw(raw['redemption_info']) ? raw['redemption_info'] : undefined,
    }) as unknown as Order
  }

  /**
   * Polls until the invoice is complete, then returns every order with its
   * redemption info. Throws when payment fails or time runs out. A timeout says
   * nothing about the payment, so look the invoice up again before paying twice.
   */
  async waitForInvoice(id: string, options: { timeoutMs?: number; intervalMs?: number } = {}): Promise<{ invoice: Invoice; orders: Order[] }> {
    const deadline = Date.now() + (options.timeoutMs ?? 600_000)
    for (;;) {
      const current = await this.getInvoice(id)
      if (current.status === 'complete') {
        return { invoice: current, orders: await Promise.all(current.orders.map((o) => this.getOrder(o.id))) }
      }
      if (FINAL_FAILURES.has(current.status)) throw new PluginError(NAME, `invoice ${id} ended as ${current.status}`)
      if (Date.now() >= deadline) throw new PluginError(NAME, `invoice ${id} is still ${current.status}. Check it again before paying a second time`)
      await new Promise((r) => setTimeout(r, options.intervalMs ?? 5_000))
    }
  }
}

const id = z.string().min(1).max(200)
const line = z
  .object({
    productId: id,
    packageId: z.string().max(300).optional(),
    value: z.union([z.number().positive(), z.string().min(1).max(100)]).optional(),
    quantity: z.number().int().min(1).max(20).optional(),
    phoneNumber: z.string().regex(/^\+[1-9]\d{6,14}$/, 'must be in E.164 format, e.g. +15551234567').optional(),
    esimId: z.string().optional(),
  })
  .strict()

export function bitrefillPlugin(config: BitrefillConfig): AgentiPlugin & { client: BitrefillClient } {
  const client = new BitrefillClient(config)
  const kind = z.enum(['standard', 'esim']).optional()
  const plugin = definePlugin(bitrefillManifest, [
    tool({
      name: 'bitrefill_search',
      input: z.object({ query: z.string().min(1).max(100), country: z.string().length(2).optional(), limit: z.number().int().min(1).max(50).optional(), includeTestProducts: z.boolean().optional() }).strict(),
      execute: ({ query, ...options }) => client.search(query, compact(options) as { country?: string; limit?: number; includeTestProducts?: boolean }),
    }),
    tool({ name: 'bitrefill_list_esims', input: z.object({ limit: z.number().int().min(1).max(50).optional() }).strict(), execute: ({ limit }) => client.listEsims(limit) }),
    tool({ name: 'bitrefill_get_product', input: z.object({ id, kind }).strict(), execute: (input) => client.getProduct(input.id, input.kind) }),
    tool({ name: 'bitrefill_check_phone_number', input: z.object({ phoneNumber: line.shape.phoneNumber.unwrap() }).strict(), execute: ({ phoneNumber }) => client.checkPhoneNumber(phoneNumber) }),
    tool({ name: 'bitrefill_get_balance', input: z.object({}).strict(), execute: () => client.getBalance() }),
    tool({
      name: 'bitrefill_create_invoice',
      input: z
        .object({ products: z.array(line).min(1).max(20), paymentMethod: z.enum(PAYMENT_METHODS), kind, refundAddress: z.string().max(200).optional(), autoPay: z.boolean().optional(), webhookUrl: z.url({ protocol: /^https$/ }).optional(), email: z.email().optional() })
        .strict(),
      execute: (input) => client.createInvoice(compact(input) as CreateInvoiceInput),
    }),
    tool({ name: 'bitrefill_get_invoice', input: z.object({ id }).strict(), execute: (input) => client.getInvoice(input.id) }),
    tool({ name: 'bitrefill_get_order', input: z.object({ id }).strict(), execute: (input) => client.getOrder(input.id) }),
  ])
  return Object.assign(plugin, { client })
}
