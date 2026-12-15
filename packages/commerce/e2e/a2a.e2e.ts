import type { AddressInfo } from 'node:net'
import { createServer } from 'node:http'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { erc20Abi, type Address } from 'viem'
import type { A2ATask } from '@agenti/a2a'
import { BASE_USDC, startAnvil, type Anvil } from './anvil.js'

let chain: Anvil
const balance = (of: Address) => chain.reader.readContract({ address: BASE_USDC, abi: erc20Abi, functionName: 'balanceOf', args: [of] })

beforeAll(async () => {
  chain = await startAnvil({ chainId: 8453, fork: process.env['BASE_RPC_URL'] ?? 'https://mainnet.base.org' })
  // @agenti/facilitator reads its RPC when it is first imported.
  process.env['BASE_RPC_URL'] = chain.connection.rpcUrl
})
afterAll(() => chain?.stop())

it('an orchestrator pays a sub-agent for a finished A2A task', async () => {
  const { A2AClient, createPaymentSigner, MerchantAgent, META } = await import('@agenti/a2a')
  const [orchestrator, worker, gas] = [await chain.wallet(), await chain.wallet(), await chain.wallet()]
  await chain.giveUsdc(orchestrator.address, 1_000_000n)
  const agent = new MerchantAgent({ payTo: worker.address, amount: '100000', network: 'eip155:8453', asset: BASE_USDC }, { settlerPrivateKey: gas.privateKey })
  const server = createServer((req, res) => {
    let text = ''
    req.on('data', (chunk) => (text += String(chunk)))
    req.on('end', async () => {
      const { id, params } = JSON.parse(text)
      const payload = params.message.metadata?.[META.PAYLOAD]
      let task: A2ATask = agent.requestPayment(id)
      if (payload) {
        const result = await agent.processPayment(id, payload)
        task = result.ok ? { kind: 'task', id, status: { state: 'completed' } } : result.task
      }
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(task))
    })
  }).listen(0)
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const message = { kind: 'message' as const, role: 'user' as const, parts: [{ kind: 'text' as const, text: 'go' }] }
  try {
    await expect(new A2AClient({ signer: createPaymentSigner(orchestrator, { maxAmount: '99999' }) }).send(url, message)).rejects.toThrow('nothing was signed')
    const task = await new A2AClient({ signer: createPaymentSigner(orchestrator, { maxAmount: '100000' }) }).send(url, message)
    expect(task.status.state).toBe('completed')
    expect(await balance(worker.address)).toBe(100_000n)
    expect(await balance(orchestrator.address)).toBe(900_000n)
  } finally {
    server.close()
  }
})
