import { getAddress, isAddressEqual, toHex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { getChain } from '@agenti/facilitator'
import type { EVMWallet } from '@agenti/core'
import type { PaymentPayload, PaymentRequired } from './types.js'

export interface PaymentSignerOptions {
  /** Most one task may cost, in USDC's smallest unit ("1000000" = 1 USDC). Anything above is never signed. */
  maxAmount: string | bigint
  /** Networks this agent pays on, as CAIP-2 ids. Defaults to Base mainnet only. */
  networks?: string[]
  /** How long the authorization stays valid, in seconds. Default 300. */
  validForSeconds?: number
}

const TRANSFER_WITH_AUTHORIZATION = {
  TransferWithAuthorization: [
    { name: 'from', type: 'address' },
    { name: 'to', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'validAfter', type: 'uint256' },
    { name: 'validBefore', type: 'uint256' },
    { name: 'nonce', type: 'bytes32' },
  ],
} as const

/**
 * A `signer` for `A2AClient` that pays from an agent's own wallet, so an
 * orchestrator can pay its sub-agents directly. It signs a USDC
 * `transferWithAuthorization` for the exact price. The payer needs no gas.
 *
 * Throws before signing when the price is above `maxAmount`, the network is
 * not allowed, or the asset is not that network's USDC.
 */
export function createPaymentSigner(wallet: EVMWallet, options: PaymentSignerOptions): (requirements: PaymentRequired) => Promise<PaymentPayload> {
  const max = BigInt(options.maxAmount)
  const networks = options.networks ?? ['eip155:8453']
  const account = privateKeyToAccount(wallet.privateKey)
  return async (requirements) => {
    const chain = getChain(requirements.network)
    if (!chain || !networks.includes(chain.caip2)) throw new Error(`This agent does not pay on ${requirements.network}`)
    const { usdc } = chain
    if (!usdc || !isAddressEqual(getAddress(requirements.asset), usdc)) throw new Error(`Only USDC is paid, not ${requirements.asset}`)
    if (!/^[1-9]\d*$/.test(requirements.amount)) throw new Error(`Invalid price "${requirements.amount}"`)
    const value = BigInt(requirements.amount)
    if (value > max) throw new Error(`The task costs ${value}, more than the limit of ${max}; nothing was signed`)
    const extra = requirements.extra as { name?: string; version?: string } | undefined
    const authorization = {
      from: account.address,
      to: getAddress(requirements.payTo),
      value,
      validAfter: 0n,
      validBefore: BigInt(Math.floor(Date.now() / 1000) + (options.validForSeconds ?? 300)),
      nonce: toHex(crypto.getRandomValues(new Uint8Array(32))),
    }
    const signature = await account.signTypedData({
      domain: { name: extra?.name ?? 'USD Coin', version: extra?.version ?? '2', chainId: chain.viemChain.id, verifyingContract: usdc },
      types: TRANSFER_WITH_AUTHORIZATION,
      primaryType: 'TransferWithAuthorization',
      message: authorization,
    })
    return {
      x402Version: 1,
      scheme: 'exact',
      network: requirements.network,
      payload: {
        signature,
        authorization: {
          ...authorization,
          value: value.toString(),
          validAfter: '0',
          validBefore: authorization.validBefore.toString(),
        },
      },
    }
  }
}
