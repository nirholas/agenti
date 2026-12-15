/**
 * Payment evidence read from the chain.
 *
 * Reading the transfer follows nirholas/x402-receipts (src/chain.ts, Apache-2.0):
 * Transfer logs on EVM, token balance differences on Solana. This version names
 * both parties up front and requires the chain to agree, rather than inferring a
 * sender.
 */

import { getERC8004Chain } from '@agenti/sdk'
import { createPublicClient, http, parseEventLogs, TransactionReceiptNotFoundError, type Address, type Hash } from 'viem'
import { findStableAsset, STABLE_ASSETS, TEST_NETWORKS, usdMicros, type StableAsset } from './assets.js'
import { decodeBase58, requireWallet, SOLANA_DEVNET, SOLANA_MAINNET } from './wallet.js'

/** What someone says happened. Nothing here is trusted until {@link verifyPayment} returns. */
export interface PaymentClaim {
  /** CAIP-2 id. */
  network: string
  /** EVM transaction hash or Solana signature. */
  transaction: string
  payer: string
  payee: string
  asset: string
}

/** A payment the chain confirms. Amount and time come from the chain, never from the claim. */
export interface VerifiedPayment extends PaymentClaim {
  /** Net amount that moved from payer to payee, in the asset's smallest unit. */
  amount: bigint
  symbol: string
  usdMicros: bigint
  /** Block time in unix seconds. */
  paidAt: number
}

export class EvidenceError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EvidenceError'
  }
}

export interface EvidenceOptions {
  /** RPC URL per CAIP-2 network. Public endpoints are used when one is missing. */
  rpcUrls?: Record<string, string>
  /** Tokens accepted as evidence. Defaults to {@link STABLE_ASSETS}. */
  assets?: readonly StableAsset[]
  /** Blocks on top of an EVM payment before it counts. Default 3. */
  minConfirmations?: number
  /** Count payments on test networks. Default false: test money is free. */
  allowTestnets?: boolean
  timeoutMs?: number
}

/** A function that turns a claim into evidence. Swap it to add caching or a private indexer. */
export type PaymentVerifier = (claim: PaymentClaim) => Promise<VerifiedPayment>

const TRANSFER_ABI = [
  {
    name: 'Transfer',
    type: 'event',
    inputs: [
      { name: 'from', type: 'address', indexed: true },
      { name: 'to', type: 'address', indexed: true },
      { name: 'value', type: 'uint256', indexed: false },
    ],
  },
] as const

/** One id per payment, however it is spelled, so the same payment cannot count twice. */
export function paymentId(claim: PaymentClaim): string {
  const transaction = claim.network.startsWith('eip155:') ? claim.transaction.toLowerCase() : claim.transaction
  return [claim.network, transaction, requireWallet(claim.payer, 'payer').address, requireWallet(claim.payee, 'payee').address].join('|')
}

/**
 * Checks a claimed payment against the chain. Throws {@link EvidenceError} when
 * the chain disagrees, and the RPC's own error when the chain cannot be read.
 */
export async function verifyPayment(claim: PaymentClaim, options: EvidenceOptions = {}): Promise<VerifiedPayment> {
  const asset = findStableAsset(claim.network, claim.asset, options.assets ?? STABLE_ASSETS)
  if (!asset) throw new EvidenceError(`${claim.asset} on ${claim.network} is not an accepted payment asset`)
  if (TEST_NETWORKS.has(claim.network) && !options.allowTestnets) {
    throw new EvidenceError(`${claim.network} is a test network`)
  }
  const payer = requireWallet(claim.payer, 'payer')
  const payee = requireWallet(claim.payee, 'payee')
  const rail = claim.network.startsWith('solana:') ? 'solana' : 'evm'
  if (payer.rail !== rail || payee.rail !== rail) throw new EvidenceError('payer and payee must be accounts on the payment network')
  if (payer.address === payee.address) throw new EvidenceError('payer and payee are the same wallet')

  const base: PaymentClaim = {
    network: claim.network,
    transaction: claim.transaction,
    payer: payer.address,
    payee: payee.address,
    asset: asset.asset,
  }
  const { amount, paidAt } = rail === 'solana' ? await readSolana(base, options) : await readEvm(base, options)
  if (amount <= 0n) throw new EvidenceError(`Transaction ${claim.transaction} moved no ${asset.symbol} from payer to payee`)
  return {
    ...base,
    amount,
    paidAt,
    symbol: asset.symbol,
    usdMicros: usdMicros(claim.network, asset.asset, amount, options.assets ?? STABLE_ASSETS) ?? 0n,
  }
}

