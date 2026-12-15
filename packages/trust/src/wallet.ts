/**
 * Wallet identity on EVM and Solana, and the one signing scheme this package uses.
 *
 * Wallet parsing is ported from nirholas/x402-reputation (src/wallet.ts, Apache-2.0).
 */

import { createPrivateKey, createPublicKey, sign as nodeSign, verify as nodeVerify } from 'node:crypto'
import { getAddress, isHex, verifyMessage, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'

export const SOLANA_MAINNET = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'
export const SOLANA_DEVNET = 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1'

export type Rail = 'evm' | 'solana'

export interface Wallet {
  rail: Rail
  /** Checksummed hex on EVM, base58 on Solana. */
  address: string
}

const EVM_RE = /^0x[0-9a-fA-F]{40}$/
const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

/** Decodes base58, or returns null when the string is not base58. */
export function decodeBase58(input: string): Uint8Array | null {
  if (input.length === 0 || input.length > 128) return null
  const bytes: number[] = []
  for (const char of input) {
    let carry = ALPHABET.indexOf(char)
    if (carry < 0) return null
    for (let i = 0; i < bytes.length; i++) {
      carry += (bytes[i] as number) * 58
      bytes[i] = carry & 0xff
      carry >>= 8
    }
    while (carry > 0) {
      bytes.push(carry & 0xff)
      carry >>= 8
    }
  }
  for (const char of input) {
    if (char !== '1') break
    bytes.push(0)
  }
  return Uint8Array.from(bytes.reverse())
}

export function encodeBase58(input: Uint8Array): string {
  const digits: number[] = []
  for (const byte of input) {
    let carry = byte
    for (let i = 0; i < digits.length; i++) {
      carry += (digits[i] as number) << 8
      digits[i] = carry % 58
      carry = Math.floor(carry / 58)
    }
    while (carry > 0) {
      digits.push(carry % 58)
      carry = Math.floor(carry / 58)
    }
  }
  let out = ''
  for (const byte of input) {
    if (byte !== 0) break
    out += '1'
  }
  return out + digits.reverse().map((d) => ALPHABET[d]).join('')
}

/** Parses an address on either rail. Returns null when it is neither. */
export function parseWallet(input: unknown): Wallet | null {
  if (typeof input !== 'string') return null
  if (EVM_RE.test(input)) return { rail: 'evm', address: getAddress(input.toLowerCase()) }
  if (input.length >= 32 && input.length <= 44 && decodeBase58(input)?.length === 32) {
    return { rail: 'solana', address: input }
  }
  return null
}

export function requireWallet(input: unknown, field = 'wallet'): Wallet {
  const wallet = parseWallet(input)
  if (!wallet) throw new Error(`${field} must be an EVM address or a base58 Solana public key`)
  return wallet
}

export function sameWallet(a: unknown, b: unknown): boolean {
  const left = parseWallet(a)
  const right = parseWallet(b)
  return left !== null && right !== null && left.rail === right.rail && left.address === right.address
}

/** A CAIP-10 account id: `eip155:8453:0x...` or `solana:<genesis>:<pubkey>`. */
export function parseAccountId(input: unknown): (Wallet & { network: string }) | null {
  if (typeof input !== 'string') return null
  const match = /^((?:eip155:[1-9]\d{0,15})|(?:solana:[1-9A-HJ-NP-Za-km-z]{32})):([0-9a-zA-Z]+)$/.exec(input)
  if (!match) return null
  const network = match[1] as string
  const wallet = parseWallet(match[2])
  if (!wallet || (wallet.rail === 'evm') !== network.startsWith('eip155:')) return null
  return { ...wallet, network }
}

export function toAccountId(address: string, network: string): string {
  const id = parseAccountId(`${network}:${address}`)
  if (!id) throw new Error(`${address} is not an account on ${network}`)
  return `${id.network}:${id.address}`
}

// ─── Signing ─────────────────────────────────────────────────────────────────

/** Something that can sign text for one wallet. Back it with a key, a KMS or a hardware wallet. */
export interface WalletSigner {
  address: string
  /** EVM: an EIP-191 signature in hex. Solana: an Ed25519 signature in base58. */
  signMessage(message: string): Promise<string>
}

export function evmSigner(privateKey: Hex): WalletSigner {
  const account = privateKeyToAccount(privateKey)
  return { address: account.address, signMessage: (message) => account.signMessage({ message }) }
}

const PKCS8_ED25519 = Buffer.from('302e020100300506032b657004220420', 'hex')
const SPKI_ED25519 = Buffer.from('302a300506032b6570032100', 'hex')

/** Accepts a 64-byte Solana secret key or its 32-byte seed. */
export function solanaSigner(secretKey: Uint8Array): WalletSigner {
  if (secretKey.length !== 64 && secretKey.length !== 32) throw new Error('A Solana secret key is 64 bytes, or a 32-byte seed')
  const key = createPrivateKey({
    key: Buffer.concat([PKCS8_ED25519, Buffer.from(secretKey.slice(0, 32))]),
    format: 'der',
    type: 'pkcs8',
  })
  const publicKey = createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(SPKI_ED25519.length)
  if (secretKey.length === 64 && !publicKey.equals(Buffer.from(secretKey.slice(32)))) {
    throw new Error('This Solana secret key does not match the public key inside it')
  }
  return {
    address: encodeBase58(publicKey),
    signMessage: async (message) => encodeBase58(nodeSign(null, Buffer.from(message, 'utf8'), key)),
  }
}

/** Checks a signature made by a key-held wallet. Smart accounts (ERC-1271) are not supported. */
export async function verifyWalletSignature(params: { address: string; message: string; signature: string }): Promise<boolean> {
  const wallet = parseWallet(params.address)
  if (!wallet) return false
  if (wallet.rail === 'evm') {
    if (!isHex(params.signature)) return false
    try {
      return await verifyMessage({ address: wallet.address as Hex, message: params.message, signature: params.signature })
    } catch {
      return false
    }
  }
  const signature = decodeBase58(params.signature)
  const publicKey = decodeBase58(wallet.address)
  if (signature?.length !== 64 || !publicKey) return false
  const key = createPublicKey({ key: Buffer.concat([SPKI_ED25519, publicKey]), format: 'der', type: 'spki' })
  return nodeVerify(null, Buffer.from(params.message, 'utf8'), key, signature)
}

/** JSON with sorted keys, so two parties always sign the same bytes. Rejects values JSON would drop. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value)
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Cannot sign a non-finite number')
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined)
    entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`
  }
  throw new Error(`Cannot sign a ${typeof value}`)
}

/** Text a wallet signs for a payload. The purpose line stops a signature being reused elsewhere. */
export function signingText(purpose: string, payload: unknown): string {
  return `agenti ${purpose} v1\n${canonicalJson(payload)}`
}
