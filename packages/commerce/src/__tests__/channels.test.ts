import { describe, expect, it, vi } from 'vitest'
import { generateWallet } from '@agenti/core'
import type { FacilitatorClient } from '@x402/core/server'
import { createChannelBuyer, createEvmChannelSeller, createSolanaChannelSeller } from '../index.js'

const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
const SOLANA = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'
const USDC_SOLANA = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const wallet = generateWallet()
const base = { wallet, network: 'eip155:8453', asset: USDC, rpcUrl: 'http://127.0.0.1:1', maxPerRequest: 10n, maxTotal: 100n, deposit: 50n }

describe('channel buyer limits', () => {
  it('needs coherent limits, a wallet and a supported network', async () => {
    await expect(createChannelBuyer({ ...base, maxPerRequest: 0n })).rejects.toThrow('maxPerRequest')
    await expect(createChannelBuyer({ ...base, maxTotal: 9n })).rejects.toThrow('maxPerRequest <= maxTotal')
    await expect(createChannelBuyer({ ...base, deposit: 101n })).rejects.toThrow('deposit')
    await expect(createChannelBuyer({ ...base, wallet: {} })).rejects.toThrow('needs an EVM wallet')
    await expect(createChannelBuyer({ ...base, network: SOLANA, wallet: {} })).rejects.toThrow('needs a Solana wallet')
    await expect(createChannelBuyer({ ...base, network: 'sui:x' })).rejects.toThrow('not available')
  })

  it.each([
    ['another scheme', { scheme: 'exact' }],
    ['another network', { network: 'eip155:1' }],
    ['another token', { asset: wallet.evm.address }],
    ['a price above the limit', { amount: '11' }],
  ])('signs nothing for %s', async (_name, change) => {
    const accept = { scheme: 'batch-settlement', network: 'eip155:8453', asset: USDC, payTo: wallet.evm.address, amount: '10', maxTimeoutSeconds: 60, extra: {}, ...change }
    const required = Buffer.from(JSON.stringify({ x402Version: 2, resource: { url: 'https://api.test' }, accepts: [accept] })).toString('base64')
    const fetch = vi.fn(async () => new Response('{}', { status: 402, headers: { 'PAYMENT-REQUIRED': required } }))
    const buyer = await createChannelBuyer({ ...base, fetch })
    await expect(buyer.fetch('https://api.test')).rejects.toThrow('nothing was signed')
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(buyer.spent()).toBe(0n)
  })

  it('passes free responses through', async () => {
    const buyer = await createChannelBuyer({ ...base, network: SOLANA, asset: USDC_SOLANA, fetch: async () => new Response('free') })
    const response = await buyer.fetch('https://api.test')
    expect(await response.text()).toBe('free')
    expect(buyer.chargeOf(response)).toBeUndefined()
  })
})

describe('channel sellers', () => {
  const facilitator: FacilitatorClient = {
    verify: () => Promise.reject(new Error('unused')),
    settle: () => Promise.reject(new Error('unused')),
    getSupported: async () => ({ kinds: [], extensions: [], signers: {} }),
  }

  it('builds an EVM and a Solana seller on the official schemes', async () => {
    const evm = createEvmChannelSeller({ network: 'eip155:8453', receiver: wallet.evm.address, token: USDC, facilitator, authorizer: wallet.evm })
    expect(await evm.manager.claim()).toEqual([])
    const solana = await createSolanaChannelSeller({ network: SOLANA as `solana:${string}`, authorizer: wallet.solana, rpcUrl: 'http://127.0.0.1:1', facilitator })
    expect(solana.server).toBeDefined()
    expect(solana.manager).toBeDefined()
  })
})
