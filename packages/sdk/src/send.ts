/**
 * Sending money to an address or a name: native coins, ERC-20s and SPL tokens.
 *
 * Every send waits for the transaction to be mined, checks that it succeeded,
 * and reads back what arrived.
 *
 * A transaction is signed, and its hash computed, before it is broadcast. From
 * the broadcast on, RPC failures are retried until the deadline, and anything
 * still unclear is a `TransferUnconfirmedError` carrying that hash. A plain
 * `Error` always means nothing was sent or the transfer failed on chain.
 */
import {
  createPublicClient, createWalletClient, decodeEventLog, encodeFunctionData, getAddress, http,
  keccak256, nonceManager, parseAbi, zeroAddress,
} from 'viem'
import type { PublicClient, TransactionReceipt } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, VersionedTransaction } from '@solana/web3.js'
import bs58 from 'bs58'
import {
  TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction, getAssociatedTokenAddressSync, getMint,
} from '@solana/spl-token'
import { explorerTxUrl, findToken, fromAtomic, getChainInfo, rpcUrlFor, toAtomic } from '@agenti/core'
import type { AgentiWallet, Chain, EvmChainInfo, SolanaChainInfo, TokenInfo } from '@agenti/core'
import { parsePayTarget, resolveRecipient } from './names.js'
import { emitEvent } from './events.js'
import { TransferUnconfirmedError, reasonOf } from './transfer-errors.js'

export { TransferUnconfirmedError } from './transfer-errors.js'

const ERC20 = parseAbi([
  'event Transfer(address indexed from, address indexed to, uint256 value)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  // Declared without a return value on purpose: USDT on Ethereum returns
  // nothing, and an ABI that expects a bool rejects its successful transfers.
  'function transfer(address to, uint256 value)',
])

export interface SendParams {
  /** An address, a .eth name or a .sol name. */
  to: string
  /** Human units: "1.5" is one and a half tokens. */
  amount: string | number
  /** Symbol, contract address, SPL mint, or 'native'. Default 'USDC'. */
  token?: string
  /** Default: 'solana' for Solana recipients, otherwise 'base'. */
  chain?: Chain
  /** Refuse to send more than this many human units. */
  maxAmount?: string | number
  rpcUrls?: Partial<Record<string, string>>
  /** How long to wait for the transaction to be mined. Default 120 seconds. */
  timeoutMs?: number
}

export interface SendResult {
  hash: string
  chain: Chain
  token: string
  /** Human units asked for. */
  amount: string
  /** The same in atomic units. */
  raw: bigint
  /**
   * Atomic units the recipient got, read from the transaction. Lower than `raw`
   * for tokens that charge a transfer fee.
   */
  received: bigint
  to: string
  /** The name that was resolved, when one was given. */
  name?: string
  explorerUrl?: string
  gasPaidBy: 'sender' | 'facilitator'
}

interface PreparedSend {
  chain: EvmChainInfo | SolanaChainInfo
  token: TokenInfo
  to: string
  name?: string
  raw: bigint
}

async function readToken(chain: EvmChainInfo | SolanaChainInfo, token: string, rpcUrl: string): Promise<TokenInfo> {
  const known = findToken(chain, token)
  if (known) return known
  if (chain.kind === 'evm') {
    if (!/^0x[0-9a-fA-F]{40}$/.test(token)) {
      throw new Error(`${token} is not a known token on ${chain.key}. Known: ${[chain.native, ...chain.tokens].map((t) => t.symbol).join(', ')}. Pass a contract address for others.`)
    }
    const address = getAddress(token)
    const client = createPublicClient({ chain: chain.viemChain, transport: http(rpcUrl) })
    const [symbol, decimals] = await Promise.all([
      client.readContract({ address, abi: ERC20, functionName: 'symbol' }).catch(() => address),
      client.readContract({ address, abi: ERC20, functionName: 'decimals' }),
    ])
    return { symbol, address, decimals }
  }
  let mint: PublicKey
  try {
    mint = new PublicKey(token)
  } catch {
    throw new Error(`${token} is not a known token on ${chain.key}. Pass its mint address.`)
  }
  const connection = new Connection(rpcUrl, 'confirmed')
  const info = await getMint(connection, mint, 'confirmed', await mintProgram(connection, mint))
  return { symbol: mint.toBase58(), address: mint.toBase58(), decimals: info.decimals }
}

