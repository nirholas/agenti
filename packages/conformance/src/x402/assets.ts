/**
 * USDC deployments whose EIP-712 domain was read from the chain on 2026-12-18
 * (`name()` and `version()` through public RPC). A signature over any other
 * domain is rejected by the token contract, so a seller that advertises a
 * different `extra.name` makes every payment fail on that network.
 */
export interface KnownAsset {
  network: string
  chainId: number
  address: `0x${string}`
  name: string
  version: string
  testnet: boolean
  /** The other side of the mainnet/testnet pair, used for wrong-network attacks. */
  sibling?: string
  /** x402 v1 network name, used to build v1 payloads. */
  v1Name: string
}

export const KNOWN_ASSETS: readonly KnownAsset[] = [
  { network: 'eip155:8453', chainId: 8453, address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', name: 'USD Coin', version: '2', testnet: false, sibling: 'eip155:84532', v1Name: 'base' },
  { network: 'eip155:84532', chainId: 84532, address: '0x036CbD53842c5426634e7929541eC2318f3dCF7e', name: 'USDC', version: '2', testnet: true, sibling: 'eip155:8453', v1Name: 'base-sepolia' },
  { network: 'eip155:42161', chainId: 42161, address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', name: 'USD Coin', version: '2', testnet: false, sibling: 'eip155:421614', v1Name: 'arbitrum' },
  { network: 'eip155:421614', chainId: 421614, address: '0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d', name: 'USD Coin', version: '2', testnet: true, sibling: 'eip155:42161', v1Name: 'arbitrum-sepolia' },
  { network: 'eip155:1', chainId: 1, address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', name: 'USD Coin', version: '2', testnet: false, sibling: 'eip155:11155111', v1Name: 'ethereum' },
  { network: 'eip155:11155111', chainId: 11155111, address: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238', name: 'USDC', version: '2', testnet: true, sibling: 'eip155:1', v1Name: 'sepolia' },
  { network: 'eip155:137', chainId: 137, address: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', name: 'USD Coin', version: '2', testnet: false, v1Name: 'polygon' },
  { network: 'eip155:10', chainId: 10, address: '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85', name: 'USD Coin', version: '2', testnet: false, v1Name: 'optimism' },
  { network: 'eip155:43114', chainId: 43114, address: '0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E', name: 'USD Coin', version: '2', testnet: false, v1Name: 'avalanche' },
]

export const BASE = 'eip155:8453'
export const BASE_SEPOLIA = 'eip155:84532'

export function knownAsset(network: string, address?: string): KnownAsset | undefined {
  return KNOWN_ASSETS.find((a) => a.network === network && (address === undefined || a.address.toLowerCase() === address.toLowerCase()))
}

/** The chain id of an `eip155:<id>` network, or undefined for anything else. */
export function evmChainId(network: string): number | undefined {
  const match = /^eip155:(\d+)$/.exec(network)
  return match ? Number(match[1]) : undefined
}

/** CAIP-2: `namespace:reference`. */
export function isCaip2(network: unknown): network is string {
  return typeof network === 'string' && /^[-a-z0-9]{3,8}:[-_a-zA-Z0-9]{1,32}$/.test(network)
}

/**
 * Payees known to burn money: their private key is lost. A seller advertising
 * one fails R2. 0x40252CFD…2402 was the default receive address of many
 * nirholas x402 projects (BLOCKED_PAY_TO in Sperax/USDs-x402-facilitator).
 * Add more with `blockedPayees` / `--blocked-payee`.
 */
export const BLOCKED_PAYEES: readonly string[] = ['0x40252CFDF8B20Ed757D61ff157719F33Ec332402']
