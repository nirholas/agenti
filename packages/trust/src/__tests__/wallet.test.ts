import { describe, expect, it } from 'vitest'
import { generateKeyPairSync } from 'node:crypto'
import { canonicalJson, decodeBase58, encodeBase58, evmSigner, parseAccountId, parseWallet, solanaSigner, signingText, verifyWalletSignature } from '../wallet.js'
import { newSigner } from './helpers.js'
import { formatUsd, parseUsd, usdMicros } from '../assets.js'

const solana = () => {
  const { privateKey } = generateKeyPairSync('ed25519')
  return solanaSigner(privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(16))
}

describe('wallets', () => {
  it('round-trips base58 including leading zeros', () => {
    const bytes = Uint8Array.from([0, 0, 1, 2, 255, 0])
    expect(decodeBase58(encodeBase58(bytes))).toEqual(bytes)
    expect(decodeBase58('0OIl')).toBeNull()
  })

  it('reads both rails and refuses look-alikes', () => {
    expect(parseWallet('0x833589fcd6edb6e08f4c7c32d4f71b54bda02913')?.address).toBe('0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913')
    expect(parseWallet('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')?.rail).toBe('solana')
    expect(parseWallet('0x1234')).toBeNull()
    expect(parseAccountId('eip155:8453:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')).toBeNull()
  })

  it.each([['evm', newSigner], ['solana', solana]] as const)('signs and verifies on %s', async (_rail, make) => {
    const signer = make()
    const signature = await signer.signMessage('hello')
    expect(await verifyWalletSignature({ address: signer.address, message: 'hello', signature })).toBe(true)
    expect(await verifyWalletSignature({ address: signer.address, message: 'hellp', signature })).toBe(false)
    expect(await verifyWalletSignature({ address: make().address, message: 'hello', signature })).toBe(false)
    expect(await verifyWalletSignature({ address: signer.address, message: 'hello', signature: 'junk' })).toBe(false)
  })

  it('refuses a Solana key whose halves disagree', () => {
    expect(() => solanaSigner(new Uint8Array(64).fill(7))).toThrow(/does not match/)
  })

  it('signs the same bytes whatever the key order, and separates purposes', () => {
    expect(canonicalJson({ b: 1, a: [true, null, 'x'] })).toBe(canonicalJson({ a: [true, null, 'x'], b: 1 }))
    expect(signingText('one', { a: 1 })).not.toBe(signingText('two', { a: 1 }))
    expect(() => canonicalJson({ a: Number.NaN })).toThrow()
    expect(() => canonicalJson({ a: 1n })).toThrow()
  })

  it('derives the address from the key', () => {
    expect(evmSigner(`0x${'0'.repeat(63)}1`).address).toBe('0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf')
  })
})

describe('dollar amounts', () => {
  it('parses exactly and rejects the rest', () => {
    expect(parseUsd('$0.001')).toBe(1000n)
    expect(parseUsd('12')).toBe(12_000_000n)
    for (const bad of ['', '-1', '1e3', '0.0000001', 'free']) expect(() => parseUsd(bad)).toThrow()
    expect(formatUsd(1_500_000n)).toBe('$1.50')
    expect(formatUsd(1000n)).toBe('$0.001')
  })

  it('does not price unknown tokens', () => {
    expect(usdMicros('eip155:8453', newSigner().address, 1_000_000n)).toBeUndefined()
  })
})
