/**
 * ERC-8004 Agent Identity Module
 *
 * Register AI agents as on-chain ERC-8004 identities (ERC-721 NFTs), prove
 * which wallet an agent is paid on, and look agents up across EVM chains.
 *
 * ABI, addresses and the wallet signature follow
 * https://github.com/erc-8004/erc-8004-contracts. Every chain in the list below
 * was read on 2026-12-15: the registry has code there. zkSync Era, Moonbeam and
 * Fantom were listed before and are gone: the first two have no registry at the
 * address, and Fantom is not an ERC-8004 deployment.
 *
 * Spec: https://eips.ethereum.org/EIPS/eip-8004
 */

import {
  BaseError,
  ContractFunctionRevertedError,
  ContractFunctionZeroDataError,
  createPublicClient,
  createWalletClient,
  getAddress,
  http,
  isAddress,
  parseEventLogs,
  publicActions,
  zeroAddress,
  type Address,
  type Chain as ViemChain,
  type Hex,
} from 'viem'
import {
  abstract,
  arbitrum,
  arbitrumSepolia,
  avalanche,
  avalancheFuji,
  base,
  baseSepolia,
  bsc,
  bscTestnet,
  celo,
  celoSepolia,
  gnosis,
  goat,
  linea,
  lineaSepolia,
  mainnet,
  mantle,
  megaeth,
  metis,
  monad,
  optimism,
  optimismSepolia,
  polygon,
  polygonAmoy,
  scroll,
  sepolia,
  skaleBase,
  taiko,
  xLayer,
} from 'viem/chains'
import { privateKeyToAccount } from 'viem/accounts'

// ─── Contract ABI (subset of erc-8004-contracts/abis/IdentityRegistry.json) ─

const IDENTITY_ABI = [
  // Registration
  {
    name: 'register',
    type: 'function',
    stateMutability: 'nonpayable',
    inputs: [],
    outputs: [{ name: 'agentId', type: 'uint256' }],
  },
  {
    name: 'register',
    type: 'function',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'agentURI', type: 'string' }],
    outputs: [{ name: 'agentId', type: 'uint256' }],
  },
  {
    name: 'register',
    type: 'function',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'agentURI', type: 'string' },
      {
        name: 'metadata',
        type: 'tuple[]',
        components: [
          { name: 'metadataKey', type: 'string' },
          { name: 'metadataValue', type: 'bytes' },
        ],
      },
    ],
    outputs: [{ name: 'agentId', type: 'uint256' }],
  },
  // URI management
  {
    name: 'setAgentURI',
    type: 'function',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'agentId', type: 'uint256' },
      { name: 'newURI', type: 'string' },
    ],
    outputs: [],
  },
  {
    name: 'tokenURI',
    type: 'function',
    stateMutability: 'view',
    inputs: [{ name: 'tokenId', type: 'uint256' }],
    outputs: [{ type: 'string' }],
  },
  // Metadata
  {
    name: 'setMetadata',
    type: 'function',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'agentId', type: 'uint256' },
      { name: 'metadataKey', type: 'string' },
      { name: 'metadataValue', type: 'bytes' },
    ],
    outputs: [],
  },
  {
    name: 'getMetadata',
    type: 'function',
    stateMutability: 'view',
    inputs: [
      { name: 'agentId', type: 'uint256' },
      { name: 'metadataKey', type: 'string' },
    ],
    outputs: [{ type: 'bytes' }],
  },
  // Agent wallet (set only with a signature from the new wallet)
  {
    name: 'setAgentWallet',
    type: 'function',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'agentId', type: 'uint256' },
      { name: 'newWallet', type: 'address' },
      { name: 'deadline', type: 'uint256' },
      { name: 'signature', type: 'bytes' },
    ],
    outputs: [],
  },
  {
    name: 'unsetAgentWallet',
    type: 'function',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'agentId', type: 'uint256' }],
    outputs: [],
  },
  {
    name: 'getAgentWallet',
    type: 'function',
    stateMutability: 'view',
    inputs: [{ name: 'agentId', type: 'uint256' }],
    outputs: [{ type: 'address' }],
  },
  {
    name: 'ownerOf',
    type: 'function',
    stateMutability: 'view',
    inputs: [{ name: 'tokenId', type: 'uint256' }],
    outputs: [{ type: 'address' }],
  },
  {
    name: 'balanceOf',
    type: 'function',
    stateMutability: 'view',
    inputs: [{ name: 'owner', type: 'address' }],
    outputs: [{ type: 'uint256' }],
  },
  // Info
  {
    name: 'getVersion',
    type: 'function',
    stateMutability: 'pure',
    inputs: [],
    outputs: [{ type: 'string' }],
  },
  {
    name: 'name',
    type: 'function',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ type: 'string' }],
  },
  {
    name: 'symbol',
    type: 'function',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ type: 'string' }],
  },
  // Events
  {
    name: 'Registered',
    type: 'event',
    inputs: [
      { name: 'agentId', type: 'uint256', indexed: true },
      { name: 'agentURI', type: 'string', indexed: false },
      { name: 'owner', type: 'address', indexed: true },
    ],
  },
  {
    name: 'Transfer',
    type: 'event',
    inputs: [
      { name: 'from', type: 'address', indexed: true },
      { name: 'to', type: 'address', indexed: true },
      { name: 'tokenId', type: 'uint256', indexed: true },
    ],
  },
] as const

