/**
 * Converts a human amount to atomic units without ever touching a float.
 *
 * Accepts "1.5", 1.5 or 2n. Refuses negatives, exponents, and more decimal
 * places than the token has, because rounding someone's payment is a bug.
 */
export function toAtomic(amount: string | number | bigint, decimals: number): bigint {
  const text = typeof amount === 'string' ? amount.trim() : amount.toString()
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text)
  if (!match) throw new Error(`Invalid amount "${text}": use a plain positive decimal such as "1.5"`)
  const fraction = (match[2] ?? '').replace(/0+$/, '')
  if (fraction.length > decimals) {
    throw new Error(`Amount "${text}" has more than ${decimals} decimal places`)
  }
  return BigInt(match[1]!) * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, '0') || '0')
}

/** Formats atomic units as a decimal string: 1500000n with 6 decimals is "1.5". */
export function fromAtomic(amount: bigint, decimals: number): string {
  const negative = amount < 0n
  const digits = (negative ? -amount : amount).toString().padStart(decimals + 1, '0')
  const whole = digits.slice(0, digits.length - decimals)
  const fraction = digits.slice(digits.length - decimals).replace(/0+$/, '')
  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`
}
