/**
 * Settling tokens that have no EIP-3009, through Permit2.
 *
 * Verification and settlement are the official `@x402/evm` facilitator scheme
 * and its deployed proxy contract; this file only supplies a signer per chain,
 * restricts which tokens are accepted, and wires up the two official gas
 * sponsoring extensions.
 */
import { createWalletClient, http, parseTransaction, publicActions, recoverTransactionAddress } from 'viem'
import type { TransactionSerialized } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { x402Facilitator } from '@x402/core/facilitator'
import type { PaymentPayload as X402PaymentPayload, PaymentRequirements } from '@x402/core/types'
import { toFacilitatorEvmSigner, x402ExactPermit2ProxyAddress } from '@x402/evm'
import { ExactEvmScheme } from '@x402/evm/exact/facilitator'
import { EIP2612_GAS_SPONSORING, createErc20ApprovalGasSponsoringExtension } from '@x402/extensions'
import { resolveNetworkPair, settleableToken } from './chains.js'
import { submitInOrder } from './submit.js'
import type { ChainConfig } from './chains.js'
import type { FacilitatorConfig, PaymentRequired, Permit2PaymentPayload, SettleResult, VerifyResult } from './types.js'

/** The gas sponsoring extensions this configuration offers. */
export function supportedExtensions(config: FacilitatorConfig): string[] {
  if (!config.settlerPrivateKey) return []
  return ['eip2612GasSponsoring', ...(config.sponsorApprovals ? ['erc20ApprovalGasSponsoring'] : [])]
}

// One facilitator per configuration and chain: the official scheme keeps its
// record of in-flight settlements in memory, and a fresh one per request would
// lose it.
const instances = new WeakMap<FacilitatorConfig, Map<string, Promise<x402Facilitator>>>()

function facilitatorFor(chain: ChainConfig, config: FacilitatorConfig): Promise<x402Facilitator> {
  const perChain = instances.get(config) ?? new Map<string, Promise<x402Facilitator>>()
  instances.set(config, perChain)
  let instance = perChain.get(chain.caip2)
  if (!instance) {
    instance = createInstance(chain, config)
    instance.catch(() => perChain.delete(chain.caip2))
    perChain.set(chain.caip2, instance)
  }
  return instance
}

