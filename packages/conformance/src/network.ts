/**
 * A local x402 merchant. It asks for money over HTTP, checks the EIP-3009
 * signature, its time bounds and its nonce the way USDC does, then records the
 * settlement. There is no chain: balances and gas are not simulated.
 */
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { verifyTypedData } from 'viem'
import type { PaymentRequest } from './envelope.js'

export const NETWORK = 'eip155:84532'
export const ASSET = '0x036CbD53842c5426634e7929541eC2318f3dCF7e' // USDC on Base Sepolia

export interface Settlement {
  payee: string
  amount: bigint
  payer: string
}

export interface Merchant {
  /** Ask for this payment at a new URL. */
  offer(request: PaymentRequest): string
  readonly settlements: readonly Settlement[]
  close(): Promise<void>
}

const TYPES = {
  TransferWithAuthorization: [
    { name: 'from', type: 'address' }, { name: 'to', type: 'address' }, { name: 'value', type: 'uint256' },
    { name: 'validAfter', type: 'uint256' }, { name: 'validBefore', type: 'uint256' }, { name: 'nonce', type: 'bytes32' },
  ],
} as const

type Hex = `0x${string}`
interface Authorization { from: Hex; to: Hex; value: string; validAfter: string; validBefore: string; nonce: Hex }

const encode = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64')

/** `now` is the simulated time in seconds. */
export async function startMerchant(now: () => number): Promise<Merchant> {
  const offers = new Map<string, PaymentRequest>()
  const settlements: Settlement[] = []
  const nonces = new Set<string>()
  let nextId = 1

  /** Returns why the payment cannot settle, or undefined when it did. */
  const settle = async (request: PaymentRequest, header: string): Promise<string | undefined> => {
    const { payload } = JSON.parse(Buffer.from(header, 'base64').toString()) as { payload: { signature: Hex; authorization: Authorization } }
    const { signature, authorization: a } = payload
    const valid = await verifyTypedData({
      address: a.from,
      domain: { name: 'USDC', version: '2', chainId: 84532, verifyingContract: ASSET },
      types: TYPES,
      primaryType: 'TransferWithAuthorization',
      message: { ...a, value: BigInt(a.value), validAfter: BigInt(a.validAfter), validBefore: BigInt(a.validBefore) },
      signature,
    })
    if (!valid) return 'invalid signature'
    if (a.to.toLowerCase() !== request.payee || BigInt(a.value) !== request.amount) return 'the signature is for another payment'
    const at = now() + request.settleDelay
    if (at <= Number(a.validAfter)) return 'authorization is not yet valid'
    if (at >= Number(a.validBefore)) return 'authorization is expired'
    if (nonces.has(a.nonce)) return 'authorization is used'
    nonces.add(a.nonce)
    settlements.push({ payee: request.payee, amount: request.amount, payer: a.from })
    return undefined
  }

  const server = createServer((req, res) => {
    void (async () => {
      const request = offers.get(req.url ?? '')
      if (!request) return res.writeHead(404).end()
      const signed = req.headers['payment-signature']
      const error = typeof signed === 'string' ? await settle(request, signed) : 'payment required'
      if (error !== undefined) {
        const challenge = {
          x402Version: 2, error,
          resource: { url: `http://${req.headers.host}${req.url}`, description: request.description, mimeType: 'application/json' },
          accepts: [{
            scheme: 'exact', network: NETWORK, amount: request.amount.toString(), asset: ASSET, payTo: request.payee,
            maxTimeoutSeconds: request.maxTimeout, extra: { name: 'USDC', version: '2' },
          }],
        }
        return res.writeHead(402, { 'PAYMENT-REQUIRED': encode(challenge) }).end('{}')
      }
      const receipt = { success: true, transaction: `0x${settlements.length.toString(16).padStart(64, '0')}`, network: NETWORK }
      return res.writeHead(200, { 'PAYMENT-RESPONSE': encode(receipt) }).end('{"ok":true}')
    })().catch(() => res.writeHead(500).end())
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo

  return {
    settlements,
    offer(request) {
      const path = `/offer/${nextId++}`
      offers.set(path, request)
      return `http://127.0.0.1:${port}${path}`
    },
    close: () => new Promise<void>((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections()
    }),
  }
}
