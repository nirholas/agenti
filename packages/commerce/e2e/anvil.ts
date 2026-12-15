import { spawn } from 'node:child_process'
import { createServer, type AddressInfo } from 'node:net'
import { createTestClient, encodeAbiParameters, http, keccak256, pad, toHex, type Address } from 'viem'
import { generateEVMWallet, type EVMWallet } from '@agenti/core'
import { assertChain, readerFor, type EvmConnection } from '../src/common.js'

/** Circle's USDC on Base. `balanceAndBlacklistStates` of FiatTokenV2_2 is mapping slot 9. */
export const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' as const

async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  await new Promise((resolve) => server.close(resolve))
  return port
}

/** Starts a throwaway chain. With `fork`, it copies Base mainnet state and keeps all writes local. */
export async function startAnvil(options: { fork?: string; chainId: number }) {
  const port = await freePort()
  // A random mnemonic: the well-known anvil keys have code on public chains, so forks must not use them.
  const args = ['--port', String(port), '--chain-id', String(options.chainId), '--accounts', '1', '--mnemonic-random', '--silent']
  if (options.fork) args.push('--fork-url', options.fork, '--no-storage-caching')
  const child = spawn('anvil', args, { stdio: 'ignore' })
  const connection: EvmConnection = { chainId: options.chainId, rpcUrl: `http://127.0.0.1:${port}` }
  const reader = readerFor(connection)
  const test = createTestClient({ mode: 'anvil', chain: reader.chain, transport: http(connection.rpcUrl) })
  for (let i = 0; ; i++) {
    if (child.exitCode !== null) throw new Error('anvil did not start')
    if (await reader.getBlockNumber().then(() => true, () => false)) break
    if (i > 300) throw new Error('anvil did not answer')
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  // Never write to a chain this function did not start, for example when another process took the port first.
  await assertChain(reader, options.chainId)
  if (child.exitCode !== null) throw new Error(`Port ${port} is served by another process`)
  return {
    connection,
    reader,
    test,
    /** A new wallet with gas money. */
    async wallet(): Promise<EVMWallet> {
      const wallet = generateEVMWallet()
      await test.setBalance({ address: wallet.address, value: 10n ** 18n })
      return wallet
    },
    async giveUsdc(to: Address, amount: bigint): Promise<void> {
      const index = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [to, 9n]))
      await test.setStorageAt({ address: BASE_USDC, index, value: pad(toHex(amount), { size: 32 }) })
    },
    async sleep(seconds: number): Promise<void> {
      await test.increaseTime({ seconds })
      await test.mine({ blocks: 1 })
    },
    stop: () => void child.kill(),
  }
}

export type Anvil = Awaited<ReturnType<typeof startAnvil>>
