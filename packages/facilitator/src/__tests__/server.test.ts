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
// Offline unless a test says otherwise: simulation would ask a real RPC.
const post = async (path: string, body: unknown, config: Parameters<typeof createFacilitator>[0] = { simulate: false }) => {
  const res = await createFacilitator(config).request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) })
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
    expect(await post('/verify', { paymentPayload: payment, paymentRequirements: terms() })).toMatchObject({ status: 200, body: { isValid: false, invalidReason: 'invalid_exact_evm_payload_authorization_value_mismatch', invalidMessage: 'Insufficient payment amount' } })
  })

  it('never verifies a payment to the burned payee', async () => {
    const burned = '0x40252CFDF8B20Ed757D61ff157719F33Ec332402'
    const req = { ...terms(), payTo: burned }
    const payment = { x402Version: 2, accepted: req, payload: await authorization(base, { to: burned }) }
    expect((await post('/verify', { x402Version: 2, paymentPayload: payment, paymentRequirements: req })).body).toMatchObject({ isValid: false, invalidReason: 'invalid_payment_requirements' })
  })

  it('takes exactly the amount, not more', async () => {
    const payment = { x402Version: 2, accepted: terms(), payload: await authorization(base, { value: '1001' }) }
    expect((await post('/verify', { x402Version: 2, paymentPayload: payment, paymentRequirements: terms() })).body).toMatchObject({ isValid: false, invalidReason: 'invalid_exact_evm_payload_authorization_value_mismatch' })
  })

  it('refuses x402 version 1 and malformed bodies without crashing', async () => {
    const payload = await authorization()
    const v1 = await post('/verify', { x402Version: 1, paymentPayload: { x402Version: 1, scheme: 'exact', network: 'base', payload }, paymentRequirements: terms() })
    expect(v1).toMatchObject({ status: 200, body: { isValid: false, invalidReason: 'invalid_x402_version' } })
    for (const body of ['{not json', '[]', JSON.stringify({ x402Version: 2, paymentPayload: 1, paymentRequirements: 'x' }), JSON.stringify({ x402Version: 2, paymentPayload: { x402Version: 2, accepted: terms(), payload: {} }, paymentRequirements: terms() })]) {
      const res = await post('/verify', body)
      expect(res.status, body).toBeLessThan(500)
      expect(res.body.isValid, body).toBe(false)
    }
    const settled = await post('/settle', '{not json')
    expect(settled).toMatchObject({ status: 400, body: { success: false, transaction: '' } })
  })

  it('asks the chain whether the payer can pay, and fails closed when it cannot ask', async () => {
    const { createServer } = await import('node:http')
    const { encodeErrorResult, parseAbi } = await import('viem')
    // A JSON-RPC node where every eth_call reverts the way USDC does for an empty wallet.
    const data = encodeErrorResult({ abi: parseAbi(['error Error(string)']), errorName: 'Error', args: ['ERC20: transfer amount exceeds balance'] })
    const rpc = createServer((req, res) => {
      let raw = ''
      req.on('data', (c: Buffer) => { raw += c.toString() })
      req.on('end', () => {
        const { id, method } = JSON.parse(raw) as { id: number; method: string }
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify(method === 'eth_chainId' ? { jsonrpc: '2.0', id, result: '0x2105' } : { jsonrpc: '2.0', id, error: { code: 3, message: 'execution reverted: ERC20: transfer amount exceeds balance', data } }))
      })
    })
    await new Promise<void>((r) => rpc.listen(0, '127.0.0.1', r))
    const url = `http://127.0.0.1:${(rpc.address() as { port: number }).port}`
    const body = { x402Version: 2, paymentPayload: { x402Version: 2, accepted: terms(), payload: await authorization() }, paymentRequirements: terms() }
    try {
      expect((await post('/verify', body, { rpcUrls: { [base.caip2]: url } })).body).toMatchObject({ isValid: false, invalidReason: 'insufficient_funds' })
    } finally {
      await new Promise<void>((r) => rpc.close(() => r()))
    }
    const down = await post('/verify', body, { rpcUrls: { [base.caip2]: 'http://127.0.0.1:1' } })
    expect(down.body).toMatchObject({ isValid: false, invalidReason: 'unexpected_verify_error' })
  })

  it('never broadcasts a payment made out to somebody else', async () => {
    const payload = await authorization(base, { to: generateWallet().evm.address })
    // The RPC is unreachable: reaching it at all would surface a different error.
    const facilitator = { settlerPrivateKey: generateWallet().evm.privateKey, rpcUrls: { [base.caip2]: 'http://127.0.0.1:1' } }
    const result = await settle({ x402Version: 2, scheme: 'exact', network: base.caip2, payload }, terms(), { facilitator })
    expect(result).toEqual({ settled: false, error: 'Payment recipient mismatch', reason: 'invalid_exact_evm_payload_recipient_mismatch' })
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
    const funded = await read({ settlerPrivateKey, networks: [base.caip2] })
    expect(funded.kinds.filter((k: any) => k.scheme === 'exact').map((k: any) => k.network)).toEqual([base.caip2])
  })

  it('lets one caller claim a nonce', () => {
    const expiry = BigInt(Math.floor(Date.now() / 1000) + 60)
    expect([1, 2, 3].map(() => claimNonce(shop, 'signature', expiry))).toEqual([true, false, false])
  })
})
