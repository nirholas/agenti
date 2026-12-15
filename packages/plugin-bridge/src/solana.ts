import { Connection, Keypair, PublicKey, VersionedTransaction } from '@solana/web3.js'
import { PluginError } from '@agenti/plugins-registry'

const NAME = 'bridge'
const TOKEN_PROGRAMS = new Set(['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'])

export type SolanaRpc = Pick<
  Connection,
  'getMultipleAccountsInfo' | 'simulateTransaction' | 'getAddressLookupTable' | 'sendRawTransaction' | 'getSignatureStatuses' | 'isBlockhashValid' | 'getParsedTransaction'
>

/** The security-relevant fields of an SPL token account, at their fixed offsets. */
interface TokenAccount { mint: string; owner: string; amount: bigint; delegate: string | null; delegated: bigint; closeAuthority: string | null }

function readTokenAccount(data: Buffer): TokenAccount | null {
  if (data.length < 165) return null
  const key = (offset: number) => new PublicKey(data.subarray(offset, offset + 32)).toBase58()
  return {
    mint: key(0),
    owner: key(32),
    amount: data.readBigUInt64LE(64),
    delegate: data.readUInt32LE(72) === 1 ? key(76) : null,
    delegated: data.readBigUInt64LE(121),
    closeAuthority: data.readUInt32LE(129) === 1 ? key(133) : null,
  }
}

export interface SolanaLimits {
  owner: string
  /** 'native' or the mint being spent. */
  token: string
  /** Most of `token` that may leave the wallet. */
  maxSpend: bigint
  /** Most SOL that may leave for fees and rent when `token` is not native. */
  maxFeeLamports: bigint
}

async function writableAccounts(rpc: SolanaRpc, tx: VersionedTransaction): Promise<PublicKey[]> {
  const { message } = tx
  const tables = await Promise.all(message.addressTableLookups.map(async (lookup) => {
    const { value } = await rpc.getAddressLookupTable(lookup.accountKey)
    if (!value) throw new PluginError(NAME, `lookup table ${lookup.accountKey.toBase58()} is missing`)
    return value
  }))
  const keys = message.getAccountKeys({ addressLookupTableAccounts: tables })
  const out: PublicKey[] = []
  for (let i = 0; i < keys.length; i++) {
    const key = keys.get(i)
    if (key && message.isAccountWritable(i)) out.push(key)
  }
  return out
}

/**
 * Decodes a transaction someone else built and checks what it does to the
 * wallet before it is signed. The transaction is simulated, and it is refused
 * when more than the allowed amount would leave, when any other token account
 * would shrink, or when control over an account would change hands.
 */
export async function checkTransaction(rpc: SolanaRpc, base64: string, limits: SolanaLimits): Promise<VersionedTransaction> {
  let tx: VersionedTransaction
  try {
    tx = VersionedTransaction.deserialize(Buffer.from(base64, 'base64'))
  } catch {
    throw new PluginError(NAME, 'LI.FI returned a Solana transaction that cannot be read')
  }
  if (tx.version !== 'legacy' && tx.version !== 0) throw new PluginError(NAME, `LI.FI returned a version ${String(tx.version)} transaction, which this plugin cannot check`)
  const payer = tx.message.staticAccountKeys[0]?.toBase58()
  if (payer !== limits.owner) throw new PluginError(NAME, 'the transaction is not paid for by this wallet')

  const writable = await writableAccounts(rpc, tx)
  const before = await rpc.getMultipleAccountsInfo(writable)
  const simulated = await rpc.simulateTransaction(tx, {
    sigVerify: false,
    commitment: 'confirmed',
    accounts: { encoding: 'base64', addresses: writable.map((k) => k.toBase58()) },
  })
  if (simulated.value.err) throw new PluginError(NAME, `the transaction would fail: ${JSON.stringify(simulated.value.err)}`)
  const after = simulated.value.accounts
  if (!after || after.length !== writable.length) throw new PluginError(NAME, 'the simulation did not return account states, so the transaction was not signed')

  for (let i = 0; i < writable.length; i++) {
    const address = (writable[i] as PublicKey).toBase58()
    const pre = before[i]
    const post = after[i]
    if (address === limits.owner) {
      const spent = BigInt(pre?.lamports ?? 0) - BigInt(post?.lamports ?? 0)
      const allowed = limits.token === 'native' ? limits.maxSpend : limits.maxFeeLamports
      if (spent > allowed) throw new PluginError(NAME, `the transaction would take ${spent} lamports, over the limit of ${allowed}`, 'limit')
      if (post && post.owner !== '11111111111111111111111111111111') throw new PluginError(NAME, 'the transaction would hand the wallet account to a program', 'limit')
      continue
    }
    if (!pre || !TOKEN_PROGRAMS.has(pre.owner.toBase58())) continue
    const was = readTokenAccount(pre.data)
    if (!was || was.owner !== limits.owner) continue
    const now = post && TOKEN_PROGRAMS.has(post.owner) ? readTokenAccount(Buffer.from(post.data[0] as string, 'base64')) : null
    if (now && (now.owner !== was.owner || (now.delegate !== null && (now.delegate !== was.delegate || now.delegated > was.delegated)) || (now.closeAuthority !== null && now.closeAuthority !== was.closeAuthority))) {
      throw new PluginError(NAME, `the transaction would change who controls token account ${address}`, 'limit')
    }
    const spent = was.amount - (now?.amount ?? 0n)
    const allowed = was.mint === limits.token ? limits.maxSpend : 0n
    if (spent > allowed) throw new PluginError(NAME, `the transaction would take ${spent} of token ${was.mint}, over the limit of ${allowed}`, 'limit')
  }
  return tx
}

