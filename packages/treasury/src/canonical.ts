import { createHash, timingSafeEqual } from 'node:crypto'

/** Deterministic JSON: object keys sorted at every level, undefined fields dropped, bigints as strings. */
export function canonicalize(value: unknown): string {
  if (typeof value === 'bigint') return JSON.stringify(value.toString())
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`
  const record = value as Record<string, unknown>
  const body = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalize(record[key])}`)
  return `{${body.join(',')}}`
}

export function sha256Hex(...parts: Array<string | Uint8Array>): string {
  const hash = createHash('sha256')
  for (const part of parts) hash.update(part)
  return hash.digest('hex')
}

/** Constant-time string comparison that does not leak length. */
export function secretEquals(a: string, b: string): boolean {
  return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest())
}

/** EVM addresses compare without case. Solana addresses and everything else compare exactly. */
export function normalizeAddress(address: string): string {
  const text = address.trim()
  return /^0x[0-9a-fA-F]+$/.test(text) ? text.toLowerCase() : text
}
