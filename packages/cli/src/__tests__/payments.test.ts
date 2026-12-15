import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { recoverTypedDataAddress } from 'viem'
import { generateEVMWallet, generateSolanaWallet } from '@agenti/core'
import { Keystore } from '../wallet/keystore.js'
import type { Session } from '../wallet/session.js'
import { runPay } from '../commands/pay.js'
import { parseSendWords, runSend } from '../commands/send.js'

const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
const SELLER = '0x209693Bc6afc0C5328bA36FaF03C514EF312287C'
const evm = generateEVMWallet()

let output: string[]
let notes: string[]
const note = (line: string): void => void notes.push(line)

function session(env: NodeJS.ProcessEnv = { AGENTI_EVM_PRIVATE_KEY: evm.privateKey }): Session {
  const never = () => Promise.reject(new Error('asked without a terminal'))
  return {
    env,
    keystore: new Keystore('/nonexistent'),
    terminal: { interactive: false, out: (line) => output.push(line), ask: never, askHidden: never },
  }
}

beforeEach(() => {
  output = []
  notes = []
})

describe('agenti pay', () => {
  let server: Server
  let url: string
  let price: string
  let priceAfterFirst: string | undefined
  let payments: { accepted: { amount: string }; payload: { signature: `0x${string}`; authorization: Record<string, string> } }[]
  let requests: { method?: string; body: string; header?: string }[]

  beforeAll(async () => {
    server = createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (c: Buffer) => chunks.push(c))
      req.on('end', () => {
        const custom = req.headers['x-custom']
        requests.push({ ...(req.method ? { method: req.method } : {}), body: Buffer.concat(chunks).toString(), ...(custom ? { header: String(custom) } : {}) })
        const payment = req.headers['payment-signature']
        if (req.url === '/free') return res.end('free')
        if (payment) {
          payments.push(JSON.parse(Buffer.from(String(payment), 'base64').toString()) as (typeof payments)[number])
          res.setHeader('PAYMENT-RESPONSE', Buffer.from(JSON.stringify({ success: true, transaction: '0xabc', network: 'eip155:8453' })).toString('base64'))
          return res.end('the report')
        }
        const amount = requests.length > 1 && priceAfterFirst ? priceAfterFirst : price
        const accepts = [{ scheme: 'exact', network: 'eip155:8453', asset: USDC, amount, payTo: SELLER, maxTimeoutSeconds: 60, extra: { name: 'USD Coin', version: '2' } }]
        res.statusCode = 402
        res.setHeader('PAYMENT-REQUIRED', Buffer.from(JSON.stringify({ x402Version: 2, resource: { url }, accepts })).toString('base64'))
        res.end('{}')
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/report`
  })
  afterAll(() => server.close())
  beforeEach(() => {
    price = '10000'
    priceAfterFirst = undefined
    payments = []
    requests = []
  })

  const signer = (payment: (typeof payments)[number]) => {
    const a = payment.payload.authorization
    return recoverTypedDataAddress({
      domain: { name: 'USD Coin', version: '2', chainId: 8453, verifyingContract: USDC },
      types: {
        TransferWithAuthorization: [
          { name: 'from', type: 'address' }, { name: 'to', type: 'address' }, { name: 'value', type: 'uint256' },
          { name: 'validAfter', type: 'uint256' }, { name: 'validBefore', type: 'uint256' }, { name: 'nonce', type: 'bytes32' },
        ],
      },
      primaryType: 'TransferWithAuthorization',
      message: {
        from: a['from'] as `0x${string}`, to: a['to'] as `0x${string}`, value: BigInt(a['value']!),
        validAfter: BigInt(a['validAfter']!), validBefore: BigInt(a['validBefore']!), nonce: a['nonce'] as `0x${string}`,
      },
      signature: payment.payload.signature,
    })
  }

  it('pays the price it showed and prints the response', async () => {
    expect(await runPay(session(), url, { max: '0.01', yes: true, data: '{"q":1}', header: ['X-Custom: a: b'] }, note)).toBe(0)
    expect(output).toEqual(['the report'])
    expect(notes.join('\n')).toContain('asks for 0.01 USDC on base')
    expect(payments).toHaveLength(1)
    expect(await signer(payments[0]!)).toBe(evm.address)
    expect(payments[0]!.payload.authorization).toMatchObject({ value: '10000', to: SELLER })
    expect(requests.every((r) => r.method === 'POST' && r.body === '{"q":1}' && r.header === 'a: b')).toBe(true)
    expect((output.join() + notes.join()).includes(evm.privateKey.slice(2))).toBe(false)
  })

  it('refuses a price over --max, and over $1 by default', async () => {
    price = '10001'
    await expect(runPay(session(), url, { max: '0.01', yes: true }, note)).rejects.toThrow('over the limit of $0.01')
    price = '1000001'
    await expect(runPay(session(), url, { yes: true }, note)).rejects.toThrow('over the limit of $1')
    expect(payments).toEqual([])
  })

  it('does not pay a price raised after it was confirmed, even within --max', async () => {
    priceAfterFirst = '20000'
    await expect(runPay(session(), url, { max: '1', yes: true }, note)).rejects.toThrow('refusing to pay')
    expect(payments).toEqual([])
  })

  it('signs nothing on --dry-run or without approval', async () => {
    expect(await runPay(session(), url, { dryRun: true }, note)).toBe(0)
    await expect(runPay(session(), url, {}, note)).rejects.toThrow('--yes')
    expect(payments).toEqual([])
  })

  it('prints a usable header without sending it', async () => {
    expect(await runPay(session(), url, { printHeader: true, yes: true }, note)).toBe(0)
    expect(payments).toEqual([])
    const [name, value] = output[0]!.split(': ')
    expect(name).toBe('PAYMENT-SIGNATURE')
    const response = await fetch(url, { headers: { [name!]: value! } })
    expect(await response.text()).toBe('the report')
    expect(await signer(payments[0]!)).toBe(evm.address)
  })

  it('needs a key for the chain the server charges on, and no key when the page is free', async () => {
    const solanaOnly = { AGENTI_SOLANA_PRIVATE_KEY: Buffer.from(generateSolanaWallet().privateKey).toString('hex') }
    await expect(runPay(session(solanaOnly), url, { yes: true }, note)).rejects.toThrow('no evm key')
    expect(await runPay(session({}), url.replace('/report', '/free'), {}, note)).toBe(0)
    expect(output).toEqual(['free'])
  })
})

describe('agenti send', () => {
  const to = generateEVMWallet().address

  it('reads the sentence form with or without "to"', () => {
    expect(parseSendWords(['5', 'USDC', 'to', to])).toEqual({ amount: '5', token: 'USDC', recipient: to })
    expect(parseSendWords(['0.5', 'SOL', 'agent.sol'])).toEqual({ amount: '0.5', token: 'SOL', recipient: 'agent.sol' })
    for (const words of [[], ['5', 'USDC'], ['5', 'USDC', 'to'], ['5', 'USDC', to, to], ['5', 'USDC', 'to', to, 'now']]) {
      expect(() => parseSendWords(words)).toThrow('Use: agenti send')
    }
    for (const amount of ['-5', '1e3', '5,000', '$5', 'all', '0x5']) {
      expect(() => parseSendWords([amount, 'USDC', to])).toThrow('Invalid amount')
    }
  })

  it('shows the transfer and sends nothing on --dry-run or without approval', async () => {
    expect(await runSend(session(), ['5', 'USDC', 'to', to], { dryRun: true }, note)).toBe(0)
    expect(notes.join('\n')).toMatch(new RegExp(`Send +5 USDC\nFrom +environment keys \\(${evm.address}\\)\nTo +${to}\nNetwork Base`))
    await expect(runSend(session(), ['5', 'USDC', to], {}, note)).rejects.toThrow('--yes')
    expect(output).toEqual([])
  })

  it('stops on mistakes before asking for a key', async () => {
    const bad = (words: string[], options = {}) => runSend(session(), words, { yes: true, ...options }, note)
    await expect(bad(['5', 'USDC', to.slice(0, -1) + (to.endsWith('a') ? 'b' : 'a')])).rejects.toThrow(/checksum/)
    await expect(bad(['5', 'USDC', evm.address])).rejects.toThrow('the wallet you are sending from')
    await expect(bad(['0', 'USDC', to])).rejects.toThrow('more than zero')
    await expect(bad(['0.0000001', 'USDC', to])).rejects.toThrow('decimal places')
    await expect(bad(['5', 'DOGE', to])).rejects.toThrow('not a known token on base')
    await expect(bad(['5', 'USDC', generateSolanaWallet().address])).rejects.toThrow('no Solana key')
    await expect(bad(['5', 'USDC', to], { chain: 'solana' })).rejects.toThrow(/Solana key|not a solana address/)
    await expect(bad(['5', 'USDC', to], { chain: 'nochain' })).rejects.toThrow('Unknown chain')
    await expect(bad(['5', 'USDC', 'https://shop.test'])).rejects.toThrow('agenti pay')
  })
})