/** Signs, sends and waits for confirmation. Resends while the blockhash is valid. */
export async function sendTransaction(rpc: SolanaRpc, tx: VersionedTransaction, secretKey: Uint8Array, onSent: (signature: string) => void, pollMs = 2_000): Promise<string> {
  tx.sign([Keypair.fromSecretKey(secretKey)])
  const raw = tx.serialize()
  const signature = await rpc.sendRawTransaction(raw, { skipPreflight: false, maxRetries: 0 })
  onSent(signature)
  for (;;) {
    const status = (await rpc.getSignatureStatuses([signature], { searchTransactionHistory: true }).catch(() => null))?.value[0]
    if (status?.err) throw new PluginError(NAME, `Solana transaction ${signature} failed: ${JSON.stringify(status.err)}`)
    if (status?.confirmationStatus === 'confirmed' || status?.confirmationStatus === 'finalized') return signature
    const valid = await rpc.isBlockhashValid(tx.message.recentBlockhash, { commitment: 'confirmed' }).catch(() => ({ value: true }))
    if (!valid.value && !status) {
      // One last look: it can land in the final valid block.
      await new Promise((r) => setTimeout(r, pollMs))
      const last = (await rpc.getSignatureStatuses([signature], { searchTransactionHistory: true })).value[0]
      if (last && !last.err && last.confirmationStatus !== 'processed') return signature
      throw new PluginError(NAME, `Solana transaction ${signature} expired without confirming. Check it before trying again`)
    }
    await rpc.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => undefined)
    await new Promise((r) => setTimeout(r, pollMs))
  }
}

/** What a confirmed transaction added to an owner's balance of a token. */
export async function receivedOnSolana(rpc: SolanaRpc, signature: string, owner: string, token: string): Promise<bigint> {
  const tx = await rpc.getParsedTransaction(signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 1 })
  if (!tx?.meta) throw new PluginError(NAME, `destination transaction ${signature} is not visible yet`)
  if (tx.meta.err) throw new PluginError(NAME, `destination transaction ${signature} failed`)
  if (token === 'native') {
    const index = tx.transaction.message.accountKeys.findIndex((k) => k.pubkey.toBase58() === owner)
    if (index === -1) return 0n
    return BigInt(tx.meta.postBalances[index] ?? 0) - BigInt(tx.meta.preBalances[index] ?? 0)
  }
  const total = (rows: typeof tx.meta.preTokenBalances) =>
    (rows ?? []).filter((b) => b.owner === owner && b.mint === token).reduce((sum, b) => sum + BigInt(b.uiTokenAmount.amount), 0n)
  return total(tx.meta.postTokenBalances) - total(tx.meta.preTokenBalances)
}
