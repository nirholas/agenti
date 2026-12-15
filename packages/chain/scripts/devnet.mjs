// Starts a local Nitro node running Agenti Chain's configuration and deploys Permit2, the x402 contracts and a test dollar.
// usage: pnpm devnet [stop]
import { execFileSync } from 'node:child_process'
import { createPublicClient, createWalletClient, http } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { AGENTI_CHAIN_ID, DEVNET_ACCOUNT, TEST_USD_INIT_CODE, agentiDevnet, deployCanonicalContracts, devnetDockerArgs, zeroDataPrice } from '../dist/index.js'

export const RPC = 'http://127.0.0.1:18547'

export function stop() {
  try { execFileSync('docker', ['rm', '-f', 'agenti-devnet'], { stdio: 'ignore' }) } catch { /* not running */ }
}

export async function start() {
  stop()
  execFileSync('docker', devnetDockerArgs(), { stdio: ['ignore', 'ignore', 'inherit'] })
  const reader = createPublicClient({ chain: agentiDevnet, transport: http(RPC), pollingInterval: 50 })
  const writer = createWalletClient({ account: privateKeyToAccount(DEVNET_ACCOUNT.privateKey), chain: agentiDevnet, transport: http(RPC) })
  for (let i = 0; ; i++) {
    try {
      if ((await reader.getChainId()) === AGENTI_CHAIN_ID) break
    } catch (err) {
      if (i > 60) throw new Error('The devnet did not answer within 60 seconds; see: docker logs agenti-devnet', { cause: err })
    }
    await new Promise((r) => setTimeout(r, 1000))
  }
  await zeroDataPrice(reader, writer)
  const contracts = await deployCanonicalContracts(reader, writer)
  const receipt = await reader.waitForTransactionReceipt({ hash: await writer.deployContract({ abi: [], bytecode: TEST_USD_INIT_CODE }) })
  if (receipt.status !== 'success' || !receipt.contractAddress) throw new Error('TestUSD deployment failed')
  return { reader, writer, contracts, testUsd: receipt.contractAddress }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.argv[2] === 'stop') {
    stop()
    console.log('devnet stopped')
  } else {
    const { contracts, testUsd } = await start()
    for (const c of contracts) console.log(`${c.name.padEnd(26)} ${c.address}`)
    console.log(`${'TestUSD (devnet only)'.padEnd(26)} ${testUsd}`)
    console.log(`\nRPC ${RPC}  chain ${AGENTI_CHAIN_ID}\nStop it with: pnpm devnet stop`)
  }
}
