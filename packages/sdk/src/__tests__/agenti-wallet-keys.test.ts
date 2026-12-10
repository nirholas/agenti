import { describe, it, expect } from 'vitest'
import { Keypair } from '@solana/web3.js'
import { agenti } from '../agenti.js'

const EVM_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80' as const
const EVM_ADDRESS = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'

describe('agenti() keeps every key it is given', () => {
  it('uses the supplied Solana key when no EVM key is configured', () => {
    const keypair = Keypair.generate()
    const agent = agenti({ solana: { privateKey: keypair.secretKey } })
    expect(agent.wallet.solana.address).toBe(keypair.publicKey.toBase58())
  })

  it('issues invoices on the supplied Solana address, not a freshly generated one', async () => {
    const keypair = Keypair.generate()
    const agent = agenti({ solana: { privateKey: keypair.secretKey } })
    const invoice = await agent.receive({ amount: 1, token: 'USDC', chain: 'solana' })
    expect(invoice.address).toBe(keypair.publicKey.toBase58())
  })

  it('uses the supplied EVM key when no Solana key is configured', () => {
    const agent = agenti({ evm: { privateKey: EVM_KEY } })
    expect(agent.wallet.evm.address).toBe(EVM_ADDRESS)
  })

  it('uses both keys when both are configured', () => {
    const keypair = Keypair.generate()
    const agent = agenti({ evm: { privateKey: EVM_KEY }, solana: { privateKey: keypair.secretKey } })
    expect(agent.wallet.evm.address).toBe(EVM_ADDRESS)
    expect(agent.wallet.solana.address).toBe(keypair.publicKey.toBase58())
  })
})
