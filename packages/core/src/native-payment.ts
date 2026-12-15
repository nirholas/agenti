/**
 * Paying for a resource with a chain's own coin (ETH, POL, SOL, ...).
 *
 * x402 `exact` moves tokens through a signed authorization, and a native coin
 * has no such thing: the payer has to send the transfer itself. So the payer
 * sends it, then presents the transaction hash plus a signature from the paying
 * wallet. The seller checks the chain and consumes the hash.
 *
 * The signature matters. A transaction hash is public the moment it lands, so
 * without it anyone watching the chain could spend somebody else's payment.
 *
 * The x402 scheme name is `native`. It is an agenti extension, not part of the
 * x402 specification: clients that do not know it skip the option.
 */
import { createPublicClient, getAddress, http, isAddress, isHash } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { Connection, PublicKey } from '@solana/web3.js'
import { NATIVE, findChain, rpcUrlFor } from './chains.js'
import type { ChainInfo, EvmChainInfo, SolanaChainInfo } from './chains.js'
import type { EVMWallet, SolanaWallet } from './types.js'
import type { ReplayStore } from './replay.js'

export const NATIVE_SCHEME = 'native'

/** How old a native payment may be and still buy something, in seconds. */
export const NATIVE_MAX_AGE_SECONDS = 900

export interface NativeTerms {
  /** Any name {@link findChain} understands. */
  network: string
  payTo: string
  /** Atomic units: wei or lamports. */
  amount: string
}

export interface NativeProof {
  transaction: string
  payer: string
  /** The payer's signature over {@link nativeProofMessage}. Hex on EVM, base64 on Solana. */
  proof: string
}

export interface NativeVerifyOptions {
  rpcUrls?: Partial<Record<string, string>>
  /** Blocks on top of the payment before it counts, on EVM. Default 1, meaning mined. */
  confirmations?: number
  /** Solana commitment. Default 'finalized'. */
  commitment?: 'confirmed' | 'finalized'
  /** Oldest payment accepted, in seconds. Default {@link NATIVE_MAX_AGE_SECONDS}. */
  maxAgeSeconds?: number
  replay?: ReplayStore
  now?: () => number
}

export type NativeVerdict = { valid: true; payer: string; transaction: string } | { valid: false; error: string }

function chainFor(network: string): ChainInfo {
  const chain = findChain(network)
  if (!chain) throw new Error(`Unsupported network: ${network}`)
  return chain
}

/** The exact text the payer signs. Binds the transaction to one seller and price. */
export function nativeProofMessage(terms: NativeTerms, transaction: string): string {
  return [
    'agenti native payment',
    `network: ${chainFor(terms.network).caip2}`,
    `pay to: ${terms.payTo}`,
    `amount: ${terms.amount}`,
    `transaction: ${transaction}`,
  ].join('\n')
}

const PKCS8_ED25519_PREFIX = Uint8Array.from([0x30, 0x2e, 2, 1, 0, 0x30, 5, 6, 3, 0x2b, 0x65, 0x70, 4, 0x22, 4, 0x20])

async function signEd25519(secretKey: Uint8Array, message: Uint8Array): Promise<Uint8Array> {
  const pkcs8 = new Uint8Array(48)
  pkcs8.set(PKCS8_ED25519_PREFIX)
  pkcs8.set(secretKey.slice(0, 32), 16)
  const key = await crypto.subtle.importKey('pkcs8', pkcs8, 'Ed25519', false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('Ed25519', key, new Uint8Array(message)))
}

async function verifyEd25519(publicKey: Uint8Array, signature: Uint8Array, message: Uint8Array): Promise<boolean> {
  const key = await crypto.subtle.importKey('raw', new Uint8Array(publicKey), 'Ed25519', false, ['verify'])
  return crypto.subtle.verify('Ed25519', key, new Uint8Array(signature), new Uint8Array(message))
}

