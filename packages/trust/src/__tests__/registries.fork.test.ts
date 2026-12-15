import { describe, expect, it } from 'vitest'
import { getAgentWallet, linkAgentWallet, registerAgent } from '@agenti/sdk'
import { keccak256, toHex } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import {
  getFeedbackClients, getFeedbackSummary, getValidationStatus, getValidationSummary, giveFeedback, readFeedback,
  requestValidation, respondToValidation, revokeFeedback,
} from '../registries.js'

/**
 * Runs against the deployed registries on a local fork:
 *   anvil --fork-url https://mainnet.base.org --port 8599
 *   AGENTI_FORK_RPC_URL=http://127.0.0.1:8599 pnpm vitest run registries.fork
 */
const rpcUrl = process.env['AGENTI_FORK_RPC_URL'] ?? ''

async function funded(): Promise<`0x${string}`> {
  const key = generatePrivateKey()
  await fetch(rpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'anvil_setBalance', params: [privateKeyToAccount(key).address, '0x8ac7230489e80000'] }),
  })
  return key
}

describe.skipIf(!rpcUrl)('ERC-8004 registries on a Base fork', () => {
  it('gives, reads, summarises and revokes feedback, and runs a validation', async () => {
    const [owner, buyer, validator] = [await funded(), await funded(), await funded()]
    const buyerAddress = privateKeyToAccount(buyer).address
    const validatorAddress = privateKeyToAccount(validator).address
    const { tokenId: agentId } = await registerAgent({ name: 'Fork agent', description: 'test', evmPrivateKey: owner, rpcUrl })
    const walletPrivateKey = generatePrivateKey()
    await linkAgentWallet({ agentId, ownerPrivateKey: owner, walletPrivateKey, rpcUrl })
    expect(await getAgentWallet(agentId, 'base', { rpcUrl })).toBe(privateKeyToAccount(walletPrivateKey).address)

    await expect(giveFeedback({ agentId, value: 100n, privateKey: owner, rpcUrl })).rejects.toThrow()
    const { feedbackIndex } = await giveFeedback({ agentId, value: 9977n, decimals: 2, tag1: 'x402', privateKey: buyer, rpcUrl })
    expect(await getFeedbackClients(agentId, { rpcUrl })).toEqual([buyerAddress])
    expect(await readFeedback(agentId, { rpcUrl })).toMatchObject([{ client: buyerAddress, value: 9977n, decimals: 2, tag1: 'x402', revoked: false }])
    expect(await getFeedbackSummary(agentId, [buyerAddress], { rpcUrl })).toEqual({ count: 1n, value: 9977n, decimals: 2 })
    await revokeFeedback({ agentId, feedbackIndex, privateKey: buyer, rpcUrl })
    expect(await readFeedback(agentId, { rpcUrl })).toEqual([])

    const requestHash = keccak256(toHex(`work ${agentId}`))
    await requestValidation({ agentId, validator: validatorAddress, requestURI: 'https://agent.example/work', requestHash, privateKey: owner, rpcUrl })
    await expect(respondToValidation({ requestHash, response: 100, privateKey: buyer, rpcUrl })).rejects.toThrow()
    await respondToValidation({ requestHash, response: 95, tag: 'tests', privateKey: validator, rpcUrl })
    expect(await getValidationStatus(requestHash, { rpcUrl })).toMatchObject({ validator: validatorAddress, agentId, response: 95, tag: 'tests' })
    expect(await getValidationSummary(agentId, [validatorAddress], { rpcUrl })).toEqual({ count: 1n, averageResponse: 95 })
  }, 180_000)
})
