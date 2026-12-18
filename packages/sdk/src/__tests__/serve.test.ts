import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { withPaymentExpress, withPaymentHono, withPayment } from '../serve.js'

const CONFIG = {
  amount: '100000',
  address: '0x1111111111111111111111111111111111111111',
  facilitatorUrl: 'https://facilitator.test',
}

/** The one offer CONFIG makes: USDC on Base. */
const ACCEPTED = {
  scheme: 'exact',
  network: 'eip155:8453',
  amount: '100000',
  payTo: CONFIG.address,
  maxTimeoutSeconds: 60,
  asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
  extra: { name: 'USD Coin', version: '2' },
}
const PAYLOAD = { x402Version: 2, accepted: ACCEPTED, payload: { signature: '0xdeadbeef' } }
const encode = (value: unknown): string => Buffer.from(JSON.stringify(value), 'utf-8').toString('base64')
const HEADER = encode(PAYLOAD)
const decode = (value: string | undefined): Record<string, unknown> => JSON.parse(Buffer.from(String(value), 'base64').toString('utf-8'))

let nonce = 0
/** A v2 EVM payment with its own EIP-3009 authorization (the facilitator is mocked, so the signature is not checked here). */
function evmPayment(over: { accepted?: Record<string, unknown>; validBefore?: number } = {}) {
  nonce += 1
  return encode({
    x402Version: 2,
    accepted: { ...ACCEPTED, ...over.accepted },
    payload: {
      signature: `0x${'11'.repeat(65)}`,
      authorization: {
        from: '0x2222222222222222222222222222222222222222', to: CONFIG.address, value: '100000', validAfter: '0',
        validBefore: String(over.validBefore ?? Math.floor(Date.now() / 1000) + 60),
        nonce: `0x${nonce.toString(16).padStart(64, '0')}`,
      },
    },
  })
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

/**
 * Routes /verify and /settle to canned replies and records which endpoints the
 * gate actually called, in order.
 */
function mockFacilitator(replies: {
  verify?: unknown
  verifyStatus?: number
  settle?: unknown
  settleStatus?: number
}) {
  const calls: string[] = []
  const fetchMock = vi.fn(async (url: string | URL | Request) => {
    const href = String(url)
    if (href.endsWith('/verify')) {
      calls.push('verify')
      return jsonResponse(replies.verify ?? { isValid: true }, replies.verifyStatus ?? 200)
    }
    if (href.endsWith('/settle')) {
      calls.push('settle')
      return jsonResponse(replies.settle ?? { success: true, transaction: '0xabc' }, replies.settleStatus ?? 200)
    }
    throw new Error(`unexpected fetch: ${href}`)
  })
  vi.stubGlobal('fetch', fetchMock)
  return calls
}

function expressRes() {
  const res = {
    statusCode: 0,
    body: undefined as unknown,
    headers: {} as Record<string, string>,
    status(code: number) {
      res.statusCode = code
      return res
    },
    json(body: unknown) {
      res.body = body
    },
    setHeader(name: string, value: string) {
      res.headers[name] = value
    },
  }
  return res
}

describe('withPaymentExpress', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('returns 402 with payment requirements when no payment header is present', async () => {
    const handler = vi.fn()
    const gated = withPaymentExpress(handler, CONFIG)
    const res = expressRes()

    await gated({ url: '/api/secret', method: 'GET', headers: {} }, res, () => {})

    expect(res.statusCode).toBe(402)
    expect(handler).not.toHaveBeenCalled()
    expect((res.body as { accepts: unknown[] }).accepts).toHaveLength(1)
  })

  it('settles the payment before running the handler', async () => {
    const calls = mockFacilitator({})
    const handler = vi.fn()
    const gated = withPaymentExpress(handler, CONFIG)
    const res = expressRes()

    await gated(
      { url: '/api/secret', method: 'GET', headers: { 'payment-signature': HEADER } },
      res,
      () => {},
    )

    expect(calls).toEqual(['verify', 'settle'])
    expect(handler).toHaveBeenCalledOnce()
  })

  it('echoes the settle receipt on X-PAYMENT-RESPONSE', async () => {
    mockFacilitator({ settle: { success: true, transaction: '0xfeed', network: 'eip155:8453' } })
    const gated = withPaymentExpress(vi.fn(), CONFIG)
    const res = expressRes()

    await gated(
      { url: '/api/secret', method: 'GET', headers: { 'payment-signature': HEADER } },
      res,
      () => {},
    )

    // x402 v2 clients read PAYMENT-RESPONSE; X-PAYMENT-RESPONSE stays for v1 ones.
    expect(decode(res.headers['PAYMENT-RESPONSE'])).toMatchObject({ success: true, transaction: '0xfeed' })
    expect(res.headers['X-PAYMENT-RESPONSE']).toBe(res.headers['PAYMENT-RESPONSE'])
  })

  it('does NOT run the handler when settlement fails after a valid verify', async () => {
    const calls = mockFacilitator({
      verify: { isValid: true },
      settle: { success: false, errorReason: 'insufficient_funds' },
      settleStatus: 400,
    })
    const handler = vi.fn()
    const gated = withPaymentExpress(handler, CONFIG)
    const res = expressRes()

    await gated(
      { url: '/api/secret', method: 'GET', headers: { 'payment-signature': HEADER } },
      res,
      () => {},
    )

    expect(calls).toEqual(['verify', 'settle'])
    expect(handler).not.toHaveBeenCalled()
    expect(res.statusCode).toBe(402)
    expect(res.body).toMatchObject({ error: 'Payment settlement failed' })
    // transports-v2/http.md: the failure is reported on PAYMENT-RESPONSE, and the terms come again.
    expect(decode(res.headers['PAYMENT-RESPONSE'])).toMatchObject({ success: false, errorReason: 'insufficient_funds', transaction: '' })
    expect(decode(res.headers['PAYMENT-REQUIRED'])).toMatchObject({ x402Version: 2, accepts: [ACCEPTED] })
  })

  it('refuses a payment whose accepted terms differ from the offer, without asking the facilitator', async () => {
    const calls = mockFacilitator({})
    const handler = vi.fn()
    const gated = withPaymentExpress(handler, CONFIG)
    for (const accepted of [
      { amount: '99999' },
      { payTo: '0x3333333333333333333333333333333333333333' },
      { asset: '0x4444444444444444444444444444444444444444' },
      { network: 'eip155:84532' },
      { scheme: 'upto' },
    ]) {
      const res = expressRes()
      await gated({ url: '/api/secret', method: 'GET', headers: { 'payment-signature': evmPayment({ accepted }) } }, res, () => {})
      expect(res.statusCode, JSON.stringify(accepted)).toBe(402)
      expect(res.body).toMatchObject({ error: 'No matching payment requirements' })
    }
    expect(calls).toEqual([])
    expect(handler).not.toHaveBeenCalled()
  })

  it('refuses x402 version 1 and malformed headers', async () => {
    const calls = mockFacilitator({})
    const gated = withPaymentExpress(vi.fn(), CONFIG)
    const v1 = expressRes()
    await gated({ url: '/api/secret', method: 'GET', headers: { 'x-payment': encode({ x402Version: 1, scheme: 'exact', network: 'base', payload: {} }) } }, v1, () => {})
    expect([v1.statusCode, (v1.body as { error: string }).error]).toEqual([402, 'invalid_x402_version'])
    for (const header of ['%%%', encode('a string'), encode([])]) {
      const res = expressRes()
      await gated({ url: '/api/secret', method: 'GET', headers: { 'payment-signature': header } }, res, () => {})
      expect(res.statusCode).toBe(400)
    }
    expect(calls).toEqual([])
  })

  it('refuses an authorization valid for longer than maxTimeoutSeconds', async () => {
    const calls = mockFacilitator({})
    const res = expressRes()
    await withPaymentExpress(vi.fn(), CONFIG)({ url: '/api/secret', method: 'GET', headers: { 'payment-signature': evmPayment({ validBefore: Math.floor(Date.now() / 1000) + 7 * 86_400 }) } }, res, () => {})
    expect(res.statusCode).toBe(402)
    expect(calls).toEqual([])
  })

  it('lets one payment buy one response when it arrives several times at once', async () => {
    const calls = mockFacilitator({})
    const handler = vi.fn()
    const gated = withPaymentExpress(handler, CONFIG)
    const header = evmPayment()
    const responses = await Promise.all([1, 2, 3, 4].map(async () => {
      const res = expressRes()
      await gated({ url: '/api/secret', method: 'GET', headers: { 'payment-signature': header } }, res, () => {})
      return res
    }))
    expect(handler).toHaveBeenCalledOnce()
    expect(responses.filter((r) => r.statusCode === 402)).toHaveLength(3)
    expect(calls).toEqual(['verify', 'settle'])
    // And again after it succeeded.
    const replay = expressRes()
    await gated({ url: '/api/secret', method: 'GET', headers: { 'payment-signature': header } }, replay, () => {})
    expect(replay.statusCode).toBe(402)
  })

  it('lets a buyer retry a payment that moved nothing, but not one still pending', async () => {
    const header = evmPayment()
    const gated = withPaymentExpress(vi.fn(), CONFIG)
    mockFacilitator({ verify: { isValid: false, invalidReason: 'insufficient_funds' } })
    const refused = expressRes()
    await gated({ url: '/api/secret', method: 'GET', headers: { 'payment-signature': header } }, refused, () => {})
    expect(refused.statusCode).toBe(402)
    mockFacilitator({ settle: { success: false, errorReason: 'settlement_pending', transaction: '0xpending', network: 'eip155:8453' } })
    const pending = expressRes()
    await gated({ url: '/api/secret', method: 'GET', headers: { 'payment-signature': header } }, pending, () => {})
    expect(pending.statusCode).toBe(402)
    expect(pending.body).toMatchObject({ error: 'settlement_pending', transaction: '0xpending' })
    const calls = mockFacilitator({})
    const again = expressRes()
    await gated({ url: '/api/secret', method: 'GET', headers: { 'payment-signature': header } }, again, () => {})
    expect(again.statusCode).toBe(402)
    expect(calls).toEqual([])
  })

  it('normalizes the bundled facilitator { settled, txHash } shape', async () => {
    mockFacilitator({ settle: { settled: true, txHash: '0xbeef' } })
    const handler = vi.fn()
    const gated = withPaymentExpress(handler, CONFIG)
    const res = expressRes()

    await gated(
      { url: '/api/secret', method: 'GET', headers: { 'payment-signature': HEADER } },
      res,
      () => {},
    )

    expect(handler).toHaveBeenCalledOnce()
    expect(decode(res.headers['PAYMENT-RESPONSE']).transaction).toBe('0xbeef')
  })

  it('does not run the handler when verification fails', async () => {
    const calls = mockFacilitator({ verify: { isValid: false, invalidReason: 'bad_signature' } })
    const handler = vi.fn()
    const gated = withPaymentExpress(handler, CONFIG)
    const res = expressRes()

    await gated(
      { url: '/api/secret', method: 'GET', headers: { 'payment-signature': HEADER } },
      res,
      () => {},
    )

    expect(calls).toEqual(['verify'])
    expect(handler).not.toHaveBeenCalled()
    expect(res.statusCode).toBe(402)
  })

  it('skips settlement only when the endpoint opts into mode: verify', async () => {
    const calls = mockFacilitator({})
    const handler = vi.fn()
    const gated = withPaymentExpress(handler, { ...CONFIG, mode: 'verify' })
    const res = expressRes()

    await gated(
      { url: '/api/secret', method: 'GET', headers: { 'payment-signature': HEADER } },
      res,
      () => {},
    )

    expect(calls).toEqual(['verify'])
    expect(handler).toHaveBeenCalledOnce()
    expect(res.headers['PAYMENT-RESPONSE']).toBeUndefined()
  })

  it('answers 502 without running the handler when the facilitator is unreachable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('ECONNREFUSED')
      }),
    )
    const handler = vi.fn()
    const gated = withPaymentExpress(handler, CONFIG)
    const res = expressRes()

    await gated(
      { url: '/api/secret', method: 'GET', headers: { 'payment-signature': HEADER } },
      res,
      () => {},
    )

    expect(handler).not.toHaveBeenCalled()
    expect(res.statusCode).toBe(502)
  })
})

