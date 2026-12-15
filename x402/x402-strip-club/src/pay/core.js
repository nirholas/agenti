// Pure helpers of the checkout: x402 v2 header coding, accept selection and
// error classification. No DOM, no wallet; tests/client/pay.test.js covers them.

import { fromAtomics } from '../../shared/money.js';
import { networkByName } from '../../shared/networks.js';
import { formatDecimal, t } from '../i18n/index.js';

/** base64(JSON) with UTF-8 safety, as x402 v2 headers carry it. */
export function encodeHeader(obj) {
	const bytes = new TextEncoder().encode(JSON.stringify(obj));
	let bin = '';
	for (const b of bytes) bin += String.fromCharCode(b);
	return btoa(bin);
}

/** Inverse of encodeHeader; null for anything that is not base64 JSON. */
export function decodeHeader(str) {
	if (!str) return null;
	try {
		const bin = atob(String(str).trim());
		const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
		return JSON.parse(new TextDecoder().decode(bytes));
	} catch {
		return null;
	}
}

export function bytesToBase64(bytes) {
	let bin = '';
	const chunk = 0x8000;
	for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
	return btoa(bin);
}

export function base64ToBytes(b64) {
	const bin = atob(String(b64));
	return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/**
 * The PaymentRequired of a 402: the PAYMENT-REQUIRED header when present, else
 * the JSON body (the server sends both).
 * @param {{ headers: Headers }} res
 * @param {any} body parsed JSON body or null
 */
export function readPaymentRequired(res, body) {
	const fromHeader = decodeHeader(res.headers.get('payment-required'));
	if (fromHeader && Array.isArray(fromHeader.accepts)) return fromHeader;
	if (body && Array.isArray(body.accepts)) return body;
	return null;
}

/**
 * Pick the Solana `exact` accept for the configured network.
 * @param {{ accepts?: any[] }|null} pr
 * @param {string} caip2
 */
export function pickAccept(pr, caip2) {
	const accepts = Array.isArray(pr?.accepts) ? pr.accepts : [];
	const exact = accepts.filter((a) => a && a.scheme === 'exact' && typeof a.network === 'string' && a.network.startsWith('solana:'));
	// Never fall back to another network: the wallet would sign for the wrong
	// cluster. Without a configured network (a foreign club) take the first.
	if (caip2) return exact.find((a) => a.network === caip2) || null;
	return exact[0] || null;
}

/** '0.001 USDC' for an accept. */
export function acceptPrice(accept) {
	const decimals = Number(accept?.extra?.decimals ?? 6);
	return `${formatDecimal(fromAtomics(accept?.amount ?? '0', decimals))} ${accept?.extra?.name || 'USDC'}`;
}

/** Human network label for a CAIP-2 id. */
export function networkLabel(caip2) {
	const net = networkByName(caip2);
	if (!net) return String(caip2 || 'Solana');
	return net.name === 'mainnet' ? 'Solana' : 'Solana devnet';
}

/** Wallet Standard chain id for a CAIP-2 id. */
export function walletChain(caip2) {
	return networkByName(caip2)?.name === 'devnet' ? 'solana:devnet' : 'solana:mainnet';
}

/** True when the buyer pays the network fee (no server fee payer). */
export function isSelfPay(accept) {
	return !accept?.extra?.feePayer || accept?.extra?.selfPay === true;
}

/** An Error with a stable `.code` the UI can switch on. */
export function payError(code, message, extra = {}) {
	return Object.assign(new Error(message), { code, ...extra });
}

// The sentences live in the UI string table (src/i18n/, pay.err.*); getters
// so each read is in the page's language.
const ERROR_CODES = [
	'no_wallet', 'rejected', 'insufficient_funds', 'insufficient_sol', 'expired', 'settlement_failed',
	'replayed', 'busy', 'wrong_network', 'network', 'server', 'unsupported', 'cancelled',
];
const MESSAGES = Object.defineProperties({}, Object.fromEntries(ERROR_CODES.map((code) => [
	code, { enumerable: true, get: () => t(`pay.err.${code}`) },
])));

/**
 * Map anything thrown during checkout (wallet errors, server reason codes,
 * fetch failures) onto a code and a sentence a visitor can act on.
 * @param {any} err
 * @returns {{ code: string, message: string }}
 */
export function classifyError(err) {
	const code = String(err?.code ?? '');
	const text = `${code} ${err?.error ?? ''} ${err?.message ?? ''}`.toLowerCase();
	if (code === 'cancelled') return { code, message: MESSAGES.cancelled };
	if (code && MESSAGES[code] && code !== 'server') return { code, message: err?.message && err.custom ? err.message : (err?.serverMessage || MESSAGES[code]) };
	// Wallet rejections: Wallet Standard and injected providers use 4001 or text.
	if (err?.code === 4001 || /user rejected|rejected the request|user denied|declined|cancell?ed by user|request rejected/.test(text)) {
		return { code: 'rejected', message: MESSAGES.rejected };
	}
	if (/insufficient.*(lamport|sol\b|fee)|attempt to debit an account but found no record of a prior credit/.test(text)) {
		return { code: 'insufficient_sol', message: MESSAGES.insufficient_sol };
	}
	if (/insufficient|not enough usdc|no_usdc|token account.*not found|buyer_no_usdc/.test(text)) {
		return { code: 'insufficient_funds', message: MESSAGES.insufficient_funds };
	}
	if (/replay/.test(text)) return { code: 'replayed', message: err?.serverMessage || MESSAGES.replayed };
	if (/blockhash|expired|block height exceeded|timeout|timed out/.test(text)) {
		return { code: 'expired', message: err?.serverMessage || MESSAGES.expired };
	}
	if (/simulat|settle|confirm|send_failed|transaction failed/.test(text)) {
		return { code: 'settlement_failed', message: err?.serverMessage || MESSAGES.settlement_failed };
	}
	if (err instanceof TypeError || /failed to fetch|networkerror|load failed/.test(text)) {
		return { code: 'network', message: MESSAGES.network };
	}
	return { code: 'server', message: err?.serverMessage || err?.message || MESSAGES.server };
}

export { MESSAGES as ERROR_MESSAGES };
