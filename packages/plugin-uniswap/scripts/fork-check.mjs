// Runs real swaps on a local fork of Base with a fresh key. Nothing reaches mainnet.
//   anvil --fork-url https://mainnet.base.org --port 8599
//   node scripts/fork-check.mjs http://127.0.0.1:8599
import { createTestClient, http, parseEther, publicActions, erc20Abi } from 'viem'
import { base } from 'viem/chains'
import { generateWallet } from '@agenti/core'
import { UniswapProvider } from '../dist/index.js'

const rpc = process.argv[2]
if (!rpc || !/^http:\/\/(127\.0\.0\.1|localhost):/.test(rpc)) throw new Error('Pass the URL of a local anvil fork')
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
const test = createTestClient({ chain: base, mode: 'anvil', transport: http(rpc) }).extend(publicActions)
const wallet = generateWallet()
await test.setBalance({ address: wallet.evm.address, value: parseEther('1') })

const provider = new UniswapProvider({ rpcUrls: { base: rpc } })
const owner = { evm: wallet.evm.address }
const swap = async (label, from, to, amount) => {
  const quote = await provider.quote({ from: { chain: 'base', token: from }, to: { chain: 'base', token: to, amount }, owner })
  const result = await provider.execute(quote, wallet)
  console.log(label, { quoted: quote.raw.quotedIn, max: quote.amountIn, spent: result.amountIn, received: result.amountOut, transactions: result.transactions.length })
}
await swap('ETH to 25 USDC', 'native', USDC, 25_000_000n)
await swap('USDC to 0.001 WETH', USDC, '0x4200000000000000000000000000000000000006', 10n ** 15n)
await swap('USDC to 0.001 ETH', USDC, 'native', 10n ** 15n)
console.log('USDC left', await test.readContract({ address: USDC, abi: erc20Abi, functionName: 'balanceOf', args: [wallet.evm.address] }))