async function createInstance(chain: ChainConfig, config: FacilitatorConfig): Promise<x402Facilitator> {
  const account = privateKeyToAccount(config.settlerPrivateKey!)
  const rpcUrl = config.rpcUrls?.[chain.caip2] ?? chain.rpc
  const client = createWalletClient({ account, chain: chain.viemChain, transport: http(rpcUrl) }).extend(publicActions)
  const proxy = await client.getCode({ address: x402ExactPermit2ProxyAddress })
  if (!proxy || proxy === '0x') throw new Error(`The x402 Permit2 proxy is not deployed on ${chain.caip2}`)

  const settler = { address: account.address, chainId: chain.viemChain.id, client }
  const sendTransaction = (args: { to: `0x${string}`; data?: `0x${string}`; value?: bigint; gas?: bigint }): Promise<`0x${string}`> =>
    submitInOrder(settler, (nonce) => client.sendTransaction({ ...args, nonce } as never))

  const signer = toFacilitatorEvmSigner({
    address: account.address,
    getCode: (args) => client.getCode(args),
    readContract: (args) => client.readContract({ ...args, args: args.args ?? [] } as never),
    verifyTypedData: (args) => client.verifyTypedData(args as never),
    writeContract: (args) => submitInOrder(settler, (nonce) => client.writeContract({ ...args, args: args.args ?? [], nonce } as never)),
    sendTransaction,
    waitForTransactionReceipt: (args) => client.waitForTransactionReceipt(args),
  })

  const facilitator = new x402Facilitator()
    .register(chain.caip2 as `${string}:${string}`, new ExactEvmScheme(signer))
    .registerExtension(EIP2612_GAS_SPONSORING)

  const sponsor = config.sponsorApprovals
  if (sponsor) {
    const confirm = async (hash: `0x${string}`): Promise<`0x${string}`> => {
      const receipt = await client.waitForTransactionReceipt({ hash })
      if (receipt.status !== 'success') throw new Error(`transaction_failed: ${hash}`)
      return hash
    }
    facilitator.registerExtension(
      createErc20ApprovalGasSponsoringExtension({
        ...signer,
        // Called with the payer's signed approval followed by the settlement.
        // The scheme has already checked that the approval is for Permit2 and
        // this token, and was signed by the payer.
        async sendTransactions(transactions) {
          const hashes: `0x${string}`[] = []
          for (const transaction of transactions) {
            if (typeof transaction === 'string') {
              const serialized = transaction as TransactionSerialized
              const parsed = parseTransaction(serialized)
              const from = await recoverTransactionAddress({ serializedTransaction: serialized })
              const cost = (parsed.gas ?? 0n) * (parsed.maxFeePerGas ?? parsed.gasPrice ?? 0n)
              const missing = cost - (await client.getBalance({ address: from }))
              if (missing > BigInt(sponsor.maxGasWei)) {
                throw new Error(`approval_gas_over_limit: needs ${missing} wei, limit ${sponsor.maxGasWei}`)
              }
              if (missing > 0n) await confirm(await sendTransaction({ to: from, value: missing }))
              hashes.push(await confirm(await client.sendRawTransaction({ serializedTransaction: serialized })))
            } else {
              hashes.push(await confirm(await sendTransaction(transaction)))
            }
          }
          return hashes
        },
      }),
    )
  }
  return facilitator
}

function check(payment: Permit2PaymentPayload, requirements: PaymentRequired, config: FacilitatorConfig): { chain: ChainConfig } | { error: string } {
  if (!config.settlerPrivateKey) return { error: 'No settler private key configured' }
  const resolved = resolveNetworkPair(payment.network, requirements.network)
  if ('error' in resolved) return resolved
  if (!settleableToken(resolved.chain, requirements.asset)) {
    return { error: `Unsupported asset for ${resolved.chain.caip2}: ${requirements.asset}` }
  }
  return resolved
}

/** The official shapes: v2, CAIP-2 network, and our requirements as the accepted ones. */
function official(payment: Permit2PaymentPayload, requirements: PaymentRequired, chain: ChainConfig): [X402PaymentPayload, PaymentRequirements] {
  const terms = { maxTimeoutSeconds: 300, ...requirements, scheme: 'exact', network: chain.caip2, extra: requirements.extra ?? {} } as PaymentRequirements
  return [{ ...payment, x402Version: 2, accepted: payment.accepted ?? terms } as unknown as X402PaymentPayload, terms]
}

export async function verifyPermit2(payment: Permit2PaymentPayload, requirements: PaymentRequired, config: FacilitatorConfig): Promise<VerifyResult> {
  const checked = check(payment, requirements, config)
  if ('error' in checked) return { valid: false, error: checked.error }
  const facilitator = await facilitatorFor(checked.chain, config)
  const result = await facilitator.verify(...official(payment, requirements, checked.chain))
  return result.isValid ? { valid: true } : { valid: false, error: result.invalidMessage ?? result.invalidReason ?? 'Payment invalid' }
}

export async function settlePermit2(payment: Permit2PaymentPayload, requirements: PaymentRequired, config: FacilitatorConfig): Promise<SettleResult> {
  const checked = check(payment, requirements, config)
  if ('error' in checked) return { settled: false, error: checked.error }
  const facilitator = await facilitatorFor(checked.chain, config)
  const result = await facilitator.settle(...official(payment, requirements, checked.chain))
  return result.success
    ? { settled: true, txHash: result.transaction }
    : { settled: false, error: result.errorMessage ?? result.errorReason ?? 'Settlement failed' }
}
