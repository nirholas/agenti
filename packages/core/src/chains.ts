/**
 * The one list of chains and tokens agenti knows about.
 *
 * Balances, sends, x402 gates, the facilitator and the funding plugins all read
 * this table, so a chain is either supported the same way everywhere or absent.
 *
 * Sources: USDC from Circle's contract address page, USDT from tether.to and
 * the USDT0 deployment list. Every symbol, decimals value, EIP-712 domain and
 * EIP-3009 / EIP-2612 flag below was read back from the contract itself with
 * `scripts/verify-registry.mjs`; run that again after any edit.
 */
import {
  arbitrum, arbitrumSepolia, avalanche, base, baseSepolia, bsc, celo, codex, cronos,
  hyperEvm, injective, ink, linea, mainnet, mantle, monad, morph, optimism, plasma,
  plumeMainnet, polygon, sei, sepolia, sonic, unichain, worldchain, xLayer, zksync,
} from 'viem/chains'
import type { Chain as ViemChain } from 'viem'

export type EvmChainKey =
  | 'ethereum' | 'base' | 'arbitrum' | 'polygon' | 'optimism' | 'avalanche' | 'bsc'
  | 'celo' | 'linea' | 'sonic' | 'unichain' | 'worldchain' | 'zksync' | 'ink'
  | 'hyperevm' | 'monad' | 'sei' | 'cronos' | 'plasma' | 'plume' | 'xlayer' | 'morph'
  | 'codex' | 'injective' | 'mantle'
  | 'sepolia' | 'base-sepolia' | 'arbitrum-sepolia'

export type SolanaChainKey = 'solana' | 'solana-devnet'

/** Every chain agenti can read balances on and send from. */
export type Chain = EvmChainKey | SolanaChainKey

/** Marks the chain's own coin (ETH, POL, SOL, ...) wherever a token is named. */
export const NATIVE = 'native'

export interface TokenInfo {
  /** Symbol callers use. The on-chain symbol can differ, for example USDT is "USD₮0" on Arbitrum. */
  symbol: string
  /** Contract address, SPL mint, or 'native'. */
  address: string
  decimals: number
  /** EIP-712 domain of the token contract. Absent when the contract has none. */
  domain?: { name: string; version: string }
  /** The token implements `transferWithAuthorization`, so it can be sent without gas. */
  eip3009?: true
  /** The token implements `permit`. */
  eip2612?: true
  /** A wrapped or pegged copy that the issuer of the original does not back. */
  bridged?: true
}

interface ChainBase {
  key: Chain
  name: string
  /** CAIP-2 id, the form x402 v2 uses. */
  caip2: string
  /** Other names that resolve here: x402 v1 names and common short forms. */
  aliases: string[]
  testnet: boolean
  native: TokenInfo
  tokens: TokenInfo[]
  /** Environment variables checked for an RPC URL, in order. */
  rpcEnv: string[]
}

export interface EvmChainInfo extends ChainBase {
  kind: 'evm'
  key: EvmChainKey
  chainId: number
  viemChain: ViemChain
}

export interface SolanaChainInfo extends ChainBase {
  kind: 'solana'
  key: SolanaChainKey
  defaultRpc: string
}

export type ChainInfo = EvmChainInfo | SolanaChainInfo

const usdc = (address: string, name = 'USDC'): TokenInfo => ({
  symbol: 'USDC', address, decimals: 6, domain: { name, version: '2' }, eip3009: true, eip2612: true,
})

const usdt = (address: string, extra: Omit<TokenInfo, 'symbol' | 'address' | 'decimals'> & { decimals?: number } = {}): TokenInfo => ({
  symbol: 'USDT', address, decimals: 6, ...extra,
})

/** USDT0, the omnichain USDT: EIP-3009 and EIP-2612 with domain version 1. */
const usdt0 = (address: string, name: string): TokenInfo =>
  usdt(address, { domain: { name, version: '1' }, eip3009: true, eip2612: true })

