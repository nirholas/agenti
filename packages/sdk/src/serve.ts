/**
 * serve.ts — 402-gate any Express / Hono / Next.js handler.
 *
 * Pattern:
 *   withPayment(handler, { amount, token, network, address })
 *
 * The wrapper:
 *   1. Checks for a payment header (PAYMENT-SIGNATURE; X-Payment is read too, but
 *      only x402 v2 payloads are accepted).
 *   2. If absent, returns a 402 with the payment requirements on the
 *      PAYMENT-REQUIRED header (and in the body) so the caller knows exactly
 *      what to pay and where.
 *   3. If present, requires `accepted` to repeat one offered option exactly and
 *      validBefore to be within maxTimeoutSeconds, claims the authorization so
 *      concurrent copies of it are refused, and verifies it with the
 *      facilitator (https://x402.org/facilitator by default, testnets only).
 *   4. Settles the payment through the same facilitator, and only then calls
 *      the wrapped handler. A handler never runs for a payment that did not
 *      settle, so non-reversible work is not delivered unpaid. This is the
 *      x402 `upfront` order: the buyer is charged even if the handler fails.
 *   5. Echoes the settle receipt on PAYMENT-RESPONSE (and X-PAYMENT-RESPONSE
 *      for v1 clients). A failed settlement is a 402 whose PAYMENT-RESPONSE
 *      says `success: false`.
 *
 * Verification alone is not payment: it proves a signature is good but moves no
 * funds and consumes no nonce. Set `mode: 'verify'` to opt an endpoint back into
 * that soft gate when the work it does is free to repeat.
 *
 * Supports Express (Request/Response/NextFunction), Hono (Context), and
 * Next.js App Router (NextRequest → NextResponse) handler signatures.
 */

import {
  MemoryReplayStore, NATIVE, NATIVE_SCHEME, assertPayee, findChain, findToken, getChainInfo,
  settleNativePayment, verifyNativePayment,
} from '@agenti/core'
import type { NativeProof, NativeVerifyOptions, ReplayStore, TokenInfo } from '@agenti/core'
import { gasSponsoringExtensions, transferMethodExtra } from './x402/transfer-method.js'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * How hard a 402 gate is: settle the payment on-chain before the handler runs,
 * or verify the signature only and leave settlement to the caller.
 */
export type PaymentGateMode = 'settle' | 'verify'