describe('withPaymentHono', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function honoContext(header?: string) {
    const headers: Record<string, string> = {}
    return {
      headers,
      req: {
        url: 'https://example.test/api/secret',
        method: 'GET',
        path: '/api/secret',
        header: (name: string) => (name === 'payment-signature' ? header : undefined),
      },
      json: (body: unknown, status = 200) => jsonResponse(body, status),
      header: (name: string, value: string) => {
        headers[name] = value
      },
    }
  }

  it('does not run the handler when settlement fails', async () => {
    mockFacilitator({ settle: { success: false, errorReason: 'nonce_used' }, settleStatus: 400 })
    const handler = vi.fn(async () => jsonResponse({ secret: 42 }))
    const gated = withPaymentHono(handler, CONFIG)

    const response = (await gated(honoContext(HEADER), async () => {})) as Response

    expect(handler).not.toHaveBeenCalled()
    expect(response.status).toBe(402)
  })

  it('settles, sets the receipt header, then runs the handler', async () => {
    const calls = mockFacilitator({})
    const handler = vi.fn(async () => jsonResponse({ secret: 42 }))
    const gated = withPaymentHono(handler, CONFIG)
    const c = honoContext(HEADER)

    await gated(c, async () => {})

    expect(calls).toEqual(['verify', 'settle'])
    expect(handler).toHaveBeenCalledOnce()
    expect(c.headers['PAYMENT-RESPONSE']).toBeTruthy()
  })
})

