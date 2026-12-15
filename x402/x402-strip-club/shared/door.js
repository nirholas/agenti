// The door: cover-pass lifetime and the tier the bouncer gives a wallet from
// its prior tips. Isomorphic.

/** An entry pass is good for one night. */
export const PASS_TTL_SEC = 6 * 60 * 60;

/** @param {number} visits settled tips this wallet paid before */
export function tierFor(visits) {
	if (visits >= 10) return 'vip';
	if (visits >= 1) return 'regular';
	return 'newcomer';
}

/** Ban/activity lookups key on the address as given (base58 is case-sensitive). */
export function normalizeWallet(w) {
	return String(w ?? '').trim();
}
