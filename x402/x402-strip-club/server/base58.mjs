// Bitcoin-alphabet base58, the encoding Solana uses for addresses, signatures
// and secret keys. Kept local (instead of importing the transitive `bs58`
// package) so the server never breaks because a dependency of a dependency
// moved.

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const INDEX = new Map([...ALPHABET].map((c, i) => [c, BigInt(i)]));

/** @param {Uint8Array} bytes */
export function encodeBase58(bytes) {
	let zeros = 0;
	while (zeros < bytes.length && bytes[zeros] === 0) zeros++;
	let n = 0n;
	for (const b of bytes) n = (n << 8n) | BigInt(b);
	let out = '';
	while (n > 0n) {
		out = ALPHABET[Number(n % 58n)] + out;
		n /= 58n;
	}
	return '1'.repeat(zeros) + out;
}

/**
 * @param {string} str
 * @returns {Uint8Array}
 * @throws {Error} on any character outside the alphabet
 */
export function decodeBase58(str) {
	const s = String(str);
	let zeros = 0;
	while (zeros < s.length && s[zeros] === '1') zeros++;
	let n = 0n;
	for (const c of s) {
		const v = INDEX.get(c);
		if (v === undefined) throw new Error('invalid base58 character');
		n = n * 58n + v;
	}
	const body = [];
	while (n > 0n) {
		body.unshift(Number(n & 0xffn));
		n >>= 8n;
	}
	return Uint8Array.from([...new Array(zeros).fill(0), ...body]);
}

/** True when `str` decodes to exactly `len` bytes (32 for an address). */
export function isBase58OfLength(str, len = 32) {
	if (typeof str !== 'string' || !str || str.length > 100) return false;
	try {
		return decodeBase58(str).length === len;
	} catch {
		return false;
	}
}
