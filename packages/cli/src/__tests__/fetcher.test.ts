import { describe, it, expect } from 'vitest'
import { fetchAbi } from '../abi/fetcher.js'

// A verified, proxied contract that README documents. These tests talk to the
// real keyless Sourcify v2 API, which is what `agenti generate` uses when no
// ETHERSCAN_API_KEY is set.
const PROXIED_CONTRACT = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'

describe('fetchAbi for a deployed address', () => {
  it('returns the ABI of a verified contract with no API key', async () => {
    delete process.env['ETHERSCAN_API_KEY']
    const abi = await fetchAbi(PROXIED_CONTRACT, 'base')
    expect(abi.length).toBeGreaterThan(0)
  }, 60_000)

  it('exposes the implementation functions of a proxy, not just the proxy shell', async () => {
    delete process.env['ETHERSCAN_API_KEY']
    const abi = await fetchAbi(PROXIED_CONTRACT, 'base')
    const readNames = abi
      .filter((i) => i.type === 'function' && (i.stateMutability === 'view' || i.stateMutability === 'pure'))
      .map((i) => i.name)
    expect(readNames).toContain('balanceOf')
    expect(readNames).toContain('decimals')
  }, 60_000)
})
