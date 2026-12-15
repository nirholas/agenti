import { createHash } from 'node:crypto'
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  encodeFunctionData,
  erc20Abi,
  http,
  isAddressEqual,
  keccak256,
  parseEventLogs,
  type Account,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type Transport,
  type WalletClient,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import type { EVMWallet } from '@agenti/core'

/** Where to reach an EVM chain. There is no default RPC: the caller names the endpoint that money moves through. */
export interface EvmConnection {
  chainId: number
  rpcUrl: string
}

export type Reader = PublicClient<Transport, Chain>
export type Writer = WalletClient<Transport, Chain, Account>

function chainOf({ chainId, rpcUrl }: EvmConnection): Chain {
  return defineChain({
    id: chainId,
    name: `eip155:${chainId}`,
    nativeCurrency: { name: 'Native', symbol: 'NATIVE', decimals: 18 },
    rpcUrls: { default: { http: [rpcUrl] } },
  })
}

export function readerFor(connection: EvmConnection): Reader {
  return createPublicClient({ chain: chainOf(connection), transport: http(connection.rpcUrl) })
}

export function writerFor(connection: EvmConnection, wallet: EVMWallet): Writer {
  return createWalletClient({
    account: privateKeyToAccount(wallet.privateKey),
    chain: chainOf(connection),
    transport: http(connection.rpcUrl),
  })
}

/** Refuses to continue when the RPC serves a different chain than the caller named. */
export async function assertChain(reader: Reader, chainId: number): Promise<void> {
  const actual = await reader.getChainId()
  if (actual !== chainId) throw new Error(`RPC serves chain ${actual}, expected ${chainId}`)
}

/** The outcome of a transaction that was broadcast but could not be confirmed. Never retry it blindly. */
export class UnconfirmedTransactionError extends Error {
  constructor(
    readonly transaction: Hex,
    cause: unknown,
  ) {
    super(`Transaction ${transaction} was broadcast but not confirmed; check it on chain before paying again`, { cause })
    this.name = 'UnconfirmedTransactionError'
  }
}

/** Waits for a receipt and turns "no answer" into {@link UnconfirmedTransactionError} and a revert into an error. */
export async function confirm(reader: Reader, transaction: Hex) {
  let receipt
  try {
    receipt = await reader.waitForTransactionReceipt({ hash: transaction })
  } catch (cause) {
    throw new UnconfirmedTransactionError(transaction, cause)
  }
  if (receipt.status !== 'success') throw new Error(`Transaction ${transaction} reverted`)
  return receipt
}

/**
 * Signs a transaction locally, reports its hash, then sends it. The hash is
 * known before the first byte leaves, so a dropped RPC connection can never
 * leave a payment on chain that nobody recorded.
 */
export async function broadcast(
  writer: Writer,
  call: { to?: Address; data: Hex; value?: bigint },
  onBroadcast?: (transaction: Hex) => void | Promise<void>,
): Promise<Hex> {
  const prepared = await writer.prepareTransactionRequest({
    ...(call.to ? { to: call.to } : {}),
    data: call.data,
    ...(call.value !== undefined ? { value: call.value } : {}),
  } as Parameters<Writer['prepareTransactionRequest']>[0])
  const serializedTransaction = await writer.signTransaction(prepared as Parameters<Writer['signTransaction']>[0])
  const transaction = keccak256(serializedTransaction)
  await onBroadcast?.(transaction)
  try {
    await writer.sendRawTransaction({ serializedTransaction })
  } catch (cause) {
    throw new UnconfirmedTransactionError(transaction, cause)
  }
  return transaction
}

export interface TokenTransfer {
  transaction: Hex
  token: Address
  from: Address
  to: Address
  amount: bigint
}

/**
 * Sends an ERC-20 transfer and returns only after the receipt shows the exact
 * Transfer event, so fee-on-transfer tokens are reported as an error.
 */
export async function transferToken(params: {
  connection: EvmConnection
  wallet: EVMWallet
  token: Address
  to: Address
  amount: bigint
  /** Called with the hash just before the signed transaction is sent. */
  onBroadcast?: (transaction: Hex) => void | Promise<void>
}): Promise<TokenTransfer> {
  const { connection, wallet, token, to, amount } = params
  if (amount <= 0n) throw new Error('Transfer amount must be positive')
  const reader = readerFor(connection)
  await assertChain(reader, connection.chainId)
  const writer = writerFor(connection, wallet)
  await reader.simulateContract({
    account: writer.account,
    address: token,
    abi: erc20Abi,
    functionName: 'transfer',
    args: [to, amount],
  })
  const transaction = await broadcast(
    writer,
    { to: token, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, amount] }) },
    params.onBroadcast,
  )
  const receipt = await confirm(reader, transaction)
  const events = parseEventLogs({ abi: erc20Abi, eventName: 'Transfer', logs: receipt.logs })
  const moved = events.some(
    (event) =>
      isAddressEqual(event.address, token) &&
      isAddressEqual(event.args.from, wallet.address) &&
      isAddressEqual(event.args.to, to) &&
      event.args.value === amount,
  )
  if (!moved) throw new Error(`Transaction ${transaction} confirmed without the expected token transfer`)
  return { transaction, token, from: wallet.address, to, amount }
}

/** Canonical JSON: keys sorted, no whitespace, undefined dropped, bigint as a decimal string. */
export function canonicalize(value: unknown): string {
  if (typeof value === 'bigint') return JSON.stringify(value.toString())
  if (value === null || typeof value !== 'object') {
    const text = JSON.stringify(value)
    if (text === undefined) throw new Error('Cannot canonicalize this value')
    return text
  }
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalize(v)}`).join(',')}}`
}

export function sha256Hex(text: string): Hex {
  return `0x${createHash('sha256').update(text).digest('hex')}`
}

/** Parses an atomic amount that arrived as text. Rejects signs, decimals, exponents and blanks. */
export function atomic(value: string, label = 'amount'): bigint {
  if (!/^(0|[1-9]\d*)$/.test(value)) throw new Error(`${label} must be an integer string in atomic units, got "${value}"`)
  return BigInt(value)
}
