import * as evm from '@x402/evm'
import { describe, expect, it } from 'vitest'
import { recoverTransactionAddress } from 'viem2'
import { FACTORY_RAW_TX, FACTORY_SIGNER } from '../genesis.js'
import { AGENTI_CHAIN_ID, CANONICAL_CONTRACTS, agentiChainConfig, create2Address, devnetDockerArgs, validateRoles } from '../index.js'

const A = '0x1111111111111111111111111111111111111111'
const B = '0x2222222222222222222222222222222222222222'
const C = '0x3333333333333333333333333333333333333333'

describe('canonical contracts', () => {
  it.each(CANONICAL_CONTRACTS.map((c) => [c.name, c] as const))('%s init code reproduces its address', (_name, contract) => {
    expect(create2Address(contract)).toBe(contract.address)
  })

  it('funds the account that really signed the CREATE2 factory deployment', async () => {
    expect(await recoverTransactionAddress({ serializedTransaction: FACTORY_RAW_TX as never })).toBe(FACTORY_SIGNER)
  })

  it('matches the addresses @x402/evm signs for', () => {
    const address = (name: string): string | undefined => CANONICAL_CONTRACTS.find((c) => c.name === name)?.address
    expect(evm.PERMIT2_ADDRESS).toBe(address('Permit2'))
    expect(evm.x402ExactPermit2ProxyAddress).toBe(address('x402ExactPermit2Proxy'))
  })
})

describe('chain configuration', () => {
  it('is an AnyTrust chain owned by the given address', () => {
    const config = agentiChainConfig(A)
    expect(config.chainId).toBe(AGENTI_CHAIN_ID)
    expect(config.arbitrum.DataAvailabilityCommittee).toBe(true)
    expect(config.arbitrum.InitialChainOwner).toBe(A)
  })

  it('rejects an owner that is not an address', () => {
    expect(() => agentiChainConfig('0xnope' as never)).toThrow(/not an address/)
  })
})

describe('launch roles', () => {
  it('requires three different addresses', () => {
    expect(() => validateRoles({ owner: A, batchPoster: A, validator: C })).toThrow(/three different/)
    expect(() => validateRoles({ owner: A, batchPoster: B, validator: C })).not.toThrow()
  })
})

describe('devnet', () => {
  it('publishes the RPC on loopback only', () => {
    const args = devnetDockerArgs({ port: 19000 })
    expect(args[args.indexOf('-p') + 1]).toBe('127.0.0.1:19000:8547')
    expect(() => devnetDockerArgs({ port: 0 })).toThrow(/Invalid port/)
  })
})
