import { describe, expect, it } from 'vitest'
import { generateEVMWallet } from '@agenti/core'
import { verifyPayment } from '@agenti/facilitator'
import type { EVMPaymentPayload } from '@agenti/facilitator'
import { createPaymentSigner } from '../signer.js'

const wallet = generateEVMWallet()
const terms = {
  payTo: generateEVMWallet().address, amount: '100000', network: 'eip155:8453', asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
}

describe('createPaymentSigner', () => {
  it('signs a payment the facilitator accepts, for exactly these terms', async () => {
    const payment = (await createPaymentSigner(wallet, { maxAmount: '100000' })(terms)) as EVMPaymentPayload
    expect(await verifyPayment(payment, terms)).toEqual({ valid: true })
    expect((await verifyPayment(payment, { ...terms, payTo: generateEVMWallet().address })).valid).toBe(false)
    expect((await verifyPayment(payment, { ...terms, amount: '100001' })).valid).toBe(false)
  })

  it('accepts the legacy network name a merchant may send', async () => {
    const legacy = { ...terms, network: 'base-mainnet' }
    const payment = (await createPaymentSigner(wallet, { maxAmount: 100000n })(legacy)) as EVMPaymentPayload
    expect(await verifyPayment(payment, legacy)).toEqual({ valid: true })
  })

  it('refuses before signing', async () => {
    const sign = createPaymentSigner(wallet, { maxAmount: '99999' })
    await expect(sign(terms)).rejects.toThrow('nothing was signed')
    await expect(sign({ ...terms, amount: '1.5' })).rejects.toThrow('Invalid price')
    await expect(sign({ ...terms, amount: '1', network: 'eip155:1' })).rejects.toThrow('does not pay on')
    await expect(sign({ ...terms, amount: '1', asset: generateEVMWallet().address })).rejects.toThrow('Only USDC')
  })
})
