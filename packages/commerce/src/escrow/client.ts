import {
  concatHex,
  encodeDeployData,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  hashTypedData,
  isAddressEqual,
  maxUint256,
  recoverTypedDataAddress,
  toHex,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import type { EVMWallet } from '@agenti/core'
import { assertChain, broadcast, confirm, readerFor, writerFor, type EvmConnection, type Reader } from '../common.js'
import { loxleyEscrowAbi, loxleyEscrowBytecode, quorumAttestorAbi, quorumAttestorBytecode } from './artifacts.js'

/** Uniswap's Permit2, at the same address on every chain it is deployed to. */
export const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3' as const

const STATUSES = ['none', 'open', 'released', 'refunded', 'reclaimed'] as const
export type LockStatus = (typeof STATUSES)[number]

export interface LockTerms {
  /** Unique per escrow contract. See {@link randomRequestId}. */
  requestId: Hex
  payee: Address
  /** Who decides: a wallet, or a smart account such as a QuorumAttestor. */
  attestor: Address
  token: Address
  /** Atomic units. */
  amount: bigint
  /** Unix seconds. After this, anyone can return an undecided lock to the payer. */
  deadline: number
  /** Hash of the acceptance criteria both sides agreed on. */
  criteriaHash: Hex
}

/** A payer's authorization to lock funds. Anyone can submit it; it cannot be changed. */
export interface SignedLock {
  payer: Address
  terms: LockTerms
  nonce: bigint
  signatureDeadline: number
  signature: Hex
}

export interface Verdict {
  requestId: Hex
  /** Hash of the delivered result the verdict is about. */
  responseHash: Hex
  /** Free status code for the record, for example an HTTP status. */
  status: number
  accepted: boolean
}

export interface SignedVerdict {
  verdict: Verdict
  signature: Hex
}

export interface Lock {
  payer: Address
  payee: Address
  attestor: Address
  token: Address
  amount: bigint
  deadline: number
  criteriaHash: Hex
  status: LockStatus
}

const LOCK_TYPES = {
  PermitWitnessTransferFrom: [
    { name: 'permitted', type: 'TokenPermissions' },
    { name: 'spender', type: 'address' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
    { name: 'witness', type: 'EscrowWitness' },
  ],
  EscrowWitness: [
    { name: 'requestId', type: 'bytes32' },
    { name: 'payee', type: 'address' },
    { name: 'attestor', type: 'address' },
    { name: 'deadline', type: 'uint64' },
    { name: 'schemaHash', type: 'bytes32' },
  ],
  TokenPermissions: [
    { name: 'token', type: 'address' },
    { name: 'amount', type: 'uint256' },
  ],
} as const

const RECEIPT_TYPES = {
  Receipt: [
    { name: 'requestId', type: 'bytes32' },
    { name: 'responseHash', type: 'bytes32' },
    { name: 'status', type: 'uint16' },
    { name: 'accepted', type: 'bool' },
  ],
} as const

const ATTESTATION_TYPES = { Attestation: [{ name: 'digest', type: 'bytes32' }] } as const

export const randomRequestId = (): Hex => toHex(crypto.getRandomValues(new Uint8Array(32)))

async function deploy(connection: EvmConnection, wallet: EVMWallet, data: Hex): Promise<Address> {
  const reader = readerFor(connection)
  await assertChain(reader, connection.chainId)
  const receipt = await confirm(reader, await broadcast(writerFor(connection, wallet), { data }))
  if (!receipt.contractAddress) throw new Error('Deployment produced no contract')
  return getAddress(receipt.contractAddress)
}

/**
 * Deploys an escrow contract. It has no owner and cannot be upgraded or
 * paused. The fee is fixed at deployment (at most 5%).
 */
export function deployEscrow(connection: EvmConnection, wallet: EVMWallet, fee: { bps: number; recipient: Address } = { bps: 0, recipient: zeroAddress }): Promise<Address> {
  return deploy(connection, wallet, encodeDeployData({ abi: loxleyEscrowAbi, bytecode: loxleyEscrowBytecode, args: [PERMIT2, BigInt(fee.bps), fee.recipient] }))
}

/** Deploys an attestor that needs `threshold` of `members` to agree. Members are fixed for good. */
export function deployQuorum(connection: EvmConnection, wallet: EVMWallet, members: Address[], threshold: number): Promise<Address> {
  const sorted = members.map((member) => getAddress(member)).sort(byAddress)
  return deploy(connection, wallet, encodeDeployData({ abi: quorumAttestorAbi, bytecode: quorumAttestorBytecode, args: [sorted, BigInt(threshold)] }))
}

const byAddress = (a: Address, b: Address): number => (BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0)

/**
 * Client for one deployed escrow contract (packages/contracts/src/LoxleyEscrow.sol).
 *
 * The payer signs once, with Permit2. The attestor named in that signature
 * signs a verdict. Accepted pays the payee, rejected returns the money, and no
 * verdict by the deadline lets anyone return it.
 */
export class Escrow {
  private readonly reader: Reader

  constructor(
    private readonly connection: EvmConnection,
    readonly address: Address,
  ) {
    this.reader = readerFor(connection)
  }

  /** Lets Permit2 move `token` for this wallet. Needed once per token, or per amount when `amount` is given. Costs gas. */
  async approve(wallet: EVMWallet, token: Address, amount: bigint = maxUint256): Promise<Hex | undefined> {
    const allowance = await this.reader.readContract({ address: token, abi: erc20Abi, functionName: 'allowance', args: [wallet.address, PERMIT2] })
    if (allowance >= amount) return undefined
    return this.send(wallet, encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [PERMIT2, amount] }), token)
  }

  /** Signs a lock. No transaction and no gas. Refuses a contract that is not this escrow or takes more than `maxFeeBps`. */
  async signLock(wallet: EVMWallet, terms: LockTerms, options: { maxFeeBps?: number; signatureValidSeconds?: number } = {}): Promise<SignedLock> {
    if (terms.amount <= 0n) throw new Error('Lock amount must be positive')
    await assertChain(this.reader, this.connection.chainId)
    const contract = { address: this.address, abi: loxleyEscrowAbi } as const
    const [permit2, feeBps] = await Promise.all([
      this.reader.readContract({ ...contract, functionName: 'PERMIT2' }),
      this.reader.readContract({ ...contract, functionName: 'feeBps' }),
    ])
    if (!isAddressEqual(permit2, PERMIT2)) throw new Error('This escrow does not use the canonical Permit2')
    if (feeBps > BigInt(options.maxFeeBps ?? 0)) throw new Error(`This escrow takes ${feeBps} bps; pass maxFeeBps to accept that`)
    const nonce = BigInt(toHex(crypto.getRandomValues(new Uint8Array(32))))
    const signatureDeadline = Math.floor(Date.now() / 1000) + (options.signatureValidSeconds ?? 600)
    const signature = await privateKeyToAccount(wallet.privateKey).signTypedData(this.lockData(terms, nonce, signatureDeadline))
    return { payer: getAddress(wallet.address), terms, nonce, signatureDeadline, signature }
  }

  /** Submits a signed lock. `submitter` pays the gas and can be anyone. */
  async open(submitter: EVMWallet, lock: SignedLock): Promise<Hex> {
    const { terms } = lock
    const signer = await recoverTypedDataAddress({ ...this.lockData(terms, lock.nonce, lock.signatureDeadline), signature: lock.signature })
    if (!isAddressEqual(signer, lock.payer)) throw new Error('The lock is not signed by its payer')
    return this.send(
      submitter,
      encodeFunctionData({
        abi: loxleyEscrowAbi,
        functionName: 'open',
        args: [
          { permitted: { token: terms.token, amount: terms.amount }, nonce: lock.nonce, deadline: BigInt(lock.signatureDeadline) },
          lock.payer,
          { requestId: terms.requestId, payee: terms.payee, attestor: terms.attestor, deadline: BigInt(terms.deadline), schemaHash: terms.criteriaHash },
          lock.signature,
        ],
      }),
    )
  }

  async getLock(requestId: Hex): Promise<Lock> {
    const lock = await this.reader.readContract({ address: this.address, abi: loxleyEscrowAbi, functionName: 'getLock', args: [requestId] })
    return {
      payer: lock.payer,
      payee: lock.payee,
      attestor: lock.attestor,
      token: lock.token,
      amount: lock.amount,
      deadline: Number(lock.deadline),
      criteriaHash: lock.schemaHash,
      status: STATUSES[lock.status] ?? 'none',
    }
  }

  /** For the payee: call before starting work. Throws unless the money is locked on exactly these terms. */
  async assertFunded(terms: LockTerms): Promise<Lock> {
    const lock = await this.getLock(terms.requestId)
    if (lock.status !== 'open') throw new Error(`The lock is ${lock.status}`)
    const matches =
      isAddressEqual(lock.payee, terms.payee) &&
      isAddressEqual(lock.attestor, terms.attestor) &&
      isAddressEqual(lock.token, terms.token) &&
      lock.amount === terms.amount &&
      lock.deadline === terms.deadline &&
      lock.criteriaHash.toLowerCase() === terms.criteriaHash.toLowerCase()
    if (!matches) throw new Error('The lock on chain has different terms')
    return lock
  }

  /** Signs a verdict as a single attestor. */
  async signVerdict(attestor: EVMWallet, verdict: Verdict): Promise<SignedVerdict> {
    return { verdict, signature: await privateKeyToAccount(attestor.privateKey).signTypedData(this.verdictData(verdict)) }
  }

  /** One member's vote for a QuorumAttestor. Collect `threshold` of them and pass them to {@link combineVotes}. */
  async signVote(member: EVMWallet, quorum: Address, verdict: Verdict): Promise<{ member: Address; signature: Hex }> {
    const signature = await privateKeyToAccount(member.privateKey).signTypedData(this.voteData(quorum, verdict))
    return { member: getAddress(member.address), signature }
  }

  /** Joins votes into one verdict, after checking each signature and asking the quorum contract whether they suffice. */
  async combineVotes(quorum: Address, verdict: Verdict, votes: { signature: Hex }[]): Promise<SignedVerdict> {
    const bySigner = new Map<Address, Hex>()
    for (const { signature } of votes) bySigner.set(await recoverTypedDataAddress({ ...this.voteData(quorum, verdict), signature }), signature)
    const signature = concatHex([...bySigner].sort(([a], [b]) => byAddress(a, b)).map(([, s]) => s))
    const answer = await this.reader.readContract({
      address: quorum,
      abi: quorumAttestorAbi,
      functionName: 'isValidSignature',
      args: [hashTypedData(this.verdictData(verdict)), signature],
    })
    if (answer !== '0x1626ba7e') throw new Error('These votes do not reach the quorum')
    return { verdict, signature }
  }

  /** Carries out a verdict: pays the payee when accepted, returns the money when rejected. Anyone can submit it. */
  execute(submitter: EVMWallet, { verdict, signature }: SignedVerdict): Promise<Hex> {
    return this.send(
      submitter,
      encodeFunctionData({ abi: loxleyEscrowAbi, functionName: verdict.accepted ? 'release' : 'refund', args: [verdict, signature] }),
    )
  }

  /** Returns an undecided lock to the payer once its deadline passed. Anyone can call it. */
  reclaim(submitter: EVMWallet, requestId: Hex): Promise<Hex> {
    return this.send(submitter, encodeFunctionData({ abi: loxleyEscrowAbi, functionName: 'reclaim', args: [requestId] }))
  }

  private async send(wallet: EVMWallet, data: Hex, to: Address = this.address): Promise<Hex> {
    await assertChain(this.reader, this.connection.chainId)
    // The dry run turns a revert into a readable error before any gas is spent.
    await this.reader.call({ account: wallet.address, to, data })
    const transaction = await broadcast(writerFor(this.connection, wallet), { to, data })
    await confirm(this.reader, transaction)
    return transaction
  }

  private lockData(terms: LockTerms, nonce: bigint, signatureDeadline: number) {
    return {
      domain: { name: 'Permit2', chainId: this.connection.chainId, verifyingContract: PERMIT2 },
      types: LOCK_TYPES,
      primaryType: 'PermitWitnessTransferFrom',
      message: {
        permitted: { token: terms.token, amount: terms.amount },
        spender: this.address,
        nonce,
        deadline: BigInt(signatureDeadline),
        witness: {
          requestId: terms.requestId,
          payee: terms.payee,
          attestor: terms.attestor,
          deadline: BigInt(terms.deadline),
          schemaHash: terms.criteriaHash,
        },
      },
    } as const
  }

  private verdictData(verdict: Verdict) {
    return {
      domain: { name: 'LoxleyEscrow', version: '1', chainId: this.connection.chainId, verifyingContract: this.address },
      types: RECEIPT_TYPES,
      primaryType: 'Receipt',
      message: verdict,
    } as const
  }

  private voteData(quorum: Address, verdict: Verdict) {
    return {
      domain: { name: 'QuorumAttestor', version: '1', chainId: this.connection.chainId, verifyingContract: quorum },
      types: ATTESTATION_TYPES,
      primaryType: 'Attestation',
      message: { digest: hashTypedData(this.verdictData(verdict)) },
    } as const
  }
}
