import { describe, expect, it } from 'vitest'
import { privateKeyToAccount } from 'viem/accounts'
import { generateWallet } from '@agenti/core'
import { CHAINS, claimNonce, createFacilitator, getChain, settle } from '../index.js'
import { checkAsset } from '../chains.js'

const payer = generateWallet().evm
const shop = generateWallet().evm.address
const base = getChain('base')!

async function authorization(chain = base, over: { to?: string; value?: string } = {}) {
  const token = chain.tokens[0]!
  const now = Math.floor(Date.now() / 1000)
  const message = {
    from: payer.address, to: (over.to ?? shop) as `0x${string}`, value: over.value ?? '1000',
    validAfter: '0', validBefore: String(now + 300), nonce: `0x${crypto.randomUUID().replace(/-/g, '').padEnd(64, '0')}` as const,
  }
  const signature = await privateKeyToAccount(payer.privateKey).signTypedData({
    domain: { ...token.domain!, chainId: chain.viemChain.id, verifyingContract: token.address as `0x${string}` },
    types: { TransferWithAuthorization: [
      { name: 'from', type: 'address' }, { name: 'to', type: 'address' }, { name: 'value', type: 'uint256' },
      { name: 'validAfter', type: 'uint256' }, { name: 'validBefore', type: 'uint256' }, { name: 'nonce', type: 'bytes32' },
    ] },
    primaryType: 'TransferWithAuthorization',
    message: { ...message, value: BigInt(message.value), validAfter: 0n, validBefore: BigInt(message.validBefore) },
  })
  return { signature, authorization: message }
}
const terms = (chain = base) => ({ scheme: 'exact', network: chain.caip2, asset: chain.tokens[0]!.address, payTo: shop, amount: '1000' })
const post = async (path: string, body: unknown, config = {}) => {
  const res = await createFacilitator(config).request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { status: res.status, body: (await res.json()) as any }
}

describe('facilitator', () => {
  it('covers the whole registry and only settles known tokens', () => {
    expect(CHAINS.length).toBeGreaterThan(20)
    expect(checkAsset(base, generateWallet().evm.address)).toMatch(/Unsupported asset/)
    expect(checkAsset(getChain('ethereum')!, '0xdAC17F958D2ee523a2206206994597C13D831ec7')).toMatch(/Permit2/)
  })

  it('verifies with the domain of the chain, in both body shapes', async () => {
    const monad = getChain('monad')!
    const payload = await authorization(monad)
    const own = await post('/verify', { payment: { x402Version: 2, scheme: 'exact', network: monad.caip2, payload }, requirements: terms(monad) })
    expect([own.status, own.body.valid]).toEqual([200, true])
    const standard = await post('/verify', { x402Version: 2, paymentPayload: { x402Version: 2, accepted: terms(monad), payload }, paymentRequirements: terms(monad) })
    expect(standard.body).toMatchObject({ isValid: true, payer: payer.address })
  })

  it('answers a bad payment with 400 in its own shape and 200 in the standard one', async () => {
    const payload = await authorization(base, { value: '999' })
    const payment = { x402Version: 2, scheme: 'exact', network: base.caip2, payload }
    expect(await post('/verify', { payment, requirements: terms() })).toMatchObject({ status: 400, body: { valid: false, error: 'Insufficient payment amount' } })
    expect(await post('/verify', { paymentPayload: payment, paymentRequirements: terms() })).toMatchObject({ status: 200, body: { isValid: false, invalidReason: 'Insufficient payment amount' } })
  })

  it('never broadcasts a payment made out to somebody else', async () => {
    const payload = await authorization(base, { to: generateWallet().evm.address })
    // The RPC is unreachable: reaching it at all would surface a different error.
    const facilitator = { settlerPrivateKey: generateWallet().evm.privateKey, rpcUrls: { [base.caip2]: 'http://127.0.0.1:1' } }
    const result = await settle({ x402Version: 2, scheme: 'exact', network: base.caip2, payload }, terms(), { facilitator })
    expect(result).toEqual({ settled: false, error: 'Payment recipient mismatch' })
  })

  it('does not accept a native transfer for a token price, or the reverse', async () => {
    const native = { x402Version: 2, scheme: 'native' as const, network: base.caip2, payload: { transaction: '0x', payer: payer.address, proof: '0x' } }
    expect(await settle(native, terms())).toMatchObject({ settled: false, error: expect.stringMatching(/Scheme mismatch/) })
    const token = { x402Version: 2, scheme: 'exact', network: base.caip2, payload: await authorization() }
    expect(await settle(token, { ...terms(), scheme: 'native', asset: 'native' })).toMatchObject({ settled: false, error: expect.stringMatching(/Scheme mismatch/) })
  })

  it('advertises only what it can do', async () => {
    const read = async (config = {}) => (await (await createFacilitator(config).request('/supported')).json()) as any
    const readOnly = await read()
    expect(readOnly.kinds.every((k: any) => k.scheme === 'native')).toBe(true)
    expect(readOnly.extensions).toEqual([])
    const settlerPrivateKey = generateWallet().evm.privateKey
    expect((await read({ settlerPrivateKey })).extensions).toEqual(['eip2612GasSponsoring'])
    expect((await read({ settlerPrivateKey, sponsorApprovals: { maxGasWei: '1' } })).extensions).toContain('erc20ApprovalGasSponsoring')
  })

  it('lets one caller claim a nonce', () => {
    const expiry = BigInt(Math.floor(Date.now() / 1000) + 60)
    expect([1, 2, 3].map(() => claimNonce(shop, 'signature', expiry))).toEqual([true, false, false])
  })
})
