import fs from 'fs'
import path from 'path'
import type { AbiItem } from './parser.js'

// Etherscan API V2 serves every EVM chain from one endpoint, selected by chain
// id, and rejects requests without an API key. The per-chain V1 endpoints
// (api.basescan.org, api.arbiscan.io, ...) have been shut down.
const ETHERSCAN_V2_ENDPOINT = 'https://api.etherscan.io/v2/api'

const SOURCIFY_CHAIN_IDS: Record<string, number> = {
  eth: 1,
  mainnet: 1,
  base: 8453,
  arbitrum: 42161,
  optimism: 10,
  polygon: 137,
  bsc: 56,
  avalanche: 43114,
}

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/

export async function fetchAbi(source: string, chain = 'mainnet'): Promise<AbiItem[]> {
  // Local JSON file
  if (!source.startsWith('0x') && !source.startsWith('http')) {
    const filePath = path.resolve(source)
    const raw = fs.readFileSync(filePath, 'utf-8')
    const parsed = JSON.parse(raw) as AbiItem[] | { abi: AbiItem[] }
    // Support both bare ABI arrays and Hardhat/Foundry artifact format
    return Array.isArray(parsed) ? parsed : (parsed as { abi: AbiItem[] }).abi
  }

  // URL
  if (source.startsWith('http')) {
    const res = await fetch(source)
    if (!res.ok) throw new Error(`Failed to fetch ABI from URL: ${res.statusText}`)
    const parsed = (await res.json()) as AbiItem[] | { abi: AbiItem[] }
    return Array.isArray(parsed) ? parsed : (parsed as { abi: AbiItem[] }).abi
  }

  // Contract address. Sourcify needs no key and resolves proxies to their
  // implementation ABI, so it goes first; Etherscan V2 is the keyed fallback.
  if (!ADDRESS_RE.test(source)) {
    throw new Error(`Invalid source: "${source}". Must be a file path, URL, or 0x address.`)
  }

  const abi =
    (await trySourcify(source, chain)) ??
    (await tryEtherscan(source, chain)) ??
    null

  if (!abi) {
    throw new Error(
      `Could not fetch ABI for ${source} on ${chain}. ` +
        `Contract may not be verified. Try providing the ABI file directly.`
    )
  }

  return abi
}

async function tryEtherscan(address: string, chain: string): Promise<AbiItem[] | null> {
  const chainId = SOURCIFY_CHAIN_IDS[chain]
  const apiKey = process.env['ETHERSCAN_API_KEY']
  if (!chainId || !apiKey) return null

  const params = new URLSearchParams({
    chainid: String(chainId),
    module: 'contract',
    action: 'getabi',
    address,
    apikey: apiKey,
  })

  try {
    const res = await fetch(`${ETHERSCAN_V2_ENDPOINT}?${params}`)
    if (!res.ok) return null
    const data = (await res.json()) as { status: string; result: string }
    if (data.status !== '1') return null
    return JSON.parse(data.result)
  } catch {
    return null
  }
}

const SOURCIFY_V2 = 'https://sourcify.dev/server/v2/contract'

interface SourcifyContract {
  abi?: AbiItem[]
  proxyResolution?: { isProxy?: boolean; implementations?: Array<{ address: string }> }
}

async function sourcifyContract(chainId: number, address: string): Promise<SourcifyContract | null> {
  try {
    const res = await fetch(`${SOURCIFY_V2}/${chainId}/${address}?fields=abi,proxyResolution`)
    if (!res.ok) return null
    return (await res.json()) as SourcifyContract
  } catch {
    return null
  }
}

async function trySourcify(address: string, chain: string): Promise<AbiItem[] | null> {
  const chainId = SOURCIFY_CHAIN_IDS[chain]
  if (!chainId) return null

  const contract = await sourcifyContract(chainId, address)
  if (!contract) return null

  // A proxy's own ABI is only its admin surface. Callers want the functions of
  // the contract behind it, which are served from the proxy address.
  const implementation = contract.proxyResolution?.isProxy
    ? contract.proxyResolution.implementations?.[0]?.address
    : undefined
  if (implementation) {
    const behind = await sourcifyContract(chainId, implementation)
    if (behind?.abi?.length) return behind.abi
  }

  return contract.abi?.length ? contract.abi : null
}
