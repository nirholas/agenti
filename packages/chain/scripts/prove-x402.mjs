// End-to-end proof on a real Nitro node: an agent with no gas token pays an HTTP API in a test dollar through @agenti/sdk.
// Exits non-zero unless every payment is confirmed on chain with the exact balances expected.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { agenti, generateWallet } from '@agenti/sdk'
import { x402Facilitator } from '@x402/core/facilitator'
import { decodePaymentSignatureHeader, encodePaymentRequiredHeader, encodePaymentResponseHeader } from '@x402/core/http'
import { toFacilitatorEvmSigner } from '@x402/evm'
import { ExactEvmScheme } from '@x402/evm/exact/facilitator'
import { createWalletClient, defineChain, http, publicActions } from 'viem2'
import { privateKeyToAccount } from 'viem2/accounts'
import { AGENTI_CHAIN_ID, DEVNET_ACCOUNT } from '../dist/index.js'
import { RPC, start, stop } from './devnet.mjs'

const PRICE = 1_000n // 0.001 tUSD
const PAYMENTS = 5
const ERC20 = [
  { name: 'mint', type: 'function', stateMutability: 'nonpayable', inputs: [{ type: 'address' }, { type: 'uint256' }], outputs: [] },
  { name: 'balanceOf', type: 'function', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] },
]

const keep = process.argv.includes('--keep')
const { testUsd } = await start()
let server
try {
  const chain = defineChain({ id: AGENTI_CHAIN_ID, name: 'Agenti devnet', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } })
  const account = privateKeyToAccount(DEVNET_ACCOUNT.privateKey)
  const operator = createWalletClient({ account, chain, transport: http(RPC), pollingInterval: 50 }).extend(publicActions)
  const balance = (who) => operator.readContract({ address: testUsd, abi: ERC20, functionName: 'balanceOf', args: [who] })

  const agent = generateWallet()
  const merchant = generateWallet().evm.address
  const funding = PRICE * BigInt(PAYMENTS)
  await operator.waitForTransactionReceipt({ hash: await operator.writeContract({ address: testUsd, abi: ERC20, functionName: 'mint', args: [agent.evm.address, funding] }) })

  const network = `eip155:${AGENTI_CHAIN_ID}`
  const facilitator = new x402Facilitator().register(network, new ExactEvmScheme(toFacilitatorEvmSigner({ ...operator, address: account.address })))
  const accepts = [{ scheme: 'exact', network, asset: testUsd, amount: PRICE.toString(), payTo: merchant, maxTimeoutSeconds: 60, extra: { name: 'Test USD', version: '2' } }]
  const settlements = []
  server = createServer(async (req, res) => {
    try {
      const url = `http://${req.headers.host}${req.url}`
      const signature = req.headers['payment-signature']
      if (!signature) {
        res.writeHead(402, { 'PAYMENT-REQUIRED': encodePaymentRequiredHeader({ x402Version: 2, resource: { url, description: 'proof', mimeType: 'application/json' }, accepts }) }).end('{}')
        return
      }
      const payload = decodePaymentSignatureHeader(String(signature))
      const verdict = await facilitator.verify(payload, accepts[0])
      if (!verdict.isValid) throw new Error(`verify: ${verdict.invalidReason} ${verdict.invalidMessage ?? ''}`)
      const settled = await facilitator.settle(payload, accepts[0])
      if (!settled.success) throw new Error(`settle: ${settled.errorReason}`)
      settlements.push(settled.transaction)
      res.writeHead(200, { 'content-type': 'application/json', 'PAYMENT-RESPONSE': encodePaymentResponseHeader(settled) }).end('{"paid":true}')
    } catch (err) {
      res.writeHead(500).end(String(err))
    }
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))

  const client = agenti({ wallet: agent })
  const times = []
  for (let i = 0; i < PAYMENTS; i++) {
    const began = performance.now()
    const response = await client.pay(`http://127.0.0.1:${server.address().port}/data?i=${i}`, {
      maxAmount: PRICE,
      spendControls: { allowedAssets: true, maxAmountPerPayment: false },
    })
    times.push(performance.now() - began)
    assert.equal(response.status, 200, await response.text())
  }

  assert.equal(await operator.getBalance({ address: agent.evm.address }), 0n, 'the agent never held gas')
  assert.equal(await balance(agent.evm.address), 0n)
  assert.equal(await balance(merchant), funding)
  assert.equal(new Set(settlements).size, PAYMENTS)
  const gas = []
  for (const hash of settlements) {
    const receipt = await operator.getTransactionReceipt({ hash })
    assert.equal(receipt.status, 'success')
    gas.push(receipt.gasUsed)
  }
  times.sort((a, b) => a - b)
  console.log(JSON.stringify({
    chainId: await operator.getChainId(), node: await operator.request({ method: 'web3_clientVersion' }), payments: PAYMENTS,
    medianHttpRoundTripMs: Math.round(times[PAYMENTS >> 1]), gasPerSettlement: gas.map(String), lastTransaction: settlements.at(-1),
  }, null, 2))
} finally {
  server?.close()
  if (!keep) stop()
}
