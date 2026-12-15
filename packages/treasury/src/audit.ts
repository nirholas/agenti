/**
 * Append-only audit log. Each entry carries the hash of the one before it, so
 * changing or removing an entry breaks every later hash. Someone who can
 * rewrite the whole file can also recompute the chain; putting the Merkle
 * root on a public chain is what makes past entries provable.
 */
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Account, Chain, Hex, PublicClient, Transport, WalletClient } from 'viem'
import { hexToString, stringToHex } from 'viem'
import { canonicalize, sha256Hex } from './canonical.js'

export interface AuditEntry {
  seq: number
  at: string
  type: string
  data: unknown
  prev: string
  hash: string
}

export interface MerkleProof {
  seq: number
  size: number
  hash: string
  path: Array<{ side: 'left' | 'right'; hash: string }>
}

const GENESIS = '0'.repeat(64)

export class AuditLogError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AuditLogError'
  }
}

export class AuditLog {
  private entries: AuditEntry[] = []

  /** Opens and verifies the log. A damaged or edited file throws. Omit `file` to keep entries in memory. */
  constructor(private readonly options: { file?: string; now?: () => number } = {}) {
    if (options.file) mkdirSync(dirname(options.file), { recursive: true })
    this.entries = this.load()
  }

  append(type: string, data: unknown): AuditEntry {
    const { file } = this.options
    if (!file) return this.add(type, data)
    // One writer at a time, and always on top of what is on disk.
    const lock = `${file}.lock`
    const deadline = Date.now() + 5000
    for (;;) {
      try {
        writeFileSync(lock, String(process.pid), { flag: 'wx' })
        break
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
        if (Date.now() > deadline) throw new AuditLogError(`Timed out waiting for ${lock}. If no agenti process is running, delete that file.`)
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10)
      }
    }
    try {
      const known = this.entries
      const disk = this.load()
      if (disk.length < known.length || (known.length > 0 && disk[known.length - 1]!.hash !== known.at(-1)!.hash)) {
        throw new AuditLogError(`${file} lost or changed entries while this process was running`)
      }
      this.entries = disk
      const entry = this.add(type, data)
      const fd = openSync(file, 'a', 0o600)
      try {
        writeSync(fd, JSON.stringify(entry) + '\n')
        fsyncSync(fd)
      } catch (err) {
        this.entries.pop()
        throw err
      } finally {
        closeSync(fd)
      }
      return entry
    } finally {
      rmSync(lock, { force: true })
    }
  }

  list(): AuditEntry[] {
    return structuredClone(this.entries)
  }

  get size(): number {
    return this.entries.length
  }

  /** Re-check every hash, on disk when the log has a file. Throws at the first entry that does not match. */
  verify(): void {
    if (this.options.file) this.load()
    else verifyEntries(this.entries)
  }

  /** Merkle root over the first `size` entries. */
  root(size = this.entries.length): string {
    if (size < 1 || size > this.entries.length) throw new AuditLogError(`The log has ${this.entries.length} entries`)
    return merkleRoot(this.entries.slice(0, size).map((e) => leaf(e.hash)))
  }

  /** Proof that one entry is part of the root over `size` entries. */
  prove(seq: number, size = this.entries.length): MerkleProof {
    if (!Number.isInteger(seq) || seq < 0 || seq >= size || size > this.entries.length) throw new AuditLogError(`No entry ${seq} in a log of ${size}`)
    return { seq, size, hash: this.entries[seq]!.hash, path: merklePath(this.entries.slice(0, size).map((e) => leaf(e.hash)), seq) }
  }

  private add(type: string, data: unknown): AuditEntry {
    // Round trip first, so the stored value is exactly what was hashed.
    const clean: unknown = JSON.parse(canonicalize(data ?? null))
    const body = { seq: this.entries.length, at: new Date((this.options.now ?? Date.now)()).toISOString(), type, data: clean, prev: this.entries.at(-1)?.hash ?? GENESIS }
    const entry = { ...body, hash: sha256Hex(canonicalize(body)) }
    this.entries.push(entry)
    return structuredClone(entry)
  }

  private load(): AuditEntry[] {
    const { file } = this.options
    if (!file || !existsSync(file)) return file ? [] : this.entries
    const text = readFileSync(file, 'utf8')
    if (text && !text.endsWith('\n')) throw new AuditLogError(`${file} ends in the middle of an entry`)
    const entries = text.split('\n').filter(Boolean).map((line, i) => {
      try {
        return JSON.parse(line) as AuditEntry
      } catch {
        throw new AuditLogError(`${file} line ${i + 1} is not valid JSON`)
      }
    })
    verifyEntries(entries)
    return entries
  }
}

