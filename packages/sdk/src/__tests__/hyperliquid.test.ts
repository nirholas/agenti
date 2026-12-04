import { describe, it, expect, vi, afterEach } from 'vitest'
import { encode } from '@msgpack/msgpack'
import { keccak256, recoverTypedDataAddress, serializeSignature } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { HyperliquidClient, formatHlPerpPrice, signL1Action, toHlWire } from '../hyperliquid.js'

// Key from the official hyperliquid-python-sdk signing tests. It holds no funds.
const KEY = '0x0123456789012345678901234567890123456789012345678901234567890123' as const
const SIGNER = privateKeyToAccount(KEY).address

interface ExchangeBody {
  action: { type: string; orders?: Array<{ a: number; b: boolean; p: string; s: string; r: boolean }> }
  nonce: number
  signature: { r: `0x${string}`; s: `0x${string}`; v: number }
}

interface Market {
  name: string
  szDecimals: number
  mid: string
}

const MARKETS: Market[] = [
  { name: 'BTC', szDecimals: 5, mid: '60338.5' },
  { name: 'ETH', szDecimals: 4, mid: '1672.25' },
  { name: 'kPEPE', szDecimals: 0, mid: '0.003524' },
  { name: 'XRP', szDecimals: 0, mid: '0.95372' },
  { name: 'DOGE', szDecimals: 0, mid: '0.057431' },
  { name: 'SOL', szDecimals: 2, mid: '71.845' },
]

/** Answer /info from a fixed universe and record what the client posts to /exchange. */
function stubHyperliquid(
  position?: { coin: string; szi: string },
  exchangeReply?: (action: ExchangeBody['action']) => unknown,
) {
  const exchangeCalls: Array<{ url: string; body: ExchangeBody }> = []
  const meta = {
    universe: MARKETS.map(m => ({ name: m.name, szDecimals: m.szDecimals, maxLeverage: 20 })),
  }
  const ctxs = MARKETS.map(m => ({ midPx: m.mid, markPx: m.mid, funding: '0', openInterest: '0' }))

  vi.stubGlobal('fetch', async (url: string, init: { body: string }) => {
    const body = JSON.parse(init.body)
    let payload: unknown
    if (url.endsWith('/exchange')) {
      exchangeCalls.push({ url, body })
      payload = exchangeReply?.(body.action) ?? { status: 'ok', response: { type: body.action.type } }
    } else if (body.type === 'meta') {
      payload = meta
    } else if (body.type === 'metaAndAssetCtxs') {
      payload = [meta, ctxs]
    } else if (body.type === 'clearinghouseState') {
      payload = {
        marginSummary: { accountValue: '0', totalNtlPos: '0', totalRawUsd: '0', totalMarginUsed: '0' },
        assetPositions: position ? [{ position, type: 'oneWay' }] : [],
      }
    } else {
      throw new Error(`unexpected Hyperliquid request: ${init.body}`)
    }
    return new Response(JSON.stringify(payload), { status: 200 })
  })

  return exchangeCalls
}

/**
 * Recover the signer the way the exchange does for an L1 action: hash
 * msgpack(action) + nonce + vault flag, then verify the phantom agent under the
 * "Exchange" domain. `source` is "a" on mainnet and "b" on testnet.
 */
