import { describe, expect, it } from 'vitest'
import { StreamMeter, streamPayments } from '../channels/stream.js'
import type { ChannelBuyer } from '../channels/buyer.js'
import { assertShares, buildSolanaSplitInstructions, divideByShares } from '../splits.js'
import { generateEVMWallet, generateSolanaWallet } from '@agenti/core'
import { PublicKey } from '@solana/web3.js'
import { TOKEN_PROGRAM_ID } from '@solana/spl-token'

describe('StreamMeter', () => {
  const setup = () => {
    let now = 1_000_000
    const meter = new StreamMeter({ ratePerSecond: 100n, maxTickSeconds: 10, now: () => now })
    return { meter, wait: (ms: number) => void (now += ms) }
  }

  it('charges elapsed time, and nothing on the first call', () => {
    const { meter, wait } = setup()
    expect(meter.ceiling).toBe(1000n)
    expect(meter.tick('a')).toMatchObject({ running: false, amount: 0n })
    wait(2500)
    expect(meter.tick('a')).toMatchObject({ running: true, amount: 250n, header: ['Settlement-Overrides', '{"amount":"250"}'] })
    expect(meter.tick('b').amount).toBe(0n)
  })

  it('never charges above the ceiling: a long gap ends the stream', () => {
    const { meter, wait } = setup()
    meter.tick('a')
    wait(10_000)
    expect(meter.tick('a').amount).toBe(1000n)
    wait(10_001)
    expect(meter.tick('a')).toMatchObject({ running: false, amount: 0n })
  })

  it('does not lose time to rounding when polled quickly', () => {
    const { meter, wait } = setup()
    meter.tick('a')
    let total = 0n
    for (let i = 0; i < 1000; i++) {
      wait(3)
      total += meter.tick('a').amount
    }
    expect(total).toBe(300n)
  })
})

describe('streamPayments', () => {
  const buyer = (charge: bigint | undefined): ChannelBuyer => ({
    fetch: async () => new Response('x'), spent: () => 0n, chargeOf: () => charge, refund: async () => { throw new Error('unused') },
  })
  const collect = async (charge: bigint | undefined, cap: bigint, signal?: AbortSignal) => {
    const totals: bigint[] = []
    for await (const { total } of streamPayments({ buyer: buyer(charge), url: 'u', intervalMs: 0, cap, ceiling: 10n, ...(signal ? { signal } : {}) })) totals.push(total)
    return totals
  }

  it('stops before a tick could pass the cap', async () => {
    expect(await collect(10n, 35n)).toEqual([10n, 20n, 30n])
    expect(await collect(10n, 9n)).toEqual([])
    expect(await collect(10n, 100n, AbortSignal.abort())).toEqual([])
  })

  it('stops when the seller overcharges or sends no receipt', async () => {
    await expect(collect(11n, 100n)).rejects.toThrow('over the ceiling')
    await expect(collect(undefined, 100n)).rejects.toThrow('no receipt')
  })
})

describe('splits', () => {
  it('checks shares', () => {
    const [x, y] = [generateEVMWallet().address, generateEVMWallet().address]
    expect(() => assertShares([{ recipient: x, bps: 9000 }, { recipient: y, bps: 1000 }])).not.toThrow()
    expect(() => assertShares([{ recipient: x, bps: 9000 }, { recipient: y, bps: 999 }])).toThrow('not 10000')
    expect(() => assertShares([{ recipient: x, bps: 5000 }, { recipient: x, bps: 5000 }])).toThrow('twice')
    expect(() => assertShares([{ recipient: x, bps: 9999.5 }, { recipient: y, bps: 0.5 }])).toThrow('whole number')
  })

  it('divides without losing a unit', () => {
    expect(divideByShares(100n, [{ bps: 3333 }, { bps: 3333 }, { bps: 3334 }])).toEqual([34n, 33n, 33n])
    for (const amount of [1n, 7n, 999_999n]) expect(divideByShares(amount, [{ bps: 1 }, { bps: 9999 }]).reduce((s, v) => s + v)).toBe(amount)
  })

  it('builds one Solana payout per recipient', () => {
    const key = () => new PublicKey(generateSolanaWallet().address)
    const shares = [{ recipient: key().toBase58(), bps: 8000 }, { recipient: key().toBase58(), bps: 2000 }]
    const base = { owner: key(), mint: key(), decimals: 6, tokenProgram: TOKEN_PROGRAM_ID, shares }
    const instructions = buildSolanaSplitInstructions({ ...base, amount: 1001n })
    expect(instructions).toHaveLength(4)
    const amounts = [instructions[1]!, instructions[3]!].map((i) => i.data.readBigUInt64LE(1))
    expect(amounts).toEqual([801n, 200n])
    expect(() => buildSolanaSplitInstructions({ ...base, amount: 0n })).toThrow('Nothing')
  })
})