// ─── Contract addresses (erc-8004-contracts/scripts/addresses.ts) ────────────

export interface ERC8004Contracts {
  identity: Address
  reputation: Address
  /** Deployed, but the spec marks this registry as still changing. */
  validation: Address
}

const MAINNET_CONTRACTS: ERC8004Contracts = {
  identity: '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432',
  reputation: '0x8004BAa17C55a88189AE136b182e5fdA19dE9b63',
  validation: '0x8004Cc8439f36fd5F9F049D9fF86523Df6dAAB58',
}
const TESTNET_CONTRACTS: ERC8004Contracts = {
  identity: '0x8004A818BFB912233c491871b3d84c89A494BD9e',
  reputation: '0x8004B663056A597Dffe9eCcC1965A193B7388713',
  validation: '0x8004Cb1BF31DAf7788923b405b754f57acEB4272',
}

// ─── Chain configuration ─────────────────────────────────────────────────────

type ChainKey = 'ethereum' | 'base' | 'arbitrum' | 'polygon'

const MAINNETS: Record<string, ViemChain> = {
  ethereum: mainnet,
  base,
  arbitrum,
  polygon,
  optimism,
  bsc,
  avalanche,
  linea,
  scroll,
  mantle,
  gnosis,
  celo,
  taiko,
  monad,
  metis,
  xlayer: xLayer,
  megaeth,
  goat,
  'skale-base': skaleBase,
  abstract,
}

const TESTNETS: Record<string, ViemChain> = {
  sepolia,
  'base-sepolia': baseSepolia,
  'arbitrum-sepolia': arbitrumSepolia,
  'optimism-sepolia': optimismSepolia,
  'polygon-amoy': polygonAmoy,
  'bsc-testnet': bscTestnet,
  'linea-sepolia': lineaSepolia,
  'avalanche-fuji': avalancheFuji,
  'celo-sepolia': celoSepolia,
}

/** One chain the ERC-8004 registries are deployed on. */
export interface ERC8004Chain {
  /** Short name, e.g. `base`. */
  key: string
  viemChain: ViemChain
  contracts: ERC8004Contracts
  testnet: boolean
}

/** Every chain this module can register and read agents on. */
export const ERC8004_CHAINS: readonly ERC8004Chain[] = [
  ...Object.entries(MAINNETS).map(([key, viemChain]) => ({ key, viemChain, contracts: MAINNET_CONTRACTS, testnet: false })),
  ...Object.entries(TESTNETS).map(([key, viemChain]) => ({ key, viemChain, contracts: TESTNET_CONTRACTS, testnet: true })),
]

