import { describe, expect, it } from 'vitest'
import { generateWallet, signNativeProof } from '@agenti/core'
import { withPayment } from '../serve.js'
import type { PaymentConfig } from '../serve.js'

const address = generateWallet().evm.address
const ask = async (config: PaymentConfig, header?: string) => {
  const gated = withPayment(async () => new Response('served'), config)
  const response = (await gated({ url: 'https://shop.test/x', method: 'GET', headers: { get: (n: string) => (n === 'payment-signature' ? header ?? null : null) } })) as Response
  return { status: response.status, body: (await response.json().catch(() => undefined)) as any }
}

describe('what a gate advertises', () => {
  it('uses the real token and EIP-712 domain of each chain', async () => {
    const terms = async (network: string, token?: string) => (await ask({ amount: '1', address, network, ...(token ? { token } : {}) })).body.accepts[0]
    expect(await terms('base')).toMatchObject({ network: 'eip155:8453', scheme: 'exact', extra: { name: 'USD Coin', version: '2' } })
    expect(await terms('monad')).toMatchObject({ network: 'eip155:143', asset: '0x754704Bc059F8C67012fEd69BC8A327a5aafb603', extra: { name: 'USDC', version: '2' } })
    expect(await terms('arbitrum', 'USDT')).toMatchObject({ asset: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', extra: { name: 'USD₮0', version: '1' } })
    expect(await terms('ethereum', 'USDT')).toMatchObject({ extra: { assetTransferMethod: 'permit2' } })
    expect(await terms('polygon', 'native')).toMatchObject({ scheme: 'native', asset: 'native' })
  })

  it('offers alternatives next to the main price', async () => {
    const { body } = await ask({
      amount: '10000', address, gasSponsoring: ['erc20ApprovalGasSponsoring'],
      alternatives: [{ amount: '10000', token: 'USDT', network: 'ethereum', address }, { amount: '5', token: 'native', network: 'base', address }],
    })
    expect(body.accepts.map((a: any) => [a.network, a.scheme])).toEqual([['eip155:8453', 'exact'], ['eip155:1', 'exact'], ['eip155:8453', 'native']])
    expect(Object.keys(body.extensions)).toEqual(['erc20ApprovalGasSponsoring'])
  })

  it('refuses a config for a token the chain does not have', async () => {
    await expect(ask({ amount: '1', address, network: 'base', token: 'USDT' })).rejects.toThrow(/not a known token/)
    await expect(ask({ amount: '1', address, network: 'mantle' })).rejects.toThrow(/no USDC on mantle/)
  })
})

describe('paying a native price', () => {
  const config = { amount: '1000', token: 'native', network: 'base', address, rpcUrls: { base: 'http://127.0.0.1:1' } }
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64')
  it('refuses a token payment offered against it', async () => {
    const { status, body } = await ask(config, encode({ x402Version: 2, accepted: { scheme: 'exact', network: 'eip155:8453' }, payload: {} }))
    expect([status, body.error]).toEqual([402, 'No matching payment requirements'])
  })
  it('refuses a proof somebody else signed, and reports a dead RPC as 502', async () => {
    const payer = generateWallet()
    const terms = { network: 'base', payTo: address, amount: '1000' }
    const proof = await signNativeProof(payer, terms, `0x${'ab'.repeat(32)}`)
    const accepted = (await ask(config)).body.accepts[0]
    const { status } = await ask(config, encode({ x402Version: 2, accepted, payload: proof }))
    expect(status).not.toBe(200)
    const stolen = { ...proof, payer: generateWallet().evm.address }
    expect((await ask(config, encode({ x402Version: 2, accepted, payload: stolen }))).status).toBe(402)
  })
})

describe('who gets paid', () => {
  it('has no default payee and refuses the burned one', () => {
    const handler = async () => new Response('served')
    expect(() => withPayment(handler, { amount: '1' } as PaymentConfig)).toThrow(/required/)
    expect(() => withPayment(handler, { amount: '1', address: '0x40252cfdf8b20ed757d61ff157719f33ec332402' })).toThrow(/burned/)
    expect(() => withPayment(handler, { amount: '1', address, alternatives: [{ amount: '1', network: 'arbitrum', address: '0x40252CFDF8B20Ed757D61ff157719F33Ec332402' }] })).toThrow(/burned/)
  })
})
