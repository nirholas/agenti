// x402 v2 payment requirements: what a paid route charges, in the shape the
// 402 response (PAYMENT-REQUIRED header + body), the discovery documents and
// the verifier all share. Pure: built from config, no I/O.

import { fromAtomics } from '../../shared/money.js';
import { DANCER_IDS, STYLES } from '../../shared/styles.js';

export const X402_VERSION = 2;
/** How long a buyer has between the 402 and a settled payment. */
export const MAX_TIMEOUT_SECONDS = 60;

export const TIP_PATH = '/api/x402/dance-tip';
export const COVER_PATH = '/api/x402/club-cover';

/** Atomic price for a paid route kind. */
export function priceFor(config, kind) {
	return kind === 'cover' ? config.coverAtomics : config.tipAtomics;
}

/** True when payments are real and the resource costs something. */
export function isCharged(config, kind) {
	return config.payments === 'x402' && BigInt(priceFor(config, kind)) > 0n;
}

/**
 * One `accepts` entry: x402 v2 `exact` on Solana in USDC.
 * `extra.feePayer` is set when the server sponsors network fees (standard
 * @x402/svm clients expect it); otherwise `extra.selfPay: true` tells the
 * buyer to be their own fee payer.
 * @param {object} config
 * @param {string} amount atomics
 */
export function buildAccept(config, amount) {
	const extra = { name: 'USDC', decimals: config.decimals };
	if (config.feePayer) extra.feePayer = config.feePayer.publicKey;
	else extra.selfPay = true;
	return {
		scheme: 'exact',
		network: config.caip2,
		amount: String(amount),
		asset: config.usdcMint,
		payTo: config.payTo,
		maxTimeoutSeconds: MAX_TIMEOUT_SECONDS,
		extra,
	};
}

/** The accept a route takes right now (one entry; the club sells in USDC only). */
export function acceptFor(config, kind) {
	return buildAccept(config, priceFor(config, kind));
}

/**
 * The PaymentRequired object for a 402.
 * @param {object} config
 * @param {{ kind: 'tip'|'cover', url: string, error?: string, message?: string }} p
 */
export function paymentRequired(config, { kind, url, error = 'payment_required', message }) {
	const body = {
		x402Version: X402_VERSION,
		error,
		resource: { url, description: describe(config, kind), mimeType: 'application/json' },
		accepts: [acceptFor(config, kind)],
	};
	if (message) body.message = message;
	return body;
}

/** base64(JSON) as carried by PAYMENT-REQUIRED / PAYMENT-SIGNATURE / PAYMENT-RESPONSE. */
export function encodeHeader(value) {
	return Buffer.from(JSON.stringify(value), 'utf8').toString('base64');
}

/** Inverse of encodeHeader. Throws on anything that is not base64 JSON. */
export function decodeHeader(value) {
	const raw = String(value ?? '').trim();
	if (!raw || raw.length > 32_768 || !/^[A-Za-z0-9+/=_-]+$/.test(raw)) throw new Error('not base64');
	return JSON.parse(Buffer.from(raw, 'base64').toString('utf8'));
}

function describe(config, kind) {
	const price = fromAtomics(priceFor(config, kind), config.decimals);
	return kind === 'cover'
		? `${config.name}: cover charge ($${price} USDC). Returns a door pass good for six hours.`
		: `${config.name}: tip $${price} USDC to book one dance routine on stage. Returns a dance ticket.`;
}

/**
 * The paid resources, for /.well-known/x402, /openapi.json and the MCP server.
 * `accepts` is empty when the resource is free right now (demo mode, or a
 * cover price of 0); `price` is always the configured price.
 * @param {object} config
 * @param {string} baseUrl absolute origin, no trailing slash
 */
export function paidResources(config, baseUrl) {
	const base = String(baseUrl ?? '').replace(/\/+$/, '');
	const entry = (kind, path, query, outputExample) => {
		const atomics = priceFor(config, kind);
		const charged = isCharged(config, kind);
		return {
			path,
			url: `${base}${path}`,
			method: 'GET',
			kind,
			description: describe(config, kind),
			mimeType: 'application/json',
			price: { atomics, usdc: fromAtomics(atomics, config.decimals), asset: config.usdcMint, network: config.caip2 },
			payments: config.payments,
			free: !charged,
			query,
			accepts: charged ? [acceptFor(config, kind)] : [],
			outputExample,
		};
	};
	return [
		entry('tip', TIP_PATH, {
			dancer: {
				type: 'string',
				enum: [...DANCER_IDS],
				required: true,
				description: `Stage slot: ${config.dancers?.map((d) => `${d.id} = ${d.name}`).join(', ') ?? DANCER_IDS.join(', ')}`,
			},
			dance: {
				type: 'string',
				enum: Object.keys(STYLES),
				required: true,
				description: 'Routine to book.',
			},
		}, {
			ok: true, ticketId: '00000000-0000-4000-8000-000000000000', dancer: '1', dance: 'rumba', clip: 'rumba',
			label: 'Rumba', loop: true, durationSec: 14, track: 'rumba', startsAt: '2026-01-01T00:00:00.000Z',
			endsAt: '2026-01-01T00:00:14.000Z', payer: '<buyer address>', network: config.caip2,
			amountAtomics: config.tipAtomics, asset: config.usdcMint, transaction: '<signature>',
		}),
		entry('cover', COVER_PATH, {}, {
			ok: true, admitted: true, banned: false, reason: null, tier: 'newcomer', visits: 0,
			passId: '00000000-0000-4000-8000-000000000000', issuedAt: '2026-01-01T00:00:00.000Z',
			expiresAt: '2026-01-01T06:00:00.000Z', payer: '<buyer address>', network: config.caip2,
			amountAtomics: config.coverAtomics, asset: config.usdcMint, transaction: '<signature>',
		}),
	];
}