describe('withPayment (Next.js App Router)', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function nextReq(header?: string) {
    return {
      url: 'https://example.test/api/secret',
      method: 'GET',
      headers: { get: (name: string) => (name === 'payment-signature' ? (header ?? null) : null) },
    }
  }

  it('does not run the handler when settlement fails', async () => {
    mockFacilitator({ settle: { success: false, errorReason: 'nonce_used' }, settleStatus: 400 })
    const handler = vi.fn(async () => jsonResponse({ secret: 42 }))
    const gated = withPayment(handler as never, CONFIG)

    const response = (await gated(nextReq(HEADER))) as unknown as Response

    expect(handler).not.toHaveBeenCalled()
    expect(response.status).toBe(402)
    await expect(response.json()).resolves.toMatchObject({ error: 'Payment settlement failed' })
  })

  it('runs the handler after settlement and attaches the receipt header', async () => {
    const calls = mockFacilitator({})
    const handler = vi.fn(async () => jsonResponse({ secret: 42 }))
    const gated = withPayment(handler as never, CONFIG)

    const response = (await gated(nextReq(HEADER))) as unknown as Response

    expect(calls).toEqual(['verify', 'settle'])
    expect(handler).toHaveBeenCalledOnce()
    expect(response.headers.get('PAYMENT-RESPONSE')).toBeTruthy()
  })
})