/** Configuration for a 402-gated endpoint. */
export interface PaymentConfig {
  /** Amount in the token's smallest unit (e.g. "1000000" = 1 USDC, or wei for 'native'). */
  amount: string
  /**
   * What to charge in: a symbol from the registry ('USDC', 'USDT'), a token
   * address, or 'native' for the chain's own coin (ETH, POL, SOL, ...).
   *
   * 'native' uses agenti's `native` scheme, which only agenti clients pay. It
   * is verified in this process against the chain unless `facilitatorUrl`
   * points at an agenti facilitator.
   *
   * Defaults to USDC on whichever chain `network` names: the Base contract on
   * EVM, the SPL mint on Solana.
   */
  token?: string
  /**
   * CAIP-2 network identifier, a legacy x402 v1 name, or a Solana cluster.
   *
   * EVM: "eip155:8453" (Base mainnet), or the v1 name "base-mainnet".
   * Solana: "solana" / "solana-mainnet" / the CAIP-2 genesis-hash form, and
   * "solana-devnet" for the test cluster.
   *
   * Defaults to "eip155:8453". Naming a Solana cluster switches the whole gate:
   * the 402 advertises an SPL transfer, `token` defaults to USDC on that
   * cluster, and `address` is a base58 account rather than a 0x address.
   */
  network?: string
  /** The address that will receive the payment. 0x on EVM, base58 on Solana. */
  address: string
  /**
   * Facilitator base URL for verify/settle calls.
   * Defaults to https://x402.org/facilitator
   */
  facilitatorUrl?: string
  /**
   * Maximum seconds the signed authorization is valid. A payment whose
   * `validBefore` lies further out than this (plus 30 s of clock slack) is
   * refused. Defaults to 60, the x402 reference value.
   */
  maxTimeoutSeconds?: number
  /** Human-readable description of what the user is paying for. */
  description?: string
  /**
   * How hard the gate is.
   *
   * - `'settle'` (default): verify, then settle before the handler runs. On EVM
   *   that broadcasts the authorization. On Solana the payer already broadcast
   *   the transfer, so settling consumes its signature, which is what stops one
   *   real payment buying every later request. Use this for anything that
   *   delivers real work.
   * - `'verify'`: verify only, then run the handler. No funds move and the
   *   authorization stays unspent on chain, so only choose this for a soft gate
   *   in front of work that is cheap and safe to repeat, and settle it yourself
   *   later. This process still accepts each authorization once.
   */
  mode?: PaymentGateMode
  /**
   * Other ways to pay for the same resource, e.g. USDT on Arbitrum or native
   * SOL. Each is offered in the 402 next to the main one.
   */
  alternatives?: Array<Pick<PaymentConfig, 'amount' | 'token' | 'network' | 'address'>>
  /**
   * Gas sponsoring extensions your facilitator supports, for tokens paid
   * through Permit2 (USDT on most chains). With them a first-time payer does not
   * need gas for the one-time Permit2 approval. Only list what the facilitator's
   * `/supported` endpoint reports.
   */
  gasSponsoring?: Array<'eip2612GasSponsoring' | 'erc20ApprovalGasSponsoring'>
  /** RPC URLs for checking native payments in this process, by chain key or CAIP-2 id. */
  rpcUrls?: Partial<Record<string, string>>
  /** Confirmations a native EVM payment needs. Default 1. */
  confirmations?: number
  /**
   * Where spent native payments are remembered. The default lives in this
   * process: if several processes share an address, pass a shared store, or one
   * payment could be presented to each of them.
   */
  replay?: ReplayStore
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

const DEFAULT_FACILITATOR = 'https://x402.org/facilitator'

/** Points to a locally-running agenti-facilitator instance (default port 3402). */
export const LOCAL_FACILITATOR = 'http://localhost:3402'

const DEFAULT_NETWORK = 'eip155:8453'
const DEFAULT_USDC_BASE = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
const defaultReplayStore = new MemoryReplayStore()
const DEFAULT_USDC_NAME = 'USD Coin'
const DEFAULT_USDC_VERSION = '2'
const DEFAULT_MAX_TIMEOUT_SECONDS = 60
/** Clock difference tolerated between buyer and seller when checking validBefore. */
const CLOCK_SLACK_SECONDS = 30

/**
 * Solana clusters this gate can price in.
 *
 * A CAIP-2 Solana id embeds a base58 genesis hash, which is case-sensitive, so
 * these are matched case-insensitively against the whole list rather than
 * looked up in a map keyed by a lowercased string.
 */
const SOLANA_NETWORKS: ReadonlyArray<{ caip2: string; usdc: string; aliases: string[] }> = [
  {
    caip2: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
    usdc: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    aliases: ['solana', 'solana-mainnet', 'mainnet-beta'],
  },
  {
    caip2: 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1',
    usdc: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU',
    aliases: ['solana-devnet', 'devnet'],
  },
]

/** The header the x402 v2 Solana flow reads its requirements from. */
const HEADER_PAYMENT_REQUIRED = 'PAYMENT-REQUIRED'
/** The header the settle receipt travels on in x402 v2. */
const HEADER_PAYMENT_RESPONSE = 'PAYMENT-RESPONSE'

function solanaNetwork(network: string): { caip2: string; usdc: string } | undefined {
  const wanted = network.toLowerCase()
  return SOLANA_NETWORKS.find(
    (n) => n.caip2.toLowerCase() === wanted || n.aliases.includes(wanted),
  )
}

/** The registry entry for what a gate charges in, when agenti knows it. */
function tokenFor(config: PaymentConfig): TokenInfo | undefined {
  const chain = findChain(config.network ?? DEFAULT_NETWORK)
  return chain && findToken(chain, config.token ?? 'USDC')
}

/** The asset a gate charges in, defaulting per chain rather than globally. */
function assetFor(config: PaymentConfig): string {
  const known = tokenFor(config)
  if (known) return known.address
  const isAddress = config.token !== undefined && /^(0x[0-9a-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})$/.test(config.token)
  if (isAddress) return config.token!
  const network = config.network ?? DEFAULT_NETWORK
  if (config.token) throw new Error(`${config.token} is not a known token on ${network}; pass its address`)
  if (findChain(network)) throw new Error(`There is no USDC on ${network}; set token`)
  return DEFAULT_USDC_BASE
}

/** The canonical network id to advertise, so an alias never reaches the wire. */
function networkFor(config: PaymentConfig): string {
  const network = config.network ?? DEFAULT_NETWORK
  return findChain(network)?.caip2 ?? network
}

/** Every way to pay for a resource, the main one first. */
function optionsFor(config: PaymentConfig): PaymentConfig[] {
  const { alternatives = [], ...main } = config
  return [main, ...alternatives.map((alternative) => ({ ...main, token: undefined, network: undefined, ...alternative } as PaymentConfig))]
}

/** Well-known token contract addresses across supported chains. */
export const TOKENS = {
  USDC_BASE: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
  USDC_ARB: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
  USDC_ETH: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
  USDC_POLYGON: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359',
  USDT_ETH: '0xdAC17F958D2ee523a2206206994597C13D831ec7',
  USDT_ARB: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9',
  USDT_POLYGON: '0xc2132D05D31c914a87C6611C10748AEb04B58e8F',
  USDT_BSC: '0x55d398326f99059fF775485246999027B3197955',
  BUSD_BSC: '0xe9e7CEA3DedcA5984780Bafc599bD69ADd087D56',
} as const

/**
 * Builds the JSON body for a 402 response.
 * Shape matches x402 v2 PaymentRequired so any x402-aware client can parse it.
 * The `x402Version: 1` field is also included for backwards-compatible clients.
 */
function buildPaymentRequired(url: string, config: PaymentConfig): Record<string, unknown> {
  const options = optionsFor(config)
  const extensions: Record<string, unknown> = {}
  for (const option of options) {
    const token = tokenFor(option)
    if (token && token.address !== NATIVE && !solanaNetwork(networkFor(option))) {
      Object.assign(extensions, gasSponsoringExtensions(token, config.gasSponsoring ?? []))
    }
  }
  return {
    // v2 shape
    x402Version: 2,
    resource: { url, description: config.description ?? 'Payment required' },
    accepts: options.map(buildRequirements),
    ...(Object.keys(extensions).length > 0 ? { extensions } : {}),
  }
}

/**
 * The base64 PAYMENT-REQUIRED header value for a 402.
 *
 * x402 v2 clients, and every Solana client, read the terms from this header
 * rather than the body. Sending both means one 402 serves a v1 client reading
 * JSON, a v2 client reading the header, and a Solana client, without the caller
 * choosing a protocol version up front.
 */
function paymentRequiredHeader(url: string, config: PaymentConfig): string {
  return encodeBase64Json(buildPaymentRequired(url, config))
}

/**
 * Decodes a base64-encoded payment header into the raw payment payload object.
 * Handles both standard base64 (x402 core) and the older Buffer.from approach.
 */
function decodePaymentHeader(header: string): Record<string, unknown> | null {
  try {
    let json: string
    if (
      typeof globalThis !== 'undefined' &&
      typeof (globalThis as typeof globalThis & { atob?: (s: string) => string }).atob === 'function'
    ) {
      const atob = (globalThis as typeof globalThis & { atob: (s: string) => string }).atob
      const binary = atob(header)
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
      json = new TextDecoder('utf-8').decode(bytes)
    } else {
      json = Buffer.from(header, 'base64').toString('utf-8')
    }
    return JSON.parse(json) as Record<string, unknown>
  } catch {
    return null
  }
}

/** Base64-encodes a JSON object for transport in a response header. */
function encodeBase64Json(value: unknown): string {
  const json = JSON.stringify(value)
  const btoaFn = (globalThis as typeof globalThis & { btoa?: (s: string) => string }).btoa
  if (typeof btoaFn === 'function') {
    const bytes = new TextEncoder().encode(json)
    let binary = ''
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i] as number)
    return btoaFn(binary)
  }
  return Buffer.from(json, 'utf-8').toString('base64')
}

