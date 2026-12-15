/**
 * ERC-8004 Reputation and Validation registries.
 *
 * Signatures come from erc-8004-contracts/abis. The reputation and validation
 * helpers in nirholas/erc8004-agents were not reused: they call functions
 * (`submitFeedback`, `getFeedbackCount`, `isValidated`) the deployed contracts
 * do not have.
 */

import { getERC8004Chain } from '@agenti/sdk'
import {
  createPublicClient,
  createWalletClient,
  http,
  parseAbi,
  parseEventLogs,
  publicActions,
  zeroHash,
  type Address,
  type Hex,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'

export const REPUTATION_ABI = parseAbi([
  'function giveFeedback(uint256 agentId, int128 value, uint8 valueDecimals, string tag1, string tag2, string endpoint, string feedbackURI, bytes32 feedbackHash)',
  'function revokeFeedback(uint256 agentId, uint64 feedbackIndex)',
  'function getClients(uint256 agentId) view returns (address[])',
  'function getIdentityRegistry() view returns (address)',
  'function getSummary(uint256 agentId, address[] clientAddresses, string tag1, string tag2) view returns (uint64 count, int128 summaryValue, uint8 summaryValueDecimals)',
  'function readAllFeedback(uint256 agentId, address[] clientAddresses, string tag1, string tag2, bool includeRevoked) view returns (address[] clients, uint64[] feedbackIndexes, int128[] values, uint8[] valueDecimals, string[] tag1s, string[] tag2s, bool[] revokedStatuses)',
  'event NewFeedback(uint256 indexed agentId, address indexed clientAddress, uint64 feedbackIndex, int128 value, uint8 valueDecimals, string indexed indexedTag1, string tag1, string tag2, string endpoint, string feedbackURI, bytes32 feedbackHash)',
])

export const VALIDATION_ABI = parseAbi([
  'function validationRequest(address validatorAddress, uint256 agentId, string requestURI, bytes32 requestHash)',
  'function validationResponse(bytes32 requestHash, uint8 response, string responseURI, bytes32 responseHash, string tag)',
  'function getValidationStatus(bytes32 requestHash) view returns (address validatorAddress, uint256 agentId, uint8 response, bytes32 responseHash, string tag, uint256 lastUpdate)',
  'function getSummary(uint256 agentId, address[] validatorAddresses, string tag) view returns (uint64 count, uint8 avgResponse)',
  'function getAgentValidations(uint256 agentId) view returns (bytes32[])',
])

export interface RegistryReadOptions {
  /** Short name, chain id or CAIP-2 id. Default `base`. */
  chain?: string | number
  rpcUrl?: string
}

export interface RegistryWriteOptions extends RegistryReadOptions {
  /** Pays gas and signs. */
  privateKey: Hex
}

function reader(options: RegistryReadOptions) {
  const { viemChain, contracts } = getERC8004Chain(options.chain ?? 'base')
  return { client: createPublicClient({ chain: viemChain, transport: http(options.rpcUrl) }), contracts }
}

function writer(options: RegistryWriteOptions) {
  const { viemChain, contracts } = getERC8004Chain(options.chain ?? 'base')
  const account = privateKeyToAccount(options.privateKey)
  return {
    account,
    contracts,
    client: createWalletClient({ account, chain: viemChain, transport: http(options.rpcUrl) }).extend(publicActions),
  }
}

async function confirm(client: ReturnType<typeof writer>['client'], txHash: Hex) {
  const receipt = await client.waitForTransactionReceipt({ hash: txHash })
  if (receipt.status !== 'success') throw new Error(`Transaction ${txHash} reverted`)
  return receipt
}

export interface FeedbackEntry {
  client: Address
  index: bigint
  /** Signed fixed point: `value / 10 ** decimals`. */
  value: bigint
  decimals: number
  tag1: string
  tag2: string
  revoked: boolean
}

/** Everyone who left feedback for an agent. Anyone can leave feedback, so treat this as a list of names, not of facts. */
export async function getFeedbackClients(agentId: bigint, options: RegistryReadOptions = {}): Promise<readonly Address[]> {
  const { client, contracts } = reader(options)
  return client.readContract({ address: contracts.reputation, abi: REPUTATION_ABI, functionName: 'getClients', args: [agentId] })
}

export async function readFeedback(
  agentId: bigint,
  options: RegistryReadOptions & { clients?: readonly Address[]; tag1?: string; tag2?: string; includeRevoked?: boolean } = {},
): Promise<FeedbackEntry[]> {
  const { client, contracts } = reader(options)
  const [clients, indexes, values, decimals, tag1s, tag2s, revoked] = await client.readContract({
    address: contracts.reputation,
    abi: REPUTATION_ABI,
    functionName: 'readAllFeedback',
    args: [agentId, options.clients ?? [], options.tag1 ?? '', options.tag2 ?? '', options.includeRevoked ?? false],
  })
  return clients.map((address, i) => ({
    client: address,
    index: indexes[i] as bigint,
    value: values[i] as bigint,
    decimals: decimals[i] as number,
    tag1: tag1s[i] as string,
    tag2: tag2s[i] as string,
    revoked: revoked[i] as boolean,
  }))
}

/**
 * Average feedback from the reviewers you name. The contract requires the list,
 * because an average over everyone is an average over whoever made the most wallets.
 */
export async function getFeedbackSummary(
  agentId: bigint,
  trustedClients: readonly Address[],
  options: RegistryReadOptions & { tag1?: string; tag2?: string } = {},
): Promise<{ count: bigint; value: bigint; decimals: number }> {
  if (trustedClients.length === 0) throw new Error('Name at least one reviewer you trust')
  const { client, contracts } = reader(options)
  const [count, value, decimals] = await client.readContract({
    address: contracts.reputation,
    abi: REPUTATION_ABI,
    functionName: 'getSummary',
    args: [agentId, trustedClients, options.tag1 ?? '', options.tag2 ?? ''],
  })
  return { count, value, decimals }
}

/** Leave feedback on chain. The contract refuses feedback from the agent's own owner or operators. */
export async function giveFeedback(
  params: RegistryWriteOptions & {
    agentId: bigint
    value: bigint
    /** 0 to 18. Default 0. */
    decimals?: number
    tag1?: string
    tag2?: string
    endpoint?: string
    feedbackURI?: string
    /** keccak256 of the document at `feedbackURI`. */
    feedbackHash?: Hex
  },
): Promise<{ txHash: Hex; feedbackIndex: bigint }> {
  const { client, account, contracts } = writer(params)
  const { request } = await client.simulateContract({
    account,
    address: contracts.reputation,
    abi: REPUTATION_ABI,
    functionName: 'giveFeedback',
    args: [
      params.agentId, params.value, params.decimals ?? 0, params.tag1 ?? '', params.tag2 ?? '',
      params.endpoint ?? '', params.feedbackURI ?? '', params.feedbackHash ?? zeroHash,
    ],
  })
  const txHash = await client.writeContract(request)
  const receipt = await confirm(client, txHash)
  const [event] = parseEventLogs({ abi: REPUTATION_ABI, eventName: 'NewFeedback', logs: receipt.logs })
  if (!event) throw new Error(`Transaction ${txHash} emitted no NewFeedback event`)
  return { txHash, feedbackIndex: event.args.feedbackIndex }
}

export async function revokeFeedback(params: RegistryWriteOptions & { agentId: bigint; feedbackIndex: bigint }): Promise<{ txHash: Hex }> {
  const { client, account, contracts } = writer(params)
  const { request } = await client.simulateContract({
    account, address: contracts.reputation, abi: REPUTATION_ABI, functionName: 'revokeFeedback', args: [params.agentId, params.feedbackIndex],
  })
  const txHash = await client.writeContract(request)
  await confirm(client, txHash)
  return { txHash }
}

/** Ask a validator to check an agent's work. Only the agent's owner or operator may ask. */
export async function requestValidation(
  params: RegistryWriteOptions & { agentId: bigint; validator: Address; requestURI: string; requestHash: Hex },
): Promise<{ txHash: Hex }> {
  const { client, account, contracts } = writer(params)
  const { request } = await client.simulateContract({
    account, address: contracts.validation, abi: VALIDATION_ABI, functionName: 'validationRequest',
    args: [params.validator, params.agentId, params.requestURI, params.requestHash],
  })
  const txHash = await client.writeContract(request)
  await confirm(client, txHash)
  return { txHash }
}

/** Answer a validation request, 0 (failed) to 100 (passed). Only the named validator may answer. */
export async function respondToValidation(
  params: RegistryWriteOptions & { requestHash: Hex; response: number; responseURI?: string; responseHash?: Hex; tag?: string },
): Promise<{ txHash: Hex }> {
  if (!Number.isInteger(params.response) || params.response < 0 || params.response > 100) throw new Error('response must be a whole number from 0 to 100')
  const { client, account, contracts } = writer(params)
  const { request } = await client.simulateContract({
    account, address: contracts.validation, abi: VALIDATION_ABI, functionName: 'validationResponse',
    args: [params.requestHash, params.response, params.responseURI ?? '', params.responseHash ?? zeroHash, params.tag ?? ''],
  })
  const txHash = await client.writeContract(request)
  await confirm(client, txHash)
  return { txHash }
}

/**
 * Status of one request. The contract reports an unanswered request and an
 * answer of 0 the same way, so a `response` of 0 is never a pass.
 */
export async function getValidationStatus(requestHash: Hex, options: RegistryReadOptions = {}) {
  const { client, contracts } = reader(options)
  const [validator, agentId, response, responseHash, tag, lastUpdate] = await client.readContract({
    address: contracts.validation, abi: VALIDATION_ABI, functionName: 'getValidationStatus', args: [requestHash],
  })
  return { validator, agentId, response, responseHash, tag, lastUpdate }
}

/** Average answer from the validators you name. */
export async function getValidationSummary(
  agentId: bigint,
  trustedValidators: readonly Address[],
  options: RegistryReadOptions & { tag?: string } = {},
): Promise<{ count: bigint; averageResponse: number }> {
  if (trustedValidators.length === 0) throw new Error('Name at least one validator you trust')
  const { client, contracts } = reader(options)
  const [count, averageResponse] = await client.readContract({
    address: contracts.validation, abi: VALIDATION_ABI, functionName: 'getSummary', args: [agentId, trustedValidators, options.tag ?? ''],
  })
  return { count, averageResponse }
}
