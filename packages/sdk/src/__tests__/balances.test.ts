import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { encodeFunctionResult, multicall3Abi, numberToHex } from 'viem'
import { getAllBalances } from '../balances.js'

const ADDRESS = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
let server: Server
let base: string

// One JSON-RPC server for several chains, told apart by path.
const amounts: Record<string, bigint[]> = {
  '/base': [10n ** 18n, 1_500_000n],
  '/bsc': [0n, 0n, 2n * 10n ** 18n],
  '/arbitrum': [0n, 0n, 250_000n],
}
beforeAll(async () => {
  server = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => (body += chunk))
    req.on('end', () => {
      const { id } = JSON.parse(body) as { id: number }
      const values = amounts[req.url ?? '']
      res.setHeader('content-type', 'application/json')
      if (!values) {
        res.end(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message: 'out of service' } }))
        return
      }
      const result = encodeFunctionResult({
        abi: multicall3Abi,
        functionName: 'aggregate3',
        result: values.map((value) => ({ success: true, returnData: numberToHex(value, { size: 32 }) })),
      })
      res.end(JSON.stringify({ jsonrpc: '2.0', id, result }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => new Promise((resolve) => server.close(resolve)))
const rpcUrls = () => ({ base: `${base}/base`, bsc: `${base}/bsc`, arbitrum: `${base}/arbitrum`, polygon: `${base}/down` })

describe('getAllBalances', () => {
  it('adds up one symbol across chains with different decimals', async () => {
    const report = await getAllBalances({ evmAddress: ADDRESS, chains: ['base', 'bsc', 'arbitrum'], rpcUrls: rpcUrls() })
    expect(report.errors).toEqual([])
    expect(report.totals).toEqual({ ETH: '1', USDC: '1.5', USDT: '2.25' })
    expect(report.balances.map((b) => `${b.chain} ${b.token} ${b.amount}`)).toEqual(['base ETH 1', 'base USDC 1.5', 'bsc USDT 2', 'arbitrum USDT 0.25'])
  })

  it('reports a chain it could not read instead of showing zero', async () => {
    const report = await getAllBalances({ evmAddress: ADDRESS, chains: ['base', 'polygon'], rpcUrls: rpcUrls(), includeZero: true })
    expect(report.errors).toHaveLength(1)
    expect(report.errors[0]).toMatchObject({ chain: 'polygon' })
    expect(report.balances.some((b) => b.chain === 'polygon')).toBe(false)
  })

  it('filters by token and needs an address', async () => {
    const report = await getAllBalances({ evmAddress: ADDRESS, chains: ['base'], tokens: ['usdc'], rpcUrls: rpcUrls() })
    expect(report.balances.map((b) => b.token)).toEqual(['USDC'])
    await expect(getAllBalances({})).rejects.toThrow(/needs evmAddress/)
  })
})