/**
 * Builds the `paymentRequirements` object that /verify and /settle are given.
 * Must match one of the `accepts` entries handed to the client in the 402 body,
 * or the facilitator will reject the payload as mismatched.
 */
function buildRequirements(config: PaymentConfig): Record<string, unknown> {
  const { amount, address, maxTimeoutSeconds = DEFAULT_MAX_TIMEOUT_SECONDS } = config
  const network = networkFor(config)

  const asset = assetFor(config)

  const requirements: Record<string, unknown> = {
    scheme: asset === NATIVE ? NATIVE_SCHEME : 'exact',
    network,
    amount,
    payTo: address,
    maxTimeoutSeconds,
    asset,
  }

  // `extra` carries the EIP-712 domain the EVM verifier rebuilds. Solana signs
  // no typed data, so sending it there would be noise a verifier must ignore.
  // The domain differs per token and chain ("USD Coin", "USDC", "USD₮0"), so it
  // comes from the registry; a wrong one makes every signature invalid.
  if (!solanaNetwork(network) && asset !== NATIVE) {
    const token = tokenFor(config)
    requirements.extra = token
      ? transferMethodExtra(token)
      : { name: DEFAULT_USDC_NAME, version: DEFAULT_USDC_VERSION }
  }

  return requirements
}

/**
 * Calls the x402 facilitator /verify endpoint to validate a payment payload
 * against the payment requirements.
 *
 * Verification proves the signature is well-formed and the payer is good for the
 * amount. It does NOT move funds and does NOT consume the authorization nonce,
 * so a verified-but-unsettled payload can be replayed. Settlement is what makes
 * a payment final: see {@link settleWithFacilitator}.
 *
 * Returns { isValid: true } on success, { isValid: false, invalidReason } on
 * failure, and throws on network / facilitator errors.
 */