async function recoverL1Signer(body: ExchangeBody, source: 'a' | 'b'): Promise<string> {
  const packed = encode(body.action)
  const data = new Uint8Array(packed.length + 9)
  data.set(packed)
  new DataView(data.buffer).setBigUint64(packed.length, BigInt(body.nonce), false)
  return recoverTypedDataAddress({
    domain: {
      name: 'Exchange',
      version: '1',
      chainId: 1337,
      verifyingContract: '0x0000000000000000000000000000000000000000',
    },
    types: {
      Agent: [
        { name: 'source', type: 'string' },
        { name: 'connectionId', type: 'bytes32' },
      ],
    },
    primaryType: 'Agent',
    message: { source, connectionId: keccak256(data) },
    signature: serializeSignature({
      r: body.signature.r,
      s: body.signature.s,
      v: BigInt(body.signature.v),
    }),
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('HyperliquidClient signed actions (#227)', () => {
  it('signs a mainnet order so the exchange recovers the signer address', async () => {
    const calls = stubHyperliquid()
    await new HyperliquidClient(KEY).placeOrder({ coin: 'SOL', isBuy: true, sizeUsd: 25 })

    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe('https://api.hyperliquid.xyz/exchange')
    expect(await recoverL1Signer(calls[0]!.body, 'a')).toBe(SIGNER)
  })

  it('signs a testnet order with the testnet source', async () => {
    const calls = stubHyperliquid()
    await new HyperliquidClient(KEY, false).placeOrder({ coin: 'SOL', isBuy: true, sizeUsd: 25 })

    expect(calls[0]!.url).toBe('https://api.hyperliquid-testnet.xyz/exchange')
    expect(await recoverL1Signer(calls[0]!.body, 'b')).toBe(SIGNER)
  })

  it('signs leverage updates and cancels the same way', async () => {
    const calls = stubHyperliquid()
    const client = new HyperliquidClient(KEY)
    await client.setLeverage('ETH', 3)
    await client.cancelOrder('ETH', 42)

    expect(calls.map(c => c.body.action.type)).toEqual(['updateLeverage', 'cancel'])
    for (const call of calls) {
      expect(await recoverL1Signer(call.body, 'a')).toBe(SIGNER)
    }
  })
})

describe('HyperliquidClient order wire format (#227)', () => {
  // Perp price rule: at most 5 significant figures and at most 6 - szDecimals
  // decimals. The exchange hashes the exact string, so no trailing zeros either.
  function expectValidPerpPrice(px: string, szDecimals: number) {
    expect(px).toMatch(/^\d+(\.\d*[1-9])?$/)
    const decimals = px.includes('.') ? px.split('.')[1]!.length : 0
    expect(decimals).toBeLessThanOrEqual(6 - szDecimals)
    const significant = px.replace('.', '').replace(/^0+/, '').replace(/0+$/, '')
    expect(significant.length).toBeGreaterThan(0)
    expect(significant.length).toBeLessThanOrEqual(5)
  }

  it.each(MARKETS)('prices a $name buy within the exchange price rules', async market => {
    const calls = stubHyperliquid()
    await new HyperliquidClient(KEY).placeOrder({ coin: market.name, isBuy: true, sizeUsd: 25 })

    const order = calls[0]!.body.action.orders![0]!
    expectValidPerpPrice(order.p, market.szDecimals)
    const mid = parseFloat(market.mid)
    expect(parseFloat(order.p)).toBeGreaterThan(mid)
    expect(parseFloat(order.p)).toBeLessThan(mid * 1.011)
  })

  it('sends the size without trailing zeros', async () => {
    const calls = stubHyperliquid()
    // $1672.25 of ETH at a 1672.25 mid is exactly 1 ETH.
    await new HyperliquidClient(KEY).placeOrder({ coin: 'ETH', isBuy: true, sizeUsd: 1672.25 })
    expect(calls[0]!.body.action.orders![0]!.s).toBe('1')
  })

  it('closes a position with a valid price and an unpadded size', async () => {
    const calls = stubHyperliquid({ coin: 'ETH', szi: '-0.5' })
    await new HyperliquidClient(KEY).closePosition('ETH')

    const order = calls[0]!.body.action.orders![0]!
    expect(order.b).toBe(true)
    expect(order.r).toBe(true)
    expect(order.s).toBe('0.5')
    expectValidPerpPrice(order.p, 4)
  })

  it('refuses an order too small to round to a tradable size instead of signing it', async () => {
    const calls = stubHyperliquid()
    await expect(
      new HyperliquidClient(KEY).placeOrder({ coin: 'BTC', isBuy: true, sizeUsd: 0.1 }),
    ).rejects.toThrow(/too small/)
    expect(calls).toHaveLength(0)
  })
})

describe('HyperliquidClient exchange rejections (#227)', () => {
  const rejection = 'User or API Wallet 0xdbbd35aaaa36637598416b97c5c3a10ec789c1d9 does not exist.'

  it('returns the rejection reason the exchange sends as a string response', async () => {
    stubHyperliquid(undefined, () => ({ status: 'err', response: rejection }))
    const result = await new HyperliquidClient(KEY).placeOrder({ coin: 'SOL', isBuy: true, sizeUsd: 25 })
    expect(result).toEqual({ status: 'err', error: rejection })
  })

  it('does not place the order when the leverage update is rejected', async () => {
    const calls = stubHyperliquid(undefined, action =>
      action.type === 'updateLeverage' ? { status: 'err', response: rejection } : undefined,
    )
    await expect(
      new HyperliquidClient(KEY).placeOrder({ coin: 'SOL', isBuy: true, sizeUsd: 25, leverage: 5 }),
    ).rejects.toThrow(rejection)
    expect(calls.map(c => c.body.action.type)).toEqual(['updateLeverage'])
  })
})

// Vectors from tests/signing_test.py in hyperliquid-dex/hyperliquid-python-sdk.
describe('signL1Action against the official SDK vectors (#227)', () => {
  const order = {
    type: 'order',
    orders: [{ a: 1, b: true, p: '100', s: '100', r: false, t: { limit: { tif: 'Gtc' } } }],
    grouping: 'na',
  }

  it('matches the mainnet signature for an order', async () => {
    const sig = await signL1Action(KEY, order, 0, null, true)
    expect(BigInt(sig.r)).toBe(0xd65369825a9df5d80099e513cce430311d7d26ddf477f5b3a33d2806b100d78en)
    expect(BigInt(sig.s)).toBe(0x2b54116ff64054968aa237c20ca9ff68000f977c93289157748a3162b6ea940en)
    expect(sig.v).toBe(28)
  })

  it('matches the testnet signature for an order', async () => {
    const sig = await signL1Action(KEY, order, 0, null, false)
    expect(BigInt(sig.r)).toBe(0x82b2ba28e76b3d761093aaded1b1cdad4960b3af30212b343fb2e6cdfa4e3d54n)
    expect(BigInt(sig.s)).toBe(0x6b53878fc99d26047f4d7e8c90eb98955a109f44209163f52d8dc4278cbbd9f5n)
    expect(sig.v).toBe(27)
  })
})

describe('Hyperliquid wire formatting (#227)', () => {
  it.each([
    [60941.885, 5, '60942'],
    [1688.9725, 4, '1689'],
    [0.00355924, 0, '0.003559'],
    [0.9632572, 0, '0.96326'],
    [0.05800531, 0, '0.058005'],
    [72.56345, 2, '72.563'],
    [3000, 1, '3000'],
    [123456.7, 5, '123460'],
  ])('formats perp price %f at szDecimals %i as %s', (px, szDecimals, wire) => {
    expect(formatHlPerpPrice(px, szDecimals)).toBe(wire)
  })

  it.each([
    [0.01, 5, '0.01'],
    [3000, 1, '3000'],
    [100, 0, '100'],
    [0.0147, 4, '0.0147'],
    [-0.00000001, 4, '0'],
  ])('formats %f at %i decimals as %s', (x, decimals, wire) => {
    expect(toHlWire(x, decimals)).toBe(wire)
  })
})
