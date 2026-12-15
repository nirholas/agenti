#!/usr/bin/env node
// End-to-end payments against a private fork of a real chain: sends, gasless
// sends, and x402 gates paid in USDC, USDT and the native coin, settled by this
// package's facilitator. Wallets are generated here and funded by writing to the
// fork, so nothing touches the real chain. Needs `anvil` on PATH and built packages.
//
//   node packages/facilitator/scripts/e2e-fork.mjs [ethereum|avalanche|arbitrum]
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { createPublicClient, createTestClient, http, keccak256, encodeAbiParameters, parseEther, toHex, parseAbi, numberToHex } from 'viem'
import * as C from 'viem/chains'
import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import { agenti, generateWallet, send, sendGasless, pay, getAllBalances, resolveRecipient } from '../../sdk/dist/index.js'
import { withPaymentHono } from '../../sdk/dist/serve.js'
import { createFacilitator } from '../dist/index.js'

const which = process.argv[2] ?? 'ethereum'
const CFG = {
  ethereum: { chain: C.mainnet, fork: 'https://ethereum-rpc.publicnode.com', slots: { USDC: 9, USDT: 2 }, port: 39417 },
  avalanche: { chain: C.avalanche, fork: 'https://api.avax.network/ext/bc/C/rpc', slots: { USDC: 9, USDT: 51 }, port: 39418 },
  arbitrum: { chain: C.arbitrum, fork: 'https://arb1.arbitrum.io/rpc', slots: { USDC: 9, USDT: 51 }, port: 39419 },
}[which]
const rpc = `http://127.0.0.1:${CFG.port}`
const anvil = spawn('anvil', ['--fork-url', CFG.fork, '--port', String(CFG.port), '--accounts', '1', '--silent'], { stdio: 'inherit' })
process.on('exit', () => anvil.kill())
const pub = createPublicClient({ chain: CFG.chain, transport: http(rpc, { timeout: 60000 }) })
const test = createTestClient({ chain: CFG.chain, mode: 'anvil', transport: http(rpc, { timeout: 60000 }) })
for (let i = 0; i < 60; i++) { try { await pub.getChainId(); break } catch { await new Promise(r => setTimeout(r, 1000)) } }
if (await pub.getChainId() !== CFG.chain.id) throw new Error('wrong chain')
const { findToken } = await import('../../sdk/dist/index.js')
const bal = parseAbi(['function balanceOf(address) view returns (uint256)'])
const balanceOf = (t, a) => pub.readContract({ address: t, abi: bal, functionName: 'balanceOf', args: [a] })
async function deal(sym, who, amount) {
  const t = findToken(which, sym).address
  const slot = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [who, BigInt(CFG.slots[sym])]))
  await test.setStorageAt({ address: t, index: slot, value: numberToHex(amount, { size: 32 }) })
  if (await balanceOf(t, who) !== amount) throw new Error(`deal ${sym} failed`)
}
const rpcUrls = { [which]: rpc }
let failed = 0
const ok = (n, c, x = '') => { if (!c) failed++; console.log(c ? 'PASS' : 'FAIL', n, x) }
const tryit = async (n, f) => { try { await f() } catch (e) { failed++; console.log('FAIL', n, e.message.slice(0, 600)) } }

const buyer = generateWallet(), poor = generateWallet(), shop = generateWallet(), gas = generateWallet()
await test.setBalance({ address: buyer.evm.address, value: parseEther('1') })
await test.setBalance({ address: gas.evm.address, value: parseEther('5') })
await test.setBalance({ address: poor.evm.address, value: 0n })
for (const s of ['USDC', 'USDT']) { await deal(s, buyer.evm.address, 50_000000n); await deal(s, poor.evm.address, 50_000000n) }

const fac = serve({ fetch: createFacilitator({ settlerPrivateKey: gas.evm.privateKey, rpcUrls: { [`eip155:${CFG.chain.id}`]: rpc }, sponsorApprovals: { maxGasWei: parseEther('0.05').toString() } }).fetch, port: 0 })
await new Promise(r => setTimeout(r, 300)); const facilitatorUrl = `http://127.0.0.1:${fac.address().port}`

