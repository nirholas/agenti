import { x402HTTPClient } from '@x402/core/client'
import type { PaymentRequired, PaymentRequirements } from '@x402/core/types'
import { networkMatchesPattern } from '@x402/core/utils'
import { findDefaultAsset as findEvmAsset } from '@x402/evm'
import { findDefaultAsset as findSolanaAsset } from '@x402/svm'
import type { AgentiWallet } from '@agenti/core'
import { createAgentiX402Client, emitEvent, LEGACY_EVM_NETWORKS, LEGACY_SOLANA_NETWORKS, SOLANA_DEVNET_CAIP2, SOLANA_MAINNET_CAIP2 } from '@agenti/sdk'
import { BudgetEngine, BudgetExceededError, merchantHost, type Reservation, type SpendIntent } from './budget.js'
import { ApprovalError } from './approvals.js'
import { stablecoinToMicros } from './money.js'

type AnyRequirements = PaymentRequirements & { maxAmountRequired?: string; description?: string }

export interface PaidDetails {
  agent: string
  url: string
  merchant: string
  recipient: string
  network: string
  asset: string
  /** Atomic token units. */
  amount: string
  amountMicros: bigint
  category?: string
  txHash?: string
  /** False when the server did not confirm settlement. The spend still counts. */
  confirmed: boolean
  at: number
}

export interface GuardedPayConfig {
  wallet: AgentiWallet
  budget: BudgetEngine
  /** Agent whose budget pays. */
  agent: string
  solanaRpcUrl?: string
  /** Networks to try first, as CAIP-2 ids or patterns such as "solana:*". */
  preferNetworks?: string[]
  /** Extra check on the payee before anything is signed, for example sanctions screening. Throw to refuse. */
  screenRecipient?: (recipient: string, network: string) => void | Promise<void>
  /** Dollar value in micro-dollars for a token that is not a known dollar stablecoin. Without it such tokens are refused. */
  valueInMicros?: (asset: string, amount: bigint, network: string) => bigint | Promise<bigint>
  /** Called after each payment leaves, for analytics and audit logs. */
  onPaid?: (details: PaidDetails) => void | Promise<void>
}

export interface GuardedPayOptions extends RequestInit {
  /** Refuse any option that asks for more than this many atomic units, on top of the budget. */
  maxAmount?: string | bigint
  approvalId?: string
  category?: string
}

/** Payment terms that cannot be paid, with the reason for each offered option. */
export class NoPayableOptionError extends Error {
  constructor(url: string, readonly reasons: string[]) {
    super(`Could not pay for ${url}: ${reasons.join('; ')}`)
    this.name = 'NoPayableOptionError'
  }
}

/** Map a v1 network name such as "base" to its CAIP-2 id. CAIP-2 ids pass through. */
export function toCaip2(network: string): string {
  if (network.includes(':')) return network
  const name = LEGACY_SOLANA_NETWORKS[network] ?? network
  if (name === 'solana') return SOLANA_MAINNET_CAIP2
  if (name === 'solana-devnet') return SOLANA_DEVNET_CAIP2
  const chainId = LEGACY_EVM_NETWORKS[network]
  return chainId === undefined ? network : `eip155:${chainId}`
}

/**
 * A fetch that pays x402 challenges inside a budget. The budget is reserved
 * before anything is signed, for the exact amount, payee and network that get
 * signed. Once a payment is signed it counts as spent, even when the server
 * answers with an error, because the server could still settle it.
 */