/** Signs the proof for a native transfer that this wallet already sent. */
export async function signNativeProof(
  wallet: { evm?: EVMWallet; solana?: SolanaWallet },
  terms: NativeTerms,
  transaction: string,
): Promise<NativeProof> {
  const message = nativeProofMessage(terms, transaction)
  if (chainFor(terms.network).kind === 'evm') {
    if (!wallet.evm) throw new Error('An EVM wallet is required to prove this payment')
    const account = privateKeyToAccount(wallet.evm.privateKey)
    return { transaction, payer: account.address, proof: await account.signMessage({ message }) }
  }
  if (!wallet.solana) throw new Error('A Solana wallet is required to prove this payment')
  const signature = await signEd25519(wallet.solana.privateKey, new TextEncoder().encode(message))
  return { transaction, payer: wallet.solana.address, proof: Buffer.from(signature).toString('base64') }
}

function replayKey(chain: ChainInfo, transaction: string): string {
  return `${chain.caip2}:${chain.kind === 'evm' ? transaction.toLowerCase() : transaction}`
}

/**
 * Checks that a native transfer paid these terms. Reads the replay store but
 * does not claim, so a check is repeatable. Throws when the RPC cannot answer:
 * an outage is not a rejected payment.
 */
export async function verifyNativePayment(
  proof: NativeProof,
  terms: NativeTerms,
  options: NativeVerifyOptions = {},
): Promise<NativeVerdict> {
  const chain = findChain(terms.network)
  if (!chain) return { valid: false, error: `Unsupported network: ${terms.network}` }
  if (!/^[1-9]\d*$/.test(terms.amount)) return { valid: false, error: `Invalid amount: ${terms.amount}` }
  if (typeof proof?.transaction !== 'string' || typeof proof.payer !== 'string' || typeof proof.proof !== 'string') {
    return { valid: false, error: 'A native payment needs transaction, payer and proof' }
  }
  if (await options.replay?.has(replayKey(chain, proof.transaction))) {
    return { valid: false, error: 'Payment transaction already used' }
  }
  return chain.kind === 'evm' ? verifyEvm(chain, proof, terms, options) : verifySolana(chain, proof, terms, options)
}

function freshness(paidAtSeconds: number, options: NativeVerifyOptions): string | undefined {
  const maxAge = options.maxAgeSeconds ?? NATIVE_MAX_AGE_SECONDS
  const age = Math.floor((options.now ?? Date.now)() / 1000) - paidAtSeconds
  return age > maxAge ? `Payment is ${age} seconds old; the limit is ${maxAge}` : undefined
}

async function verifyEvm(
  chain: EvmChainInfo,
  proof: NativeProof,
  terms: NativeTerms,
  options: NativeVerifyOptions,
): Promise<NativeVerdict> {
  const invalid = (error: string): NativeVerdict => ({ valid: false, error })
  if (!isHash(proof.transaction)) return invalid('Malformed transaction hash')
  if (!isAddress(proof.payer) || !isAddress(terms.payTo)) return invalid('Malformed address')

  const client = createPublicClient({ chain: chain.viemChain, transport: http(rpcUrlFor(chain, options.rpcUrls)) })
  const signed = await client.verifyMessage({
    address: proof.payer,
    message: nativeProofMessage(terms, proof.transaction),
    signature: proof.proof as `0x${string}`,
  }).catch(() => false)
  if (!signed) return invalid('Proof is not signed by the payer')

  const notFound = (err: unknown): undefined => {
    if (err instanceof Error && /NotFoundError$/.test(err.name)) return undefined
    throw new Error(`RPC error on ${chain.key}: ${err instanceof Error ? err.message : String(err)}`)
  }
  const [transaction, receipt] = await Promise.all([
    client.getTransaction({ hash: proof.transaction }).catch(notFound),
    client.getTransactionReceipt({ hash: proof.transaction }).catch(notFound),
  ])
  if (!transaction || !receipt) return invalid('Transaction not found. It may still be pending.')
  if (receipt.status !== 'success') return invalid('Transaction failed on chain')
  if (getAddress(transaction.from) !== getAddress(proof.payer)) return invalid('The payer did not send this transaction')
  if (!transaction.to || getAddress(transaction.to) !== getAddress(terms.payTo)) return invalid('Payment recipient mismatch')
  if (transaction.value < BigInt(terms.amount)) {
    return invalid(`Insufficient payment amount: received ${transaction.value}, required ${terms.amount}`)
  }

  const [head, block] = await Promise.all([
    client.getBlockNumber({ cacheTime: 0 }),
    client.getBlock({ blockHash: receipt.blockHash }),
  ])
  const confirmations = head - receipt.blockNumber + 1n
  const needed = BigInt(options.confirmations ?? 1)
  if (confirmations < needed) return invalid(`Payment has ${confirmations} of ${needed} confirmations`)
  const stale = freshness(Number(block.timestamp), options)
  if (stale) return invalid(stale)
  return { valid: true, payer: getAddress(proof.payer), transaction: proof.transaction }
}

