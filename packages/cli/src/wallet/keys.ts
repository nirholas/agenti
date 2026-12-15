import { Keypair } from '@solana/web3.js'
import bs58 from 'bs58'
import { privateKeyToAccount } from 'viem/accounts'
import type { EVMWallet, SolanaWallet } from '@agenti/core'

/** Parses an EVM private key. The error never repeats the input. */
export function parseEvmKey(text: string): EVMWallet {
  const digits = text.trim().replace(/^0x/i, '')
  if (!/^[0-9a-f]{64}$/i.test(digits)) throw new Error('Not a valid EVM private key (expected 32 bytes as hex)')
  const privateKey = `0x${digits.toLowerCase()}` as const
  try {
    return { address: privateKeyToAccount(privateKey).address, privateKey }
  } catch {
    throw new Error('Not a valid EVM private key (expected 32 bytes as hex)')
  }
}

/** Parses a Solana key: base58 (Phantom), 64-byte hex, 32-byte hex seed, or a solana-keygen JSON array. */
export function parseSolanaKey(text: string): SolanaWallet {
  const value = text.trim()
  try {
    let bytes: Uint8Array
    if (value.startsWith('[')) bytes = Uint8Array.from(JSON.parse(value) as number[])
    else if (/^(0x)?([0-9a-f]{64}|[0-9a-f]{128})$/i.test(value)) bytes = new Uint8Array(Buffer.from(value.replace(/^0x/i, ''), 'hex'))
    else bytes = bs58.decode(value)
    const keypair = bytes.length === 32 ? Keypair.fromSeed(bytes) : Keypair.fromSecretKey(bytes)
    return { address: keypair.publicKey.toBase58(), privateKey: keypair.secretKey }
  } catch {
    throw new Error('Not a valid Solana private key (expected base58, hex, or a solana-keygen JSON array)')
  }
}