describe('facilitator response shapes', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("accepts the bundled facilitator's { valid: true } verdict", async () => {
    const calls = mockFacilitator({ verify: { valid: true } })
    const handler = vi.fn()
    const gated = withPaymentExpress(handler, CONFIG)
    const res = expressRes()

    await gated(
      { url: '/api/secret', method: 'GET', headers: { 'payment-signature': HEADER } },
      res,
      () => {},
    )

    expect(calls).toEqual(['verify', 'settle'])
    expect(handler).toHaveBeenCalledOnce()
  })

  it("reports the bundled facilitator's 400 rejection as 402, not a facilitator outage", async () => {
    mockFacilitator({ verify: { valid: false, error: 'Nonce already used' }, verifyStatus: 400 })
    const handler = vi.fn()
    const gated = withPaymentExpress(handler, CONFIG)
    const res = expressRes()

    await gated(
      { url: '/api/secret', method: 'GET', headers: { 'payment-signature': HEADER } },
      res,
      () => {},
    )

    expect(handler).not.toHaveBeenCalled()
    expect(res.statusCode).toBe(402)
    expect(res.body).toMatchObject({ error: 'Nonce already used' })
  })

  it('treats a 5xx from the facilitator as an outage', async () => {
    mockFacilitator({ verify: { error: 'boom' }, verifyStatus: 503 })
    const handler = vi.fn()
    const gated = withPaymentExpress(handler, CONFIG)
    const res = expressRes()

    await gated(
      { url: '/api/secret', method: 'GET', headers: { 'payment-signature': HEADER } },
      res,
      () => {},
    )

    expect(handler).not.toHaveBeenCalled()
    expect(res.statusCode).toBe(502)
  })
})

