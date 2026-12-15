/**
 * Agent treasury in a Safe: several owners must sign before money moves. Uses
 * the official Safe protocol kit. The Safe contract enforces its own
 * threshold on chain. The extra tiers here are enforced by this code.
 */
import SafeModule, { EthSafeSignature, type SafeConfig } from '@safe-global/protocol-kit'
import { createPublicClient, decodeFunctionData, encodeFunctionData, erc20Abi, http, isAddressEqual, recoverAddress, zeroAddress, type Address, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { formatMicros, toMicros, type Usd } from './money.js'

export interface SafeTransfer {
  /** Token contract, or the zero address for the chain's own coin. */
  token: Address
  to: Address
  /** Atomic units. */
  amount: bigint
}

// The package ships CommonJS types next to an ES module, so the class sits one level deeper in one of the two.
const SafeKit = ((SafeModule as { default?: unknown }).default ?? SafeModule) as typeof SafeModule.default
type SafeKitInstance = InstanceType<typeof SafeKit>

/** Plain JSON, so owners can pass it around for signatures. */
export interface SafeProposal {
  chainId: string
  safe: Address
  nonce: number
  transfers: Array<{ token: Address; to: Address; amount: string }>
  safeTxHash: Hex
  signatures: Array<{ signer: Address; data: Hex }>
}

export interface ApprovalTier {
  /** The tier applies to proposals worth this much or more. */
  fromUsd: Usd
  approvals: number
}

export interface SafeTreasuryOptions {
  safe: Address
  rpcUrl: string
  /** Key of one owner. Each owner runs this with their own key. */
  ownerKey: Hex
  /** Ask for more signatures on larger amounts. Never lowers the Safe's own threshold. */
  tiers?: ApprovalTier[]
  /** Dollar value of a transfer in micro-dollars. Required with `tiers`. */
  valueInMicros?: (transfer: SafeTransfer) => bigint | Promise<bigint>
  /** Only for chains without official Safe deployments. */
  contractNetworks?: SafeConfig['contractNetworks']
}

export class SafeTreasury {
  readonly owner: Address
  private kit: Promise<SafeKitInstance> | undefined

  constructor(private readonly options: SafeTreasuryOptions) {
    this.owner = privateKeyToAccount(options.ownerKey).address
    if (options.tiers?.length && !options.valueInMicros) throw new Error('tiers need valueInMicros to price a transfer')
    for (const tier of options.tiers ?? []) {
      toMicros(tier.fromUsd)
      if (!Number.isInteger(tier.approvals) || tier.approvals < 1) throw new Error('A tier needs at least 1 approval')
    }
  }

  /** Deploy a new Safe. The deployer pays the gas and needs no role in the Safe. */
  static async deploy(options: { rpcUrl: string; deployerKey: Hex; owners: Address[]; threshold: number; saltNonce?: string; contractNetworks?: SafeConfig['contractNetworks'] }): Promise<{ safe: Address; txHash: Hex }> {
    const { owners, threshold } = options
    if (new Set(owners.map((o) => o.toLowerCase())).size !== owners.length) throw new Error('Each owner can only be listed once')
    if (!Number.isInteger(threshold) || threshold < 1 || threshold > owners.length) throw new Error('The threshold must be between 1 and the number of owners')
    const kit = await SafeKit.init({
      provider: options.rpcUrl,
      signer: options.deployerKey,
      predictedSafe: { safeAccountConfig: { owners, threshold }, ...(options.saltNonce ? { safeDeploymentConfig: { saltNonce: options.saltNonce } } : {}) },
      ...(options.contractNetworks ? { contractNetworks: options.contractNetworks } : {}),
    })
    const safe = (await kit.getAddress()) as Address
    if (await kit.isSafeDeployed()) throw new Error(`A Safe with these settings already exists at ${safe}. Choose another saltNonce.`)
    const tx = await kit.createSafeDeploymentTransaction()
    const client = await kit.getSafeProvider().getExternalSigner()
    if (!client) throw new Error('The deployer key is not usable')
    const txHash = await client.sendTransaction({ to: tx.to as Address, value: BigInt(tx.value), data: tx.data as Hex, chain: null })
    await confirm(options.rpcUrl, txHash)
    if (!(await createPublicClient({ transport: http(options.rpcUrl) }).getCode({ address: safe }))) throw new Error(`No Safe appeared at ${safe}`)
    return { safe, txHash }
  }

  async info(): Promise<{ owners: Address[]; threshold: number; nonce: number }> {
    const kit = await this.open()
    const [owners, threshold, nonce] = await Promise.all([kit.getOwners(), kit.getThreshold(), kit.getNonce()])
    return { owners: owners as Address[], threshold, nonce }
  }

  /** Signatures this proposal needs: the Safe's threshold, or more when a tier asks for it. */
  async requiredApprovals(transfers: SafeTransfer[]): Promise<number> {
    const { threshold, owners } = await this.info()
    let needed = threshold
    if (this.options.tiers?.length) {
      let total = 0n
      for (const transfer of transfers) total += await this.options.valueInMicros!(transfer)
      for (const tier of this.options.tiers) if (total >= toMicros(tier.fromUsd) && tier.approvals > needed) needed = tier.approvals
      if (needed > owners.length) throw new Error(`$${formatMicros(total)} needs ${needed} approvals, but the Safe has ${owners.length} owners`)
    }
    return needed
  }

  /** Create a proposal and sign it as this owner. Nothing is sent to the chain. */
  async propose(transfers: SafeTransfer[]): Promise<SafeProposal> {
    if (transfers.length === 0) throw new Error('A proposal needs at least one transfer')
    if (transfers.some((t) => t.amount <= 0n)) throw new Error('Every transfer needs an amount above zero')
    const kit = await this.open()
    const tx = await kit.createTransaction({ transactions: transfers.map(toCall), onlyCalls: true })
    const proposal: SafeProposal = {
      chainId: (await kit.getChainId()).toString(),
      safe: this.options.safe,
      nonce: tx.data.nonce,
      transfers: transfers.map((t) => ({ ...t, amount: t.amount.toString() })),
      safeTxHash: (await kit.getTransactionHash(tx)) as Hex,
      signatures: [],
    }
    return this.approve(proposal)
  }

  /**
   * Add this owner's signature. The transaction is rebuilt from the listed
   * transfers first, so what you read in the proposal is what you sign.
   */
  async approve(proposal: SafeProposal): Promise<SafeProposal> {
    const { kit, tx } = await this.rebuild(proposal)
    if (!(await kit.isOwner(this.owner))) throw new Error(`${this.owner} is not an owner of this Safe`)
    if (proposal.signatures.some((s) => isAddressEqual(s.signer, this.owner))) return proposal
    const signed = await kit.signTransaction(tx)
    const signature = signed.getSignature(this.owner)
    if (!signature) throw new Error('The Safe kit returned no signature')
    return { ...proposal, signatures: [...proposal.signatures, { signer: this.owner, data: signature.data as Hex }] }
  }

  /** Send the proposal once enough owners signed. This owner pays the gas. */
  async execute(proposal: SafeProposal): Promise<{ txHash: Hex }> {
    const { kit, tx } = await this.rebuild(proposal)
    const { owners, nonce } = await this.info()
    if (proposal.nonce !== nonce) throw new Error(`This proposal is for nonce ${proposal.nonce}, but the Safe is at ${nonce}`)

    const valid = new Map<string, Hex>()
    for (const { signer, data } of proposal.signatures) {
      const recovered = await recoverSafeSignature(proposal.safeTxHash, data)
      if (recovered && isAddressEqual(recovered, signer) && owners.some((o) => isAddressEqual(o, recovered))) valid.set(recovered.toLowerCase(), data)
    }
    const needed = await this.requiredApprovals(parseTransfers(proposal))
    if (valid.size < needed) throw new Error(`This proposal has ${valid.size} of ${needed} required approvals`)
    for (const [signer, data] of valid) tx.addSignature(new EthSafeSignature(signer, data))
    if (!(await kit.isValidTransaction(tx))) throw new Error('The Safe would reject this transaction. Check its balance.')
    const result = await kit.executeTransaction(tx)
    await confirm(this.options.rpcUrl, result.hash as Hex)
    return { txHash: result.hash as Hex }
  }

  private async rebuild(proposal: SafeProposal) {
    const kit = await this.open()
    if (!isAddressEqual(proposal.safe, this.options.safe)) throw new Error('The proposal is for another Safe')
    if (proposal.chainId !== (await kit.getChainId()).toString()) throw new Error('The proposal is for another chain')
    const tx = await kit.createTransaction({ transactions: parseTransfers(proposal).map(toCall), onlyCalls: true, options: { nonce: proposal.nonce } })
    if ((await kit.getTransactionHash(tx)) !== proposal.safeTxHash) throw new Error('The proposal hash does not match its transfers')
    return { kit, tx }
  }

  private open(): Promise<SafeKitInstance> {
    this.kit ??= SafeKit.init({
      provider: this.options.rpcUrl,
      signer: this.options.ownerKey,
      safeAddress: this.options.safe,
      ...(this.options.contractNetworks ? { contractNetworks: this.options.contractNetworks } : {}),
    })
    return this.kit
  }
}

function parseTransfers(proposal: SafeProposal): SafeTransfer[] {
  return proposal.transfers.map((t) => ({ token: t.token, to: t.to, amount: BigInt(t.amount) }))
}

function toCall({ token, to, amount }: SafeTransfer): { to: string; value: string; data: string } {
  if (isAddressEqual(token, zeroAddress)) return { to, value: amount.toString(), data: '0x' }
  return { to: token, value: '0', data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, amount] }) }
}

/** Owner signatures use EIP-712 (v 27/28) or eth_sign (v 31/32). */
async function recoverSafeSignature(hash: Hex, signature: Hex): Promise<Address | undefined> {
  const v = Number.parseInt(signature.slice(-2), 16)
  try {
    if (v === 27 || v === 28) return await recoverAddress({ hash, signature })
  } catch {
    return undefined
  }
  return undefined
}

async function confirm(rpcUrl: string, hash: Hex): Promise<void> {
  const receipt = await createPublicClient({ transport: http(rpcUrl) }).waitForTransactionReceipt({ hash })
  if (receipt.status !== 'success') throw new Error(`Transaction ${hash} failed`)
}

/** Decode a Safe token transfer for display. Returns undefined for anything else. */
export function describeCall(call: { to: Address; value: string; data: Hex }): SafeTransfer | undefined {
  if (call.data === '0x') return { token: zeroAddress, to: call.to, amount: BigInt(call.value) }
  try {
    const { functionName, args } = decodeFunctionData({ abi: erc20Abi, data: call.data })
    return functionName === 'transfer' ? { token: call.to, to: args[0], amount: args[1] } : undefined
  } catch {
    return undefined
  }
}
