import { describe, it, expect } from 'vitest'
import { getAddress } from 'viem'
import { listChains, findChain, getChainInfo, findToken, rpcUrlFor, explorerTxUrl, toAtomic, fromAtomic } from '../index.js'

describe('chain registry', () => {
  it('covers more than 20 mainnets, each with a stablecoin', () => {
    const mainnets = listChains({ testnets: false })
    expect(mainnets.length).toBeGreaterThan(20)
    for (const chain of mainnets) expect(chain.tokens.length, chain.key).toBeGreaterThan(0)
  })

  it('has no two chains answering to the same name', () => {
    const names = listChains().flatMap((c) => [c.key, c.caip2, ...c.aliases])
    expect(new Set(names).size).toBe(names.length)
  })

  it('stores checksummed EVM addresses', () => {
    for (const chain of listChains()) {
      if (chain.kind !== 'evm') continue
      for (const token of chain.tokens) expect(token.address).toBe(getAddress(token.address))
    }
  })

  it('resolves keys, CAIP-2 ids, v1 names and chain ids', () => {
    expect(findChain('base')?.key).toBe('base')
    expect(findChain('eip155:8453')?.key).toBe('base')
    expect(findChain('base-mainnet')?.key).toBe('base')
    expect(findChain(8453)?.key).toBe('base')
    expect(findChain('solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp')?.key).toBe('solana')
    expect(findChain('nope')).toBeUndefined()
    expect(() => getChainInfo('nope')).toThrow(/Unknown chain "nope"/)
  })

  it('finds tokens by symbol, address and native name', () => {
    expect(findToken('polygon', 'native')?.symbol).toBe('POL')
    expect(findToken('polygon', 'pol')?.address).toBe('native')
    expect(findToken('arbitrum', 'usdt')?.decimals).toBe(6)
    expect(findToken('bsc', 'USDT')?.decimals).toBe(18)
    expect(findToken('base', '0x833589FCD6EDB6E08F4C7C32D4F71B54BDA02913')?.symbol).toBe('USDC')
    // Base has no USDT in the registry, so it must not fall back to another chain's.
    expect(findToken('base', 'USDT')).toBeUndefined()
  })

  it('prefers an explicit RPC over the environment over the default', () => {
    process.env['AGENTI_RPC_INK'] = 'http://env'
    expect(rpcUrlFor('ink', { ink: 'http://override' })).toBe('http://override')
    expect(rpcUrlFor('ink', { 'eip155:57073': 'http://caip' })).toBe('http://caip')
    expect(rpcUrlFor('ink')).toBe('http://env')
    delete process.env['AGENTI_RPC_INK']
    expect(rpcUrlFor('ink')).toMatch(/^https:/)
  })

  it('links to the right explorer', () => {
    expect(explorerTxUrl('base', '0xabc')).toBe('https://basescan.org/tx/0xabc')
    expect(explorerTxUrl('solana-devnet', 'sig')).toBe('https://solscan.io/tx/sig?cluster=devnet')
  })
})

describe('amounts', () => {
  it('converts exactly', () => {
    expect(toAtomic('1.5', 6)).toBe(1_500_000n)
    expect(toAtomic(0.1, 18)).toBe(100_000_000_000_000_000n)
    expect(toAtomic('123456789012345678901234567890', 0)).toBe(123456789012345678901234567890n)
    expect(toAtomic('1.500000000', 6)).toBe(1_500_000n)
    expect(fromAtomic(1_500_000n, 6)).toBe('1.5')
    expect(fromAtomic(1n, 18)).toBe('0.000000000000000001')
    expect(fromAtomic(0n, 6)).toBe('0')
    expect(fromAtomic(5n, 0)).toBe('5')
  })

  it.each(['-1', '1e6', '', 'abc', '1.', '.5', 'NaN', 'Infinity', '0x10'])('refuses %j', (value) => {
    expect(() => toAtomic(value, 6)).toThrow(/Invalid amount/)
  })

  it('refuses precision the token does not have', () => {
    expect(() => toAtomic('0.0000001', 6)).toThrow(/more than 6 decimal places/)
    expect(() => toAtomic(1e-7, 6)).toThrow()
  })
})
