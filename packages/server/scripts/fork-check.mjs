// Pays a server for real on a local fork of Base, with fresh keys: the SDK pays,
// agenti's own facilitator settles, and the USDC balances are read back.
//   anvil --fork-url https://mainnet.base.org --port 28455
//   node scripts/fork-check.mjs http://127.0.0.1:28455
import { serve } from '@hono/node-server'
import { createTestClient, encodeAbiParameters, erc20Abi, http, keccak256, parseEther, publicActions, toHex } from 'viem'
import { base } from 'viem/chains'
import { WebSocket } from 'ws'
import { z } from 'zod'
import { generateWallet } from '@agenti/core'
import { agenti } from '@agenti/sdk'
import { createFacilitator } from '@agenti/facilitator'
import { createPaidServer, feedProtocols } from '../dist/index.js'

const rpc = process.argv[2]
if (!rpc || !/^http:\/\/(127\.0\.0\.1|localhost):/.test(rpc)) throw new Error('Pass the URL of a local anvil fork')
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
const test = createTestClient({ chain: base, mode: 'anvil', transport: http(rpc) }).extend(publicActions)
const [buyer, seller, settler] = [generateWallet(), generateWallet(), generateWallet()]
await test.setBalance({ address: settler.evm.address, value: parseEther('1') })
await test.setStorageAt({ address: USDC, index: keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [buyer.evm.address, 9n])), value: toHex(1_000_000n, { size: 32 }) })
const usdc = (address) => test.readContract({ address: USDC, abi: erc20Abi, functionName: 'balanceOf', args: [address] })

const facilitator = await new Promise((resolve) => {
  const s = serve({ fetch: createFacilitator({ settlerPrivateKey: settler.evm.privateKey, rpcUrls: { 'eip155:8453': rpc } }).fetch, port: 0, hostname: '127.0.0.1' }, () => resolve(s))
})
const token = 'fork-check-token-0123456789abcdef'
const api = createPaidServer({
  title: 'Fork check', address: seller.evm.address, network: 'eip155:8453', facilitatorUrl: `http://127.0.0.1:${facilitator.address().port}`,
  feed: { token, wallet: { evm: buyer.evm.address, solana: buyer.solana.address }, readBalances: async ({ evm }) => [{ token: 'USDC', amount: String(await usdc(evm)), chain: 'base' }] },
})
api.paid({ amount: '10000', name: 'greet', input: z.object({ name: z.string().min(1) }) }, async ({ name }, { payment }) => ({ hello: name, tx: payment?.transaction }))
const running = await api.listen(0)

const feed = []
const ws = new WebSocket(`${running.url.replace('http', 'ws')}/events`, feedProtocols(token))
ws.on('message', (data) => feed.push(JSON.parse(String(data))))
await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject) })

const call = async (body) => {
  const res = await agenti({ wallet: buyer }).pay(`${running.url}/greet`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), maxAmount: '10000' })
  return { status: res.status, body: await res.json() }
}
console.log('bad input:', await call({ name: '' }), 'buyer still has', await usdc(buyer.evm.address))
console.log('paid call:', await call({ name: 'Ada' }))
console.log('buyer', await usdc(buyer.evm.address), 'seller', await usdc(seller.evm.address))
await new Promise((r) => setTimeout(r, 1500))
console.log('feed:', feed.map((m) => (m.type === 'balances' ? `balances ${m.balances[0].amount}` : m.type === 'event' ? `event ${m.event.type} ${m.event.amount}` : m.type)))
process.exit(0)
