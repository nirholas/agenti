/**
 * Runs `agenti send` and `agenti balance` against a local fork of Base, with the real USDC contract
 * and throwaway keys. Needs `anvil` on PATH and network access, so it is not part of `pnpm test`:
 *
 *   pnpm --filter @agenti/cli e2e
 */
import { afterAll, beforeAll, expect, it } from 'vitest'
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createPublicClient, encodeAbiParameters, erc20Abi, http, keccak256, numberToHex, parseEther } from 'viem'
import { base } from 'viem/chains'
import { generateEVMWallet } from '@agenti/core'
import { Keystore } from '../src/wallet/keystore.js'
import type { Session } from '../src/wallet/session.js'
import { runWalletAdd } from '../src/commands/wallet.js'
import { runBalance } from '../src/commands/balance.js'
import { runSend } from '../src/commands/send.js'

const PORT = 8571
const RPC = `http://127.0.0.1:${PORT}`
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
const client = createPublicClient({ chain: base, transport: http(RPC) })
const output: string[] = []
const notes: string[] = []
let anvil: ChildProcess
let home: string
let session: Session

async function rpc(method: string, params: unknown[]): Promise<void> {
  const response = await fetch(RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  const { error } = (await response.json()) as { error?: { message: string } }
  if (error) throw new Error(error.message)
}

beforeAll(async () => {
  process.env['AGENTI_RPC_BASE'] = RPC
  anvil = spawn('anvil', ['--fork-url', process.env['BASE_FORK_URL'] ?? 'https://mainnet.base.org', '--port', String(PORT), '--silent'], { stdio: 'ignore' })
  for (let i = 0; ; i++) {
    if (await client.getChainId().catch(() => undefined)) break
    if (i > 120) throw new Error('anvil did not start')
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'agenti-e2e-'))
  session = {
    env: { AGENTI_PASSPHRASE: 'only for this test' },
    keystore: new Keystore(home),
    terminal: {
      interactive: false,
      out: (line) => output.push(line),
      ask: () => Promise.reject(new Error('no terminal')),
      askHidden: () => Promise.reject(new Error('no terminal')),
    },
  }
  await runWalletAdd(session, 'my-agent')
}, 120_000)

afterAll(() => {
  anvil.kill()
  fs.rmSync(home, { recursive: true, force: true })
})

it('sends USDC and ETH from a stored wallet and reads the balances back', async () => {
  const from = session.keystore.get('my-agent').evmAddress as `0x${string}`
  const to = generateEVMWallet().address
  const say = (line: string): void => void notes.push(line)
  const usdcOf = (address: `0x${string}`) => client.readContract({ address: USDC, abi: erc20Abi, functionName: 'balanceOf', args: [address] })

  // With no gas money the command must fail, and nothing may move.
  await expect(runSend(session, ['5', 'USDC', 'to', to], { from: 'my-agent', yes: true }, say)).rejects.toThrow()
  expect(await usdcOf(to)).toBe(0n)

  // USDC keeps balances in storage slot 9.
  await rpc('anvil_setBalance', [from, numberToHex(parseEther('1'))])
  const slot = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [from, 9n]))
  await rpc('anvil_setStorageAt', [USDC, slot, numberToHex(12_000_000n, { size: 32 })])
  expect(await usdcOf(from)).toBe(12_000_000n)

  output.length = 0
  expect(await runSend(session, ['5.25', 'USDC', 'to', to], { from: 'my-agent', yes: true }, say)).toBe(0)
  expect(await usdcOf(to)).toBe(5_250_000n)
  expect(await usdcOf(from)).toBe(6_750_000n)
  expect(output[0]).toMatch(/^https:\/\/basescan\.org\/tx\/0x[0-9a-f]{64}$/)

  expect(await runSend(session, ['0.25', 'ETH', 'to', to], { from: 'my-agent', yes: true }, say)).toBe(0)
  expect(await client.getBalance({ address: to })).toBe(parseEther('0.25'))

  // More than the wallet holds: refused, balances unchanged.
  await expect(runSend(session, ['50', 'USDC', 'to', to], { from: 'my-agent', yes: true }, say)).rejects.toThrow()
  expect(await usdcOf(to)).toBe(5_250_000n)

  output.length = 0
  expect(await runBalance(session, to, { chain: 'base' }, say)).toBe(0)
  expect(output).toEqual(['0.25 ETH  base', '5.25 USDC  base'])
}, 180_000)
