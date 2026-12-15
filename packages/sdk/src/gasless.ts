/**
 * Transfers the sender pays no gas for.
 *
 * The wallet signs an authorization and an x402 facilitator submits it. This
 * is the ordinary x402 `exact` flow with the recipient as `payTo`, so any
 * conformant facilitator works, on EVM and Solana:
 *
 * - USDC and USDT0: EIP-3009, one signature.
 * - Tokens with `permit` only: Permit2, with the approval sponsored through the
 *   official `eip2612GasSponsoring` extension.
 * - Other ERC-20s (USDT on Ethereum): Permit2 with
 *   `erc20ApprovalGasSponsoring`, when the facilitator offers it.
 *
 * The facilitator can refuse or delay, but cannot change the amount or the
 * recipient: both are inside the signature.
 */
import { HTTPFacilitatorClient } from '@x402/core/http'
import type { PaymentPayload, PaymentRequired, PaymentRequirements } from '@x402/core/types'
import { PERMIT2_ADDRESS } from '@x402/evm'
import { createPublicClient, getAddress, http, parseAbi } from 'viem'
import { Connection, PublicKey } from '@solana/web3.js'
import { getAssociatedTokenAddressSync } from '@solana/spl-token'
import { rpcUrlFor } from '@agenti/core'
import type { AgentiWallet } from '@agenti/core'
import { createAgentiX402Client } from './x402/client.js'
import { gasSponsoringExtensions, transferMethodExtra } from './x402/transfer-method.js'
import { TransferUnconfirmedError, reasonOf } from './transfer-errors.js'
import { prepareSend, sendResult, transferredInLogs } from './send.js'
import type { SendParams, SendResult } from './send.js'

export interface GaslessSendParams extends SendParams {
  /** An x402 facilitator that settles on the chain being used. */
  facilitatorUrl: string
  /** Headers for a facilitator that needs an API key. */
  facilitatorHeaders?: Record<string, string>
}

const ALLOWANCE = parseAbi(['function allowance(address owner, address spender) view returns (uint256)'])