async function verifyWithFacilitator(
  paymentPayload: Record<string, unknown>,
  paymentRequirements: Record<string, unknown>,
  facilitatorUrl: string,
): Promise<{ isValid: boolean; invalidReason?: string; invalidMessage?: string }> {
  const response = await fetch(`${facilitatorUrl}/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      x402Version: paymentPayload.x402Version ?? 1,
      paymentPayload,
      paymentRequirements,
      // agenti-facilitator reads these shorter aliases; x402.org reads the pair above.
      payment: paymentPayload,
      requirements: paymentRequirements,
    }),
  })

  const body = (await response.json().catch(() => null)) as {
    isValid?: boolean
    valid?: boolean
    invalidReason?: string
    invalidMessage?: string
    error?: string
  } | null

  // A facilitator that could not be reached or did not answer JSON is an
  // outage, not a rejected payment, and has to surface as one.
  if (!body) {
    const text = response.statusText
    throw new Error(`Facilitator verify failed (${response.status}): ${text}`)
  }

  // The reference facilitator answers 200 { isValid }; the bundled
  // agenti-facilitator answers 400 { valid: false, error } for a bad payment.
  // Both are verdicts, so a 4xx carrying a body is a rejection, not an outage.
  if (response.status >= 500) {
    throw new Error(`Facilitator verify failed (${response.status})`)
  }

  const isValid = body.isValid ?? body.valid ?? false
  const result: { isValid: boolean; invalidReason?: string; invalidMessage?: string } = { isValid }
  if (!isValid) {
    const reason = body.invalidReason ?? body.error
    if (reason !== undefined) result.invalidReason = reason
    if (body.invalidMessage !== undefined) result.invalidMessage = body.invalidMessage
  }
  return result
}

/**
 * Calls the x402 facilitator /settle endpoint to broadcast the transfer on-chain
 * and consume the authorization nonce.
 *
 * This is the call that makes a payment final and non-replayable. Run it before
 * a handler does non-reversible work, not after.
 *
 * Returns the facilitator's settle response, and throws on network / facilitator
 * transport errors.
 */
async function settleWithFacilitator(
  paymentPayload: Record<string, unknown>,
  paymentRequirements: Record<string, unknown>,
  facilitatorUrl: string,
): Promise<{
  success: boolean
  transaction?: string
  network?: string
  payer?: string
  errorReason?: string
}> {
  const response = await fetch(`${facilitatorUrl}/settle`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      x402Version: paymentPayload.x402Version ?? 1,
      paymentPayload,
      paymentRequirements,
      // agenti-facilitator reads these shorter aliases; x402.org reads the pair above.
      payment: paymentPayload,
      requirements: paymentRequirements,
    }),
  })

  const body = (await response.json().catch(() => null)) as {
    success?: boolean
    settled?: boolean
    transaction?: string
    txHash?: string
    network?: string
    payer?: string
    errorReason?: string
    error?: string
  } | null

  if (!body) {
    throw new Error(`Facilitator settle failed (${response.status}): unreadable response`)
  }

  // The reference facilitator answers { success, transaction }; the bundled
  // agenti-facilitator answers { settled, txHash }. Normalize both.
  const success = body.success ?? body.settled ?? false
  const result: {
    success: boolean
    transaction?: string
    network?: string
    payer?: string
    errorReason?: string
  } = { success }

  const transaction = body.transaction ?? body.txHash
  if (transaction !== undefined) result.transaction = transaction
  if (body.network !== undefined) result.network = body.network
  if (body.payer !== undefined) result.payer = body.payer

  const errorReason = body.errorReason ?? body.error
  if (!success) result.errorReason = errorReason ?? `Settlement failed (${response.status})`

  return result
}

// ---------------------------------------------------------------------------
// Shared payment gate
// ---------------------------------------------------------------------------

/** A gate that let the request through, with the receipt to echo to the caller. */
interface GateAllowed {
  ok: true
  /** Base64 x402 settle receipt for the PAYMENT-RESPONSE header, when settled. */
  paymentResponse?: string
}

/** A gate that stopped the request, with the exact response to send. */
interface GateRejected {
  ok: false
  status: number
  body: Record<string, unknown>
  /** PAYMENT-REQUIRED, and PAYMENT-RESPONSE when a settlement failed (transports-v2/http.md). */
  headers: Record<string, string>
}

type GateResult = GateAllowed | GateRejected

/**
 * The full payment gate: decode, verify, and (unless the endpoint opted into
 * soft-gating) settle, before the caller is allowed to run the handler.
 *
 * Every rejection path returns the status and body to send, so the three
 * framework adapters below stay thin and cannot drift apart.
 */
/**
 * Puts a decoded payment header into the one shape the facilitator reads.
 *
 * The EVM flow sends { x402Version, scheme, network, payload }. The Solana flow
 * sends { x402Version, resource, accepted, payload }, with the scheme and
 * network nested inside `accepted`. Both are valid x402; normalizing here keeps
 * that difference out of every caller and out of the facilitator.
 */
function normalizePaymentPayload(payload: Record<string, unknown>): Record<string, unknown> {
  if (payload.scheme !== undefined && payload.network !== undefined) return payload

  const accepted = payload.accepted as { scheme?: unknown; network?: unknown } | undefined
  if (!accepted) return payload

  return {
    ...payload,
    scheme: accepted.scheme,
    network: accepted.network,
  }
}

/**
 * Which of the advertised options a payment claims to satisfy. The payment is
 * always checked against our own copy of that option, never against the terms
 * it carries.
 */
function chooseOption(payload: Record<string, unknown>, config: PaymentConfig): PaymentConfig {
  const options = optionsFor(config)
  if (options.length === 1) return options[0]!
  const accepted = payload.accepted as { asset?: unknown; amount?: unknown } | undefined
  const chain = typeof payload.network === 'string' ? findChain(payload.network)?.caip2 ?? payload.network : undefined
  const matches = options.filter((option) => {
    const terms = buildRequirements(option)
    return terms.network === chain && terms.scheme === payload.scheme
  })
  return (
    matches.find((option) => {
      const terms = buildRequirements(option)
      return String(accepted?.asset).toLowerCase() === String(terms.asset).toLowerCase() && accepted?.amount === terms.amount
    }) ?? matches[0] ?? options[0]!
  )
}

/**
 * Fails closed at wrap time on a missing, malformed or blocked payee, for the
 * main option and every alternative. There is no default payee.
 */
function checkPayees(config: PaymentConfig): void {
  assertPayee(config.address, 'address')
  for (const alternative of config.alternatives ?? []) assertPayee(alternative.address ?? config.address, 'alternatives[].address')
}

/** One in-flight or spent EVM authorization: `${from}:${nonce}`, until it expires. */
const claimedAuthorizations = new Map<string, number>()
const MAX_CLAIMS = 100_000

/**
 * Claims an EIP-3009 authorization for this request. Returns false when another
 * request is already using it or it already bought a response, so one payment
 * buys one response even when it arrives several times at once (the facilitator
 * and the chain would refuse the second settlement, but not before both
 * requests had been verified). Expired claims are dropped as new ones arrive.
 */
function claimAuthorization(key: string, expiresAt: number): boolean {
  const now = Date.now() / 1000
  const held = claimedAuthorizations.get(key)
  if (held !== undefined && held > now) return false
  if (claimedAuthorizations.size >= MAX_CLAIMS) {
    for (const [k, until] of claimedAuthorizations) if (until <= now) claimedAuthorizations.delete(k)
  }
  claimedAuthorizations.set(key, expiresAt)
  return true
}

/** The EIP-3009 authorization in an EVM `exact` payload, when there is one. */
function authorizationOf(payload: Record<string, unknown>): { from: string; nonce: string; validBefore: string } | undefined {
  const inner = payload.payload as { authorization?: { from?: unknown; nonce?: unknown; validBefore?: unknown } } | undefined
  const a = inner?.authorization
  if (!a || typeof a.from !== 'string' || typeof a.nonce !== 'string' || typeof a.validBefore !== 'string') return undefined
  return { from: a.from, nonce: a.nonce, validBefore: a.validBefore }
}

const sameText = (a: unknown, b: unknown, caseInsensitive: boolean): boolean =>
  typeof a === 'string' && typeof b === 'string' && (caseInsensitive ? a.toLowerCase() === b.toLowerCase() : a === b)

/**
 * Does the client's `accepted` echo exactly these terms? The client picks which
 * offer it pays, never what the offer says (x402 v2 §5.2): a payment made out
 * for a lower amount, another payee, asset or network is not a payment for this
 * resource, whatever the facilitator later makes of it.
 */
function acceptedMatches(accepted: unknown, requirements: Record<string, unknown>): boolean {
  if (typeof accepted !== 'object' || accepted === null) return false
  const a = accepted as Record<string, unknown>
  const network = typeof a.network === 'string' ? findChain(a.network)?.caip2 ?? solanaNetwork(a.network)?.caip2 ?? a.network : undefined
  const evm = typeof requirements.network === 'string' && requirements.network.startsWith('eip155:')
  return a.scheme === requirements.scheme
    && network === requirements.network
    && a.amount === requirements.amount
    && sameText(a.asset, requirements.asset, evm)
    && sameText(a.payTo, requirements.payTo, evm)
}

/** Checks, and unless soft-gated spends, a native coin payment against the chain. */
async function runNativeGate(payload: Record<string, unknown>, config: PaymentConfig, reject: Reject): Promise<GateResult> {
  const terms = { network: networkFor(config), payTo: config.address, amount: config.amount }
  const proof = payload.payload as NativeProof
  const options: NativeVerifyOptions & { replay: ReplayStore } = {
    replay: config.replay ?? defaultReplayStore,
    ...(config.rpcUrls ? { rpcUrls: config.rpcUrls } : {}),
    ...(config.confirmations === undefined ? {} : { confirmations: config.confirmations }),
  }
  let verdict
  try {
    verdict = config.mode === 'verify' ? await verifyNativePayment(proof, terms, options) : await settleNativePayment(proof, terms, options)
  } catch (err) {
    return reject(502, { error: 'Chain error', message: err instanceof Error ? err.message : String(err) })
  }
  if (!verdict.valid) return reject(402, { error: verdict.error })
  if (config.mode === 'verify') return { ok: true }
  return {
    ok: true,
    paymentResponse: encodeBase64Json({ success: true, transaction: verdict.transaction, network: getChainInfo(terms.network).caip2, payer: verdict.payer }),
  }
}

type Reject = (status: number, body: Record<string, unknown>, settlement?: Record<string, unknown>) => GateRejected

async function runPaymentGate(
  rawHeader: string,
  gateConfig: PaymentConfig,
  facilitatorUrl: string,
  url: string,
): Promise<GateResult> {
  // Every refusal carries the terms again, so the client can pay without
  // another round trip, and a failed settlement says so in PAYMENT-RESPONSE.
  const reject: Reject = (status, body, settlement) => {
    const headers: Record<string, string> = {
      [HEADER_PAYMENT_REQUIRED]: encodeBase64Json({ ...buildPaymentRequired(url, gateConfig), ...(typeof body.error === 'string' ? { error: body.error } : {}) }),
    }
    if (settlement) headers[HEADER_PAYMENT_RESPONSE] = encodeBase64Json(settlement)
    return { ok: false, status, body, headers }
  }

  const decoded = decodePaymentHeader(rawHeader)
  if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) {
    return reject(400, { error: 'invalid_payload', message: 'The payment header is not base64-encoded JSON' })
  }
  // This gate speaks x402 v2 only and advertises nothing else.
  if (decoded.x402Version !== 2) {
    return reject(402, { error: 'invalid_x402_version', message: `x402Version ${JSON.stringify(decoded.x402Version)} is not supported; send a v2 PAYMENT-SIGNATURE` })
  }

  const payload = normalizePaymentPayload(decoded)
  const config = chooseOption(payload, gateConfig)
  const requirements = buildRequirements(config)
  if (!acceptedMatches(decoded.accepted, requirements)) {
    return reject(402, { error: 'No matching payment requirements', message: 'accepted must repeat one of the offered payment options exactly' })
  }

  if (requirements.scheme === NATIVE_SCHEME && !config.facilitatorUrl) return runNativeGate(payload, config, reject)

  const authorization = authorizationOf(payload)
  let claim: string | undefined
  if (authorization) {
    const maxTimeout = Number(requirements.maxTimeoutSeconds)
    const validBefore = Number(authorization.validBefore)
    if (!Number.isFinite(validBefore) || validBefore > Date.now() / 1000 + maxTimeout + CLOCK_SLACK_SECONDS) {
      return reject(402, { error: 'invalid_exact_evm_payload_authorization_valid_before', message: `validBefore may be at most ${maxTimeout} s away` })
    }
    claim = `${String(requirements.network)}:${authorization.from.toLowerCase()}:${authorization.nonce.toLowerCase()}`
    if (!claimAuthorization(claim, validBefore + CLOCK_SLACK_SECONDS)) {
      return reject(402, { error: 'invalid_exact_evm_nonce_already_used', message: 'This payment is already being used or has already bought a response' })
    }
  }
  /** Gives the authorization back when nothing was spent, so the buyer can retry it. */
  const release = (): void => {
    if (claim) claimedAuthorizations.delete(claim)
  }

  let verified: { isValid: boolean; invalidReason?: string; invalidMessage?: string }
  try {
    verified = await verifyWithFacilitator(payload, requirements, facilitatorUrl)
  } catch (err) {
    release()
    return reject(502, { error: 'Facilitator error', message: err instanceof Error ? err.message : String(err) })
  }

  if (!verified.isValid) {
    release()
    const body: Record<string, unknown> = { error: verified.invalidReason ?? 'Payment invalid' }
    if (verified.invalidMessage !== undefined) body.message = verified.invalidMessage
    return reject(402, body)
  }

  // Soft gate: the endpoint explicitly accepted unsettled payments. The claim
  // stays, so the same authorization still buys only one response here.
  if (config.mode === 'verify') return { ok: true }

  let settled: Awaited<ReturnType<typeof settleWithFacilitator>>
  try {
    settled = await settleWithFacilitator(payload, requirements, facilitatorUrl)
  } catch (err) {
    // The facilitator may have broadcast before failing to answer: keep the
    // claim so this authorization cannot be settled twice from here.
    return reject(502, { error: 'Facilitator error', message: err instanceof Error ? err.message : String(err) })
  }

  if (!settled.success) {
    const pending = settled.errorReason === 'settlement_pending'
    // A pending settlement may still land: hold the claim. Anything else moved nothing.
    if (!pending) release()
    return reject(402, {
      error: pending ? 'settlement_pending' : 'Payment settlement failed',
      message: settled.errorReason ?? 'The facilitator could not settle this payment',
      ...(pending && settled.transaction ? { transaction: settled.transaction } : {}),
    }, {
      success: false,
      errorReason: settled.errorReason ?? 'unexpected_settle_error',
      transaction: settled.transaction ?? '',
      network: settled.network ?? requirements.network,
      ...(settled.payer ? { payer: settled.payer } : {}),
    })
  }

  return {
    ok: true,
    paymentResponse: encodeBase64Json({
      success: true,
      transaction: settled.transaction ?? null,
      network: settled.network ?? requirements.network,
      payer: settled.payer ?? null,
    }),
  }
}

/** The settle receipt goes out under its v2 name and, for older clients, the v1 one. */
function receiptHeaders(paymentResponse: string | undefined): Record<string, string> {
  return paymentResponse ? { [HEADER_PAYMENT_RESPONSE]: paymentResponse, 'X-PAYMENT-RESPONSE': paymentResponse } : {}
}

// ---------------------------------------------------------------------------
// Express adapter
// ---------------------------------------------------------------------------

// Minimal Express-compatible type surface so the library has no hard dep on
// the express package while still working with real Express instances.
interface ExpressRequest {
  url: string
  method: string
  headers: Record<string, string | string[] | undefined>
  path?: string
}
interface ExpressResponse {
  status(code: number): ExpressResponse
  json(body: unknown): void
  setHeader(name: string, value: string): void
}
type ExpressNext = (err?: unknown) => void
type ExpressHandler = (
  req: ExpressRequest,
  res: ExpressResponse,
  next: ExpressNext,
) => Promise<void> | void

/**
 * Wraps an Express route handler with x402 payment enforcement.
 *
 * The payment is settled on-chain before your handler runs, so a handler that
 * ships non-reversible work never runs for an unpaid request.
 *
 * @example
 * ```typescript
 * import express from 'express'
 * import { withPaymentExpress } from '@agenti/sdk/serve'
 *
 * const app = express()
 *
 * app.get(
 *   '/api/secret',
 *   withPaymentExpress(
 *     async (req, res) => { res.json({ secret: 42 }) },
 *     { amount: '100000', address: '0xYourAddress' }
 *   )
 * )
 * ```
 */
export function withPaymentExpress(
  handler: ExpressHandler,
  config: PaymentConfig,
): ExpressHandler {
  checkPayees(config)
  const facilitatorUrl = config.facilitatorUrl ?? DEFAULT_FACILITATOR

  return async (req: ExpressRequest, res: ExpressResponse, next: ExpressNext) => {
    // Check for payment header (support both v1 and v2 header names)
    const rawHeader =
      (req.headers['payment-signature'] as string | undefined) ||
      (req.headers['x-payment'] as string | undefined)

    if (!rawHeader) {
      // Return 402 with payment requirements, in the body for v1 clients and on
      // the header every v2 and Solana client reads.
      res.setHeader(HEADER_PAYMENT_REQUIRED, paymentRequiredHeader(req.url, config))
      res.status(402).json(buildPaymentRequired(req.url, config))
      return
    }

    const gate = await runPaymentGate(rawHeader, config, facilitatorUrl, req.url)
    if (!gate.ok) {
      for (const [name, value] of Object.entries(gate.headers)) res.setHeader(name, value)
      res.status(gate.status).json(gate.body)
      return
    }

    for (const [name, value] of Object.entries(receiptHeaders(gate.paymentResponse))) res.setHeader(name, value)

    return handler(req, res, next)
  }
}

// ---------------------------------------------------------------------------
// Hono adapter
// ---------------------------------------------------------------------------

// Minimal Hono Context surface.
// Structural subset of Hono's Context. It must stay assignable FROM the real
// Context, so every member here has to match Hono's own shape: `status` is a
// method there, and declaring it as a number made withPaymentHono reject every
// real Hono handler at the type level.
interface HonoContext {
  req: {
    url: string
    method: string
    path: string
    header(name: string): string | undefined
  }
  json(body: unknown, status?: number): Response
  header?(name: string, value: string): void
}
type HonoNext = () => Promise<void>
type HonoHandler = (c: HonoContext, next: HonoNext) => Promise<Response | void>

/**
 * Wraps a Hono route handler with x402 payment enforcement.
 *
 * The payment is settled on-chain before your handler runs, so a handler that
 * ships non-reversible work never runs for an unpaid request.
 *
 * @example
 * ```typescript
 * import { Hono } from 'hono'
 * import { withPaymentHono } from '@agenti/sdk/serve'
 *
 * const app = new Hono()
 *
 * app.get(
 *   '/api/secret',
 *   withPaymentHono(
 *     async (c) => c.json({ secret: 42 }),
 *     { amount: '100000', address: '0xYourAddress' }
 *   )
 * )
 * ```
 */
export function withPaymentHono(handler: HonoHandler, config: PaymentConfig): HonoHandler {
  checkPayees(config)
  const facilitatorUrl = config.facilitatorUrl ?? DEFAULT_FACILITATOR

  return async (c: HonoContext, next: HonoNext) => {
    const rawHeader =
      c.req.header('payment-signature') || c.req.header('x-payment')

    if (!rawHeader) {
      if (typeof c.header === 'function') {
        c.header(HEADER_PAYMENT_REQUIRED, paymentRequiredHeader(c.req.url, config))
      }
      return c.json(buildPaymentRequired(c.req.url, config), 402)
    }

    const gate = await runPaymentGate(rawHeader, config, facilitatorUrl, c.req.url)
    if (!gate.ok) {
      if (typeof c.header === 'function') for (const [name, value] of Object.entries(gate.headers)) c.header(name, value)
      return c.json(gate.body, gate.status)
    }

    if (typeof c.header === 'function') {
      for (const [name, value] of Object.entries(receiptHeaders(gate.paymentResponse))) c.header(name, value)
    }

    return handler(c, next)
  }
}

// ---------------------------------------------------------------------------
// Next.js App Router adapter
// ---------------------------------------------------------------------------

// We keep Next.js types loose here to avoid a hard dependency on next.
interface NextReqLike {
  url: string
  method: string
  headers: { get(name: string): string | null }
}
interface NextResLike {
  status: number
  headers: Headers
}

type NextHandler<T extends NextResLike = NextResLike> = (
  req: NextReqLike,
) => Promise<T>

/**
 * Wraps a Next.js App Router API route handler with x402 payment enforcement.
 *
 * The payment is settled on-chain before your handler runs, so a handler that
 * ships non-reversible work never runs for an unpaid request.
 *
 * @example
 * ```typescript
 * // app/api/secret/route.ts
 * import { NextRequest, NextResponse } from 'next/server'
 * import { withPayment } from '@agenti/sdk/serve'
 *
 * const handler = async (req: NextRequest) =>
 *   NextResponse.json({ secret: 42 })
 *
 * export const GET = withPayment(handler, {
 *   amount: '100000',
 *   address: '0xYourAddress',
 * })
 * ```
 */
export function withPayment<T extends NextResLike = NextResLike>(
  handler: NextHandler<T>,
  config: PaymentConfig,
): NextHandler<T> {
  checkPayees(config)
  const facilitatorUrl = config.facilitatorUrl ?? DEFAULT_FACILITATOR

  return async (req: NextReqLike): Promise<T> => {
    const rawHeader =
      req.headers.get('payment-signature') || req.headers.get('x-payment')

    if (!rawHeader) {
      return new Response(JSON.stringify(buildPaymentRequired(req.url, config)), {
        status: 402,
        headers: {
          'Content-Type': 'application/json',
          [HEADER_PAYMENT_REQUIRED]: paymentRequiredHeader(req.url, config),
        },
      }) as unknown as T
    }

    const gate = await runPaymentGate(rawHeader, config, facilitatorUrl, req.url)
    if (!gate.ok) {
      return new Response(JSON.stringify(gate.body), {
        status: gate.status,
        headers: { 'Content-Type': 'application/json', ...gate.headers },
      }) as unknown as T
    }

    const response = await handler(req)
    if (response?.headers?.set) {
      for (const [name, value] of Object.entries(receiptHeaders(gate.paymentResponse))) response.headers.set(name, value)
    }
    return response
  }
}
