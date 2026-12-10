import { describe, it, expect } from 'vitest'
import { generateOrderSalt } from '../polymarket.js'

describe('generateOrderSalt', () => {
  it('stays within the 53-bit range the CLOB API accepts', () => {
    for (let i = 0; i < 200; i++) {
      const salt = generateOrderSalt()
      expect(salt >= 0n).toBe(true)
      expect(salt <= BigInt(Number.MAX_SAFE_INTEGER)).toBe(true)
    }
  })

  it('does not repeat across many orders', () => {
    const seen = new Set<bigint>()
    for (let i = 0; i < 5000; i++) seen.add(generateOrderSalt())
    expect(seen.size).toBe(5000)
  })

  it('uses the high bits, not a small counter or timestamp-sized value', () => {
    const top = Array.from({ length: 64 }, () => generateOrderSalt()).filter((s) => s >= 1n << 40n)
    expect(top.length).toBeGreaterThan(48)
  })
})