async function mintProgram(connection: Connection, mint: PublicKey): Promise<PublicKey> {
  const account = await connection.getAccountInfo(mint)
  if (!account) throw new Error(`Mint ${mint.toBase58()} does not exist`)
  for (const program of [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID]) if (account.owner.equals(program)) return program
  throw new Error(`${mint.toBase58()} is not a token mint`)
}

/** Resolves the recipient and token, converts the amount and applies the cap. Signs nothing. */
export async function prepareSend(params: SendParams): Promise<PreparedSend> {
  const target = parsePayTarget(params.to)
  if (target.kind === 'url') throw new Error(`${params.to} is a URL. Use pay() for web resources.`)
  const solanaTarget = target.kind === 'sns' || (target.kind === 'address' && target.chainKind === 'solana')
  const chain = getChainInfo(params.chain ?? (solanaTarget ? 'solana' : 'base'))
  const token = await readToken(chain, params.token ?? 'USDC', rpcUrlFor(chain, params.rpcUrls))
  const raw = toAtomic(params.amount, token.decimals)
  if (raw <= 0n) throw new Error('Amount must be more than zero')
  if (params.maxAmount !== undefined && raw > toAtomic(params.maxAmount, token.decimals)) {
    throw new Error(`Sending ${params.amount} ${token.symbol} is over the ${params.maxAmount} limit: refusing`)
  }
  const recipient = await resolveRecipient(params.to, { chain: chain.key, ...(params.rpcUrls ? { rpcUrls: params.rpcUrls } : {}) })
  if (recipient.address === zeroAddress || recipient.address === SystemProgram.programId.toBase58()) {
    throw new Error('Refusing to send to the zero address')
  }
  if (recipient.address === token.address) throw new Error(`Refusing to send ${token.symbol} to its own contract`)
  return { chain, token, to: recipient.address, raw, ...(recipient.name ? { name: recipient.name } : {}) }
}

/** Sum of the token's Transfer events from `from` to `to` in a receipt. */
export function transferredInLogs(
  logs: ReadonlyArray<{ address: string; topics: readonly `0x${string}`[]; data: `0x${string}` }>,
  token: string,
  from: string,
  to: string,
): bigint {
  let total = 0n
  for (const log of logs) {
    if (log.address.toLowerCase() !== token.toLowerCase()) continue
    try {
      const event = decodeEventLog({ abi: ERC20, data: log.data, topics: log.topics as [`0x${string}`, ...`0x${string}`[]] })
      if (event.eventName !== 'Transfer') continue
      if (event.args.from.toLowerCase() === from.toLowerCase() && event.args.to.toLowerCase() === to.toLowerCase()) total += event.args.value
    } catch {
      // Another event from the same contract.
    }
  }
  return total
}

