import { createKeyPairSignerFromBytes } from '@solana/kit'
import { x402Client, x402HTTPClient } from '@x402/core/client'
import type { Network, PaymentRequirements, SettleResponse } from '@x402/core/types'
import { toClientEvmSigner } from '@x402/evm'
import { BatchSettlementEvmScheme } from '@x402/evm/batch-settlement/client'
import { FileClientChannelStorage } from '@x402/evm/batch-settlement/client/file-storage'
import { wrapFetchWithPayment } from '@x402/fetch'
import { BatchSvmScheme } from '@x402/svm/batch-settlement/client'
import { privateKeyToAccount } from 'viem/accounts'
import type { AgentiWallet } from '@agenti/core'
import { atomic, readerFor } from '../common.js'

/**
 * Payment channels, on the official x402 `batch-settlement` scheme.
 *
 * The first paid request deposits into a channel. Every later request only
 * signs a voucher for the running total, with no transaction. The seller
 * claims the newest voucher of many channels in one transaction, and the buyer
 * gets the unused deposit back. Vouchers, claims, refunds and recovery all come
 * from `@x402/evm` and `@x402/svm`; this module adds limits and one setup for
 * both chains.
 */

export interface ChannelBuyerOptions {
  wallet: Partial<Pick<AgentiWallet, 'evm' | 'solana'>>
  /** CAIP-2 network the channel lives on: `eip155:8453`, `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp`, ... */
  network: string
  /** Token contract or mint. Requests priced in anything else are refused. */
  asset: string
  rpcUrl: string
  /** Most a single request may authorize, in atomic units. */
  maxPerRequest: bigint
  /** Most all requests of this buyer together may authorize, in atomic units. */
  maxTotal: bigint
  /** What to lock in the channel when it opens or runs dry. Never more than `maxTotal` in total on EVM. */
  deposit: bigint
  /**
   * EVM: folder that keeps the channel state across restarts. Without it the
   * state is rebuilt from the seller's answer and the chain. Solana finds its
   * channel on chain.
   */
  storageDir?: string
  /** Opens a separate channel to the same seller. Default 0. */
  salt?: bigint
  fetch?: typeof globalThis.fetch
}

export interface ChannelBuyer {
  /** `fetch` that pays 402 answers through the channel. Throws before signing when a limit would be exceeded. */
  fetch: (input: string | URL, init?: RequestInit) => Promise<Response>
  /** Atomic units paid so far: what sellers charged, plus the full ceiling of requests whose outcome is unknown. */
  spent(): bigint
  /** Closes the channel behind `url` and returns the unused deposit. */
  refund(url: string): Promise<SettleResponse>
  /** The charge the seller reported on a paid response, or undefined when it was free. */
  chargeOf(response: Response): bigint | undefined
}

