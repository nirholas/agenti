import { x402HTTPClient } from '@x402/core/client'
import type { PaymentRequired, SettleResponse } from '@x402/core/types'
import type { AgentiWallet } from '@agenti/core'
import { createAgentiX402Client } from '@agenti/sdk'
import { atomic } from './common.js'

/** The one way a caller is willing to pay. Anything else the server offers is ignored. */
export interface PaymentLimit {
  /** CAIP-2, for example eip155:8453. */
  network: string
  /** Token contract or mint. */
  asset: string
  /** Atomic units of `asset`. */
  maxAmount: bigint
}

export interface PaymentReceipt {
  url: string
  network: string
  asset: string
  payTo: string
  /** Atomic units the payer signed for. Zero when the server did not ask for payment. */
  amount: bigint
  /** Settlement transaction as reported by the server. */
  transaction?: string
}

/** A payment was signed and sent, but the server did not confirm settling it. The money may have moved. */
export class UnconfirmedPaymentError extends Error {
  constructor(
    readonly receipt: PaymentReceipt,
    detail: string,
    cause?: unknown,
  ) {
    super(`Payment of ${receipt.amount} to ${receipt.payTo} is unconfirmed: ${detail}`, { cause })
    this.name = 'UnconfirmedPaymentError'
  }
}

const sameAsset = (a: string, b: string): boolean => (a.startsWith('0x') ? a.toLowerCase() === b.toLowerCase() : a === b)

/**
 * Fetches an x402 resource, paying at most `limit.maxAmount` in exactly
 * `limit.asset` on `limit.network`, and reports what was paid. Signs once and
 * never retries.
 */
export async function payOnce(
  url: string,
  params: {
    wallet: Partial<Pick<AgentiWallet, 'evm' | 'solana'>>
    limit: PaymentLimit
    init?: RequestInit
    fetch?: typeof globalThis.fetch
    solanaRpcUrl?: string
  },
): Promise<{ response: Response; receipt: PaymentReceipt }> {
  const { wallet, limit, init = {}, fetch: request = globalThis.fetch } = params
  const unpaid: PaymentReceipt = { url, network: limit.network, asset: limit.asset, payTo: '', amount: 0n }
  const first = await request(url, init)
  if (first.status !== 402) return { response: first, receipt: unpaid }

  const http = new x402HTTPClient(
    createAgentiX402Client({
      ...(wallet.evm ? { evm: wallet.evm } : {}),
      ...(wallet.solana ? { solana: wallet.solana } : {}),
      ...(params.solanaRpcUrl ? { solanaRpcUrl: params.solanaRpcUrl } : {}),
      // The limit below is stricter: one asset, one network, an atomic maximum.
      spendControls: false,
    }),
  )
  const body: unknown = await first.json().catch(() => undefined)
  const required: PaymentRequired = http.getPaymentRequiredResponse((name) => first.headers.get(name), body)
  const priced = required.accepts
    .filter((option) => option.scheme === 'exact' && option.network === limit.network && sameAsset(option.asset, limit.asset))
    .map((option) => ({ option, amount: atomic((option as { maxAmountRequired?: string }).maxAmountRequired ?? option.amount) }))
  const choice = priced.filter(({ amount }) => amount <= limit.maxAmount).sort((a, b) => (a.amount < b.amount ? -1 : 1))[0]
  if (!choice) {
    const cheapest = priced.map(({ amount }) => amount).sort((a, b) => (a < b ? -1 : 1))[0]
    throw new Error(
      cheapest === undefined
        ? `${url} cannot be paid in ${limit.asset} on ${limit.network}`
        : `${url} asks for ${cheapest}, more than the limit of ${limit.maxAmount}; nothing was signed`,
    )
  }

  const receipt: PaymentReceipt = { url, network: limit.network, asset: limit.asset, payTo: choice.option.payTo, amount: choice.amount }
  const payload = await http.createPaymentPayload({ ...required, accepts: [choice.option] })
  const headers = new Headers(init.headers)
  for (const [name, value] of Object.entries(http.encodePaymentSignatureHeader(payload))) headers.set(name, value)
  let response: Response
  try {
    response = await request(url, { ...init, headers })
  } catch (cause) {
    throw new UnconfirmedPaymentError(receipt, 'the connection failed after the payment was sent', cause)
  }
  let settled: SettleResponse | undefined
  try {
    settled = http.getPaymentSettleResponse((name) => response.headers.get(name))
  } catch {
    settled = undefined
  }
  if (!settled?.success) {
    throw new UnconfirmedPaymentError(receipt, settled?.errorReason ?? `HTTP ${response.status} without a settlement receipt`)
  }
  return { response, receipt: { ...receipt, transaction: settled.transaction } }
}
