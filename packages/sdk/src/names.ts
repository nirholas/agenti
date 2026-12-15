/**
 * Turns `agent.eth` and `agent.sol` into addresses.
 *
 * ENS goes through viem's Universal Resolver call, SNS through
 * `@bonfida/spl-name-service`. A name is resolved fresh on every call: a cached
 * record that has since moved would send money to the wrong wallet.
 */
import { createPublicClient, getAddress, http, isAddress, toCoinType } from 'viem'
import { mainnet } from 'viem/chains'
import { normalize } from 'viem/ens'
import { Connection, PublicKey } from '@solana/web3.js'
import { getChainInfo, rpcUrlFor } from '@agenti/core'
import type { Chain, ChainInfo } from '@agenti/core'

export interface ResolvedRecipient {
  address: string
  /** The name that was resolved, normalized. Absent when an address was given. */
  name?: string
  registry?: 'ens' | 'sns'
}

export interface ResolveOptions {
  /** Chain the money will move on. Default 'base' for ENS, 'solana' for SNS. */
  chain?: Chain
  rpcUrls?: Partial<Record<string, string>>
}

/** A URL, a payable name, an address, or none of those. Never guesses. */
export type PayTarget =
  | { kind: 'url'; url: string }
  | { kind: 'ens' | 'sns'; name: string }
  | { kind: 'address'; chainKind: 'evm' | 'solana'; address: string }

function solanaAddress(value: string): string | undefined {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value)) return undefined
  try {
    return new PublicKey(value).toBase58()
  } catch {
    return undefined
  }
}

/**
 * Classifies what `agent.pay()` was given.
 *
 * Only `http://` and `https://` strings are URLs. `agent.eth` is a name and
 * `https://agent.eth/report` is a URL, so the two cannot be confused. Anything
 * else with a dot (`api.example.com`) is refused rather than guessed at.
 */
export function parsePayTarget(target: string): PayTarget {
  const value = target.trim()
  if (/^https?:\/\//i.test(value)) return { kind: 'url', url: value }
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) {
    throw new Error(`Cannot pay "${value}": only http(s) URLs, addresses, .eth and .sol names are supported`)
  }
  if (/^0x[0-9a-f]{40}$/i.test(value)) {
    // Mixed case carries a checksum; a wrong one means a typo.
    if (!isAddress(value)) throw new Error(`Address ${value} has a bad checksum`)
    return { kind: 'address', chainKind: 'evm', address: getAddress(value) }
  }
  const solana = solanaAddress(value)
  if (solana) return { kind: 'address', chainKind: 'solana', address: solana }
  if (/^[^\s/]+\.eth$/i.test(value)) return { kind: 'ens', name: normalize(value) }
  if (/^[^\s/]+\.(sol|sns)$/i.test(value)) return { kind: 'sns', name: value.toLowerCase() }
  throw new Error(
    `Cannot pay "${value}". Use a full URL (https://...), an address, or a .eth or .sol name.` +
      (value.includes('.') ? ` If this is a web resource, pass "https://${value}".` : ''),
  )
}

async function resolveEns(name: string, chain: ChainInfo, options: ResolveOptions): Promise<string> {
  if (chain.kind !== 'evm') {
    throw new Error(`${name} is an ENS name and the payment is on ${chain.key}. Use a .sol name or a Solana address.`)
  }
  const client = createPublicClient({ chain: mainnet, transport: http(rpcUrlFor('ethereum', options.rpcUrls)) })
  const { chainId } = chain
  if (chainId !== mainnet.id && !chain.testnet) {
    // ENSIP-11: the owner can publish a different address per chain.
    const specific = await client.getEnsAddress({ name, coinType: toCoinType(chainId) })
    if (specific) return getAddress(specific)
  }
  const address = await client.getEnsAddress({ name })
  if (!address) throw new Error(`${name} does not resolve to an address`)
  if (chainId !== mainnet.id) {
    // An EOA controls the same address on every EVM chain. A contract wallet may
    // not exist there at all, and funds sent to it could be lost.
    const code = await client.getCode({ address })
    if (code && code !== '0x' && !code.startsWith('0xef0100')) {
      throw new Error(
        `${name} points to a contract on Ethereum and has no ${chain.key} record, ` +
          `so paying it on ${chain.key} could lose the funds. Ask the owner to set one, or pay on ethereum.`,
      )
    }
  }
  return getAddress(address)
}

async function resolveSns(name: string, chain: ChainInfo, options: ResolveOptions): Promise<string> {
  if (chain.kind !== 'solana') {
    throw new Error(`${name} is a Solana name and the payment is on ${chain.key}. Pay on 'solana' or use a .eth name.`)
  }
  const { safeResolve } = await import('@bonfida/spl-name-service')
  // Names live on mainnet, whichever cluster is paid on.
  const connection = new Connection(rpcUrlFor('solana', options.rpcUrls), 'confirmed')
  try {
    return (await safeResolve(connection, name)).toBase58()
  } catch (err) {
    throw new Error(`${name} could not be resolved: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/**
 * Resolves an address, `.eth` or `.sol` name to an address on the chain being
 * paid on. Throws when the two do not match; it never returns a guess.
 */
export async function resolveRecipient(recipient: string, options: ResolveOptions = {}): Promise<ResolvedRecipient> {
  const target = parsePayTarget(recipient)
  if (target.kind === 'url') throw new Error(`${recipient} is a URL, not a recipient`)
  const chain = getChainInfo(
    options.chain ?? (target.kind === 'sns' || (target.kind === 'address' && target.chainKind === 'solana') ? 'solana' : 'base'),
  )
  if (target.kind === 'address') {
    if (target.chainKind !== chain.kind) {
      throw new Error(`${target.address} is not a ${chain.key} address`)
    }
    return { address: target.address }
  }
  const address =
    target.kind === 'ens' ? await resolveEns(target.name, chain, options) : await resolveSns(target.name, chain, options)
  return { address, name: target.name, registry: target.kind }
}