async function sendEvm(prepared: PreparedSend, privateKey: `0x${string}`, params: SendParams): Promise<{ hash: string; received: bigint }> {
  const chain = prepared.chain as EvmChainInfo
  const account = privateKeyToAccount(privateKey)
  const transport = http(rpcUrlFor(chain, params.rpcUrls))
  const publicClient = createPublicClient({ chain: chain.viemChain, transport })
  const walletClient = createWalletClient({ account, chain: chain.viemChain, transport })
  const to = prepared.to as `0x${string}`
  const native = prepared.token === chain.native
  const request = native
    ? { to, value: prepared.raw }
    : {
        to: prepared.token.address as `0x${string}`,
        data: encodeFunctionData({ abi: ERC20, functionName: 'transfer', args: [to, prepared.raw] }),
      }

  const remoteId = await publicClient.getChainId()
  if (remoteId !== chain.chainId) throw new Error(`The RPC for ${chain.key} answers for chain ${remoteId}, not ${chain.chainId}`)
  if (!native) {
    // Some tokens report failure by returning false instead of reverting.
    const { data } = await publicClient.call({ account, ...request })
    if (data && data !== '0x' && BigInt(data) === 0n) throw new Error(`${prepared.token.symbol} refused the transfer`)
  }

  // Nothing has left this process until broadcastEvm(), so failures up to there
  // (gas estimation, a short balance) are plain errors.
  const releaseNonce = (): void => nonceManager.reset({ address: account.address, chainId: chain.chainId })
  const transaction = await walletClient.prepareTransactionRequest(request as Parameters<typeof walletClient.prepareTransactionRequest>[0])
  // Reserved here, not taken from the prepared request: a node fills in the
  // same nonce for every send that is prepared at the same time.
  const nonce = await nonceManager.consume({ address: account.address, chainId: chain.chainId, client: publicClient })
  let serialized: `0x${string}`
  try {
    serialized = await walletClient.signTransaction({ ...transaction, nonce } as Parameters<typeof walletClient.signTransaction>[0])
  } catch (err) {
    releaseNonce()
    throw err
  }
  const hash = keccak256(serialized)
  const receipt = await broadcastEvm({
    client: createPublicClient({ chain: chain.viemChain, transport: http(rpcUrlFor(chain, params.rpcUrls), { retryCount: 0, timeout: 10_000 }) }),
    serialized, hash, nonce, from: account.address, chain: chain.key,
    timeoutMs: params.timeoutMs ?? 120_000,
    onRejected: releaseNonce,
  })
  if (receipt.status !== 'success') throw new Error(`Transfer ${hash} reverted on ${chain.key}; nothing was sent`)
  const received = native ? prepared.raw : transferredInLogs(receipt.logs, prepared.token.address, account.address, to)
  if (received === 0n) {
    throw new TransferUnconfirmedError(hash, chain.key, `it was mined, but no Transfer event shows ${prepared.token.symbol} reaching ${to}`)
  }
  return { hash, received }
}

/** A node that answered and said no, as opposed to one that may have passed the transaction on. */
const REJECTED = /insufficient funds|nonce too low|underpriced|fee ?cap|less than block base fee|intrinsic gas|exceeds (block )?gas limit|invalid (sender|signature|chain)|replay-protected/i

/**
 * Broadcasts a signed transaction and waits for its receipt. The same bytes are
 * sent again while there is no receipt, which can never pay twice.
 */
export async function broadcastEvm(options: {
  client: Pick<PublicClient, 'sendRawTransaction' | 'getTransactionReceipt' | 'getTransactionCount'>
  serialized: `0x${string}`
  hash: `0x${string}`
  nonce: number
  from: `0x${string}`
  chain: Chain
  timeoutMs: number
  pollMs?: number
  onRejected?: () => void
}): Promise<TransactionReceipt> {
  const { client, serialized, hash, nonce, from, chain, pollMs = 1_000 } = options
  const deadline = Date.now() + options.timeoutMs
  let mayBeOut = false
  let last = 'timed out'
  for (let attempt = 0; ; attempt++) {
    // Poll often, rebroadcast every fifth time.
    if (attempt % 5 === 0) {
      try {
        await client.sendRawTransaction({ serializedTransaction: serialized })
        mayBeOut = true
      } catch (err) {
        const text = err instanceof Error ? err.message : String(err)
        // Only believable before any attempt that could have got through: after
        // one, "nonce too low" may mean this very transaction was mined.
        if (!mayBeOut && REJECTED.test(text)) {
          options.onRejected?.()
          throw new Error(`Transfer was rejected on ${chain}; nothing was sent: ${reasonOf(err)}`)
        }
        mayBeOut = true
        if (!/already known|known transaction|already imported/i.test(text)) last = reasonOf(err)
      }
    }
    try {
      return await client.getTransactionReceipt({ hash })
    } catch (err) {
      if (!(err instanceof Error && err.name === 'TransactionReceiptNotFoundError')) last = reasonOf(err)
    }
    if (attempt % 5 === 4) {
      const used = await client.getTransactionCount({ address: from, blockTag: 'latest' }).catch(() => 0)
      if (used > nonce) {
        // The nonce is spent. Look once more, in case it was spent by this one.
        const receipt = await client.getTransactionReceipt({ hash }).catch(() => undefined)
        if (receipt) return receipt
        throw new TransferUnconfirmedError(hash, chain, `another transaction from this wallet used nonce ${nonce}, possibly a resend of this one`)
      }
    }
    if (Date.now() > deadline) throw new TransferUnconfirmedError(hash, chain, last)
    await new Promise((resolve) => setTimeout(resolve, pollMs))
  }
}

