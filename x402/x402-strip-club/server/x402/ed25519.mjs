// Ed25519 over node:crypto. Solana keys are raw 32-byte values, node wants
// KeyObjects, so the raw bytes are wrapped in the fixed DER prefixes for
// SPKI (public) and PKCS#8 (private seed). No third-party curve code touches
// signature checks on the payment path.

import { createPrivateKey, createPublicKey, sign as cryptoSign, verify as cryptoVerify } from 'node:crypto';

const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

/** @param {Uint8Array} pub 32 raw bytes */
export function publicKeyObject(pub) {
	return createPublicKey({ key: Buffer.concat([SPKI_PREFIX, Buffer.from(pub)]), format: 'der', type: 'spki' });
}

/** @param {Uint8Array} seed 32 raw bytes (the first half of a Solana secret key) */
export function privateKeyObject(seed) {
	return createPrivateKey({ key: Buffer.concat([PKCS8_PREFIX, Buffer.from(seed)]), format: 'der', type: 'pkcs8' });
}

/** Raw 32-byte public key for a 32-byte seed. */
export function publicKeyFromSeed(seed) {
	const der = createPublicKey(privateKeyObject(seed)).export({ format: 'der', type: 'spki' });
	return new Uint8Array(der.subarray(SPKI_PREFIX.length));
}

/**
 * @param {Uint8Array} message
 * @param {Uint8Array} signature 64 bytes
 * @param {Uint8Array} pub 32 bytes
 */
export function verifyEd25519(message, signature, pub) {
	if (signature?.length !== 64 || pub?.length !== 32) return false;
	try {
		return cryptoVerify(null, Buffer.from(message), publicKeyObject(pub), Buffer.from(signature));
	} catch {
		return false;
	}
}

/** @param {Uint8Array} message @param {Uint8Array} seed 32 bytes → 64-byte signature */
export function signEd25519(message, seed) {
	return new Uint8Array(cryptoSign(null, Buffer.from(message), privateKeyObject(seed)));
}