export function createPaymentVerifier(options: EvidenceOptions = {}): PaymentVerifier {
  return (claim) => verifyPayment(claim, options)
}

async function readEvm(claim: PaymentClaim, options: EvidenceOptions): Promise<{ amount: bigint; paidAt: number }> {
  if (!/^0x[0-9a-fA-F]{64}$/.test(claim.transaction)) throw new EvidenceError('Not an EVM transaction hash')
  const client = createPublicClient({
    chain: getERC8004Chain(claim.network).viemChain,
    transport: http(options.rpcUrls?.[claim.network], { timeout: options.timeoutMs ?? 15_000 }),
  })
  let receipt
  try {
    receipt = await client.getTransactionReceipt({ hash: claim.transaction as Hash })
  } catch (err) {
    if (err instanceof TransactionReceiptNotFoundError) throw new EvidenceError(`Transaction ${claim.transaction} is not on ${claim.network}`)
    throw err
  }
  if (receipt.status !== 'success') throw new EvidenceError(`Transaction ${claim.transaction} reverted`)
  const [head, block] = await Promise.all([client.getBlockNumber({ cacheTime: 0 }), client.getBlock({ blockHash: receipt.blockHash })])
  const needed = BigInt(options.minConfirmations ?? 3)
  if (head - receipt.blockNumber + 1n < needed) throw new EvidenceError(`Transaction ${claim.transaction} has fewer than ${needed} confirmations`)

  const same = (a: Address, b: string) => a.toLowerCase() === b.toLowerCase()
  let amount = 0n
  for (const log of parseEventLogs({ abi: TRANSFER_ABI, logs: receipt.logs })) {
    if (!same(log.address, claim.asset)) continue
    // Net of anything handed straight back in the same transaction.
    if (same(log.args.from, claim.payer) && same(log.args.to, claim.payee)) amount += log.args.value
    if (same(log.args.from, claim.payee) && same(log.args.to, claim.payer)) amount -= log.args.value
  }
  return { amount, paidAt: Number(block.timestamp) }
}

interface TokenBalance {
  mint: string
  owner?: string
  uiTokenAmount: { amount: string }
}

async function readSolana(claim: PaymentClaim, options: EvidenceOptions): Promise<{ amount: bigint; paidAt: number }> {
  if (decodeBase58(claim.transaction)?.length !== 64) throw new EvidenceError('Not a Solana transaction signature')
  const url =
    options.rpcUrls?.[claim.network] ??
    { [SOLANA_MAINNET]: 'https://api.mainnet-beta.solana.com', [SOLANA_DEVNET]: 'https://api.devnet.solana.com' }[claim.network]
  if (!url) throw new EvidenceError(`Unsupported network ${claim.network}`)
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'getTransaction',
      params: [claim.transaction, { encoding: 'jsonParsed', commitment: 'finalized', maxSupportedTransactionVersion: 1 }],
    }),
    signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
  })
  if (!response.ok) throw new Error(`Solana RPC answered ${response.status}`)
  const reply = (await response.json()) as {
    error?: { message: string }
    result?: { blockTime: number | null; meta: { err: unknown; preTokenBalances?: TokenBalance[]; postTokenBalances?: TokenBalance[] } | null } | null
  }
  if (reply.error) throw new Error(`Solana RPC error: ${reply.error.message}`)
  const tx = reply.result
  if (!tx) throw new EvidenceError(`Transaction ${claim.transaction} is not finalized on ${claim.network}`)
  if (!tx.meta || tx.meta.err !== null) throw new EvidenceError(`Transaction ${claim.transaction} failed`)
  if (tx.blockTime === null) throw new EvidenceError(`Transaction ${claim.transaction} has no block time`)

  const total = (balances: TokenBalance[] | undefined, owner: string): bigint =>
    (balances ?? []).filter((b) => b.mint === claim.asset && b.owner === owner).reduce((sum, b) => sum + BigInt(b.uiTokenAmount.amount), 0n)
  const change = (owner: string): bigint => total(tx.meta?.postTokenBalances, owner) - total(tx.meta?.preTokenBalances, owner)
  const sent = -change(claim.payer)
  const received = change(claim.payee)
  // Both sides have to move. The smaller side is what this payer can be shown to have paid.
  return { amount: sent < received ? sent : received, paidAt: tx.blockTime }
}