export async function createChannelBuyer(options: ChannelBuyerOptions): Promise<ChannelBuyer> {
  const { wallet, network, asset, rpcUrl, maxPerRequest, maxTotal, deposit } = options
  if (maxPerRequest <= 0n || maxTotal < maxPerRequest) throw new Error('Set 0 < maxPerRequest <= maxTotal')
  if (deposit <= 0n || deposit > maxTotal) throw new Error('Set 0 < deposit <= maxTotal')
  const request = options.fetch ?? globalThis.fetch
  const isEvm = network.startsWith('eip155:')
  const matches = (requirements: PaymentRequirements): boolean =>
    requirements.scheme === 'batch-settlement' &&
    requirements.network === network &&
    (isEvm ? requirements.asset.toLowerCase() === asset.toLowerCase() : requirements.asset === asset) &&
    atomic(requirements.amount) <= maxPerRequest

  const client = new x402Client().setSpendControls(false)
  // Replaces the default USD cap with exact ones: this asset, this network, an atomic maximum.
  client.registerPolicy((_version, accepts) => accepts.filter(matches))

  let scheme: { refund(url: string, options?: { fetch?: typeof globalThis.fetch }): Promise<SettleResponse> }
  if (isEvm) {
    if (!wallet.evm) throw new Error(`A channel on ${network} needs an EVM wallet`)
    const reader = readerFor({ chainId: Number(network.slice('eip155:'.length)), rpcUrl })
    const evm = new BatchSettlementEvmScheme(toClientEvmSigner(privateKeyToAccount(wallet.evm.privateKey), reader), {
      salt: options.salt ?? 0n,
      ...(options.storageDir ? { storage: new FileClientChannelStorage({ directory: options.storageDir }) } : {}),
      depositStrategy: ({ currentBalance, minimumDepositAmount }) => {
        const room = maxTotal - atomic(currentBalance, 'channel balance')
        const minimum = atomic(minimumDepositAmount, 'minimum deposit')
        if (minimum > room) throw new Error(`The channel needs ${minimum} more, over the ${maxTotal} limit; nothing was signed`)
        const wanted = deposit > minimum ? deposit : minimum
        return wanted < room ? wanted : room
      },
    })
    client.register(network as Network, evm)
    scheme = evm
  } else if (network.startsWith('solana:')) {
    if (!wallet.solana) throw new Error(`A channel on ${network} needs a Solana wallet`)
    const svm = new BatchSvmScheme(await createKeyPairSignerFromBytes(wallet.solana.privateKey), {
      rpcUrl,
      depositAmount: deposit,
      salt: options.salt ?? 0n,
    })
    client.register(network as Network, svm)
    scheme = svm
  } else {
    throw new Error(`Channels are not available on ${network}`)
  }

  let charged = 0n
  // Requests that signed a voucher and have no confirmed charge yet, at their full ceiling.
  const unconfirmed = new Map<string, bigint>()
  const total = (): bigint => [...unconfirmed.values()].reduce((sum, amount) => sum + amount, charged)

  const http = new x402HTTPClient(client)
  const chargeOf = (response: Response): bigint | undefined => {
    let settled: SettleResponse
    try {
      settled = http.getPaymentSettleResponse((name) => response.headers.get(name))
    } catch {
      return undefined
    }
    if (!settled.success) return undefined
    const reported = (settled.extra?.['chargedAmount'] as string | undefined) ?? settled.amount
    return reported === undefined ? undefined : atomic(reported, 'charged amount')
  }

  // Cumulative vouchers must be signed in order, so one channel serves one request at a time.
  let queue: Promise<unknown> = Promise.resolve()
  const inOrder = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task)
    queue = run.catch(() => undefined)
    return run
  }

  return {
    spent: total,
    chargeOf,
    refund: (url) => inOrder(() => scheme.refund(url, { fetch: request })),
    fetch: (input, init) =>
      inOrder(async () => {
        const id = crypto.randomUUID()
        const guarded = new x402HTTPClient(client)
        const paying = wrapFetchWithPayment(async (target, targetInit) => {
          const response = await request(target, targetInit)
          if (response.status === 402 && !unconfirmed.has(id)) {
            const body: unknown = await response.clone().json().catch(() => undefined)
            const required = guarded.getPaymentRequiredResponse((name) => response.headers.get(name), body)
            const ceilings = required.accepts.filter(matches).map((accept) => atomic(accept.amount))
            const ceiling = ceilings.reduce((most, amount) => (amount > most ? amount : most), 0n)
            if (ceiling === 0n) throw new Error(`${String(input)} offers no channel payment within the limits; nothing was signed`)
            if (total() + ceiling > maxTotal) {
              throw new Error(`Paying ${ceiling} more would pass the ${maxTotal} limit (${total()} used); nothing was signed`)
            }
            unconfirmed.set(id, ceiling)
          }
          return response
        }, guarded)
        const response = await paying(input, init)
        const charge = chargeOf(response)
        const ceiling = unconfirmed.get(id)
        if (charge !== undefined) {
          if (ceiling !== undefined && charge > ceiling) throw new Error(`The seller charged ${charge}, more than the authorized ${ceiling}`)
          unconfirmed.delete(id)
          charged += charge
        }
        return response
      }),
  }
}
