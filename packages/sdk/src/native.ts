/**
 * Paying a resource in a chain's own coin: the buyer side of the `native`
 * scheme. The seller side is in `serve.ts`; the rules are in `@agenti/core`.
 */
import type { SpendControls } from '@x402/core/client'
import type { PaymentRequirements } from '@x402/core/types'
import { NATIVE, getChainInfo, signNativeProof } from '@agenti/core'
import type { EVMWallet, SolanaWallet } from '@agenti/core'
import { send } from './send.js'
import { TransferUnconfirmedError } from './transfer-errors.js'

/**
 * Why a native payment is refused, or undefined when it may be sent.
 *
 * A coin's price moves, so the dollar cap cannot apply to it. Native payments
 * are therefore off until the caller allows them by name with a cap, or allows
 * every asset.
 */
export function nativeRefusal(requirements: PaymentRequirements, controls: SpendControls | false | undefined): string | undefined {
  if (!/^[1-9]\d*$/.test(requirements.amount)) return `invalid amount ${requirements.amount}`
  if (controls === false || controls?.allowedAssets === true) return undefined
  const entry = controls?.allowedAssets?.find((a) => a.network === requirements.network && a.asset.toLowerCase() === NATIVE)
  if (!entry) {
    return (
      'paying in the native coin is off by default; allow it with ' +
      `spendControls.allowedAssets: [{ network: '${requirements.network}', asset: 'native', maxAmountPerPayment: '...' }]`
    )
  }
  if (entry.maxAmountPerPayment != null && BigInt(requirements.amount) > BigInt(entry.maxAmountPerPayment)) {
    return `amount ${requirements.amount} exceeds the ${entry.maxAmountPerPayment} cap for the native coin`
  }
  return undefined
}

/**
 * Sends the coin, waits for it, and returns the x402 payload that proves it.
 *
 * When the transfer is out but unconfirmed, `onUnconfirmed` gets the proof for
 * it before the error is thrown, so a retry can present that payment instead
 * of making another.
 */
export async function createNativePayload(
  wallet: { evm: EVMWallet; solana: SolanaWallet },
  requirements: PaymentRequirements,
  resource: unknown,
  rpcUrls?: Partial<Record<string, string>>,
  onUnconfirmed?: (payload: NativePayload) => void,
): Promise<NativePayload> {
  const chain = getChainInfo(requirements.network)
  const prove = async (hash: string): Promise<NativePayload> => ({
    x402Version: 2,
    accepted: requirements,
    resource,
    payload: { ...(await signNativeProof(wallet, { network: requirements.network, payTo: requirements.payTo, amount: requirements.amount }, hash)) },
  })
  const { hash } = await send(wallet, {
    to: requirements.payTo,
    amount: atomicToDecimal(requirements.amount, chain.native.decimals),
    token: NATIVE,
    chain: chain.key,
    ...(rpcUrls ? { rpcUrls } : {}),
  }).catch(async (err: unknown) => {
    if (err instanceof TransferUnconfirmedError && err.hash) onUnconfirmed?.(await prove(err.hash))
    throw err
  })
  return prove(hash)
}

export interface NativePayload {
  x402Version: 2
  accepted: PaymentRequirements
  resource: unknown
  payload: Record<string, unknown>
}

function atomicToDecimal(amount: string, decimals: number): string {
  const digits = amount.padStart(decimals + 1, '0')
  return `${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`
}
