import { SplitV2Client } from '@0xsplits/splits-sdk'
import { SplitV2Type } from '@0xsplits/splits-sdk/types'
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
  getMint,
} from '@solana/spl-token'
import { Connection, Keypair, PublicKey, sendAndConfirmTransaction, Transaction, type TransactionInstruction } from '@solana/web3.js'
import { getAddress, type Address } from 'viem'
import type { EVMWallet, SolanaWallet } from '@agenti/core'
import { assertChain, readerFor, writerFor, type EvmConnection } from './common.js'

/**
 * Revenue sharing between an agent's operator, its owner and anyone else.
 *
 * EVM: a 0xSplits V2 contract. Use its address as `payTo` and every payment
 * lands in the split. Anyone can then distribute it by the fixed shares.
 * Solana: one transaction that pays every recipient. For pump.fun agent tokens,
 * use `buildDistributeInstructions` from `@agenti/sdk`, which follows the token's
 * own on-chain shares.
 */

export interface Share {
  recipient: Address
  /** Basis points. All shares together must be 10000. */
  bps: number
}

export function assertShares(shares: Share[]): void {
  if (shares.length < 2) throw new Error('A split needs at least two recipients')
  const seen = new Set<Address>()
  for (const { recipient, bps } of shares) {
    if (!Number.isInteger(bps) || bps <= 0) throw new Error(`The share of ${recipient} must be a positive whole number of basis points`)
    const address = getAddress(recipient)
    if (seen.has(address)) throw new Error(`${address} is listed twice`)
    seen.add(address)
  }
  const total = shares.reduce((sum, { bps }) => sum + bps, 0)
  if (total !== 10_000) throw new Error(`Shares add up to ${total} basis points, not 10000`)
}

async function splitsClient(connection: EvmConnection, wallet: EVMWallet): Promise<SplitV2Client> {
  const publicClient = readerFor(connection)
  await assertChain(publicClient, connection.chainId)
  type Config = ConstructorParameters<typeof SplitV2Client>[0]
  return new SplitV2Client({
    chainId: connection.chainId,
    publicClient: publicClient as unknown as NonNullable<Config['publicClient']>,
    walletClient: writerFor(connection, wallet) as unknown as NonNullable<Config['walletClient']>,
    includeEnsNames: false,
  })
}

/**
 * Creates a split. Without `owner` the shares can never change. With an owner,
 * that address can change them, so every recipient has to trust it.
 */
export async function createRevenueSplit(params: {
  connection: EvmConnection
  wallet: EVMWallet
  shares: Share[]
  owner?: Address
}): Promise<{ splitAddress: Address; transaction: `0x${string}` }> {
  assertShares(params.shares)
  const client = await splitsClient(params.connection, params.wallet)
  const { splitAddress, event } = await client.createSplit({
    recipients: params.shares.map(({ recipient, bps }) => ({ address: getAddress(recipient), percentAllocation: bps / 100 })),
    distributorFeePercent: 0,
    totalAllocationPercent: 100,
    // Push: distributing sends tokens to the recipients. The SDK's default only credits them in a warehouse contract.
    splitType: SplitV2Type.Push,
    ...(params.owner ? { ownerAddress: getAddress(params.owner) } : {}),
  })
  if (!event.transactionHash) throw new Error('The split was created without a transaction hash')
  return { splitAddress, transaction: event.transactionHash }
}

/** Sends what a split holds in `token` to its recipients, less one unit the contract keeps. Anyone can call this and pay the gas. */
export async function distributeRevenueSplit(params: {
  connection: EvmConnection
  wallet: EVMWallet
  splitAddress: Address
  token: Address
}): Promise<{ transaction: `0x${string}` }> {
  const client = await splitsClient(params.connection, params.wallet)
  const { event } = await client.distribute({ splitAddress: params.splitAddress, tokenAddress: params.token })
  if (!event.transactionHash) throw new Error('The distribution has no transaction hash')
  return { transaction: event.transactionHash }
}

/** Splits an atomic amount by shares. Rounding dust goes to the first recipient, so nothing is lost. */
export function divideByShares(amount: bigint, shares: { bps: number }[]): bigint[] {
  if (shares.reduce((sum, { bps }) => sum + bps, 0) !== 10_000) throw new Error('Shares must add up to 10000 basis points')
  const parts = shares.map(({ bps }) => (amount * BigInt(bps)) / 10_000n)
  const dust = amount - parts.reduce((sum, part) => sum + part, 0n)
  return parts.map((part, i) => (i === 0 ? part + dust : part))
}


export interface SolanaShare {
  /** Wallet address. Its token account is created if it does not exist. */
  recipient: string
  bps: number
}

/**
 * Instructions that pay `amount` of a token out to every recipient. Put them
 * in one transaction: either everyone is paid or nobody is.
 */
export function buildSolanaSplitInstructions(params: {
  owner: PublicKey
  mint: PublicKey
  decimals: number
  tokenProgram: PublicKey
  amount: bigint
  shares: SolanaShare[]
}): TransactionInstruction[] {
  const { owner, mint, decimals, tokenProgram, amount, shares } = params
  if (amount <= 0n) throw new Error('Nothing to distribute')
  if (shares.length < 2) throw new Error('A split needs at least two recipients')
  if (shares.some(({ bps }) => !Number.isInteger(bps) || bps <= 0)) throw new Error('Every share must be a positive whole number of basis points')
  if (new Set(shares.map(({ recipient }) => recipient)).size !== shares.length) throw new Error('A recipient is listed twice')
  const source = getAssociatedTokenAddressSync(mint, owner, true, tokenProgram)
  const parts = divideByShares(amount, shares)
  return shares.flatMap(({ recipient }, i) => {
    const part = parts[i] ?? 0n
    if (part === 0n) return []
    const wallet = new PublicKey(recipient)
    const destination = getAssociatedTokenAddressSync(mint, wallet, true, tokenProgram)
    return [
      createAssociatedTokenAccountIdempotentInstruction(owner, destination, wallet, mint, tokenProgram),
      createTransferCheckedInstruction(source, mint, destination, owner, part, decimals, [], tokenProgram),
    ]
  })
}

/** Distributes SPL token revenue held by `wallet` in one transaction and waits for it to confirm. */
export async function distributeSolanaRevenue(params: {
  wallet: SolanaWallet
  rpcUrl: string
  mint: string
  amount: bigint
  shares: SolanaShare[]
}): Promise<{ transaction: string }> {
  const connection = new Connection(params.rpcUrl, 'confirmed')
  const signer = Keypair.fromSecretKey(params.wallet.privateKey)
  const mint = new PublicKey(params.mint)
  const account = await connection.getAccountInfo(mint)
  if (!account) throw new Error(`${params.mint} is not a token on this cluster`)
  const { decimals } = await getMint(connection, mint, 'confirmed', account.owner)
  const instructions = buildSolanaSplitInstructions({
    owner: signer.publicKey,
    mint,
    decimals,
    tokenProgram: account.owner,
    amount: params.amount,
    shares: params.shares,
  })
  const transaction = await sendAndConfirmTransaction(connection, new Transaction().add(...instructions), [signer], { commitment: 'confirmed' })
  return { transaction }
}
