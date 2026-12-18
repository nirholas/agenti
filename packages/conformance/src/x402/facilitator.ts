/**
 * A reference x402 facilitator the suite controls. The seller under test is
 * pointed at it, so the suite sees every /verify and /settle the seller makes
 * and can make any settlement fail, stay pending or hang.
 *
 * What is real: the HTTP API (spec §7), EIP-712 signature recovery with viem,
 * the EIP-3009 checks a correct facilitator makes (exact value, recipient,
 * time window, nonce never used, token domain as the chain has it).
 *
 * What is simulated: the chain. Nonce state and balances live in memory and a
 * settlement is a made-up transaction hash. Nothing is broadcast. Signatures
 * are checked with ecrecover only, so smart-account (ERC-1271) payers are not
 * modelled.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { randomBytes } from 'node:crypto'
import { getAddress, isAddress, verifyTypedData, type Hex } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { KNOWN_ASSETS, evmChainId, knownAsset } from './assets.js'
import { AUTHORIZATION_TYPES, nowSeconds, type Authorization, type PaymentRequirements, type SettleResponse } from './buyer.js'

/** What the next settlement of a payment does. */
export type SettleBehaviour =
  /** Settles: the nonce is spent and a transaction hash comes back. */
  | 'ok'
  /** The transaction reverted on chain: `success: false` with the hash. Nothing moved. */
  | 'fail'
  /** Broadcast, no receipt yet: `settlement_pending` with the hash. Money may still move. */
  | 'pending'
  /** The facilitator crashed: HTTP 500 and no JSON. */
  | 'error'
  /** No answer until `release()` (or the facilitator closes). */
  | 'hang'

export interface FacilitatorCall {
  path: '/verify' | '/settle'
  at: number
  body: unknown
  nonce?: string
  requirements?: PaymentRequirements
  response: unknown
  status: number
}

export interface Settlement {
  nonce: string
  from: string
  to: string
  value: bigint
  asset: string
  network: string
  transaction: Hex
}

export interface ReferenceFacilitatorOptions {
  /** Networks to advertise in /supported. Defaults to every network in the known asset table. */
  networks?: string[]
  /** Simulated token balance of a payer. Defaults to plenty for everyone. */
  balanceOf?: (asset: string, owner: string, network: string) => bigint
  port?: number
  host?: string
}

export interface ReferenceFacilitator {
  url: string
  /** Networks advertised in /supported. */
  networks: readonly string[]
  /** Every /verify and /settle call, oldest first. */
  readonly calls: readonly FacilitatorCall[]
  /** Payments that settled, i.e. where money would have moved. */
  readonly settlements: readonly Settlement[]
  /** Changes what settling the payment with this EIP-3009 nonce does. */
  planSettle(nonce: string, behaviour: SettleBehaviour): void
  /** Answers every hanging settle with a 500 and stops hanging new ones. */
  release(): void
  /** Forgets calls and settlements (nonce state is kept, like a chain). */
  reset(): void
  signer: Hex
  close(): Promise<void>
}

export type VerifyVerdict = { isValid: true; payer: string } | { isValid: false; invalidReason: string; invalidMessage?: string; payer?: string }

const MAX_BODY = 64 * 1024

/** Reads a body of at most MAX_BODY bytes; a larger one is drained and refused, not cut off. */
function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size <= MAX_BODY) chunks.push(chunk)
    })
    req.on('end', () => (size > MAX_BODY ? reject(new Error('body too large')) : resolve(Buffer.concat(chunks).toString('utf8'))))
    req.on('error', reject)
  })
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isUint = (v: unknown): v is string => typeof v === 'string' && /^\d{1,78}$/.test(v)
const isHex32 = (v: unknown): v is Hex => typeof v === 'string' && /^0x[0-9a-fA-F]{64}$/.test(v)

/**
 * The checks of scheme_exact_evm §1 Phase 2, in the order @x402/evm makes
 * them, against the simulated chain. Pure: does not spend the nonce.
 */
