import { createPublicClient, createWalletClient, getAddress } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { submitInOrder } from './submit.js'
import { claimNonce, releaseNonce } from './nonce-store.js'
import { checkAsset, resolveNetworkPair } from './chains.js'
import { TRANSFER_WITH_AUTH_ABI, revertReason, splitSignature, transportFor } from './evm.js'
import type { EVMPaymentPayload, PaymentRequired, SettleResult, FacilitatorConfig } from './types.js'

export async function settlePayment(
  payment: EVMPaymentPayload,
  requirements: PaymentRequired,
  config: FacilitatorConfig,
): Promise<SettleResult> {
  if (!config.settlerPrivateKey) {
    return { settled: false, error: 'No settler private key configured' }
  }

  const { network, payload } = payment
  const { authorization, signature } = payload

  // Never broadcast on a chain the resource did not ask to be paid on.
  const resolved = resolveNetworkPair(network, requirements.network)
  if ('error' in resolved) return { settled: false, error: resolved.error }
  const chain = resolved.chain.viemChain

  // Defence in depth: never broadcast a transferWithAuthorization to a non-USDC
  // contract, even if /settle is called directly without going through /verify.
  const assetError = checkAsset(resolved.chain, requirements.asset)
  if (assetError) return { settled: false, error: assetError }

  const transport = transportFor(config, resolved.chain, network)
  const account = privateKeyToAccount(config.settlerPrivateKey)
  const walletClient = createWalletClient({ account, chain, transport })
  const publicClient = createPublicClient({ chain, transport })

  const { v, r, s } = splitSignature(signature)

  // One broadcast per authorization from this process: a concurrent /settle of
  // the same payment is refused here instead of being sent to revert on chain.
  if (!claimNonce(authorization.from, authorization.nonce, BigInt(authorization.validBefore))) {
    return { settled: false, reason: 'invalid_exact_evm_nonce_already_used', error: 'Nonce already used' }
  }

  let txHash: `0x${string}`
  try {
    // writeContract estimates gas first, so a transfer that would revert (no
    // balance, used nonce, bad signature) fails here, before anything is sent.
    txHash = await submitInOrder({ address: account.address, chainId: chain.id, client: publicClient }, (nonce) => walletClient.writeContract({
      nonce,
      address: getAddress(requirements.asset as `0x${string}`),
      abi: TRANSFER_WITH_AUTH_ABI,
      functionName: 'transferWithAuthorization',
      args: [
        authorization.from,
        authorization.to,
        BigInt(authorization.value),
        BigInt(authorization.validAfter),
        BigInt(authorization.validBefore),
        authorization.nonce,
        v,
        r,
        s,
      ],
    }))
  } catch (err) {
    // Nothing was broadcast, so the payer may present the authorization again.
    releaseNonce(authorization.from, authorization.nonce)
    const message = err instanceof Error ? err.message.split('\n')[0]! : String(err)
    return { settled: false, reason: /revert/i.test(message) ? revertReason(message) : 'unexpected_settle_error', error: message }
  }

  // From here a transaction exists. Never report a final failure without its
  // hash: the payer would sign again and could pay twice (spec §9).
  let receipt
  try {
    receipt = await publicClient.waitForTransactionReceipt({ hash: txHash })
  } catch (err) {
    return {
      settled: false,
      pending: true,
      txHash,
      reason: 'settlement_pending',
      error: `Broadcast, but no receipt yet: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`,
    }
  }
  // waitForTransactionReceipt RESOLVES for reverted transactions. Reporting
  // that as settled would let a payer extract paid services for free.
  if (receipt.status !== 'success') {
    // A reverted transfer leaves the authorization unused on chain.
    releaseNonce(authorization.from, authorization.nonce)
    return { settled: false, txHash, reason: 'invalid_transaction_state', error: 'Settlement transaction reverted on-chain' }
  }
  return { settled: true, txHash }
}
