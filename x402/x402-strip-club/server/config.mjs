// Environment → validated, frozen server config.
//
// Every problem is collected before throwing so an operator fixing a .env sees
// the whole list at once instead of playing whack-a-mole one restart at a time.
// index.mjs prints ConfigError.problems and exits 1; nothing here logs.

import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { NETWORKS, networkByName, USDC_DECIMALS } from '../shared/networks.js';
import { toAtomics } from '../shared/money.js';
import { DANCER_IDS } from '../shared/styles.js';
import { decodeBase58, encodeBase58, isBase58OfLength } from './base58.mjs';
import { publicKeyFromSeed } from './x402/ed25519.mjs';
import { CSP_MODES, parseFrameAncestors } from './csp.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const DEFAULT_CLUB_NAME = 'x402 Strip Club';
/** Stage names for dancer slots '1', '2', '3' (override with CLUB_DANCERS). */
export const DEFAULT_DANCER_NAMES = Object.freeze(['Nyx', 'Ari', 'Sable']);
const LOG_LEVELS = ['debug', 'info', 'warn', 'error', 'silent'];

export class ConfigError extends Error {
	/** @param {string[]} problems */
	constructor(problems) {
		super(`Invalid configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
		this.name = 'ConfigError';
		this.problems = problems;
	}
}

/**
 * Per-IP token buckets: `burst` tokens, refilled at `perSec`. Sized so a real
 * viewer (one tab heartbeating presence every 15s, tipping a few times a
 * minute, a wallet polling balances) never notices them, while a script
 * hammering one route is cut off within a second or two.
 */
export const DEFAULT_RATE_LIMITS = Object.freeze({
	api: { burst: 120, perSec: 20 },
	paid: { burst: 30, perSec: 2 },
	checkout: { burst: 30, perSec: 2 },
	presence: { burst: 30, perSec: 1 },
	rpc: { burst: 60, perSec: 5 },
	admin: { burst: 30, perSec: 1 },
	report: { burst: 20, perSec: 1 },
});

function readVersion() {
	try {
		return JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')).version ?? '0.0.0';
	} catch {
		return '0.0.0';
	}
}

const str = (v) => (v == null ? '' : String(v).trim());

function parseUrl(raw, name, problems) {
	try {
		const u = new URL(raw);
		if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('not http(s)');
		return u.toString().replace(/\/+$/, '');
	} catch {
		problems.push(`${name} must be an absolute http(s) URL, got "${raw}"`);
		return null;
	}
}

/**
 * The fee-payer secret: a path to a Solana CLI keypair JSON (64-number array),
 * an inline JSON array, or a base58 secret key (64 bytes, or a 32-byte seed).
 * @returns {{ publicKey: string, secretKey: Uint8Array } | null}
 */
export function parseFeePayerKey(raw, problems) {
	let bytes = null;
	let source = raw;
	const path = raw.startsWith('~/') ? resolve(homedir(), raw.slice(2)) : resolve(raw);
	try {
		if (raw.startsWith('[')) {
			bytes = Uint8Array.from(JSON.parse(raw));
		} else if (existsSync(path)) {
			source = path;
			bytes = Uint8Array.from(JSON.parse(readFileSync(path, 'utf8')));
		} else if (/^[1-9A-HJ-NP-Za-km-z]+$/.test(raw)) {
			bytes = decodeBase58(raw);
		} else {
			problems.push(`CLUB_FEE_PAYER_KEY: no keypair file at "${path}" and the value is not a base58 secret`);
			return null;
		}
	} catch (err) {
		// JSON.parse quotes the input in its message, and the input is a secret
		// key: name the kind of failure, never echo the text.
		const why = err instanceof SyntaxError ? 'not a JSON array of byte values' : err.code ? `${err.code}` : 'unreadable';
		problems.push(`CLUB_FEE_PAYER_KEY: could not read a keypair from ${source === raw ? 'the value' : `"${source}"`} (${why})`);
		return null;
	}
	if (bytes.length !== 64 && bytes.length !== 32) {
		problems.push(`CLUB_FEE_PAYER_KEY: expected a 64-byte secret key (or 32-byte seed), got ${bytes.length} bytes`);
		return null;
	}
	const seed = bytes.slice(0, 32);
	const pub = publicKeyFromSeed(seed);
	// A 64-byte Solana secret carries its own public half; if it disagrees with
	// the seed the file is corrupt and every co-signed tx would fail on chain.
	if (bytes.length === 64 && !pub.every((b, i) => b === bytes[32 + i])) {
		problems.push('CLUB_FEE_PAYER_KEY: the secret key\'s public half does not match its seed (corrupt keypair)');
		return null;
	}
	const secretKey = new Uint8Array(64);
	secretKey.set(seed, 0);
	secretKey.set(pub, 32);
	return { publicKey: encodeBase58(pub), secretKey };
}

/**
 * CLUB_DANCERS="Nyx,Ari,Sable": display names for stage slots 1..3, in order.
 * Fewer names than slots keep the defaults for the rest; an empty entry
 * ("Nyx,,Sable") keeps that slot's default too.
 * @returns {Array<{ id: string, name: string }>}
 */
export function parseDancers(raw, problems = []) {
	const names = raw ? raw.split(',').map((s) => s.trim()) : [];
	if (names.length > DANCER_IDS.length) {
		problems.push(`CLUB_DANCERS lists ${names.length} names but the stage has ${DANCER_IDS.length} dancer slots`);
	}
	return DANCER_IDS.map((id, i) => {
		const name = names[i] || DEFAULT_DANCER_NAMES[i] || `Dancer ${id}`;
		if (name.length > 40 || /[\u0000-\u001f\u007f<>]/.test(name)) {
			problems.push(`CLUB_DANCERS: name ${i + 1} must be at most 40 printable characters without < or >`);
			return { id, name: DEFAULT_DANCER_NAMES[i] };
		}
		return { id, name };
	});
}

/**
 * @param {Record<string, string|undefined>} env usually process.env
 * @returns {Readonly<ReturnType<typeof buildConfig>>}
 * @throws {ConfigError}
 */
export function loadConfig(env = {}) {
	const problems = [];
	const cfg = buildConfig(env, problems);
	if (problems.length) throw new ConfigError(problems);
	return Object.freeze(cfg);
}

function buildConfig(env, problems) {
	const portRaw = str(env.PORT) || '8787';
	const port = Number(portRaw);
	if (!/^\d+$/.test(portRaw) || port < 0 || port > 65535) problems.push(`PORT must be an integer 0-65535, got "${portRaw}"`);

	const payments = (str(env.CLUB_PAYMENTS) || 'demo').toLowerCase();
	if (payments !== 'demo' && payments !== 'x402') problems.push(`CLUB_PAYMENTS must be "demo" or "x402", got "${env.CLUB_PAYMENTS}"`);

	const netRaw = str(env.SOLANA_NETWORK) || 'mainnet';
	const net = networkByName(netRaw);
	if (!net) problems.push(`SOLANA_NETWORK must be one of ${Object.keys(NETWORKS).join(', ')}, got "${netRaw}"`);
	const network = net ?? NETWORKS.mainnet;

	const rpcUrl = str(env.SOLANA_RPC_URL) ? parseUrl(str(env.SOLANA_RPC_URL), 'SOLANA_RPC_URL', problems) : network.defaultRpc;

	const payToRaw = str(env.CLUB_PAY_TO);
	let payTo = null;
	if (payToRaw) {
		if (isBase58OfLength(payToRaw, 32)) payTo = payToRaw;
		else problems.push(`CLUB_PAY_TO is not a valid base58 Solana address: "${payToRaw}"`);
	} else if (payments === 'x402') {
		problems.push('CLUB_PAY_TO is required when CLUB_PAYMENTS=x402 (the wallet that receives USDC tips)');
	}

	const price = (name, fallback, allowZero) => {
		const raw = str(env[name]) || fallback;
		try {
			const atomics = toAtomics(raw, USDC_DECIMALS);
			if (!allowZero && BigInt(atomics) === 0n) {
				problems.push(`${name} must be greater than 0`);
			}
			return { decimal: raw, atomics };
		} catch (err) {
			problems.push(`${name}: ${err.message} (use a plain decimal like 0.001)`);
			return { decimal: fallback, atomics: toAtomics(fallback) };
		}
	};
	const tip = price('CLUB_TIP_PRICE', '0.001', false);
	const cover = price('CLUB_COVER_PRICE', '0.01', true);

	const feeKeyRaw = str(env.CLUB_FEE_PAYER_KEY);
	const feePayer = feeKeyRaw ? parseFeePayerKey(feeKeyRaw, problems) : null;

	const assetOrigin = parseUrl(str(env.CLUB_ASSET_ORIGIN) || 'https://three.ws', 'CLUB_ASSET_ORIGIN', problems) ?? 'https://three.ws';
	const publicUrl = str(env.CLUB_PUBLIC_URL) ? parseUrl(str(env.CLUB_PUBLIC_URL), 'CLUB_PUBLIC_URL', problems) : null;

	const databaseUrl = str(env.DATABASE_URL) || null;
	if (databaseUrl && !/^postgres(ql)?:\/\//.test(databaseUrl)) problems.push('DATABASE_URL must start with postgres:// or postgresql://');

	const logLevel = (str(env.LOG_LEVEL) || 'info').toLowerCase();
	if (!LOG_LEVELS.includes(logLevel)) problems.push(`LOG_LEVEL must be one of ${LOG_LEVELS.join(', ')}, got "${env.LOG_LEVEL}"`);

	const trustRaw = str(env.CLUB_TRUST_PROXY) || '0';
	if (!['0', '1', 'true', 'false'].includes(trustRaw.toLowerCase())) problems.push(`CLUB_TRUST_PROXY must be 0 or 1, got "${trustRaw}"`);

	const dancers = parseDancers(str(env.CLUB_DANCERS), problems);

	const adminToken = str(env.CLUB_ADMIN_TOKEN) || null;
	if (adminToken && adminToken.length < 16) problems.push('CLUB_ADMIN_TOKEN must be at least 16 characters (it guards the ban list)');
	const retentionRaw = str(env.CLUB_PAYMENTS_RETENTION_DAYS);
	let paymentsRetentionDays = null;
	if (retentionRaw) {
		if (/^\d+$/.test(retentionRaw) && Number(retentionRaw) >= 1) paymentsRetentionDays = Number(retentionRaw);
		else problems.push(`CLUB_PAYMENTS_RETENTION_DAYS must be a whole number of days, at least 1, got "${retentionRaw}"`);
	}
	const metricsToken = str(env.CLUB_METRICS_TOKEN) || null;
	if (metricsToken && metricsToken.length < 16) problems.push('CLUB_METRICS_TOKEN must be at least 16 characters');
	const csp = (str(env.CLUB_CSP) || 'report-only').toLowerCase();
	if (!CSP_MODES.includes(csp)) problems.push(`CLUB_CSP must be one of ${CSP_MODES.join(', ')}, got "${env.CLUB_CSP}"`);
	const frameAncestors = parseFrameAncestors(env.CLUB_FRAME_ANCESTORS);
	if (!frameAncestors) problems.push(`CLUB_FRAME_ANCESTORS must be *, 'none', or space-separated http(s) origins, got "${env.CLUB_FRAME_ANCESTORS}"`);

	return {
		port,
		host: str(env.HOST) || '0.0.0.0',
		payments,
		network: network.name,
		caip2: network.caip2,
		usdcMint: network.usdcMint,
		decimals: USDC_DECIMALS,
		rpcUrl,
		payTo,
		tipPrice: tip.decimal,
		tipAtomics: tip.atomics,
		coverPrice: cover.decimal,
		coverAtomics: cover.atomics,
		feePayer,
		databaseUrl,
		assetOrigin,
		name: str(env.CLUB_NAME) || DEFAULT_CLUB_NAME,
		dancers,
		publicUrl,
		trustProxy: trustRaw === '1' || trustRaw.toLowerCase() === 'true',
		adminToken,
		metricsToken,
		csp: CSP_MODES.includes(csp) ? csp : 'report-only',
		frameAncestors: frameAncestors ?? ["'self'"],
		paymentsRetentionDays,
		logLevel,
		version: readVersion(),
		staticDir: resolve(ROOT, 'dist'),
		llmsPath: resolve(ROOT, 'llms.txt'),
		bodyLimitBytes: 64 * 1024,
		rateLimits: DEFAULT_RATE_LIMITS,
	};
}