/** The signature of a signed, serialized transaction, known before it is sent. */
export function solanaSignature(serialized: Uint8Array): string {
  return bs58.encode(VersionedTransaction.deserialize(serialized).signatures[0]!)
}

/**
 * Broadcasts a signed transaction and waits for it, sending it again until it
 * lands or can no longer land. RPC failures are retried until the deadline.
 *
 * Throws a plain error only when the transaction failed, or its blockhash has
 * expired in a finalized block and the chain has no record of it.
 */
export async function confirmSolana(
  connection: Pick<Connection, 'getSignatureStatuses' | 'getBlockHeight' | 'sendRawTransaction'>,
  serialized: Uint8Array,
  lastValidBlockHeight: number,
  chain: Chain,
  timeoutMs = 120_000,
  pollMs = 1_000,
): Promise<string> {
  const signature = solanaSignature(serialized)
  const deadline = Date.now() + timeoutMs
  let expired = false
  let last = 'timed out'
  for (;;) {
    if (!expired) {
      await connection.sendRawTransaction(serialized, { skipPreflight: true, maxRetries: 0 }).catch((err: unknown) => { last = reasonOf(err) })
    }
    let failure: unknown
    try {
      const { value } = await connection.getSignatureStatuses([signature], { searchTransactionHistory: expired })
      const status = value[0]
      if (status?.err) failure = status.err
      else if (status?.confirmationStatus === 'confirmed' || status?.confirmationStatus === 'finalized') return signature
      else if (expired && !status) failure = 'expired'
      // Finalized, so every block that could have held it is settled. Checked
      // once more with history afterwards, so a late inclusion is not missed.
      else if (!expired) expired = (await connection.getBlockHeight('finalized')) > lastValidBlockHeight
    } catch (err) {
      last = reasonOf(err)
    }
    if (failure === 'expired') throw new Error(`Transfer ${signature} expired on ${chain} before it was included; nothing was sent`)
    if (failure !== undefined) throw new Error(`Transfer ${signature} failed on ${chain}; nothing was sent: ${JSON.stringify(failure)}`)
    if (Date.now() > deadline) throw new TransferUnconfirmedError(signature, chain, last)
    await new Promise((resolve) => setTimeout(resolve, pollMs))
  }
}

/** Dry-runs a signed transaction, so a short balance is found before anything is sent. */
export async function simulateSolana(connection: Connection, serialized: Uint8Array): Promise<void> {
  const { value } = await connection.simulateTransaction(VersionedTransaction.deserialize(serialized), { commitment: 'confirmed' })
  if (!value.err) return
  const log = value.logs?.filter((line) => /error|insufficient/i.test(line)).at(-1)
  throw new Error(`Transfer would fail; nothing was sent: ${log ?? JSON.stringify(value.err)}`)
}