/** Finds a chain by short name, chain id or CAIP-2 id. Throws when ERC-8004 is not deployed there. */
export function getERC8004Chain(chain: string | number): ERC8004Chain {
  const wanted = String(chain).replace(/^eip155:/, '')
  const entry = ERC8004_CHAINS.find((c) => c.key === wanted || String(c.viemChain.id) === wanted)
  if (!entry) {
    throw new Error(`Unknown chain: "${chain}". Supported: ${ERC8004_CHAINS.map((c) => c.key).join(', ')}`)
  }
  return entry
}

// ─── Types ───────────────────────────────────────────────────────────────────

/** ERC-8004 service endpoint (A2A, MCP, web, etc.) */
export interface ERC8004Service {
  name: 'A2A' | 'MCP' | 'web' | 'OASF' | 'ENS' | 'DID' | (string & {})
  endpoint: string
  version?: string
}

/** Registration metadata stored on-chain as a data URI */
export interface ERC8004Registration {
  type: 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1'
  name: string
  description: string
  image?: string
  services: ERC8004Service[]
  x402Support: boolean
  active: boolean
  registrations: Array<{ agentId: number; agentRegistry: string }>
  supportedTrust: string[]
}

/** Resolved on-chain agent identity */
export interface AgentIdentity {
  tokenId: bigint
  owner: Address
  agentURI: string
  chain: string
  chainId: number
  contractAddress: Address
  explorerUrl: string
  registrationData?: ERC8004Registration
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Where to send reads and writes. Public RPCs are used when `rpcUrl` is omitted. */
export interface IdentityRpcOptions {
  rpcUrl?: string
}

function resolveChainEntry(chain: string): { viemChain: ViemChain; contractAddress: Address; explorer: string } {
  const { viemChain, contracts } = getERC8004Chain(chain)
  return {
    viemChain,
    contractAddress: contracts.identity,
    explorer: viemChain.blockExplorers?.default.url.replace(/\/+$/, '') ?? '',
  }
}

/** The contract said no, as opposed to the RPC failing to answer. */
function isRevert(err: unknown): boolean {
  return (
    err instanceof BaseError &&
    err.walk((e) => e instanceof ContractFunctionRevertedError || e instanceof ContractFunctionZeroDataError) !== null
  )
}

function encodeAsDataURI(data: object): string {
  const json = JSON.stringify(data)
  const b64 = Buffer.from(json, 'utf-8').toString('base64')
  return `data:application/json;base64,${b64}`
}

function decodeAgentURI(uri: string): ERC8004Registration | undefined {
  try {
    if (uri.startsWith('data:application/json;base64,')) {
      const b64 = uri.slice('data:application/json;base64,'.length)
      return JSON.parse(Buffer.from(b64, 'base64').toString('utf-8'))
    }
    if (uri.startsWith('data:application/json,')) {
      return JSON.parse(decodeURIComponent(uri.slice('data:application/json,'.length)))
    }
    return JSON.parse(uri)
  } catch {
    return undefined
  }
}

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * Register an AI agent as an ERC-8004 on-chain identity (ERC-721 NFT).
 *
 * The agent metadata is encoded as a base64 data URI and stored directly
 * on-chain via the IdentityRegistry.register(string) function. On success
 * a token ID is minted to the caller's address.
 *
 * @example
 * const { tokenId, txHash, identityUrl } = await registerAgent({
 *   name: 'My Agent',
 *   description: 'Does useful things',
 *   evmPrivateKey: '0xabc...',
 *   chain: 'base',
 *   serviceUrl: 'https://myagent.example.com',
 * })
 */
export async function registerAgent(params: {
  name: string
  description: string
  evmPrivateKey: Hex
  /** Target chain — defaults to 'base' */
  chain?: ChainKey | (string & {})
  /** Agent's HTTP API endpoint (REST / A2A) */
  serviceUrl?: string
  /** MCP server URL */
  mcpUrl?: string
  /**
   * Address the agent is paid on. The registry records the signer as the
   * verified agent wallet at registration. A different address is advertised in
   * the registration file as unverified; call {@link linkAgentWallet} to prove it.
   */
  paymentAddress?: string
  imageUrl?: string
  rpcUrl?: string
}): Promise<{ tokenId: bigint; txHash: string; identityUrl: string }> {
  const chainKey = params.chain ?? 'base'
  const { viemChain, contractAddress, explorer } = resolveChainEntry(chainKey)

  const account = privateKeyToAccount(params.evmPrivateKey)

  // Build ERC-8004 registration JSON
  const services: ERC8004Service[] = []
  if (params.serviceUrl) {
    services.push({ name: 'A2A', endpoint: params.serviceUrl })
  }
  if (params.mcpUrl) {
    services.push({ name: 'MCP', endpoint: params.mcpUrl })
  }
  if (params.paymentAddress !== undefined) {
    if (!isAddress(params.paymentAddress)) throw new Error(`paymentAddress is not an EVM address: ${params.paymentAddress}`)
    if (getAddress(params.paymentAddress) !== account.address) {
      services.push({ name: 'agentWallet', endpoint: `eip155:${viemChain.id}:${getAddress(params.paymentAddress)}` })
    }
  }

  const registration: ERC8004Registration = {
    type: 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1',
    name: params.name,
    description: params.description,
    ...(params.imageUrl ? { image: params.imageUrl } : {}),
    services,
    x402Support: Boolean(params.paymentAddress ?? params.serviceUrl),
    active: true,
    registrations: [],
    supportedTrust: ['reputation'],
  }

  const agentURI = encodeAsDataURI(registration)

  // Create viem wallet client
  const client = createWalletClient({
    account,
    chain: viemChain,
    transport: http(params.rpcUrl),
  }).extend(publicActions)

  // Simulate first to surface revert reasons early
  await client.simulateContract({
    address: contractAddress,
    abi: IDENTITY_ABI,
    functionName: 'register',
    args: [agentURI],
    account,
  })

  // Send transaction
  const txHash = await client.writeContract({
    address: contractAddress,
    abi: IDENTITY_ABI,
    functionName: 'register',
    args: [agentURI],
    account,
  })

  // Wait for receipt and extract tokenId from Registered event
  const receipt = await client.waitForTransactionReceipt({ hash: txHash })
  if (receipt.status !== 'success') throw new Error(`Registration transaction ${txHash} reverted`)

  // parseEventLogs matches on the event topic. decodeEventLog with a fixed
  // eventName does not, and would read the registry's other logs as this one.
  const [registered] = parseEventLogs({ abi: IDENTITY_ABI, eventName: 'Registered', logs: receipt.logs }).filter(
    (log) => log.address.toLowerCase() === contractAddress.toLowerCase(),
  )
  const tokenId = registered?.args.agentId
  if (tokenId === undefined) throw new Error(`Transaction ${txHash} succeeded but emitted no Registered event`)

  const identityUrl = `${explorer}/nft/${contractAddress}/${tokenId}`

  return { tokenId, txHash, identityUrl }
}

/**
 * Look up an agent's on-chain ERC-8004 identity by token ID.
 *
 * Returns null when the token does not exist on the target chain. An RPC
 * failure throws, so "could not reach the chain" is never read as "no such agent".
 */
export async function getAgentIdentity(
  tokenId: bigint,
  chain: string = 'base',
  options: IdentityRpcOptions = {}
): Promise<AgentIdentity | null> {
  const { viemChain, contractAddress, explorer } = resolveChainEntry(chain)

  const publicClient = createPublicClient({
    chain: viemChain,
    transport: http(options.rpcUrl),
  })

  try {
    const [owner, agentURI] = await Promise.all([
      publicClient.readContract({
        address: contractAddress,
        abi: IDENTITY_ABI,
        functionName: 'ownerOf',
        args: [tokenId],
      }) as Promise<Address>,
      publicClient.readContract({
        address: contractAddress,
        abi: IDENTITY_ABI,
        functionName: 'tokenURI',
        args: [tokenId],
      }) as Promise<string>,
    ])

    const registrationData = decodeAgentURI(agentURI)

    return {
      tokenId,
      owner,
      agentURI,
      chain,
      chainId: viemChain.id,
      contractAddress,
      explorerUrl: `${explorer}/nft/${contractAddress}/${tokenId}`,
      ...(registrationData ? { registrationData } : {}),
    }
  } catch (err) {
    if (isRevert(err)) return null
    throw err
  }
}

/**
 * Return all ERC-8004 agent identities owned by a given address on a chain.
 *
 * Queries the Transfer events to enumerate all tokens minted to (or
 * transferred to) the owner, then filters to those still owned by them. Many
 * public RPCs cap the block range of a log query, so pass `fromBlock`, an
 * archive `rpcUrl`, or both.
 */
export async function getAgentsByOwner(
  ownerAddress: Address,
  chain: string = 'base',
  options: IdentityRpcOptions & { fromBlock?: bigint } = {}
): Promise<AgentIdentity[]> {
  const { viemChain, contractAddress, explorer } = resolveChainEntry(chain)

  const publicClient = createPublicClient({
    chain: viemChain,
    transport: http(options.rpcUrl),
  })

  // Enumerate Transfer events where `to` == owner (mint or transfer-in)
  const transferLogs = await publicClient.getLogs({
    address: contractAddress,
    event: {
      name: 'Transfer',
      type: 'event',
      inputs: [
        { name: 'from', type: 'address', indexed: true },
        { name: 'to', type: 'address', indexed: true },
        { name: 'tokenId', type: 'uint256', indexed: true },
      ],
    },
    args: { to: ownerAddress },
    fromBlock: options.fromBlock ?? 'earliest',
    toBlock: 'latest',
  })

  // Collect unique token IDs
  const candidateIds = new Set<bigint>()
  for (const log of transferLogs) {
    const args = log.args as { tokenId?: bigint }
    if (args?.tokenId != null) candidateIds.add(args.tokenId)
  }

  if (candidateIds.size === 0) return []

  // Verify current ownership and fetch metadata in parallel
  const results = await Promise.allSettled(
    Array.from(candidateIds).map(async (tokenId) => {
      const [currentOwner, agentURI] = await Promise.all([
        publicClient.readContract({
          address: contractAddress,
          abi: IDENTITY_ABI,
          functionName: 'ownerOf',
          args: [tokenId],
        }) as Promise<Address>,
        publicClient.readContract({
          address: contractAddress,
          abi: IDENTITY_ABI,
          functionName: 'tokenURI',
          args: [tokenId],
        }) as Promise<string>,
      ])

      if (currentOwner.toLowerCase() !== ownerAddress.toLowerCase()) return null

      const registrationData = decodeAgentURI(agentURI)

      return {
        tokenId,
        owner: currentOwner,
        agentURI,
        chain,
        chainId: viemChain.id,
        contractAddress,
        explorerUrl: `${explorer}/nft/${contractAddress}/${tokenId}`,
        ...(registrationData ? { registrationData } : {}),
      } satisfies AgentIdentity
    })
  )

  return results
    .filter(
      (r): r is PromiseFulfilledResult<AgentIdentity> =>
        r.status === 'fulfilled' && r.value !== null
    )
    .map((r) => r.value)
}

// ─── Agent wallet ────────────────────────────────────────────────────────────

/** The registry rejects a wallet proof whose deadline is more than 5 minutes out. */
const MAX_WALLET_PROOF_SECONDS = 300

/**
 * EIP-712 message the new wallet signs to accept being an agent's wallet.
 * Domain and type match `AGENT_WALLET_SET_TYPEHASH` in IdentityRegistryUpgradeable.sol.
 */
export function agentWalletTypedData(params: {
  agentId: bigint
  newWallet: Address
  /** Current owner of the agent NFT. */
  owner: Address
  /** Unix seconds, at most 5 minutes ahead of the block that includes it. */
  deadline: bigint
  chain: string | number
}) {
  const { viemChain, contracts } = getERC8004Chain(params.chain)
  return {
    domain: {
      name: 'ERC8004IdentityRegistry',
      version: '1',
      chainId: viemChain.id,
      verifyingContract: contracts.identity,
    },
    types: {
      AgentWalletSet: [
        { name: 'agentId', type: 'uint256' },
        { name: 'newWallet', type: 'address' },
        { name: 'owner', type: 'address' },
        { name: 'deadline', type: 'uint256' },
      ],
    },
    primaryType: 'AgentWalletSet',
    message: {
      agentId: params.agentId,
      newWallet: params.newWallet,
      owner: params.owner,
      deadline: params.deadline,
    },
  } as const
}

/**
 * Wallet the registry has verified for an agent, or null when none is set.
 * Registration sets it to the owner, and a transfer of the NFT clears it.
 */
export async function getAgentWallet(
  agentId: bigint,
  chain: string = 'base',
  options: IdentityRpcOptions = {}
): Promise<Address | null> {
  const { viemChain, contractAddress } = resolveChainEntry(chain)
  const client = createPublicClient({ chain: viemChain, transport: http(options.rpcUrl) })
  const wallet = await client.readContract({
    address: contractAddress,
    abi: IDENTITY_ABI,
    functionName: 'getAgentWallet',
    args: [agentId],
  })
  return wallet === zeroAddress ? null : wallet
}

/**
 * Link a payment wallet to an agent identity.
 *
 * The owner sends the transaction; the new wallet proves control by signing it.
 * Pass the wallet's key, or a `signWallet` callback when the key lives in an
 * external signer or a smart account (ERC-1271).
 */
export async function linkAgentWallet(
  params: {
    agentId: bigint
    chain?: string
    ownerPrivateKey: Hex
    rpcUrl?: string
  } & (
    | { walletPrivateKey: Hex }
    | { wallet: Address; signWallet: (typedData: ReturnType<typeof agentWalletTypedData>) => Promise<Hex> }
  )
): Promise<{ txHash: Hex; wallet: Address }> {
  const chain = params.chain ?? 'base'
  const { viemChain, contractAddress } = resolveChainEntry(chain)
  const account = privateKeyToAccount(params.ownerPrivateKey)
  const client = createWalletClient({ account, chain: viemChain, transport: http(params.rpcUrl) }).extend(publicActions)

  const [owner, block] = await Promise.all([
    client.readContract({ address: contractAddress, abi: IDENTITY_ABI, functionName: 'ownerOf', args: [params.agentId] }),
    client.getBlock(),
  ])
  const signer = 'walletPrivateKey' in params ? privateKeyToAccount(params.walletPrivateKey) : undefined
  const wallet = signer ? signer.address : getAddress((params as { wallet: Address }).wallet)
  const typedData = agentWalletTypedData({
    agentId: params.agentId,
    newWallet: wallet,
    owner,
    // Chain time, not local time: the contract compares against block.timestamp.
    deadline: block.timestamp + BigInt(MAX_WALLET_PROOF_SECONDS - 30),
    chain,
  })
  const signature = signer
    ? await signer.signTypedData(typedData)
    : await (params as { signWallet: (t: typeof typedData) => Promise<Hex> }).signWallet(typedData)

  const { request } = await client.simulateContract({
    address: contractAddress,
    abi: IDENTITY_ABI,
    functionName: 'setAgentWallet',
    args: [params.agentId, wallet, typedData.message.deadline, signature],
    account,
  })
  const txHash = await client.writeContract(request)
  const receipt = await client.waitForTransactionReceipt({ hash: txHash })
  if (receipt.status !== 'success') throw new Error(`setAgentWallet transaction ${txHash} reverted`)
  return { txHash, wallet }
}

/** Remove the verified wallet from an agent. Only the owner or an operator may do it. */
export async function unlinkAgentWallet(params: {
  agentId: bigint
  chain?: string
  ownerPrivateKey: Hex
  rpcUrl?: string
}): Promise<{ txHash: Hex }> {
  const { viemChain, contractAddress } = resolveChainEntry(params.chain ?? 'base')
  const account = privateKeyToAccount(params.ownerPrivateKey)
  const client = createWalletClient({ account, chain: viemChain, transport: http(params.rpcUrl) }).extend(publicActions)
  const { request } = await client.simulateContract({
    address: contractAddress,
    abi: IDENTITY_ABI,
    functionName: 'unsetAgentWallet',
    args: [params.agentId],
    account,
  })
  const txHash = await client.writeContract(request)
  const receipt = await client.waitForTransactionReceipt({ hash: txHash })
  if (receipt.status !== 'success') throw new Error(`unsetAgentWallet transaction ${txHash} reverted`)
  return { txHash }
}
