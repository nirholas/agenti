import { describe, expect, it } from 'vitest'
import { generateWallet } from '@agenti/core'
import { submitInOrder } from '../submit.js'

/** A node that knows how many transactions it has accepted. */
const settlerWith = (accepted: { count: number }) => ({
  address: generateWallet().evm.address,
  chainId: 1,
  client: { request: async () => `0x${accepted.count.toString(16)}`, uid: crypto.randomUUID(), cacheTime: 0 } as never,
})

describe('submitInOrder', () => {
  it('gives simultaneous settlements consecutive nonces', async () => {
    const chain = { count: 5 }
    const settler = settlerWith(chain)
    const nonces = await Promise.all([1, 2, 3, 4].map(() => submitInOrder(settler, async (nonce) => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      chain.count++
      return nonce
    })))
    expect(nonces).toEqual([5, 6, 7, 8])
  })

  it('reuses the nonce of a broadcast that failed', async () => {
    const chain = { count: 0 }
    const settler = settlerWith(chain)
    const ok = async (nonce: number) => { chain.count++; return nonce }
    const results = await Promise.allSettled([
      submitInOrder(settler, ok),
      submitInOrder(settler, async () => { throw new Error('reverted') }),
      submitInOrder(settler, ok),
    ])
    expect(results.map((r) => (r.status === 'fulfilled' ? r.value : 'failed'))).toEqual([0, 'failed', 1])
  })
})