function evm(
  key: EvmChainKey,
  viemChain: ViemChain,
  tokens: TokenInfo[],
  options: { aliases?: string[]; rpcEnv?: string[] } = {},
): EvmChainInfo {
  return {
    kind: 'evm',
    key,
    name: viemChain.name,
    caip2: `eip155:${viemChain.id}`,
    chainId: viemChain.id,
    aliases: options.aliases ?? [],
    testnet: viemChain.testnet === true,
    native: { symbol: viemChain.nativeCurrency.symbol, address: NATIVE, decimals: viemChain.nativeCurrency.decimals },
    tokens,
    rpcEnv: [`AGENTI_RPC_${key.toUpperCase().replace(/-/g, '_')}`, ...(options.rpcEnv ?? [])],
    viemChain,
  }
}

/** The same chain with a default RPC that answers without an API key. */
const withRpc = (chain: ViemChain, url: string): ViemChain => ({ ...chain, rpcUrls: { ...chain.rpcUrls, default: { http: [url] } } })

const REGISTRY: ChainInfo[] = [
  evm('ethereum', mainnet, [
    usdc('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', 'USD Coin'),
    // The original Tether contract: no permit, no EIP-3009, and transfer() returns nothing.
    usdt('0xdAC17F958D2ee523a2206206994597C13D831ec7'),
  ], { aliases: ['ethereum-mainnet', 'mainnet', 'eth'], rpcEnv: ['ETH_RPC_URL'] }),
  evm('base', base, [
    usdc('0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', 'USD Coin'),
  ], { aliases: ['base-mainnet'], rpcEnv: ['BASE_RPC_URL'] }),
  evm('arbitrum', arbitrum, [
    usdc('0xaf88d065e77c8cC2239327C5EDb3A432268e5831', 'USD Coin'),
    usdt0('0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', 'USD₮0'),
  ], { aliases: ['arbitrum-mainnet', 'arbitrum-one', 'arb'], rpcEnv: ['ARB_RPC_URL'] }),
  evm('polygon', polygon, [
    usdc('0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', 'USD Coin'),
    usdt('0xc2132D05D31c914a87C6611C10748AEb04B58e8F', { eip2612: true }),
  ], { aliases: ['polygon-mainnet', 'matic'], rpcEnv: ['POLYGON_RPC_URL'] }),
  evm('optimism', optimism, [
    usdc('0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85', 'USD Coin'),
    usdt0('0x01bFF41798a0BcF287b996046Ca68b395DbC1071', 'USD₮0'),
  ], { aliases: ['optimism-mainnet', 'op'] }),
  evm('avalanche', avalanche, [
    usdc('0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E', 'USD Coin'),
    usdt('0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7', { domain: { name: 'TetherToken', version: '1' }, eip2612: true }),
  ], { aliases: ['avalanche-mainnet', 'avax'] }),
  evm('bsc', withRpc(bsc, 'https://bsc-dataseed.bnbchain.org'), [
    { symbol: 'USDC', address: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', decimals: 18, bridged: true },
    { symbol: 'USDT', address: '0x55d398326f99059fF775485246999027B3197955', decimals: 18, bridged: true },
  ], { aliases: ['bsc-mainnet', 'bnb'] }),
  evm('celo', celo, [
    usdc('0xcebA9300f2b948710d2653dD7B07f33A8B32118C'),
    usdt0('0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e', 'Tether USD'),
  ], { aliases: ['celo-mainnet'] }),
  evm('linea', linea, [usdc('0x176211869cA2b568f2A7D4EE941E073a821EE1ff')]),
  evm('sonic', sonic, [usdc('0x29219dd400f2Bf60E5a23d13Be72B486D4038894')]),
  evm('unichain', unichain, [
    usdc('0x078D782b760474a361dDA0AF3839290b0EF57AD6'),
    usdt0('0x9151434b16b9763660705744891fA906F660EcC5', 'USD₮0'),
  ]),
  evm('worldchain', worldchain, [usdc('0x79A02482A880bCE3F13e09Da970dC34db4CD24d1')], { aliases: ['world'] }),
  evm('zksync', zksync, [usdc('0x1d17CBcF0D6D143135aE902365D2E5e2A16538D4')]),
  evm('ink', ink, [
    usdc('0x2D270e6886d130D724215A266106e6832161EAEd'),
    usdt0('0x0200C29006150606B650577BBE7B6248F58470c1', 'USD₮0'),
  ]),
  evm('hyperevm', hyperEvm, [
    usdc('0xb88339CB7199b77E23DB6E890353E22632Ba630f'),
    usdt0('0xB8CE59FC3717ada4C02eaDF9682A9e934F625ebb', 'USD₮0'),
  ]),
  evm('monad', monad, [
    usdc('0x754704Bc059F8C67012fEd69BC8A327a5aafb603'),
    usdt0('0xe7cd86e13AC4309349F30B3435a9d337750fC82D', 'USDT0'),
  ]),
  evm('sei', sei, [
    usdc('0xe15fC38F6D8c56aF07bbCBe3BAf5708A2Bf42392'),
    usdt0('0x9151434b16b9763660705744891fA906F660EcC5', 'USD₮0'),
  ]),
  evm('cronos', cronos, [usdc('0x3D7F2C478aAfdB65542BCB44bCeeC05849999d2D')]),
  evm('plasma', plasma, [
    usdc('0x2d661C89D812261039AF9764eceaAee884f5F67F'),
    usdt0('0xB8CE59FC3717ada4C02eaDF9682A9e934F625ebb', 'USDT0'),
  ]),
  evm('plume', plumeMainnet, [usdc('0x222365EF19F7947e5484218551B56bb3965Aa7aF')]),
  evm('xlayer', xLayer, [
    usdc('0xB6CEceAB302E2E4948951eE7843FC24E92933061'),
    usdt0('0x779Ded0c9e1022225f8E0630b35a9b54bE713736', 'USD₮0'),
  ]),
  evm('morph', morph, [
    usdc('0xCfb1186F4e93D60E60a8bDd997427D1F33bc372B'),
    usdt0('0xe7cd86e13AC4309349F30B3435a9d337750fC82D', 'USDT0'),
  ]),
  evm('codex', codex, [usdc('0xd996633a415985DBd7D6D12f4A4343E31f5037cf')]),
  evm('injective', injective, [usdc('0xa00C59fF5a080D2b954d0c75e46E22a0c371235a')]),
  evm('mantle', mantle, [usdt0('0x779Ded0c9e1022225f8E0630b35a9b54bE713736', 'USDT0')]),
  {
    kind: 'solana',
    key: 'solana',
    name: 'Solana',
    caip2: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
    aliases: ['solana-mainnet', 'mainnet-beta', 'sol'],
    testnet: false,
    native: { symbol: 'SOL', address: NATIVE, decimals: 9 },
    tokens: [
      { symbol: 'USDC', address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', decimals: 6 },
      { symbol: 'USDT', address: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', decimals: 6 },
    ],
    rpcEnv: ['AGENTI_RPC_SOLANA', 'SOLANA_RPC_URL'],
    defaultRpc: 'https://api.mainnet-beta.solana.com',
  },
  evm('sepolia', withRpc(sepolia, 'https://ethereum-sepolia-rpc.publicnode.com'), [
    usdc('0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238'),
  ], { aliases: ['ethereum-sepolia'] }),
  evm('base-sepolia', baseSepolia, [usdc('0x036CbD53842c5426634e7929541eC2318f3dCF7e')], { rpcEnv: ['BASE_SEPOLIA_RPC_URL'] }),
  evm('arbitrum-sepolia', arbitrumSepolia, [usdc('0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d', 'USD Coin')]),
  {
    kind: 'solana',
    key: 'solana-devnet',
    name: 'Solana Devnet',
    caip2: 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1',
    aliases: ['devnet'],
    testnet: true,
    native: { symbol: 'SOL', address: NATIVE, decimals: 9 },
    tokens: [{ symbol: 'USDC', address: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU', decimals: 6 }],
    rpcEnv: ['AGENTI_RPC_SOLANA_DEVNET'],
    defaultRpc: 'https://api.devnet.solana.com',
  },
]

/** All chains, mainnets first. Pass `testnets: false` for mainnets only. */
export function listChains(options: { testnets?: boolean } = {}): ChainInfo[] {
  return REGISTRY.filter((chain) => options.testnets !== false || !chain.testnet)
}

/**
 * Finds a chain by key, CAIP-2 id, x402 v1 name, short alias or EVM chain id.
 * Returns undefined when agenti does not know it.
 */
export function findChain(network: string | number): ChainInfo | undefined {
  if (typeof network === 'number') return REGISTRY.find((c) => c.kind === 'evm' && c.chainId === network)
  const wanted = network.trim().toLowerCase()
  return REGISTRY.find((c) => c.key === wanted || c.caip2.toLowerCase() === wanted || c.aliases.includes(wanted))
}

/** Like {@link findChain}, but an unknown chain is an error. */
export function getChainInfo(network: string | number): ChainInfo {
  const chain = findChain(network)
  if (!chain) throw new Error(`Unknown chain "${network}". Known chains: ${REGISTRY.map((c) => c.key).join(', ')}`)
  return chain
}

/**
 * Finds a token on a chain by symbol ('USDC', 'USDT', 'ETH'), by address, or by
 * 'native'. Returns undefined for a token outside the registry, including for a
 * symbol that exists on other chains only.
 */
export function findToken(network: string | number | ChainInfo, token: string): TokenInfo | undefined {
  const chain = typeof network === 'object' ? network : getChainInfo(network)
  const wanted = token.trim()
  const upper = wanted.toUpperCase()
  if (wanted.toLowerCase() === NATIVE || upper === chain.native.symbol.toUpperCase()) return chain.native
  return chain.tokens.find(
    (t) => t.symbol === upper || (chain.kind === 'evm' ? t.address.toLowerCase() === wanted.toLowerCase() : t.address === wanted),
  )
}

/**
 * The RPC URL for a chain: the explicit override, then the chain's environment
 * variables (`AGENTI_RPC_BASE`, `AGENTI_RPC_ETHEREUM`, ...), then a public
 * default. Public defaults are rate limited; set your own for production.
 */
export function rpcUrlFor(network: string | number | ChainInfo, overrides?: Partial<Record<string, string>>): string {
  const chain = typeof network === 'object' ? network : getChainInfo(network)
  const explicit = overrides?.[chain.key] ?? overrides?.[chain.caip2]
  if (explicit) return explicit
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
  for (const name of chain.rpcEnv) {
    const value = env?.[name]
    if (value) return value
  }
  if (chain.kind === 'solana') return chain.defaultRpc
  const url = chain.viemChain.rpcUrls.default.http[0]
  if (!url) throw new Error(`No RPC URL for ${chain.key}; set ${chain.rpcEnv[0]}`)
  return url
}

/** Block explorer link for a transaction. */
export function explorerTxUrl(network: string | number | ChainInfo, hash: string): string | undefined {
  const chain = typeof network === 'object' ? network : getChainInfo(network)
  if (chain.kind === 'solana') return `https://solscan.io/tx/${hash}${chain.testnet ? '?cluster=devnet' : ''}`
  const explorer = chain.viemChain.blockExplorers?.default.url
  return explorer ? `${explorer.replace(/\/$/, '')}/tx/${hash}` : undefined
}