export async function verifyExactEvm(
  body: unknown,
  chain: { supported: Set<string>; used: Set<string>; balanceOf: NonNullable<ReferenceFacilitatorOptions['balanceOf']>; now?: number },
): Promise<VerifyVerdict & { authorization?: Authorization; requirements?: PaymentRequirements }> {
  if (!isRecord(body) || !isRecord(body['paymentPayload']) || !isRecord(body['paymentRequirements'])) {
    return { isValid: false, invalidReason: 'invalid_payload', invalidMessage: 'body needs paymentPayload and paymentRequirements' }
  }
  const payload = body['paymentPayload']
  const requirements = body['paymentRequirements'] as unknown as PaymentRequirements
  const inner = payload['payload']
  const authorization = isRecord(inner) && isRecord(inner['authorization']) ? (inner['authorization'] as unknown as Authorization) : undefined
  const payer = typeof authorization?.from === 'string' ? authorization.from : undefined
  const reject = (invalidReason: string, invalidMessage?: string): VerifyVerdict => ({
    isValid: false, invalidReason, ...(invalidMessage ? { invalidMessage } : {}), ...(payer ? { payer } : {}),
  })

  if (payload['x402Version'] !== 2 || (body['x402Version'] !== undefined && body['x402Version'] !== 2)) return reject('invalid_x402_version')
  const accepted = payload['accepted']
  if (!isRecord(accepted)) return reject('invalid_payload', 'paymentPayload.accepted is missing')
  if (requirements.scheme !== 'exact' || accepted['scheme'] !== 'exact') return reject('unsupported_scheme')
  if (!chain.supported.has(requirements.network)) return reject('invalid_network')
  if (accepted['network'] !== requirements.network) return reject('invalid_exact_evm_network_mismatch')
  const method = requirements.extra?.['assetTransferMethod']
  if (method !== undefined && method !== 'eip3009') return reject('unsupported_scheme', `assetTransferMethod ${String(method)} is not modelled`)
  const name = requirements.extra?.['name']
  const version = requirements.extra?.['version']
  if (typeof name !== 'string' || typeof version !== 'string') return reject('invalid_exact_evm_missing_eip712_domain')
  if (typeof requirements.asset !== 'string' || !isAddress(requirements.asset) || typeof requirements.payTo !== 'string' || !isAddress(requirements.payTo)) {
    return reject('invalid_payment_requirements')
  }
  if (!isUint(requirements.amount)) return reject('invalid_exact_evm_required_amount')
  // The contract rejects a signature over any other domain than its own.
  const token = knownAsset(requirements.network, requirements.asset)
  if (token && token.name !== name) return reject('invalid_exact_evm_token_name_mismatch', `${requirements.network} USDC is "${token.name}", not "${name}"`)
  if (token && token.version !== version) return reject('invalid_exact_evm_token_version_mismatch')

  const signature = isRecord(inner) ? inner['signature'] : undefined
  if (!authorization || typeof signature !== 'string' || !/^0x[0-9a-fA-F]+$/.test(signature)) return reject('invalid_payload', 'payload.signature and payload.authorization are required')
  const a = authorization
  if (!isAddress(a.from) || !isAddress(a.to) || !isUint(a.value) || !isUint(a.validAfter) || !isUint(a.validBefore) || !isHex32(a.nonce)) {
    return reject('invalid_payload', 'authorization fields are malformed')
  }
  let signed = false
  try {
    signed = await verifyTypedData({
      address: a.from,
      domain: { name, version, chainId: evmChainId(requirements.network)!, verifyingContract: getAddress(requirements.asset) },
      types: AUTHORIZATION_TYPES,
      primaryType: 'TransferWithAuthorization',
      message: { ...a, value: BigInt(a.value), validAfter: BigInt(a.validAfter), validBefore: BigInt(a.validBefore) },
      signature: signature as Hex,
    })
  } catch {
    signed = false
  }
  if (!signed) return reject('invalid_exact_evm_signature')
  if (getAddress(a.to) !== getAddress(requirements.payTo)) return reject('invalid_exact_evm_payload_recipient_mismatch')
  const now = chain.now ?? nowSeconds()
  // Six seconds of slack for the transaction to land, as @x402/evm allows.
  if (BigInt(a.validBefore) < BigInt(now + 6)) return reject('invalid_exact_evm_payload_authorization_valid_before')
  if (BigInt(a.validAfter) > BigInt(now)) return reject('invalid_exact_evm_payload_authorization_valid_after')
  if (BigInt(a.value) !== BigInt(requirements.amount)) return reject('invalid_exact_evm_payload_authorization_value_mismatch')
  if (chain.used.has(nonceKey(requirements, a))) return reject('invalid_exact_evm_nonce_already_used')
  if (chain.balanceOf(requirements.asset, a.from, requirements.network) < BigInt(a.value)) return reject('insufficient_funds')
  return { isValid: true, payer: a.from, authorization: a, requirements }
}

/** EIP-3009 nonces are per token contract and authorizer. */
const nonceKey = (requirements: PaymentRequirements, a: Authorization): string =>
  `${requirements.network}:${requirements.asset.toLowerCase()}:${a.from.toLowerCase()}:${a.nonce.toLowerCase()}`

const send = (res: ServerResponse, status: number, body: unknown): void => {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
}

