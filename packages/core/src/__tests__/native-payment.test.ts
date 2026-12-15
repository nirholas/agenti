import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { numberToHex } from 'viem'
import { Transaction, SystemProgram, PublicKey, Keypair } from '@solana/web3.js'
import {
  generateEVMWallet, generateSolanaWallet, MemoryReplayStore, signNativeProof,
  verifyNativePayment, settleNativePayment,
} from '../index.js'

// A JSON-RPC server holding one chain's worth of state, so the real viem and
// web3.js clients run end to end without a network.
const state: Record<string, unknown> = {}
let server: Server
let url: string

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => (body += chunk))
    req.on('end', () => {
      const call = JSON.parse(body) as { id: number; method: string }
      const value = state[call.method]
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(value instanceof Error
        ? { jsonrpc: '2.0', id: call.id, error: { code: -32603, message: value.message } }
        : { jsonrpc: '2.0', id: call.id, result: value ?? null }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => new Promise((resolve) => server.close(resolve)))
beforeEach(() => { for (const key of Object.keys(state)) delete state[key] })

const NOW = 1_800_000_000
const now = () => NOW * 1000
const HASH = `0x${'ab'.repeat(32)}` as const
const BLOCK = `0x${'cd'.repeat(32)}` as const
const payer = generateEVMWallet()
const seller = generateEVMWallet()
const terms = { network: 'eip155:8453', payTo: seller.address, amount: '1000' }

function evmChain(over: { value?: bigint; from?: string; to?: string | null; status?: string; age?: number; head?: bigint } = {}) {
  const common = { blockHash: BLOCK, blockNumber: '0x64', transactionIndex: '0x0', from: over.from ?? payer.address, to: over.to === undefined ? seller.address : over.to }
  state['eth_getTransactionByHash'] = {
    ...common, hash: HASH, type: '0x2', chainId: '0x2105', nonce: '0x0', gas: '0x5208', input: '0x',
    maxFeePerGas: '0x1', maxPriorityFeePerGas: '0x1', value: numberToHex(over.value ?? 1000n), accessList: [], v: '0x0', r: '0x1', s: '0x1',
  }
  state['eth_getTransactionReceipt'] = {
    ...common, transactionHash: HASH, status: over.status ?? '0x1', logs: [], logsBloom: `0x${'00'.repeat(256)}`,
    cumulativeGasUsed: '0x5208', gasUsed: '0x5208', effectiveGasPrice: '0x1', contractAddress: null, type: '0x2',
  }
  state['eth_blockNumber'] = numberToHex(over.head ?? 100n)
  state['eth_getBlockByHash'] = { number: '0x64', hash: BLOCK, timestamp: numberToHex(NOW - (over.age ?? 5)), transactions: [] }
}
const opts = () => ({ rpcUrls: { base: url }, now, replay: new MemoryReplayStore(now) })

describe('native EVM payments', () => {
  it('accepts a matching transfer, once', async () => {
    evmChain()
    const proof = await signNativeProof({ evm: payer }, terms, HASH)
    const options = opts()
    const results = await Promise.all([1, 2, 3].map(() => settleNativePayment(proof, terms, options)))
    expect(results.filter((r) => r.valid)).toHaveLength(1)
    expect(await verifyNativePayment(proof, terms, options)).toEqual({ valid: false, error: 'Payment transaction already used' })
  })

  it('refuses a proof signed by anyone but the payer', async () => {
    evmChain()
    const thief = generateEVMWallet()
    const stolen = { ...(await signNativeProof({ evm: thief }, terms, HASH)), payer: payer.address }
    expect(await verifyNativePayment(stolen, terms, opts())).toMatchObject({ valid: false, error: /not signed by the payer/ })
    const honest = await signNativeProof({ evm: thief }, terms, HASH)
    expect(await verifyNativePayment(honest, terms, opts())).toMatchObject({ valid: false, error: /did not send/ })
  })

  it('refuses a proof made for another price or seller', async () => {
    evmChain({ value: 5000n })
    const proof = await signNativeProof({ evm: payer }, terms, HASH)
    expect(await verifyNativePayment(proof, { ...terms, amount: '5000' }, opts())).toMatchObject({ valid: false, error: /not signed/ })
  })

  it.each([
    ['too little', { value: 999n }, /Insufficient/],
    ['the wrong recipient', { to: payer.address }, /recipient/],
    ['a contract creation', { to: null }, /recipient/],
    ['a reverted transaction', { status: '0x0' }, /failed/],
    ['an old payment', { age: 901 }, /limit is 900/],
  ])('refuses %s', async (_name, over, error) => {
    evmChain(over)
    const proof = await signNativeProof({ evm: payer }, terms, HASH)
    expect(await verifyNativePayment(proof, terms, opts())).toMatchObject({ valid: false, error })
  })

  it('waits for the confirmations asked for', async () => {
    evmChain({ head: 101n })
    const proof = await signNativeProof({ evm: payer }, terms, HASH)
    expect(await verifyNativePayment(proof, terms, { ...opts(), confirmations: 3 })).toMatchObject({ valid: false, error: /2 of 3/ })
    expect(await verifyNativePayment(proof, terms, { ...opts(), confirmations: 2 })).toMatchObject({ valid: true })
  })

  it('reports an RPC outage as an outage', async () => {
    evmChain()
    state['eth_getTransactionByHash'] = new Error('down')
    const proof = await signNativeProof({ evm: payer }, terms, HASH)
    await expect(verifyNativePayment(proof, terms, opts())).rejects.toThrow(/RPC error on base/)
  })
})

describe('native Solana payments', () => {
  const buyer = generateSolanaWallet()
  const shop = generateSolanaWallet()
  const solTerms = { network: 'solana', payTo: shop.address, amount: '5000000' }
  const signature = '5'.repeat(88)

  function solanaChain(received: number, spent = received + 5000, age = 5) {
    const tx = new Transaction({ feePayer: new PublicKey(buyer.address), blockhash: PublicKey.default.toBase58(), lastValidBlockHeight: 1 })
      .add(SystemProgram.transfer({ fromPubkey: new PublicKey(buyer.address), toPubkey: new PublicKey(shop.address), lamports: 1 }))
    tx.sign(Keypair.fromSecretKey(buyer.privateKey))
    const message = tx.compileMessage()
    state['getTransaction'] = {
      slot: 1, blockTime: NOW - age, version: 'legacy',
      transaction: {
        signatures: [signature],
        message: {
          accountKeys: message.accountKeys.map((k) => k.toBase58()), header: message.header,
          instructions: message.instructions, recentBlockhash: message.recentBlockhash,
        },
      },
      meta: { err: null, fee: 5000, preBalances: [1e9, 0, 1], postBalances: [1e9 - spent, received, 1], logMessages: [], innerInstructions: [], preTokenBalances: [], postTokenBalances: [] },
    }
  }
  const options = () => ({ rpcUrls: { solana: url }, now, replay: new MemoryReplayStore(now) })

  it('accepts a matching transfer, once', async () => {
    solanaChain(5_000_000)
    const proof = await signNativeProof({ solana: buyer }, solTerms, signature)
    const shared = options()
    expect(await settleNativePayment(proof, solTerms, shared)).toMatchObject({ valid: true, payer: buyer.address })
    expect(await settleNativePayment(proof, solTerms, shared)).toMatchObject({ valid: false, error: /already used/ })
  })

  it('refuses a short, stale or stolen payment', async () => {
    const proof = await signNativeProof({ solana: buyer }, solTerms, signature)
    solanaChain(4_999_999)
    expect(await verifyNativePayment(proof, solTerms, options())).toMatchObject({ valid: false, error: /Insufficient/ })
    solanaChain(5_000_000, 5_005_000, 901)
    expect(await verifyNativePayment(proof, solTerms, options())).toMatchObject({ valid: false, error: /limit is 900/ })
    solanaChain(5_000_000)
    const thief = await signNativeProof({ solana: generateSolanaWallet() }, solTerms, signature)
    expect(await verifyNativePayment({ ...thief, payer: buyer.address }, solTerms, options())).toMatchObject({ valid: false, error: /not signed/ })
    expect(await verifyNativePayment(thief, solTerms, options())).toMatchObject({ valid: false, error: /did not send/ })
  })
})