async function verifySolana(
  chain: SolanaChainInfo,
  proof: NativeProof,
  terms: NativeTerms,
  options: NativeVerifyOptions,
): Promise<NativeVerdict> {
  const invalid = (error: string): NativeVerdict => ({ valid: false, error })
  if (!/^[1-9A-HJ-NP-Za-km-z]{80,96}$/.test(proof.transaction)) return invalid('Malformed transaction signature')
  let payer: PublicKey
  let payTo: PublicKey
  try {
    payer = new PublicKey(proof.payer)
    payTo = new PublicKey(terms.payTo)
  } catch {
    return invalid('Malformed address')
  }
  const message = new TextEncoder().encode(nativeProofMessage(terms, proof.transaction))
  const signed = await verifyEd25519(payer.toBytes(), Buffer.from(proof.proof, 'base64'), message).catch(() => false)
  if (!signed) return invalid('Proof is not signed by the payer')

  const commitment = options.commitment ?? 'finalized'
  const connection = new Connection(rpcUrlFor(chain, options.rpcUrls), commitment)
  const tx = await connection
    .getTransaction(proof.transaction, { commitment, maxSupportedTransactionVersion: 1 })
    .catch((err: unknown) => {
      throw new Error(`RPC error on ${chain.key}: ${err instanceof Error ? err.message : String(err)}`)
    })
  if (!tx) return invalid(`Transaction not found at ${commitment} commitment. It may still be settling.`)
  if (!tx.meta || tx.meta.err) return invalid('Transaction failed on chain')

  // Balance changes rather than decoded instructions: they count what moved.
  const keys = tx.transaction.message.getAccountKeys(
    tx.meta.loadedAddresses ? { accountKeysFromLookups: tx.meta.loadedAddresses } : undefined,
  )
  let payerIndex = -1
  let payToIndex = -1
  for (let i = 0; i < keys.length; i++) {
    if (keys.get(i)?.equals(payer)) payerIndex = i
    if (keys.get(i)?.equals(payTo)) payToIndex = i
  }
  if (payToIndex === -1) return invalid('Payment recipient mismatch')
  if (payerIndex === -1 || payerIndex >= tx.transaction.message.header.numRequiredSignatures) {
    return invalid('The payer did not send this transaction')
  }
  const delta = (index: number): bigint => BigInt(tx.meta!.postBalances[index]!) - BigInt(tx.meta!.preBalances[index]!)
  const required = BigInt(terms.amount)
  if (delta(payToIndex) < required) {
    return invalid(`Insufficient payment amount: received ${delta(payToIndex)}, required ${required}`)
  }
  if (-delta(payerIndex) < required) return invalid('The payer did not send this payment')
  if (tx.blockTime == null) return invalid('Transaction has no block time to check')
  const stale = freshness(tx.blockTime, options)
  if (stale) return invalid(stale)
  return { valid: true, payer: payer.toBase58(), transaction: proof.transaction }
}

/**
 * Verifies a native payment and spends it. Of any number of concurrent calls
 * for the same transaction, one succeeds.
 */
export async function settleNativePayment(
  proof: NativeProof,
  terms: NativeTerms,
  options: NativeVerifyOptions & { replay: ReplayStore },
): Promise<NativeVerdict> {
  const verdict = await verifyNativePayment(proof, terms, options)
  if (!verdict.valid) return verdict
  const chain = chainFor(terms.network)
  // Remember it for twice the window in which the chain check would accept it.
  const ttl = (options.maxAgeSeconds ?? NATIVE_MAX_AGE_SECONDS) * 2
  if (!(await options.replay.claim(replayKey(chain, proof.transaction), ttl))) {
    return { valid: false, error: 'Payment transaction already used' }
  }
  return verdict
}

/** True when an x402 requirement asks for the chain's own coin. */
export function isNativeRequirement(requirements: { scheme?: string | undefined; asset?: string | undefined }): boolean {
  return requirements.scheme === NATIVE_SCHEME && requirements.asset === NATIVE
}