export async function startReferenceFacilitator(options: ReferenceFacilitatorOptions = {}): Promise<ReferenceFacilitator> {
  const networks = options.networks ?? KNOWN_ASSETS.map((a) => a.network)
  const supported = new Set(networks)
  const balanceOf = options.balanceOf ?? (() => 10n ** 30n)
  const signer = privateKeyToAccount(generatePrivateKey()).address
  const used = new Set<string>()
  const calls: FacilitatorCall[] = []
  const settlements: Settlement[] = []
  const plans = new Map<string, SettleBehaviour>()
  const hanging = new Set<ServerResponse>()
  let released = false

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const path = new URL(req.url ?? '/', 'http://x').pathname.replace(/\/+$/, '')
    if (req.method === 'GET' && path === '/supported') {
      return send(res, 200, {
        kinds: networks.map((network) => ({ x402Version: 2, scheme: 'exact', network })),
        extensions: [],
        signers: { 'eip155:*': [signer] },
      })
    }
    if (req.method !== 'POST' || (path !== '/verify' && path !== '/settle')) return send(res, 404, { error: 'not found' })

    let body: unknown
    try {
      body = JSON.parse(await readBody(req))
    } catch {
      return send(res, 400, path === '/verify' ? { isValid: false, invalidReason: 'invalid_payload' } : { success: false, errorReason: 'invalid_payload', transaction: '', network: '' })
    }
    const verdict = await verifyExactEvm(body, { supported, used, balanceOf })
    const requirements = isRecord(body) && isRecord(body['paymentRequirements']) ? (body['paymentRequirements'] as unknown as PaymentRequirements) : undefined
    const auth = isRecord(body) && isRecord(body['paymentPayload']) && isRecord(body['paymentPayload']['payload'])
      ? (body['paymentPayload']['payload']['authorization'] as Authorization | undefined)
      : undefined
    const nonce = typeof auth?.nonce === 'string' ? auth.nonce.toLowerCase() : undefined
    const record = (status: number, response: unknown): void => {
      calls.push({ path, at: Date.now(), body, ...(nonce ? { nonce } : {}), ...(requirements ? { requirements } : {}), response, status })
    }
    const { authorization: _a, requirements: _r, ...publicVerdict } = verdict as VerifyVerdict & { authorization?: unknown; requirements?: unknown }

    if (path === '/verify') {
      record(200, publicVerdict)
      return send(res, 200, publicVerdict)
    }

    const network = requirements?.network ?? ''
    if (!verdict.isValid) {
      const response: SettleResponse = { success: false, errorReason: verdict.invalidReason, transaction: '', network, ...(verdict.payer ? { payer: verdict.payer } : {}) }
      record(200, response)
      return send(res, 200, response)
    }
    const { authorization: a, requirements: r } = verdict as { authorization: Authorization; requirements: PaymentRequirements }
    const behaviour = (nonce && plans.get(nonce)) ?? 'ok'
    const transaction = `0x${randomBytes(32).toString('hex')}` as Hex
    if (behaviour === 'hang' && !released) {
      record(0, 'hang')
      hanging.add(res)
      res.on('close', () => hanging.delete(res))
      return
    }
    if (behaviour === 'error') {
      record(500, 'internal error')
      res.writeHead(500, { 'Content-Type': 'text/plain' })
      res.end('internal error')
      return
    }
    if (behaviour === 'fail') {
      // Reverted: the nonce stays unused on chain, nothing moved.
      const response: SettleResponse = { success: false, errorReason: 'invalid_transaction_state', transaction, network, payer: a.from }
      record(200, response)
      return send(res, 200, response)
    }
    // From here the authorization is spent.
    used.add(nonceKey(r, a))
    if (behaviour === 'pending') {
      const response: SettleResponse = { success: false, errorReason: 'settlement_pending', transaction, network, payer: a.from }
      record(200, response)
      return send(res, 200, response)
    }
    settlements.push({ nonce: a.nonce.toLowerCase(), from: a.from, to: a.to, value: BigInt(a.value), asset: r.asset, network, transaction })
    const response: SettleResponse = { success: true, transaction, network, payer: a.from }
    record(200, response)
    return send(res, 200, response)
  }

  const server: Server = createServer((req, res) => {
    handle(req, res).catch((err: unknown) => {
      if (!res.headersSent) send(res, 500, { error: err instanceof Error ? err.message : String(err) })
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port ?? 0, options.host ?? '127.0.0.1', () => resolve())
  })
  const { port } = server.address() as AddressInfo
  const host = options.host ?? '127.0.0.1'

  const release = (): void => {
    released = true
    for (const res of hanging) {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain' })
        res.end('released after hanging')
      }
    }
    hanging.clear()
  }

  return {
    url: `http://${host}:${port}`,
    networks,
    calls,
    settlements,
    signer,
    planSettle(nonce, behaviour) {
      released = false
      plans.set(nonce.toLowerCase(), behaviour)
    },
    release,
    reset() {
      calls.length = 0
      settlements.length = 0
    },
    close: () => new Promise<void>((resolve) => {
      release()
      server.close(() => resolve())
      server.closeAllConnections()
    }),
  }
}
