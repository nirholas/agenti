import { getAddress, keccak256, recoverTypedDataAddress, toHex, zeroAddress, type Address, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import type { EVMWallet } from '@agenti/core'
import type { A2AArtifact, A2ATask } from '@agenti/a2a'
import { transferToken, UnconfirmedTransactionError, type TokenTransfer } from './common.js'

/**
 * Task invoices: the agent that did the work signs what it is owed, and the
 * orchestrator pays it after the task completed and the invoice checks out.
 */

export interface Invoice {
  invoiceId: Hex
  /** Hash of the task id the invoice is for. */
  taskHash: Hex
  payee: Address
  /** The only wallet this invoice is addressed to. */
  payer: Address
  chainId: number
  token: Address
  /** Atomic units. */
  amount: bigint
  /** Unix seconds. */
  issuedAt: number
  expiresAt: number
  memo: string
}

export interface SignedInvoice {
  invoice: Invoice
  signature: Hex
}

/** The invoice as JSON, for A2A messages and HTTP bodies. */
export interface WireInvoice {
  invoice: Omit<Invoice, 'amount'> & { amount: string }
  signature: Hex
}

const TYPES = {
  Invoice: [
    { name: 'invoiceId', type: 'bytes32' },
    { name: 'taskHash', type: 'bytes32' },
    { name: 'payee', type: 'address' },
    { name: 'payer', type: 'address' },
    { name: 'token', type: 'address' },
    { name: 'amount', type: 'uint256' },
    { name: 'issuedAt', type: 'uint256' },
    { name: 'expiresAt', type: 'uint256' },
    { name: 'memo', type: 'string' },
  ],
} as const

export const taskHash = (taskId: string): Hex => keccak256(toHex(taskId))

function typedData(invoice: Invoice) {
  return {
    domain: { name: 'agenti invoice', version: '1', chainId: invoice.chainId },
    types: TYPES,
    primaryType: 'Invoice',
    message: { ...invoice, issuedAt: BigInt(invoice.issuedAt), expiresAt: BigInt(invoice.expiresAt) },
  } as const
}

/** Creates and signs an invoice payable to `wallet`. */
export async function createInvoice(
  wallet: EVMWallet,
  params: { taskId: string; payer: Address; chainId: number; token: Address; amount: bigint; expiresAt: number; memo?: string; now?: number },
): Promise<SignedInvoice> {
  if (params.amount <= 0n) throw new Error('Invoice amount must be positive')
  const issuedAt = params.now ?? Math.floor(Date.now() / 1000)
  if (params.expiresAt <= issuedAt) throw new Error('Invoice would already be expired')
  const payer = getAddress(params.payer)
  if (payer === zeroAddress) throw new Error('An invoice must name its payer')
  const invoice: Invoice = {
    invoiceId: toHex(crypto.getRandomValues(new Uint8Array(32))),
    taskHash: taskHash(params.taskId),
    payee: getAddress(wallet.address),
    payer,
    chainId: params.chainId,
    token: getAddress(params.token),
    amount: params.amount,
    issuedAt,
    expiresAt: params.expiresAt,
    memo: params.memo ?? '',
  }
  return { invoice, signature: await privateKeyToAccount(wallet.privateKey).signTypedData(typedData(invoice)) }
}

/** What the orchestrator agreed to. Every field is compared with the invoice before any money moves. */
export interface InvoiceExpectation {
  taskId: string
  payee: Address
  payer: Address
  chainId: number
  token: Address
  /** The most the orchestrator will pay for this task. */
  maxAmount: bigint
  now?: number
}

export async function verifyInvoice(signed: SignedInvoice, expected: InvoiceExpectation): Promise<void> {
  const { invoice, signature } = signed
  const now = expected.now ?? Math.floor(Date.now() / 1000)
  if (invoice.taskHash !== taskHash(expected.taskId)) throw new Error('The invoice is for another task')
  if (getAddress(invoice.payee) !== getAddress(expected.payee)) throw new Error('The invoice pays a different agent')
  if (getAddress(invoice.payer) !== getAddress(expected.payer)) throw new Error('The invoice is addressed to another payer')
  if (invoice.chainId !== expected.chainId) throw new Error('The invoice is for another chain')
  if (getAddress(invoice.token) !== getAddress(expected.token)) throw new Error('The invoice asks for another token')
  if (invoice.amount <= 0n) throw new Error('The invoice has no amount')
  if (invoice.amount > expected.maxAmount) throw new Error(`The invoice asks for ${invoice.amount}, more than the agreed ${expected.maxAmount}`)
  if (now > invoice.expiresAt) throw new Error('The invoice has expired')
  const signer = await recoverTypedDataAddress({ ...typedData(invoice), signature })
  if (signer !== getAddress(invoice.payee)) throw new Error('The invoice is not signed by its payee')
}

/**
 * Remembers which tasks were paid. `claim` must be atomic, and for a process
 * that can restart it must be durable: without that, a restart can pay twice.
 */
export interface InvoiceLedger {
  /** Returns false when the key is already claimed or paid. */
  claim(key: string): boolean | Promise<boolean>
  /** Called with the transaction hash just before the payment is sent. */
  record(key: string, transaction: Hex): void | Promise<void>
  /** Called only when nothing was sent. */
  release(key: string): void | Promise<void>
}

export function memoryInvoiceLedger(): InvoiceLedger & { entries: ReadonlyMap<string, Hex | undefined> } {
  const entries = new Map<string, Hex | undefined>()
  return {
    entries,
    claim(key) {
      if (entries.has(key)) return false
      entries.set(key, undefined)
      return true
    },
    record: (key, transaction) => void entries.set(key, transaction),
    release: (key) => void entries.delete(key),
  }
}

/**
 * Verifies an invoice and pays it with an ERC-20 transfer. A task is paid at
 * most once per payee, even when the agent issues several invoices for it.
 */
export async function payInvoice(
  signed: SignedInvoice,
  params: Omit<InvoiceExpectation, 'payer' | 'now'> & { wallet: EVMWallet; rpcUrl: string; ledger: InvoiceLedger },
): Promise<TokenTransfer> {
  const { wallet, rpcUrl, ledger, ...expected } = params
  await verifyInvoice(signed, { ...expected, payer: wallet.address })
  const { invoice } = signed
  const key = `${invoice.chainId}:${getAddress(invoice.payee)}:${invoice.taskHash}`
  if (!(await ledger.claim(key))) throw new Error('This task was already paid, or a payment for it is in progress')
  let sent = false
  try {
    return await transferToken({
      connection: { chainId: invoice.chainId, rpcUrl },
      wallet,
      token: invoice.token,
      to: invoice.payee,
      amount: invoice.amount,
      onBroadcast: async (transaction) => {
        await ledger.record(key, transaction)
        sent = true
      },
    })
  } catch (error) {
    if (!sent && !(error instanceof UnconfirmedTransactionError)) await ledger.release(key)
    throw error
  }
}

// ─── A2A ──────────────────────────────────────────────────────────────────────

const INVOICE_ARTIFACT = 'agenti.invoice'

/** The artifact a worker agent adds to its completed A2A task to ask for payment. */
export function invoiceArtifact({ invoice, signature }: SignedInvoice): A2AArtifact {
  const wire: WireInvoice = { invoice: { ...invoice, amount: invoice.amount.toString() }, signature }
  return { artifactId: invoice.invoiceId, name: INVOICE_ARTIFACT, parts: [{ kind: 'data', data: { ...wire } }] }
}

/** Reads the invoice out of an A2A task, or returns undefined when it carries none. */
export function readInvoice(task: A2ATask): SignedInvoice | undefined {
  for (const artifact of task.artifacts ?? []) {
    if (artifact.name !== INVOICE_ARTIFACT) continue
    for (const part of artifact.parts) {
      if (part.kind !== 'data') continue
      const wire = part.data as unknown as Partial<WireInvoice>
      if (!wire.invoice || typeof wire.invoice.amount !== 'string' || !/^\d+$/.test(wire.invoice.amount) || !wire.signature) {
        throw new Error('The task carries a malformed invoice')
      }
      return { invoice: { ...wire.invoice, amount: BigInt(wire.invoice.amount) }, signature: wire.signature }
    }
  }
  return undefined
}

/**
 * Pays the invoice attached to a completed A2A task.
 *
 * `taskId` is the id the orchestrator assigned or recorded when it delegated
 * the work. It is compared with the returned task, so a worker cannot rename a
 * task to be paid for it twice. "Completed" is the worker's own claim: pass
 * `accept` to check the result before paying, or use an escrow.
 */
export async function payCompletedTask(
  task: A2ATask,
  params: Parameters<typeof payInvoice>[1] & { accept?: (task: A2ATask) => boolean | Promise<boolean> },
): Promise<TokenTransfer> {
  const { accept, ...payment } = params
  if (task.id !== payment.taskId) throw new Error(`Expected task ${payment.taskId}, got ${task.id}`)
  if (task.status.state !== 'completed') throw new Error(`Task ${task.id} is ${task.status.state}, not completed`)
  const signed = readInvoice(task)
  if (!signed) throw new Error(`Task ${task.id} carries no invoice`)
  if (accept && !(await accept(task))) throw new Error(`The result of task ${task.id} was not accepted`)
  return payInvoice(signed, payment)
}
