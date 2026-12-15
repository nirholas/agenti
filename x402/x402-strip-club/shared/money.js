// USDC amounts. Prices are configured as decimal strings ("0.001") and carried
// on the wire as integer atomics strings ("1000"), exactly like x402 `amount`.
// Pure string math: no floats touch money.

import { USDC_DECIMALS } from './networks.js';

/**
 * "0.001" → "1000". Throws on anything that is not a plain non-negative
 * decimal with at most `decimals` fractional digits.
 */
export function toAtomics(usdc, decimals = USDC_DECIMALS) {
	const s = String(usdc ?? '').trim();
	const m = /^(\d+)(?:\.(\d+))?$/.exec(s);
	if (!m) throw new Error(`invalid USDC amount "${s}"`);
	const frac = m[2] ?? '';
	if (frac.length > decimals) throw new Error(`USDC amount "${s}" has more than ${decimals} decimals`);
	const atomics = BigInt(m[1]) * 10n ** BigInt(decimals) + BigInt((frac + '0'.repeat(decimals)).slice(0, decimals) || '0');
	return atomics.toString();
}

/** "1000" → "0.001" (trailing zeros trimmed, at least one integer digit). */
export function fromAtomics(atomics, decimals = USDC_DECIMALS) {
	const n = BigInt(String(atomics ?? '0'));
	const neg = n < 0n;
	const abs = neg ? -n : n;
	const base = 10n ** BigInt(decimals);
	const whole = abs / base;
	const frac = (abs % base).toString().padStart(decimals, '0').replace(/0+$/, '');
	return (neg ? '-' : '') + whole.toString() + (frac ? '.' + frac : '');
}

/** "1000" → "$0.001" for display. */
export function formatUsd(atomics, decimals = USDC_DECIMALS) {
	return '$' + fromAtomics(atomics, decimals);
}
