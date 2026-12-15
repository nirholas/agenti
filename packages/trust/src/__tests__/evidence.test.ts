import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { encodeAbiParameters, encodeEventTopics, numberToHex, parseAbi } from 'viem'
import { verifyPayment } from '../evidence.js'
import { encodeBase58, SOLANA_MAINNET } from '../wallet.js'
import { STABLE_ASSETS } from '../assets.js'
import { newSigner, USDC } from './helpers.js'

let server: Server | undefined
afterEach(() => {
  server?.closeAllConnections()
  server?.close()
})

/** A JSON-RPC server with canned answers, so the real client code runs. */
async function rpc(answers: Record<string, unknown>): Promise<string> {
  server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      const { id, method } = JSON.parse(body) as { id: number; method: string }
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ jsonrpc: '2.0', id, result: answers[method] ?? null }))
    })
  })
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

const abi = parseAbi(['event Transfer(address indexed from, address indexed to, uint256 value)'])
const hash = `0x${'ab'.repeat(32)}`
const payer = newSigner().address as `0x${string}`
const payee = newSigner().address as `0x${string}`
const log = (token: string, from: `0x${string}`, to: `0x${string}`, value: bigint, i = 0) => ({
  address: token, topics: encodeEventTopics({ abi, eventName: 'Transfer', args: { from, to } }), data: encodeAbiParameters([{ type: 'uint256' }], [value]),
  blockNumber: '0x64', blockHash: hash, transactionHash: hash, transactionIndex: '0x0', logIndex: numberToHex(i), removed: false,
})
const evm = (logs: unknown[], over: { status?: string; head?: string } = {}) => rpc({
  eth_getTransactionReceipt: {
    transactionHash: hash, blockHash: hash, blockNumber: '0x64', status: over.status ?? '0x1', logs, from: payer, to: USDC, contractAddress: null,
    cumulativeGasUsed: '0x1', gasUsed: '0x1', effectiveGasPrice: '0x1', logsBloom: `0x${'0'.repeat(512)}`, transactionIndex: '0x0', type: '0x2',
  },
  eth_blockNumber: over.head ?? '0x70',
  eth_getBlockByHash: { number: '0x64', hash, timestamp: numberToHex(1_700_000_000), transactions: [] },
})
const claim = { network: 'eip155:8453', transaction: hash, payer, payee, asset: USDC }
const check = (url: string) => verifyPayment(claim, { rpcUrls: { 'eip155:8453': url } })

describe('EVM evidence', () => {
  it('takes the amount and time from the chain', async () => {
    const result = await check(await evm([log(USDC, payer, payee, 2_500_000n)]))
    expect(result).toMatchObject({ amount: 2_500_000n, usdMicros: 2_500_000n, paidAt: 1_700_000_000, symbol: 'USDC' })
  })

  it('refuses a token that only looks like a payment', async () => {
    await expect(check(await evm([log(newSigner().address, payer, payee, 10n ** 12n)]))).rejects.toThrow(/moved no USDC/)
  })

  it('refuses a transfer between other people', async () => {
    await expect(check(await evm([log(USDC, payer, newSigner().address as `0x${string}`, 5n)]))).rejects.toThrow(/moved no USDC/)
  })

  it('nets out money handed back in the same transaction', async () => {
    await expect(check(await evm([log(USDC, payer, payee, 500n), log(USDC, payee, payer, 500n, 1)]))).rejects.toThrow(/moved no USDC/)
  })

  it('refuses reverted and unconfirmed transactions', async () => {
    await expect(check(await evm([log(USDC, payer, payee, 5n)], { status: '0x0' }))).rejects.toThrow(/reverted/)
    await expect(check(await evm([log(USDC, payer, payee, 5n)], { head: '0x64' }))).rejects.toThrow(/confirmations/)
  })

  it('refuses unknown assets, test networks and self-payments before any request', async () => {
    await expect(verifyPayment({ ...claim, asset: newSigner().address })).rejects.toThrow(/not an accepted payment asset/)
    const sepolia = STABLE_ASSETS.find((a) => a.network === 'eip155:84532')!
    await expect(verifyPayment({ ...claim, network: sepolia.network, asset: sepolia.asset })).rejects.toThrow(/test network/)
    await expect(verifyPayment({ ...claim, payee: payer })).rejects.toThrow(/same wallet/)
  })
})

describe('Solana evidence', () => {
  const mint = STABLE_ASSETS.find((a) => a.network === SOLANA_MAINNET)!.asset
  const [from, to, other] = [1, 2, 3].map((n) => encodeBase58(new Uint8Array(32).fill(n))) as [string, string, string]
  const solanaClaim = { network: SOLANA_MAINNET, transaction: encodeBase58(new Uint8Array(64).fill(9)), payer: from, payee: to, asset: mint }
  const balance = (owner: string, amount: string) => ({ owner, mint, uiTokenAmount: { amount } })
  const run = async (meta: object) =>
    verifyPayment(solanaClaim, { rpcUrls: { [SOLANA_MAINNET]: await rpc({ getTransaction: { blockTime: 1_700_000_000, meta: { err: null, ...meta } } }) } })

  it('reads the balances of both named parties', async () => {
    const result = await run({ preTokenBalances: [balance(from, '1000')], postTokenBalances: [balance(from, '400'), balance(to, '600')] })
    expect(result.amount).toBe(600n)
  })

  it('does not credit money that came from someone else', async () => {
    await expect(run({ preTokenBalances: [balance(other, '1000')], postTokenBalances: [balance(other, '400'), balance(to, '600')] })).rejects.toThrow(/moved no USDC/)
  })

  it('refuses a failed transaction', async () => {
    await expect(run({ err: { InstructionError: [0, 'Custom'] } })).rejects.toThrow(/failed/)
  })
})
