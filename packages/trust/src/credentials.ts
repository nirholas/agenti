/**
 * Verifiable credentials for an agent's payment history (W3C VC, JWT encoding),
 * issued by the agent's own wallet through did-jwt-vc.
 *
 * The agent signs its own history, so the signature proves who is speaking and
 * nothing more. The payments inside are proved by checking them on chain, which
 * is what `verifyPaymentCredential` does with each one.
 */

import { EdDSASigner, ES256KSigner } from 'did-jwt'
import { createVerifiableCredentialJwt, verifyCredential, type Issuer } from 'did-jwt-vc'
import type { Resolvable } from 'did-resolver'
import { hexToBytes, type Hex } from 'viem'
import { createDidResolver, walletDid, walletFromDid } from './did.js'
import { EvidenceError, paymentId, type PaymentClaim, type PaymentVerifier, type VerifiedPayment } from './evidence.js'
import { evmSigner, requireWallet, sameWallet, solanaSigner } from './wallet.js'

export const PAYMENT_CREDENTIAL_TYPE = 'AgentPaymentHistoryCredential'
const MAX_PAYMENTS = 200
const DAY = 86_400

export type CredentialKey =
  /** Signs with ES256K-R as `did:pkh:<network>:<address>`. */
  | { evmPrivateKey: Hex; network?: string }
  /** 64-byte secret key. Signs with EdDSA. */
  | { solanaSecretKey: Uint8Array; network?: string }

function issuerFor(key: CredentialKey): { issuer: Issuer; address: string } {
  if ('evmPrivateKey' in key) {
    const { address } = evmSigner(key.evmPrivateKey)
    return {
      address,
      issuer: { did: walletDid(address, key.network ?? 'eip155:8453'), signer: ES256KSigner(hexToBytes(key.evmPrivateKey), true), alg: 'ES256K-R' },
    }
  }
  if (key.solanaSecretKey.length !== 64) throw new Error('Pass the full 64-byte Solana secret key')
  const { address } = solanaSigner(key.solanaSecretKey)
  return {
    address,
    issuer: { did: walletDid(address, key.network ?? 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'), signer: EdDSASigner(key.solanaSecretKey), alg: 'EdDSA' },
  }
}

/**
 * Issue a credential listing payments the agent took part in. Every payment must
 * already be verified and must involve the signing wallet.
 */
export async function issuePaymentCredential(params: {
  key: CredentialKey
  payments: readonly VerifiedPayment[]
  /** Seconds until it expires. Default 30 days, at most 365. */
  expiresInSeconds?: number
  /** Unix seconds, for tests. */
  now?: number
}): Promise<string> {
  const { issuer, address } = issuerFor(params.key)
  if (params.payments.length === 0) throw new Error('A payment credential needs at least one payment')
  if (params.payments.length > MAX_PAYMENTS) throw new Error(`A payment credential holds at most ${MAX_PAYMENTS} payments`)
  for (const payment of params.payments) {
    if (!sameWallet(payment.payer, address) && !sameWallet(payment.payee, address)) {
      throw new Error(`${address} took no part in payment ${payment.transaction}`)
    }
  }
  const lifetime = params.expiresInSeconds ?? 30 * DAY
  if (!Number.isInteger(lifetime) || lifetime < 1 || lifetime > 365 * DAY) throw new Error('expiresInSeconds must be between 1 second and 365 days')
  const now = params.now ?? Math.floor(Date.now() / 1000)
  return createVerifiableCredentialJwt(
    {
      sub: issuer.did,
      nbf: now,
      exp: now + lifetime,
      vc: {
        '@context': ['https://www.w3.org/2018/credentials/v1'],
        type: ['VerifiableCredential', PAYMENT_CREDENTIAL_TYPE],
        credentialSubject: {
          payments: params.payments.map((p) => ({
            network: p.network,
            transaction: p.transaction,
            payer: p.payer,
            payee: p.payee,
            asset: p.asset,
            amount: p.amount.toString(),
            paidAt: p.paidAt,
          })),
        },
      },
    },
    issuer,
  )
}

export interface VerifiedPaymentCredential {
  /** Wallet that signed. */
  address: string
  did: string
  /** Unix seconds. */
  expiresAt: number
  /** The payments, as read from the chain. */
  payments: VerifiedPayment[]
}

/**
 * Verify signature, type, dates and every payment inside. Throws on the first
 * thing that does not hold.
 */
export async function verifyPaymentCredential(
  jwt: string,
  options: { verifyPayment: PaymentVerifier; resolver?: Resolvable },
): Promise<VerifiedPaymentCredential> {
  const result = await verifyCredential(jwt, options.resolver ?? createDidResolver())
  const { verifiableCredential: credential, payload } = result
  if (!credential.type.includes(PAYMENT_CREDENTIAL_TYPE)) throw new Error(`Not a ${PAYMENT_CREDENTIAL_TYPE}`)
  const wallet = walletFromDid(result.issuer)
  if (!wallet) throw new Error('Payment credentials must be issued by a did:pkh wallet')
  if (payload.sub !== result.issuer) throw new Error('A payment credential must be about the wallet that issued it')
  // did-jwt treats a missing expiry as "never expires" and allows five minutes of skew.
  if (typeof payload.exp !== 'number') throw new Error('The credential has no expiry')
  if (payload.exp <= Math.floor(Date.now() / 1000)) throw new Error('The credential has expired')

  const listed = (credential.credentialSubject as { payments?: unknown }).payments
  if (!Array.isArray(listed) || listed.length === 0 || listed.length > MAX_PAYMENTS) throw new Error('The credential lists no usable payments')
  const seen = new Set<string>()
  const payments: VerifiedPayment[] = []
  for (const entry of listed as Array<PaymentClaim & { amount: string }>) {
    requireWallet(entry.payer, 'payer')
    requireWallet(entry.payee, 'payee')
    if (!sameWallet(entry.payer, wallet.address) && !sameWallet(entry.payee, wallet.address)) {
      throw new EvidenceError(`${wallet.address} took no part in payment ${entry.transaction}`)
    }
    const id = paymentId(entry)
    if (seen.has(id)) throw new EvidenceError(`Payment ${entry.transaction} is listed twice`)
    seen.add(id)
    const payment = await options.verifyPayment(entry)
    if (payment.amount.toString() !== entry.amount) {
      throw new EvidenceError(`Payment ${entry.transaction} was ${payment.amount}, the credential says ${String(entry.amount)}`)
    }
    payments.push(payment)
  }
  return { address: wallet.address, did: result.issuer, expiresAt: payload.exp, payments }
}