async function sendSolana(prepared: PreparedSend, secretKey: Uint8Array, params: SendParams): Promise<{ hash: string; received: bigint }> {
  const chain = prepared.chain as SolanaChainInfo
  const connection = new Connection(rpcUrlFor(chain, params.rpcUrls), 'confirmed')
  const payer = Keypair.fromSecretKey(secretKey)
  const to = new PublicKey(prepared.to)
  const tx = new Transaction()
  const native = prepared.token === chain.native
  let recipientAccount = to
  let mayChargeFee = false

  if (native) {
    tx.add(SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: to, lamports: prepared.raw }))
  } else {
    if (!PublicKey.isOnCurve(to.toBytes())) {
      throw new Error(`${prepared.to} is a program or token account, not a wallet. Use the owner's wallet address.`)
    }
    const mint = new PublicKey(prepared.token.address)
    const program = await mintProgram(connection, mint)
    mayChargeFee = program.equals(TOKEN_2022_PROGRAM_ID)
    const source = getAssociatedTokenAddressSync(mint, payer.publicKey, false, program)
    recipientAccount = getAssociatedTokenAddressSync(mint, to, false, program)
    tx.add(
      createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, recipientAccount, to, mint, program),
      createTransferCheckedInstruction(source, mint, recipientAccount, payer.publicKey, prepared.raw, prepared.token.decimals, [], program),
    )
  }

  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('confirmed')
  tx.recentBlockhash = blockhash
  tx.lastValidBlockHeight = lastValidBlockHeight
  tx.feePayer = payer.publicKey
  tx.sign(payer)
  const serialized = tx.serialize()
  await simulateSolana(connection, serialized)
  const hash = await confirmSolana(connection, serialized, lastValidBlockHeight, chain.key, params.timeoutMs)

  const received = await receivedOnSolana(connection, hash, recipientAccount, native)
  if (received === undefined && mayChargeFee) {
    throw new TransferUnconfirmedError(hash, chain.key, 'it is confirmed, but the amount that arrived could not be read and this token may charge a fee')
  }
  // A confirmed transfer of SOL or a classic SPL token always delivers the full amount.
  return { hash, received: received ?? prepared.raw }
}

async function receivedOnSolana(connection: Connection, hash: string, account: PublicKey, native: boolean): Promise<bigint | undefined> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const tx = await connection.getTransaction(hash, { commitment: 'confirmed', maxSupportedTransactionVersion: 1 }).catch(() => null)
    if (tx?.meta) {
      const keys = tx.transaction.message.getAccountKeys()
      const index = keys.staticAccountKeys.findIndex((key) => key.equals(account))
      if (index === -1) return undefined
      if (native) return BigInt(tx.meta.postBalances[index]!) - BigInt(tx.meta.preBalances[index]!)
      const amount = (list: typeof tx.meta.preTokenBalances): bigint =>
        BigInt(list?.find((entry) => entry.accountIndex === index)?.uiTokenAmount.amount ?? '0')
      return amount(tx.meta.postTokenBalances) - amount(tx.meta.preTokenBalances)
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  return undefined
}

/** Builds the public result for a finished send, gas paid by whichever side paid it. */
export function sendResult(
  prepared: PreparedSend,
  outcome: { hash: string; received: bigint },
  gasPaidBy: SendResult['gasPaidBy'],
): SendResult {
  const explorerUrl = explorerTxUrl(prepared.chain, outcome.hash)
  const amount = fromAtomic(prepared.raw, prepared.token.decimals)
  emitEvent({ type: 'send', to: prepared.name ?? prepared.to, token: prepared.token.symbol, amount, network: prepared.chain.key, txHash: outcome.hash, ts: Date.now() })
  return {
    hash: outcome.hash,
    chain: prepared.chain.key,
    token: prepared.token.symbol,
    amount,
    raw: prepared.raw,
    received: outcome.received,
    to: prepared.to,
    ...(prepared.name ? { name: prepared.name } : {}),
    ...(explorerUrl ? { explorerUrl } : {}),
    gasPaidBy,
  }
}

/**
 * Sends a token or a chain's own coin, paying gas from the same wallet.
 * For transfers without gas, see `sendGasless()`.
 */
export async function send(wallet: AgentiWallet, params: SendParams): Promise<SendResult> {
  const prepared = await prepareSend(params)
  const outcome =
    prepared.chain.kind === 'evm'
      ? await sendEvm(prepared, wallet.evm.privateKey, params)
      : await sendSolana(prepared, wallet.solana.privateKey, params)
  return sendResult(prepared, outcome, 'sender')
}
