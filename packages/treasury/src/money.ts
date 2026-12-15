/**
 * Money helpers. Every amount inside this package is a bigint count of
 * micro-dollars (1 USD = 1_000_000), the same precision as USDC. Nothing is
 * rounded to cents, so thousands of $0.001 payments add up exactly.
 */

/** A dollar amount: a decimal string such as "1.50", or a bigint of micro-dollars. */
export type Usd = string | bigint

export const MICROS_PER_USD = 1_000_000n

/** Parse a dollar amount into micro-dollars. Floats are refused on purpose. */
export function toMicros(value: Usd): bigint {
  if (typeof value === 'bigint') {
    if (value < 0n) throw new Error('A dollar amount cannot be negative')
    return value
  }
  if (typeof value !== 'string') throw new Error('Pass dollar amounts as a decimal string ("1.50") or a bigint of micro-dollars')
  const text = value.trim().replace(/^\$/, '')
  if (!/^\d+(\.\d{1,6})?$/.test(text)) throw new Error(`Invalid dollar amount "${value}": use digits with at most 6 decimals`)
  const [whole = '0', fraction = ''] = text.split('.')
  return BigInt(whole) * MICROS_PER_USD + BigInt(fraction.padEnd(6, '0') || '0')
}

/** Format micro-dollars as a plain decimal string, without a currency sign. */
export function formatMicros(micros: bigint): string {
  const sign = micros < 0n ? '-' : ''
  const abs = micros < 0n ? -micros : micros
  const fraction = (abs % MICROS_PER_USD).toString().padStart(6, '0').replace(/0+$/, '')
  return `${sign}${abs / MICROS_PER_USD}${fraction ? '.' + fraction.padEnd(2, '0') : ''}`
}

/** Convert a dollar stablecoin amount to micro-dollars, rounding up so a spend is never under-counted. */
export function stablecoinToMicros(atomic: bigint, decimals: number): bigint {
  if (atomic < 0n) throw new Error('A token amount cannot be negative')
  if (decimals <= 6) return atomic * 10n ** BigInt(6 - decimals)
  const unit = 10n ** BigInt(decimals - 6)
  return (atomic + unit - 1n) / unit
}