const a = agenti({ wallet: buyer })
await tryit('native send', async () => { const r = await a.pay(shop.evm.address, { amount: '0.01', token: 'native', chain: which, rpcUrls }); ok('native send', await pub.getBalance({ address: shop.evm.address }) === parseEther('0.01'), r.hash) })
for (const s of ['USDC', 'USDT']) await tryit(`${s} send`, async () => { const r = await send(buyer, { to: shop.evm.address, amount: '2.5', token: s, chain: which, rpcUrls }); ok(`${s} send`, r.received === 2500000n && await balanceOf(findToken(which, s).address, shop.evm.address) === 2500000n) })
await tryit('two sends at once', async () => { const rs = await Promise.all([1, 2, 3].map(() => send(buyer, { to: shop.evm.address, amount: '1', chain: which, rpcUrls }))); ok('concurrent sends', new Set(rs.map(r => r.hash)).size === 3) })
await tryit('overdraft', async () => { let m; try { await send(buyer, { to: shop.evm.address, amount: '1000', chain: which, rpcUrls }) } catch (e) { m = e.message } ok('overdraft refused', !!m) })
for (const s of ['USDC', 'USDT']) await tryit(`${s} gasless`, async () => {
  const before = await balanceOf(findToken(which, s).address, shop.evm.address)
  const r = await sendGasless(poor, { to: shop.evm.address, amount: '3', token: s, chain: which, rpcUrls, facilitatorUrl })
  ok(`${s} gasless`, r.received === 3000000n && await balanceOf(findToken(which, s).address, shop.evm.address) === before + 3000000n && r.gasPaidBy === 'facilitator', `sender ETH left ${await pub.getBalance({ address: poor.evm.address })}`)
})
await tryit('USDT gasless again (approved)', async () => { const r = await sendGasless(poor, { to: shop.evm.address, amount: '1', token: 'USDT', chain: which, rpcUrls, facilitatorUrl }); ok('USDT gasless, second time', r.received === 1000000n) })

const app = new Hono()
app.get('/multi', withPaymentHono(async c => c.json({ ok: 1 }), { amount: '10000', token: 'USDC', network: which, address: shop.evm.address, facilitatorUrl, gasSponsoring: ['eip2612GasSponsoring', 'erc20ApprovalGasSponsoring'], alternatives: [{ amount: '20000', token: 'USDT', network: which, address: shop.evm.address }] }))
app.get('/usdt', withPaymentHono(async c => c.json({ ok: 1 }), { amount: '20000', token: 'USDT', network: which, address: shop.evm.address, facilitatorUrl, gasSponsoring: ['eip2612GasSponsoring', 'erc20ApprovalGasSponsoring'] }))
app.get('/eth', withPaymentHono(async c => c.json({ ok: 1 }), { amount: '1000000000000', token: 'native', network: which, address: shop.evm.address, rpcUrls }))
app.get('/eth-fac', withPaymentHono(async c => c.json({ ok: 1 }), { amount: '1000000000000', token: 'native', network: which, address: shop.evm.address, facilitatorUrl }))
const srv = serve({ fetch: app.fetch, port: 0 }); await new Promise(r => setTimeout(r, 300)); const base = `http://127.0.0.1:${srv.address().port}`
const price = async (path, w, o) => { const r = await pay(base + path, w.evm, w.solana, { rpcUrls, ...o }); return [r.status, await r.text(), r.headers.get('x-payment-response')] }
process.env.EVM_RPC_URL = rpc
await tryit('402 USDC', async () => { const r = await price('/multi', poor); ok('402 USDC', r[0] === 200, r[1]) })
await tryit('402 USDT', async () => { const r = await price('/usdt', poor); ok('402 USDT', r[0] === 200, r[1]) })
await tryit('402 USDT new payer', async () => { const n = generateWallet(); await deal('USDT', n.evm.address, 1_000000n); const r = await price('/usdt', n); ok('402 USDT, payer with no gas and no approval', r[0] === 200, r[1]) })
for (const [p, n] of [['/usdt', 'USDT'], ['/multi', 'USDC']]) await tryit(`settling at once ${n}`, async () => { const rs = await Promise.all([1, 2, 3].map(() => price(p, poor))); const served = rs.filter(r => r[0] === 200).length
  // USDT on Avalanche goes through an EIP-2612 permit, and one payer's permits
  // share a counter: in parallel only the first counts. The rest must be refused unpaid.
  const permit = n === 'USDT' && which === 'avalanche'
  ok(`three ${n} settlements at once`, permit ? served >= 1 && rs.every(r => r[0] === 200 || r[0] === 402) : served === 3, `${served} served`) })
await tryit('402 native refused', async () => { let m = ''; try { await price('/eth', buyer) } catch (e) { m = e.message } ok('native is opt-in', /off by default/.test(m)) })
const allow = { spendControls: { allowedAssets: [{ network: `eip155:${CFG.chain.id}`, asset: 'native', maxAmountPerPayment: '1000000000000' }] } }
for (const p of ['/eth', '/eth-fac']) await tryit(`402 native ${p}`, async () => { const r = await price(p, buyer, { ...allow, headers: { 'Idempotency-Key': 'k' + p } }); ok(`402 native ${p}`, r[0] === 200, r[1]); const again = await price(p, buyer, { ...allow, headers: { 'Idempotency-Key': 'k' + p } }); ok(`replay refused ${p}`, again[0] === 402, again[1]) })
await tryit('balances', async () => { const b = await getAllBalances({ evmAddress: buyer.evm.address, chains: [which], rpcUrls }); ok('balances', b.errors.length === 0 && b.balances.length === 3, JSON.stringify(b.totals)) })
console.log(failed ? `${failed} FAILED` : 'ALL PASS'); anvil.kill(); process.exit(failed ? 1 : 0)