describe('Solana gates', () => {
  const SOLANA_CONFIG = {
    amount: '100000',
    address: '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM',
    network: 'solana',
    facilitatorUrl: 'https://facilitator.test',
  }
  const SOLANA_USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
  const SOLANA_CAIP2 = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'

  beforeEach(() => {
    vi.restoreAllMocks()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function decodeHeader(value: string): Record<string, unknown> {
    return JSON.parse(Buffer.from(value, 'base64').toString('utf-8'))
  }

  it('advertises an SPL transfer priced in USDC on the named cluster', async () => {
    const gated = withPaymentExpress(vi.fn(), SOLANA_CONFIG)
    const res = expressRes()

    await gated({ url: '/api/secret', method: 'GET', headers: {} }, res, () => {})

    const accepts = (res.body as { accepts: Array<Record<string, unknown>> }).accepts
    expect(accepts[0]).toMatchObject({
      scheme: 'exact',
      network: SOLANA_CAIP2,
      asset: SOLANA_USDC,
      payTo: SOLANA_CONFIG.address,
      amount: '100000',
    })
  })

  it('omits the EIP-712 domain on Solana, where nothing signs typed data', async () => {
    const gated = withPaymentExpress(vi.fn(), SOLANA_CONFIG)
    const res = expressRes()

    await gated({ url: '/api/secret', method: 'GET', headers: {} }, res, () => {})

    const accepts = (res.body as { accepts: Array<Record<string, unknown>> }).accepts
    expect(accepts[0]).not.toHaveProperty('extra')
  })

  it('keeps the EIP-712 domain on EVM', async () => {
    const gated = withPaymentExpress(vi.fn(), CONFIG)
    const res = expressRes()

    await gated({ url: '/api/secret', method: 'GET', headers: {} }, res, () => {})

    const accepts = (res.body as { accepts: Array<Record<string, unknown>> }).accepts
    expect(accepts[0]).toHaveProperty('extra', { name: 'USD Coin', version: '2' })
  })

  it('sends the terms on PAYMENT-REQUIRED, which is where v2 and Solana clients look', async () => {
    const gated = withPaymentExpress(vi.fn(), SOLANA_CONFIG)
    const res = expressRes()

    await gated({ url: '/api/secret', method: 'GET', headers: {} }, res, () => {})

    const advertised = decodeHeader(res.headers['PAYMENT-REQUIRED'] as string)
    expect(advertised).toMatchObject({ x402Version: 2 })
    expect((advertised as { accepts: unknown[] }).accepts).toHaveLength(1)
  })

  it('resolves a cluster alias to its CAIP-2 id before it reaches the wire', async () => {
    const gated = withPaymentExpress(vi.fn(), { ...SOLANA_CONFIG, network: 'solana-devnet' })
    const res = expressRes()

    await gated({ url: '/api/secret', method: 'GET', headers: {} }, res, () => {})

    const accepts = (res.body as { accepts: Array<Record<string, unknown>> }).accepts
    expect(accepts[0]).toMatchObject({
      network: 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1',
      asset: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU',
    })
  })

  it("lifts scheme and network out of the Solana payload's accepted block", async () => {
    const { fetchMock } = (() => {
      const calls: Array<Record<string, unknown>> = []
      const mock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        calls.push(JSON.parse(String(init?.body)))
        return jsonResponse(
          String(url).endsWith('/verify')
            ? { isValid: true }
            : { success: true, transaction: 'sig' },
        )
      })
      vi.stubGlobal('fetch', mock)
      return { fetchMock: Object.assign(mock, { bodies: calls }) }
    })()

    // The Solana client nests scheme and network inside `accepted`.
    const solanaPayload = {
      x402Version: 2,
      resource: 'https://example.test/api/secret',
      accepted: { scheme: 'exact', network: SOLANA_CAIP2, asset: SOLANA_USDC, amount: '100000', payTo: SOLANA_CONFIG.address },
      payload: { signature: 'A'.repeat(88), payer: SOLANA_CONFIG.address },
    }
    const header = Buffer.from(JSON.stringify(solanaPayload), 'utf-8').toString('base64')

    const handler = vi.fn()
    const gated = withPaymentExpress(handler, SOLANA_CONFIG)
    const res = expressRes()

    await gated(
      { url: '/api/secret', method: 'GET', headers: { 'payment-signature': header } },
      res,
      () => {},
    )

    const sent = fetchMock.bodies[0] as { paymentPayload: Record<string, unknown> }
    expect(sent.paymentPayload).toMatchObject({ scheme: 'exact', network: SOLANA_CAIP2 })
    expect(handler).toHaveBeenCalledOnce()
  })
})
