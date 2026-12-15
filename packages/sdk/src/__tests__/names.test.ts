import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPublicClient } from 'viem'
import { generateWallet } from '@agenti/core'
import { agenti } from '../agenti.js'
import { parsePayTarget, resolveRecipient } from '../names.js'

vi.mock('viem', async (importOriginal) => ({ ...(await importOriginal<typeof import('viem')>()), createPublicClient: vi.fn() }))

const ALICE = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const ON_BASE = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
const getEnsAddress = vi.fn()
const getCode = vi.fn()
beforeEach(() => {
  getEnsAddress.mockReset()
  getCode.mockReset().mockResolvedValue(undefined)
  vi.mocked(createPublicClient).mockReturnValue({ getEnsAddress, getCode } as never)
})

describe('parsePayTarget', () => {
  it('tells a name from a URL', () => {
    expect(parsePayTarget('agent.eth')).toEqual({ kind: 'ens', name: 'agent.eth' })
    expect(parsePayTarget('Pay.Agent.ETH')).toEqual({ kind: 'ens', name: 'pay.agent.eth' })
    expect(parsePayTarget('agent.sol')).toEqual({ kind: 'sns', name: 'agent.sol' })
    expect(parsePayTarget('https://agent.eth/report')).toEqual({ kind: 'url', url: 'https://agent.eth/report' })
    expect(parsePayTarget(ALICE)).toMatchObject({ kind: 'address', chainKind: 'evm' })
    expect(parsePayTarget('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')).toMatchObject({ kind: 'address', chainKind: 'solana' })
  })

  it.each(['api.example.com', 'agent.eth/report', 'alice', '', 'ftp://agent.eth', 'javascript:alert(1)', 'a b.eth'])('refuses to guess at %j', (value) => {
    expect(() => parsePayTarget(value)).toThrow(/Cannot pay/)
  })

  it('catches a mistyped address', () => {
    expect(() => parsePayTarget(ALICE.replace('d8dA', 'D8dA'))).toThrow(/bad checksum/)
  })
})

describe('resolveRecipient', () => {
  it('prefers the record for the chain being paid on', async () => {
    getEnsAddress.mockImplementation(({ coinType }) => Promise.resolve(coinType ? ON_BASE : ALICE))
    expect(await resolveRecipient('agent.eth', { chain: 'base' })).toEqual({ address: ON_BASE, name: 'agent.eth', registry: 'ens' })
    expect(await resolveRecipient('agent.eth', { chain: 'ethereum' })).toMatchObject({ address: ALICE })
  })

  it('falls back to the Ethereum address only when it is not a contract', async () => {
    getEnsAddress.mockImplementation(({ coinType }) => Promise.resolve(coinType ? null : ALICE))
    expect(await resolveRecipient('agent.eth', { chain: 'base' })).toMatchObject({ address: ALICE })
    getCode.mockResolvedValue('0xef0100' + '11'.repeat(20)) // an EOA with an EIP-7702 delegation
    expect(await resolveRecipient('agent.eth', { chain: 'base' })).toMatchObject({ address: ALICE })
    getCode.mockResolvedValue('0x6080')
    await expect(resolveRecipient('agent.eth', { chain: 'base' })).rejects.toThrow(/could lose the funds/)
  })

  it('refuses unknown names and the wrong kind of chain', async () => {
    getEnsAddress.mockResolvedValue(null)
    await expect(resolveRecipient('nobody.eth')).rejects.toThrow(/does not resolve/)
    await expect(resolveRecipient('agent.eth', { chain: 'solana' })).rejects.toThrow(/ENS name/)
    await expect(resolveRecipient('agent.sol', { chain: 'base' })).rejects.toThrow(/Solana name/)
    await expect(resolveRecipient(ALICE, { chain: 'solana' })).rejects.toThrow(/not a solana address/)
  })
})

describe('agent.pay() routing', () => {
  const agent = agenti({ wallet: generateWallet() })
  it('needs an amount for a person and none for a URL', async () => {
    await expect(agent.pay('agent.eth')).rejects.toThrow(/Say how much/)
    await expect(agent.pay('https://agent.eth/x', { amount: '1' })).rejects.toThrow(/Use maxAmount/)
    await expect(agent.pay('api.example.com')).rejects.toThrow(/pass "https:\/\/api.example.com"/)
  })
})