export async function sendGasless(wallet: AgentiWallet, params: GaslessSendParams): Promise<SendResult> {
  const prepared = await prepareSend(params)
  const { chain, token, to, raw } = prepared
  if (token === chain.native) {
    throw new Error(`${token.symbol} cannot be sent without gas: the transfer itself is the transaction. Use send(), or send a token.`)
  }
  const facilitator = new HTTPFacilitatorClient({
    url: params.facilitatorUrl,
    ...(params.facilitatorHeaders
      ? { createAuthHeaders: () => Promise.resolve({ verify: params.facilitatorHeaders!, settle: params.facilitatorHeaders!, supported: params.facilitatorHeaders! }) }
      : {}),
  })
  const supported = await facilitator.getSupported()
  const kind = supported.kinds.find(
    (k) => k.x402Version === 2 && k.scheme === 'exact' && (k.network === chain.caip2 || k.network === `${chain.caip2.split(':')[0]}:*`),
  )
  if (!kind) throw new Error(`Facilitator ${params.facilitatorUrl} does not settle on ${chain.key}`)
  const rpcUrl = rpcUrlFor(chain, params.rpcUrls)

  const requirements: PaymentRequirements = {
    scheme: 'exact',
    network: chain.caip2 as PaymentRequirements['network'],
    asset: token.address,
    amount: raw.toString(),
    payTo: to,
    maxTimeoutSeconds: 120,
    extra: chain.kind === 'evm' ? transferMethodExtra(token) : { ...kind.extra },
  }
  if (chain.kind === 'solana' && typeof requirements.extra.feePayer !== 'string') {
    throw new Error(`Facilitator ${params.facilitatorUrl} advertises no Solana fee payer`)
  }

  let extensions: Record<string, unknown> = {}
  if (chain.kind === 'evm' && requirements.extra.assetTransferMethod === 'permit2') {
    const client = createPublicClient({ chain: chain.viemChain, transport: http(rpcUrl) })
    const allowance = await client.readContract({
      address: getAddress(token.address), abi: ALLOWANCE, functionName: 'allowance', args: [getAddress(wallet.evm.address), PERMIT2_ADDRESS],
    })
    if (allowance < raw) {
      extensions = gasSponsoringExtensions(token, supported.extensions ?? [])
      if (Object.keys(extensions).length === 0) {
        throw new Error(
          `${token.symbol} on ${chain.key} needs a Permit2 approval and this facilitator does not sponsor one. ` +
            'Approve Permit2 once with gas, use send(), or pick a facilitator with gas sponsoring.',
        )
      }
    }
  }

  const client = createAgentiX402Client({
    evm: wallet.evm,
    solana: wallet.solana,
    spendControls: false, // prepareSend() already applied the caller's cap to this exact amount.
    ...(chain.kind === 'evm' ? { evmRpcUrl: rpcUrl } : { solanaRpcUrl: rpcUrl }),
  })
  const required = {
    x402Version: 2,
    resource: { url: `agenti:send:${to}`, description: 'Gasless transfer', mimeType: 'application/json' },
    accepts: [requirements],
    ...(Object.keys(extensions).length > 0 ? { extensions } : {}),
  } as PaymentRequired
  const payload: PaymentPayload = await client.createPaymentPayload(required)
  // The signature is usable until then, whatever the facilitator says about it.
  const safeToRetryAfter = new Date(Date.now() + (requirements.maxTimeoutSeconds + 30) * 1000)

  const verdict = await facilitator.verify(payload, requirements)
  if (!verdict.isValid) {
    throw new Error(`Facilitator refused the transfer: ${verdict.invalidReason ?? 'no reason given'}${verdict.invalidMessage ? ` (${verdict.invalidMessage})` : ''}`)
  }
  // From here the facilitator holds a transfer it was asked to submit, so no
  // failure proves that nothing moved.
  const unconfirmed = (hash: string | undefined, reason: string): TransferUnconfirmedError =>
    new TransferUnconfirmedError(hash, chain.key, reason, { safeToRetryAfter })
  let hash: string
  try {
    const settled = await facilitator.settle(payload, requirements)
    hash = settled.transaction
    if (!settled.success) throw unconfirmed(hash || undefined, `the facilitator reported ${settled.errorReason ?? 'a failure without a reason'}`)
  } catch (err) {
    if (err instanceof TransferUnconfirmedError) throw err
    // The client throws on a non-2xx settle answer, with the transaction when one was named.
    const named = (err as { transaction?: unknown }).transaction
    throw unconfirmed(typeof named === 'string' && named ? named : undefined, `no clear answer from the facilitator (${reasonOf(err)})`)
  }

  // The facilitator's word is not a receipt; read the transfer back from the chain.
  const received = await readBack(prepared, wallet, hash, rpcUrl, params.timeoutMs ?? 120_000).catch((err: unknown) => {
    throw unconfirmed(hash, reasonOf(err))
  })
  return sendResult(prepared, { hash, received }, 'facilitator')
}

async function readBack(
  prepared: Awaited<ReturnType<typeof prepareSend>>,
  wallet: AgentiWallet,
  hash: string,
  rpcUrl: string,
  timeoutMs: number,
): Promise<bigint> {
  const { chain, token, to } = prepared
  let received = 0n
  if (chain.kind === 'evm') {
    const client = createPublicClient({ chain: chain.viemChain, transport: http(rpcUrl) })
    const receipt = await client.waitForTransactionReceipt({ hash: hash as `0x${string}`, timeout: timeoutMs })
    if (receipt.status === 'success') received = transferredInLogs(receipt.logs, token.address, wallet.evm.address, to)
  } else {
    const connection = new Connection(rpcUrl, 'confirmed')
    const mint = new PublicKey(token.address)
    const account = getAssociatedTokenAddressSync(mint, new PublicKey(to))
    const deadline = Date.now() + timeoutMs
    for (;;) {
      const tx = await connection.getTransaction(hash, { commitment: 'confirmed', maxSupportedTransactionVersion: 1 }).catch(() => null)
      if (tx?.meta) {
        if (tx.meta.err) break
        const keys = tx.transaction.message.getAccountKeys(tx.meta.loadedAddresses ? { accountKeysFromLookups: tx.meta.loadedAddresses } : undefined)
        let index = -1
        for (let i = 0; i < keys.length; i++) if (keys.get(i)?.equals(account)) index = i
        const amount = (list: typeof tx.meta.preTokenBalances): bigint =>
          BigInt(list?.find((entry) => entry.accountIndex === index)?.uiTokenAmount.amount ?? '0')
        received = amount(tx.meta.postTokenBalances) - amount(tx.meta.preTokenBalances)
        break
      }
      if (Date.now() > deadline) throw new Error('timed out waiting for the transaction')
      await new Promise((resolve) => setTimeout(resolve, 1_000))
    }
  }
  if (received <= 0n) throw new Error(`the facilitator reported this transaction, but it moved no ${token.symbol} to ${to}`)
  return received
}