export function createGuardedPay(config: GuardedPayConfig): (url: string, options?: GuardedPayOptions) => Promise<Response> {
  return async (url, options = {}) => {
    const { approvalId, category, maxAmount, ...init } = options
    const cap = maxAmount === undefined ? undefined : BigInt(maxAmount)
    const response = await fetch(url, init)
    if (response.status !== 402) return response

    // Judge and pay the host that actually asked for money, not the one that redirected to it.
    const target = response.url || url
    const client = createAgentiX402Client({
      evm: config.wallet.evm,
      solana: config.wallet.solana,
      spendControls: false, // the budget decides, on the exact requirement
      ...(config.solanaRpcUrl ? { solanaRpcUrl: config.solanaRpcUrl } : {}),
    })
    const http = new x402HTTPClient(client)
    const required = await readChallenge(http, response)
    if (!required?.accepts?.length) return response

    const reasons: string[] = []
    let blocked: BudgetExceededError | undefined
    for (const requirements of order(required.accepts as AnyRequirements[], config.preferNetworks)) {
      const network = toCaip2(requirements.network)
      let reservation: Reservation | undefined
      let encoded: string
      let amountMicros: bigint
      const amount = requirements.maxAmountRequired ?? requirements.amount
      const description = requirements.description ?? required.resource?.description
      try {
        if (network.startsWith('solana:') && typeof requirements.extra?.['feePayer'] !== 'string') {
          throw new Error('this Solana option asks the payer to submit the transfer itself, which guarded pay does not do')
        }
        if (requirements.scheme !== 'exact') throw new Error(`scheme ${requirements.scheme} is not supported by guarded pay`)
        if (cap !== undefined && BigInt(amount) > cap) throw new Error(`the price ${amount} is over maxAmount ${cap}`)
        amountMicros = await valueOf(config, requirements.asset, amount, network)
        const intent: SpendIntent = {
          agent: config.agent,
          amountUsd: amountMicros,
          recipient: requirements.payTo,
          network,
          merchant: target,
          resource: target,
          ...(description ? { description } : {}),
          validForSeconds: settleWindow(requirements, network),
          ...(category ? { category } : {}),
          ...(approvalId ? { approvalId } : {}),
        }
        await config.screenRecipient?.(requirements.payTo, network)
        reservation = config.budget.reserve(intent)
        const payload = await http.createPaymentPayload({ ...required, accepts: [requirements] })
        encoded = Object.values(http.encodePaymentSignatureHeader(payload))[0] ?? ''
        if (!encoded) throw new Error('the x402 client returned no payment header')
      } catch (err) {
        if (reservation) config.budget.release(reservation.id)
        if (err instanceof BudgetExceededError && (!blocked || err.decision.requiresApproval)) blocked = err
        else if (err instanceof ApprovalError && !blocked) reasons.push(`${network}: ${err.message}`)
        if (!(err instanceof ApprovalError)) reasons.push(`${network}: ${err instanceof Error ? err.message : String(err)}`)
        continue
      }

      // Signed from here on: the spend is committed before the request leaves.
      config.budget.commit(reservation.id)
      const headers = new Headers(init.headers)
      headers.delete('x-payment')
      headers.set(required.x402Version >= 2 ? 'PAYMENT-SIGNATURE' : 'X-Payment', encoded)
      const result = await fetch(target, { ...init, headers, redirect: 'error' })

      let txHash: string | undefined
      try {
        txHash = http.getPaymentSettleResponse((name) => result.headers.get(name)).transaction || undefined
      } catch {
        txHash = undefined
      }
      if (txHash) config.budget.commit(reservation.id, { txHash })
      const details: PaidDetails = {
        agent: config.agent,
        url: target,
        merchant: merchantHost(target),
        recipient: requirements.payTo,
        network,
        asset: requirements.asset,
        amount,
        amountMicros,
        ...(category ? { category } : {}),
        ...(txHash ? { txHash } : {}),
        confirmed: result.status !== 402 && txHash !== undefined,
        at: Date.now(),
      }
      if (result.status !== 402) emitEvent({ type: 'pay', url: target, amount, network, ...(txHash ? { txHash } : {}), ts: details.at })
      await config.onPaid?.(details)
      return result
    }

    if (blocked) throw blocked
    throw new NoPayableOptionError(url, reasons)
  }
}

/**
 * How long the payee can settle the signed payment. On EVM the signature says
 * so itself. A Solana transaction carries no such time: it dies with its
 * blockhash, which takes about 90 seconds, so never count on less than 120.
 */
function settleWindow(requirements: AnyRequirements, network: string): number {
  const seconds = Number(requirements.maxTimeoutSeconds)
  return network.startsWith('solana:') ? Math.max(seconds, 120) : seconds
}

async function readChallenge(http: x402HTTPClient, response: Response): Promise<PaymentRequired | undefined> {
  const header = (name: string): string | null => response.headers.get(name)
  const body: unknown = header('PAYMENT-REQUIRED') ? undefined : await response.clone().json().catch(() => undefined)
  try {
    return http.getPaymentRequiredResponse(header, body)
  } catch {
    return undefined
  }
}

async function valueOf(config: GuardedPayConfig, asset: string, amount: string, network: string): Promise<bigint> {
  if (!/^\d+$/.test(amount)) throw new Error(`invalid amount ${amount}`)
  const atomic = BigInt(amount)
  const id = network as `${string}:${string}`
  const known = network.startsWith('solana:') ? findSolanaAsset(asset, id) : findEvmAsset(asset, id)
  if (known) return stablecoinToMicros(atomic, known.decimals)
  if (!config.valueInMicros) throw new Error(`token ${asset} is not a known dollar stablecoin, so its price is unknown`)
  const value = await config.valueInMicros(asset, atomic, network)
  if (typeof value !== 'bigint' || value < 0n) throw new Error(`no valid price for token ${asset}`)
  return value
}

function order(accepts: AnyRequirements[], prefer: string[] | undefined): AnyRequirements[] {
  if (!prefer?.length) return accepts
  const rank = (r: AnyRequirements): number => {
    const index = prefer.findIndex((p) => p === r.network || networkMatchesPattern(p as `${string}:${string}`, toCaip2(r.network) as `${string}:${string}`))
    return index === -1 ? prefer.length : index
  }
  return [...accepts].sort((a, b) => rank(a) - rank(b))
}
