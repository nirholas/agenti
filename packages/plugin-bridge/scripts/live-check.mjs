// Read-only checks against live services. Signs nothing and sends nothing to a mainnet.
//   node scripts/live-check.mjs
// With a local fork it also runs the source leg of a Base to Arbitrum transfer:
//   anvil --fork-url https://mainnet.base.org --port 28455
//   node scripts/live-check.mjs http://127.0.0.1:28455
import { Connection } from '@solana/web3.js'
import { createTestClient, encodeAbiParameters, erc20Abi, http, keccak256, parseEther, publicActions, toHex } from 'viem'
import { base } from 'viem/chains'
import { generateWallet } from '@agenti/core'
import { BridgeProvider, checkTransaction } from '../dist/index.js'

const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
const USDC_ARB = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831'
const solana = new Connection('https://api.mainnet-beta.solana.com', 'confirmed')
const wallet = generateWallet()

// 1. Quote 5 USDC on Base for a public wallet that holds SOL, then simulate LI.FI's transaction unsigned.
const slot = await solana.getSlot('finalized')
const block = await solana.getBlock(slot - 5, { maxSupportedTransactionVersion: 1, transactionDetails: 'accounts', rewards: false })
let holder
for (const { transaction } of block.transactions) {
  const key = transaction.accountKeys[0].pubkey
  const info = await solana.getAccountInfo(key).catch(() => null)
  if (info && info.lamports > 2e9 && info.data.length === 0) { holder = key.toBase58(); break }
  await new Promise((r) => setTimeout(r, 300))
}
const provider = new BridgeProvider()
const quote = await provider.quote({ from: { chain: 'solana', token: 'native' }, to: { chain: 'base', token: USDC, amount: 5_000_000n }, owner: { solana: holder, evm: wallet.evm.address } })
console.log('SOL to USDC on Base:', { route: quote.raw.lifi.tool, maxLamports: quote.amountIn, minUsdc: quote.minAmountOut, seconds: quote.estimatedSeconds })
const limits = { owner: holder, token: 'native', maxSpend: quote.amountIn, maxFeeLamports: 0n }
const guard = (l) => checkTransaction(solana, quote.raw.lifi.transactionRequest.data, l).then(() => 'allowed', (e) => e.message)
console.log('guard at the quoted maximum:', await guard(limits))
console.log('guard at half of it:', await guard({ ...limits, maxSpend: quote.amountIn / 2n }))

// 2. Read what a finished transfer delivered. The hash is the example in LI.FI's status documentation.
const example = { hash: '0x1f61dc6a35bdf60c1d1d5fe9bf983667c13afbc9d00d7d8d62a6720bb1aff20a', fromChain: 999 }
const status = await (await fetch(`https://li.quest/v1/status?txHash=${example.hash}&fromChain=${example.fromChain}`)).json()
const arrived = await provider.received('base', status.receiving.txHash, status.toAddress, status.receiving.token.address)
console.log('finished transfer:', { status: status.status, reported: status.receiving.amount, onChain: arrived })

// 3. Source leg on a local fork. The destination can never arrive, so this must end as "pending".
const rpc = process.argv[2]
if (rpc) {
  if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(rpc)) throw new Error('Pass the URL of a local anvil fork')
  const test = createTestClient({ chain: base, mode: 'anvil', transport: http(rpc) }).extend(publicActions)
  const me = wallet.evm.address
  await test.setBalance({ address: me, value: parseEther('1') })
  // Circle's USDC keeps balances in mapping slot 9.
  await test.setStorageAt({ address: USDC, index: keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [me, 9n])), value: toHex(20_000_000n, { size: 32 }) })
  const balance = () => test.readContract({ address: USDC, abi: erc20Abi, functionName: 'balanceOf', args: [me] })
  const before = await balance()
  const local = new BridgeProvider({ rpcUrls: { base: rpc }, arrivalTimeoutMs: 5_000, pollIntervalMs: 2_000 })
  const q = await local.quote({ from: { chain: 'base', token: USDC }, to: { chain: 'arbitrum', token: USDC_ARB, amount: 10_000_000n }, owner: { evm: me } })
  const outcome = await local.execute(q, wallet).then(() => 'resolved (wrong)', (e) => `${e.name} ${e.state ?? ''}: ${e.message}`)
  console.log('fork source leg:', { route: q.raw.lifi.tool, quotedIn: q.amountIn, left: before - (await balance()), outcome })
}
process.exit(0)
