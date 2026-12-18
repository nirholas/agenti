/**
 * The buyer side of an EVM `exact` payment (EIP-3009), written out by hand so
 * the suite can sign payments a correct client never would: the wrong amount,
 * payee, asset, chain, key or time window. Every signature is real secp256k1
 * over the token's EIP-712 domain, made with viem.
 */
import { randomBytes } from 'node:crypto'
import { getAddress, type Hex } from 'viem'
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts'
import { evmChainId } from './assets.js'

export interface PaymentRequirements {
  scheme: string
  network: string
  amount: string
  asset: string
  payTo: string
  maxTimeoutSeconds: number
  extra?: Record<string, unknown>
}

export interface PaymentRequired {
  x402Version: number
  error?: string
  resource?: { url?: string; description?: string; mimeType?: string }
  accepts: PaymentRequirements[]
  extensions?: Record<string, unknown>
}

export interface Authorization {
  from: Hex
  to: Hex
  value: string
  validAfter: string
  validBefore: string
  nonce: Hex
}

export interface ExactEvmPayload {
  x402Version: number
  resource?: PaymentRequired['resource']
  accepted: PaymentRequirements
  payload: { signature: Hex; authorization: Authorization }
}

export interface SettleResponse {
  success: boolean
  errorReason?: string
  transaction: string
  network: string
  payer?: string
}

export const AUTHORIZATION_TYPES = {
  TransferWithAuthorization: [
    { name: 'from', type: 'address' },
    { name: 'to', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'validAfter', type: 'uint256' },
    { name: 'validBefore', type: 'uint256' },
    { name: 'nonce', type: 'bytes32' },
  ],
} as const

export const freshNonce = (): Hex => `0x${randomBytes(32).toString('hex')}`
export const randomAddress = (): Hex => getAddress(`0x${randomBytes(20).toString('hex')}`)
export const nowSeconds = (): number => Math.floor(Date.now() / 1000)

export interface SignOptions {
  /** Terms to put in `accepted` and sign. Defaults to the offer itself. */
  accepted?: PaymentRequirements
  /** Fields of the authorization to override after the defaults are filled in. */
  authorization?: Partial<Authorization>
  /** Sign with this key while `authorization.from` names someone else. */
  signer?: PrivateKeyAccount
  /** EIP-712 domain overrides, e.g. to sign "USDC" where the chain says "USD Coin". */
  domain?: { name?: string; version?: string; chainId?: number; verifyingContract?: Hex }
  x402Version?: number
}

/** A payer with its own fresh key. Nobody else has it and it holds no funds anywhere. */
export class Buyer {
  readonly account: PrivateKeyAccount
  constructor(account: PrivateKeyAccount = privateKeyToAccount(generatePrivateKey())) {
    this.account = account
  }

  get address(): Hex {
    return this.account.address
  }

  /**
   * Signs an EIP-3009 `TransferWithAuthorization` for `offer`, the way
   * `@x402/evm`'s client does: validAfter ten minutes back, validBefore at
   * now + maxTimeoutSeconds, and a fresh random nonce.
   */
  async sign(offer: PaymentRequirements, options: SignOptions = {}, resource?: PaymentRequired['resource']): Promise<ExactEvmPayload> {
    const accepted = options.accepted ?? offer
    const now = nowSeconds()
    const authorization: Authorization = {
      from: this.account.address,
      to: getAddress(accepted.payTo),
      value: accepted.amount,
      validAfter: String(now - 600),
      validBefore: String(now + (accepted.maxTimeoutSeconds || 60)),
      nonce: freshNonce(),
      ...options.authorization,
    }
    const chainId = options.domain?.chainId ?? evmChainId(accepted.network)
    if (chainId === undefined) throw new Error(`${accepted.network} is not an eip155 network`)
    const signer = options.signer ?? this.account
    const signature = await signer.signTypedData({
      domain: {
        name: options.domain?.name ?? String(accepted.extra?.['name'] ?? ''),
        version: options.domain?.version ?? String(accepted.extra?.['version'] ?? ''),
        chainId,
        verifyingContract: options.domain?.verifyingContract ?? getAddress(accepted.asset),
      },
      types: AUTHORIZATION_TYPES,
      primaryType: 'TransferWithAuthorization',
      message: {
        ...authorization,
        value: BigInt(authorization.value),
        validAfter: BigInt(authorization.validAfter),
        validBefore: BigInt(authorization.validBefore),
      },
    })
    return {
      x402Version: options.x402Version ?? 2,
      ...(resource ? { resource } : {}),
      accepted,
      payload: { signature, authorization },
    }
  }
}

export const encodeJson = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64')

/** Decodes a base64 JSON header. Returns an error message instead of throwing. */
export function decodeJson<T>(value: string | null | undefined): { value: T } | { error: string } {
  if (value === null || value === undefined || value === '') return { error: 'header is missing' }
  if (!/^[A-Za-z0-9+/_-]*={0,2}$/.test(value.trim())) return { error: 'header is not base64' }
  try {
    return { value: JSON.parse(Buffer.from(value, 'base64').toString('utf8')) as T }
  } catch {
    return { error: 'header is base64 but not JSON' }
  }
}