export function verifyEntries(entries: AuditEntry[]): void {
  let prev = GENESIS
  entries.forEach((entry, i) => {
    const { hash, ...body } = entry
    if (entry.seq !== i) throw new AuditLogError(`Entry ${i} has number ${entry.seq}: an entry was removed or added`)
    if (entry.prev !== prev) throw new AuditLogError(`Entry ${i} does not follow the entry before it`)
    if (sha256Hex(canonicalize(body)) !== hash) throw new AuditLogError(`Entry ${i} was changed after it was written`)
    prev = hash
  })
}

/** Check an entry against a root, without the rest of the log. */
export function verifyInclusion(entry: AuditEntry, proof: MerkleProof, root: string): boolean {
  const { hash, ...body } = entry
  if (hash !== proof.hash || entry.seq !== proof.seq || sha256Hex(canonicalize(body)) !== hash) return false
  return proof.path.reduce((acc, step) => (step.side === 'left' ? node(step.hash, acc) : node(acc, step.hash)), leaf(hash)) === root
}

// Leaves and nodes get different prefixes (as in RFC 6962), so a node can never pass as an entry.
const leaf = (hash: string): string => sha256Hex(Uint8Array.of(0), Buffer.from(hash, 'hex'))
const node = (a: string, b: string): string => sha256Hex(Uint8Array.of(1), Buffer.from(a, 'hex'), Buffer.from(b, 'hex'))

/** Largest power of two below n. */
function split(n: number): number {
  let k = 1
  while (k * 2 < n) k *= 2
  return k
}

function merkleRoot(leaves: string[]): string {
  if (leaves.length === 1) return leaves[0]!
  const k = split(leaves.length)
  return node(merkleRoot(leaves.slice(0, k)), merkleRoot(leaves.slice(k)))
}

function merklePath(leaves: string[], index: number): MerkleProof['path'] {
  if (leaves.length === 1) return []
  const k = split(leaves.length)
  return index < k
    ? [...merklePath(leaves.slice(0, k), index), { side: 'right', hash: merkleRoot(leaves.slice(k)) }]
    : [...merklePath(leaves.slice(k), index - k), { side: 'left', hash: merkleRoot(leaves.slice(0, k)) }]
}

export interface Anchor {
  txHash: Hex
  chainId: number
  anchoredBy: string
  size: number
  root: string
}

const ANCHOR_PREFIX = 'agenti:audit:v1:'

/**
 * Publish the current root in the calldata of a zero-value transaction to
 * yourself. Costs gas on the wallet's chain. Only the root and the entry
 * count become public, never the entries.
 */
export async function anchorRoot(
  log: AuditLog,
  wallet: WalletClient<Transport, Chain, Account>,
  publicClient: PublicClient,
): Promise<Anchor> {
  log.verify()
  const size = log.size
  const root = log.root(size)
  const txHash = await wallet.sendTransaction({ to: wallet.account.address, value: 0n, data: stringToHex(`${ANCHOR_PREFIX}${size}:${root}`) })
  const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash })
  if (receipt.status !== 'success') throw new AuditLogError(`Anchor transaction ${txHash} failed`)
  return { txHash, chainId: wallet.chain.id, anchoredBy: wallet.account.address, size, root }
}

/** Read an anchor back from the chain. Returns what was published, who published it, and when. */
export async function readAnchor(txHash: Hex, publicClient: PublicClient): Promise<{ size: number; root: string; anchoredBy: string; at: Date }> {
  const [tx, receipt] = await Promise.all([publicClient.getTransaction({ hash: txHash }), publicClient.getTransactionReceipt({ hash: txHash })])
  const match = /^agenti:audit:v1:(\d+):([0-9a-f]{64})$/.exec(hexToString(tx.input))
  if (!match || receipt.status !== 'success') throw new AuditLogError(`${txHash} is not an audit anchor`)
  const block = await publicClient.getBlock({ blockNumber: receipt.blockNumber })
  return { size: Number(match[1]), root: match[2]!, anchoredBy: tx.from, at: new Date(Number(block.timestamp) * 1000) }
}

/** Check that the log still contains, unchanged, everything that was anchored by the expected account. */
export async function verifyAnchor(log: AuditLog, anchor: { txHash: Hex; anchoredBy: string }, publicClient: PublicClient): Promise<boolean> {
  log.verify()
  const published = await readAnchor(anchor.txHash, publicClient)
  return (
    published.anchoredBy.toLowerCase() === anchor.anchoredBy.toLowerCase() &&
    published.size >= 1 && published.size <= log.size &&
    log.root(published.size) === published.root
  )
}
