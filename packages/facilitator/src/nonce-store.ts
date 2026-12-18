import { LRUCache } from 'lru-cache'

// keyed by `${from.lower()}:${nonce.lower()}` → expiry unix seconds
const cache = new LRUCache<string, number>({
  max: 100_000,
  ttlAutopurge: true,
})

function key(from: string, nonce: string): string {
  return `${from.toLowerCase()}:${nonce.toLowerCase()}`
}

export function hasNonce(from: string, nonce: string): boolean {
  const k = key(from, nonce)
  const expiry = cache.get(k)
  if (expiry === undefined) return false
  if (Date.now() / 1000 > expiry) {
    cache.delete(k)
    return false
  }
  return true
}

// validBefore is the authorization's expiry timestamp (unix seconds, bigint).
// We store the nonce with a 60-second buffer past that to catch late submissions.
export function markNonce(from: string, nonce: string, validBefore: bigint): void {
  const k = key(from, nonce)
  const expiresAt = Number(validBefore)
  const ttlMs = Math.max(0, (expiresAt - Date.now() / 1000 + 60) * 1000)
  cache.set(k, expiresAt, { ttl: ttlMs })
}

/**
 * Claims a nonce: true for exactly one caller, false for everyone after. Use
 * this, not hasNonce() then markNonce(), wherever an await sits between the
 * check and the mark, or two concurrent settles both pass the check.
 */
export function claimNonce(from: string, nonce: string, validBefore: bigint): boolean {
  if (hasNonce(from, nonce)) return false
  markNonce(from, nonce, validBefore)
  return true
}

/** Gives a claimed nonce back, when the payment it was claimed for moved nothing. */
export function releaseNonce(from: string, nonce: string): void {
  cache.delete(key(from, nonce))
}
