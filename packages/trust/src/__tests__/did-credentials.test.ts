import { generateKeyPairSync } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { issuePaymentCredential, verifyPaymentCredential } from '../credentials.js'
import { buildWebDidDocument, createDidResolver, walletDid, webDid, webDidUrl } from '../did.js'
import { decodeBase58, SOLANA_MAINNET, solanaSigner } from '../wallet.js'
import { ledger, newSigner, payment } from './helpers.js'

describe('DIDs', () => {
  it('derives a did:pkh document without a network call', async () => {
    const did = walletDid(newSigner().address, 'eip155:8453')
    const { didDocument } = await createDidResolver().resolve(did)
    expect(didDocument?.id).toBe(did)
    expect(didDocument?.verificationMethod?.[0]).toMatchObject({ type: 'EcdsaSecp256k1RecoveryMethod2020', blockchainAccountId: did.slice('did:pkh:'.length) })
  })

  it('maps did:web to its URL', () => {
    expect(webDidUrl('did:web:agent.example')).toBe('https://agent.example/.well-known/did.json')
    expect(webDidUrl('did:web:agent.example%3A8443:bots:a')).toBe('https://agent.example:8443/bots/a/did.json')
    expect(webDid('https://agent.example:8443/bots/a')).toBe('did:web:agent.example%3A8443:bots:a')
    for (const bad of ['did:web:', 'did:web:a.example/..', 'did:web:a.example:%2e%2e', 'did:web:a.example:x%2Fy', 'did:web:u@a.example']) expect(() => webDidUrl(bad), bad).toThrow()
  })

  it('rejects a did:web document that names another id', async () => {
    const did = 'did:web:agent.example'
    const document = buildWebDidDocument({ did, accounts: [`eip155:8453:${newSigner().address}`] })
    const resolve = (json: unknown) => createDidResolver({ fetchJson: async (url) => ({ url, json }) }).resolve(did)
    expect((await resolve(document)).didDocument?.id).toBe(did)
    expect((await resolve({ ...document, id: 'did:web:evil.example' })).didResolutionMetadata.error).toBe('notFound')
  })

  it('reports an invalid DID as data, not an exception', async () => {
    expect((await createDidResolver().resolve('did:pkh:eip155:1:0x12')).didResolutionMetadata.error).toBe('invalidDid')
  })
})

describe('payment credentials', () => {
  const evmPrivateKey = generatePrivateKey()
  const agent = privateKeyToAccount(evmPrivateKey).address

  it('issues and verifies on an EVM wallet with ES256K-R', async () => {
    const paid = payment(newSigner().address, agent)
    const jwt = await issuePaymentCredential({ key: { evmPrivateKey }, payments: [paid] })
    expect(JSON.parse(Buffer.from(jwt.split('.')[0]!, 'base64url').toString())).toMatchObject({ alg: 'ES256K-R' })
    const result = await verifyPaymentCredential(jwt, { verifyPayment: ledger(paid) })
    expect(result).toMatchObject({ address: agent, did: `did:pkh:eip155:8453:${agent}`, payments: [paid] })
  })

  it('issues and verifies on a Solana wallet with EdDSA', async () => {
    const seed = generateKeyPairSync('ed25519').privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(16)
    const { address } = solanaSigner(seed)
    const solanaSecretKey = Uint8Array.from([...seed, ...decodeBase58(address)!])
    const paid = payment(solanaSigner(new Uint8Array(32).fill(3)).address, address, { network: SOLANA_MAINNET })
    const jwt = await issuePaymentCredential({ key: { solanaSecretKey }, payments: [paid] })
    expect((await verifyPaymentCredential(jwt, { verifyPayment: ledger(paid) })).address).toBe(address)
  })

  it('refuses payments the chain does not confirm, and wrong amounts', async () => {
    const paid = payment(newSigner().address, agent)
    const jwt = await issuePaymentCredential({ key: { evmPrivateKey }, payments: [{ ...paid, amount: 10n ** 9n }] })
    await expect(verifyPaymentCredential(jwt, { verifyPayment: ledger() })).rejects.toThrow(/not on chain/)
    await expect(verifyPaymentCredential(jwt, { verifyPayment: ledger(paid) })).rejects.toThrow(/the credential says/)
  })

  it('refuses other people\'s payments, duplicates, expiry and tampering', async () => {
    const paid = payment(newSigner().address, agent)
    await expect(issuePaymentCredential({ key: { evmPrivateKey }, payments: [payment(newSigner().address, newSigner().address)] })).rejects.toThrow(/took no part/)
    const twice = await issuePaymentCredential({ key: { evmPrivateKey }, payments: [paid, paid] })
    await expect(verifyPaymentCredential(twice, { verifyPayment: ledger(paid) })).rejects.toThrow(/listed twice/)
    const expired = await issuePaymentCredential({ key: { evmPrivateKey }, payments: [paid], expiresInSeconds: 10, now: Math.floor(Date.now() / 1000) - 60 })
    await expect(verifyPaymentCredential(expired, { verifyPayment: ledger(paid) })).rejects.toThrow(/expired/)
    const [h, p, s] = (await issuePaymentCredential({ key: { evmPrivateKey }, payments: [paid] })).split('.') as [string, string, string]
    const claims = JSON.parse(Buffer.from(p, 'base64url').toString())
    claims.exp += 1
    await expect(verifyPaymentCredential([h, Buffer.from(JSON.stringify(claims)).toString('base64url'), s].join('.'), { verifyPayment: ledger(paid) })).rejects.toThrow()
  })
})
