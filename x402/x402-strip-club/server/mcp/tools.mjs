// MCP tools for an x402 Strip Club: the shared core behind both transports
// (bin/mcp.mjs over stdio, server/mcp/http.mjs over Streamable HTTP).
//
// Every handler talks to a club over plain HTTP through a small client, so the
// same tools work against this repo's server, the Vite dev server, the original
// club at https://three.ws (which has no /api/club/config) or any compatible
// host. Nothing here holds state except the per-session spend ledger.
//
// Paying: only the stdio server can pay, and only when a payer keypair is
// configured (X402_STRIP_CLUB_KEYPAIR or SOLANA_PRIVATE_KEY). @solana/web3.js
// and @solana/spl-token are imported lazily on the first payment, so listing
// and reading never load them. Spend is capped per call and per session.

import { NETWORKS, networkByName, USDC_DECIMALS } from '../../shared/networks.js';
import { fromAtomics, toAtomics } from '../../shared/money.js';
import { DANCER_IDS, STYLES } from '../../shared/styles.js';

export const SERVER_NAME = 'x402-strip-club';
export const SERVER_TITLE = 'x402 Strip Club';
export const DEFAULT_DANCERS = Object.freeze([
	{ id: '1', name: 'Nyx' },
	{ id: '2', name: 'Ari' },
	{ id: '3', name: 'Sable' },
]);
export const DEFAULT_MAX_USDC = '0.01';
export const DEFAULT_SESSION_MAX_USDC = '0.05';
const TIP_PATH = '/api/x402/dance-tip';
const COVER_PATH = '/api/x402/club-cover';
const DANCE_KEYS = Object.keys(STYLES);
const LEADERBOARD_WINDOWS = ['hour', 'day', 'week', 'all'];

// ── HTTP client ──────────────────────────────────────────────────────────

export class ClubHttpError extends Error {
	constructor(message, { status = 0, code = 'http_error', body = null } = {}) {
		super(message);
		this.name = 'ClubHttpError';
		this.status = status;
		this.code = code;
		this.body = body;
	}
}

/**
 * A tiny JSON client for one club.
 * @param {{ baseUrl: string, apiBase?: string, fetch?: typeof fetch, timeoutMs?: number, headers?: Record<string,string> }} opts
 *   baseUrl: the club's public origin (what users and agents see).
 *   apiBase: where requests actually go (defaults to baseUrl; the HTTP transport
 *   points it at the loopback address of the server it runs inside).
 */
export function createClubClient({ baseUrl, apiBase, fetch: fetchImpl = globalThis.fetch, timeoutMs = 15_000, headers = {} }) {
	const base = String(baseUrl).replace(/\/+$/, '');
	const api = String(apiBase ?? base).replace(/\/+$/, '');
	/** Rewrite URLs that point at the internal apiBase to the public base. */
	const publicize = (value) => {
		if (api === base) return value;
		if (typeof value === 'string') return value.startsWith(api) ? base + value.slice(api.length) : value;
		if (Array.isArray(value)) return value.map(publicize);
		if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, publicize(v)]));
		return value;
	};
	async function request(path, { method = 'GET', headers: extra = {}, body } = {}) {
		const ctrl = new AbortController();
		const timer = setTimeout(() => ctrl.abort(), timeoutMs);
		let res;
		try {
			res = await fetchImpl(api + path, {
				method,
				headers: { accept: 'application/json', 'user-agent': `${SERVER_NAME}-mcp`, ...headers, ...extra },
				body,
				signal: ctrl.signal,
			});
		} catch (err) {
			throw new ClubHttpError(`Could not reach the club at ${base}: ${err?.name === 'AbortError' ? 'timed out' : err?.message ?? err}`, { code: 'unreachable' });
		} finally {
			clearTimeout(timer);
		}
		const text = await res.text();
		let json = null;
		try {
			json = text ? JSON.parse(text) : null;
		} catch {
			json = null;
		}
		const header = (name) => res.headers?.get?.(name) ?? null;
		return { status: res.status, ok: res.ok, json: publicize(json), text, header };
	}
	async function getJson(path) {
		const r = await request(path);
		if (!r.ok) {
			const msg = r.json?.message ?? r.json?.error ?? r.text?.slice(0, 200) ?? '';
			throw new ClubHttpError(`GET ${path} returned ${r.status}${msg ? `: ${msg}` : ''}`, { status: r.status, code: r.json?.error ?? 'http_error', body: r.json });
		}
		if (r.json == null) throw new ClubHttpError(`GET ${path} did not return JSON`, { status: r.status, code: 'not_json' });
		return r.json;
	}
	return { baseUrl: base, apiBase: api, request, getJson, publicize };
}

// ── helpers ──────────────────────────────────────────────────────────────

const usd = (atomics, decimals = USDC_DECIMALS) => {
	try {
		return fromAtomics(String(atomics), decimals);
	} catch {
		return String(atomics);
	}
};

function decodeB64Json(value) {
	if (!value) return null;
	try {
		return JSON.parse(Buffer.from(String(value), 'base64').toString('utf8'));
	} catch {
		return null;
	}
}

const b64Json = (value) => Buffer.from(JSON.stringify(value), 'utf8').toString('base64');

function tipPath(dancer, dance) {
	return `${TIP_PATH}?dancer=${encodeURIComponent(dancer)}&dance=${encodeURIComponent(dance)}`;
}

/** The club's config, or null when the host has no /api/club/config (three.ws). */
async function fetchConfig(ctx) {
	if (ctx.cache?.config !== undefined) return ctx.cache.config;
	let cfg = null;
	try {
		cfg = await ctx.client.getJson('/api/club/config');
	} catch (err) {
		if (!(err instanceof ClubHttpError) || (err.status !== 404 && err.status !== 405)) throw err;
	}
	if (ctx.cache) ctx.cache.config = cfg;
	return cfg;
}

/** Dancers from config, else from leaderboard display names, else defaults. */
async function resolveDancers(ctx, cfg) {
	if (Array.isArray(cfg?.dancers) && cfg.dancers.length) return { dancers: cfg.dancers.map((d) => ({ id: String(d.id), name: String(d.name) })), source: 'config' };
	try {
		const lb = await ctx.client.getJson('/api/club/leaderboard?window=all');
		const rows = Array.isArray(lb?.rows) ? lb.rows : [];
		const dancers = rows
			.filter((r) => r && r.dancer != null)
			.map((r) => ({ id: String(r.dancer), name: String(r.display_name ?? `Dancer ${r.dancer}`) }))
			.sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
		if (dancers.length) return { dancers, source: 'leaderboard' };
	} catch {
		/* fall through */
	}
	return { dancers: DEFAULT_DANCERS.map((d) => ({ ...d })), source: 'default' };
}

function stylesFrom(cfg) {
	const fromShared = Object.entries(STYLES).map(([key, s]) => {
		const out = { key, label: s.label, durationSec: s.durationSec, track: s.track, kind: s.pole ? 'pole' : s.sequence ? 'routine' : 'free-floor' };
		if (s.pole) out.pole = true;
		if (s.sequence) out.steps = s.sequence.map((x) => x.clip);
		return out;
	});
	if (!Array.isArray(cfg?.styles) || !cfg.styles.length) return fromShared;
	const shared = new Map(fromShared.map((s) => [s.key, s]));
	return cfg.styles.map((s) => ({ ...(shared.get(s.key) ?? { kind: s.pole ? 'pole' : 'free-floor' }), ...s }));
}

/**
 * Pick the USDC `exact` Solana accept from a PaymentRequired. Only Circle's
 * USDC mint for the accept's own network qualifies: a label such as
 * `extra.name: "USDC"` is chosen by the club and proves nothing, and the spend
 * caps are only meaningful for a 6-decimal dollar token.
 */
export function pickAccept(required) {
	const accepts = Array.isArray(required?.accepts) ? required.accepts : [];
	return accepts.find((a) => a?.scheme === 'exact' && isUsdcAccept(a)) ?? null;
}

/** True when an accept charges Circle USDC (6 decimals) on a supported Solana network. */
export function isUsdcAccept(accept) {
	const net = networkByName(accept?.network);
	if (!net || accept.asset !== net.usdcMint) return false;
	const decimals = accept.extra?.decimals;
	if (decimals != null && Number(decimals) !== USDC_DECIMALS) return false;
	return /^[0-9]{1,20}$/.test(String(accept.amount ?? ''));
}

/** Summarise an accept for humans and models. */
function describeAccept(accept) {
	if (!accept) return null;
	const net = networkByName(accept.network);
	const decimals = accept.extra?.decimals ?? USDC_DECIMALS;
	return {
		scheme: accept.scheme,
		network: accept.network,
		networkName: net?.name ?? null,
		amountAtomics: String(accept.amount),
		amountUsdc: usd(accept.amount, decimals),
		asset: accept.asset,
		assetName: accept.extra?.name ?? null,
		payTo: accept.payTo,
		feePayer: accept.extra?.feePayer ?? null,
		buyerPaysFee: !accept.extra?.feePayer,
		maxTimeoutSeconds: accept.maxTimeoutSeconds ?? null,
	};
}

function payInstructions(baseUrl, path, accept) {
	const a = describeAccept(accept);
	return [
		`To pay: GET ${baseUrl}${path}, read the 402 (PAYMENT-REQUIRED header, base64 JSON), sign a Solana v0 transaction holding only ComputeBudget instructions and one USDC TransferChecked of ${a?.amountAtomics ?? 'amount'} atomics to the token account of ${a?.payTo ?? 'payTo'}${a?.feePayer ? ` with fee payer ${a.feePayer}` : ' (you are the fee payer)'}, then repeat the GET with header PAYMENT-SIGNATURE: base64(JSON PaymentPayload { x402Version: 2, scheme: "exact", network, resource: { url }, accepted, payload: { transaction } }).`,
		'Easiest: run the stdio MCP server locally with a funded agent keypair (X402_STRIP_CLUB_KEYPAIR=/path/agent.json npx -y -p x402-strip-club x402-strip-club-mcp), or use examples/tip-agent.mjs from the repository.',
		'Humans can tip with a Solana wallet in the 3D club page.',
	].join('\n');
}

// ── spend ledger + payer ─────────────────────────────────────────────────

/**
 * Per-session spend caps, in atomics (USDC has 6 decimals on both networks).
 * @param {{ maxUsdc?: string, sessionMaxUsdc?: string }} p
 */
export function createSpendLedger({ maxUsdc = DEFAULT_MAX_USDC, sessionMaxUsdc = DEFAULT_SESSION_MAX_USDC } = {}) {
	const perCall = BigInt(toAtomics(maxUsdc));
	const perSession = BigInt(toAtomics(sessionMaxUsdc));
	let spent = 0n;
	let reserved = 0n;
	return {
		/** resource URL → a payment handed over whose outcome is still unknown */
		pending: new Map(),
		/** resource URL → the price (atomics) get_payment_requirements last quoted */
		quotes: new Map(),
		perCallAtomics: perCall,
		perSessionAtomics: perSession,
		get spentAtomics() {
			return spent;
		},
		/** Throws if `amount` breaks a cap; returns a release/commit handle. */
		reserve(amount, callCap = perCall) {
			const a = BigInt(amount);
			const cap = callCap < perCall ? callCap : perCall;
			if (a > cap) throw new SpendCapError(`The price ${usd(a)} USDC is above the per-call cap of ${usd(cap)} USDC.`);
			if (spent + reserved + a > perSession) {
				throw new SpendCapError(`Paying ${usd(a)} USDC would exceed this session's cap of ${usd(perSession)} USDC (already spent ${usd(spent)}).`);
			}
			reserved += a;
			let done = false;
			return {
				commit() {
					if (done) return;
					done = true;
					reserved -= a;
					spent += a;
				},
				release() {
					if (done) return;
					done = true;
					reserved -= a;
				},
			};
		},
	};
}

export class SpendCapError extends Error {
	constructor(message) {
		super(message);
		this.name = 'SpendCapError';
		this.code = 'spend_cap';
	}
}

/**
 * Load the agent's paying key from the environment without touching
 * @solana/web3.js: X402_STRIP_CLUB_KEYPAIR (path to a Solana CLI keypair JSON)
 * or SOLANA_PRIVATE_KEY (base58 secret, or a JSON byte array).
 * @returns {Promise<{ secretKey: Uint8Array, publicKey: string, source: string } | null>}
 */
function parseKeyBytes(text, source) {
	// JSON.parse puts the offending text in its message; this text is a secret.
	try {
		return Uint8Array.from(JSON.parse(text));
	} catch {
		throw new Error(`${source}: not a JSON array of byte values`);
	}
}

export async function loadPayerFromEnv(env = process.env) {
	const path = String(env.X402_STRIP_CLUB_KEYPAIR ?? '').trim();
	const raw = String(env.SOLANA_PRIVATE_KEY ?? '').trim();
	if (!path && !raw) return null;
	let bytes;
	let source;
	if (path) {
		const { readFile } = await import('node:fs/promises');
		const { homedir } = await import('node:os');
		const { resolve } = await import('node:path');
		const file = path.startsWith('~/') ? resolve(homedir(), path.slice(2)) : resolve(path);
		source = `X402_STRIP_CLUB_KEYPAIR (${file})`;
		bytes = parseKeyBytes(await readFile(file, 'utf8'), source);
	} else if (raw.startsWith('[')) {
		source = 'SOLANA_PRIVATE_KEY (JSON)';
		bytes = parseKeyBytes(raw, source);
	} else {
		const { decodeBase58 } = await import('../base58.mjs');
		bytes = decodeBase58(raw);
		source = 'SOLANA_PRIVATE_KEY (base58)';
	}
	if (bytes.length !== 64 && bytes.length !== 32) throw new Error(`${source}: expected a 64-byte secret key or 32-byte seed, got ${bytes.length} bytes`);
	const { publicKeyFromSeed } = await import('../x402/ed25519.mjs');
	const { encodeBase58 } = await import('../base58.mjs');
	const seed = bytes.slice(0, 32);
	const pub = publicKeyFromSeed(seed);
	const secretKey = new Uint8Array(64);
	secretKey.set(seed, 0);
	secretKey.set(pub, 32);
	return { secretKey, publicKey: encodeBase58(pub), source };
}

/**
 * Build + sign the x402 v2 `exact` SVM payment for `accept` and return the
 * base64 PaymentPayload (the PAYMENT-SIGNATURE header value).
 */
export async function buildSvmPayment({ accept, payer, resourceUrl, rpcUrl, fetchImpl = globalThis.fetch }) {
	// Defence in depth: whatever picked this accept, the agent's key only ever
	// signs a transfer of the network's USDC.
	if (!isUsdcAccept(accept)) throw new Error(`Refusing to pay in ${String(accept?.asset).slice(0, 60)}: only USDC on Solana mainnet or devnet is paid`);
	let web3;
	let spl;
	try {
		web3 = await import('@solana/web3.js');
		spl = await import('@solana/spl-token');
	} catch (err) {
		if (err?.code !== 'ERR_MODULE_NOT_FOUND') throw err;
		throw new Error('Paying needs @solana/web3.js and @solana/spl-token, which are not installed here. Run the npm package instead (npx -y -p x402-strip-club x402-strip-club-mcp) or run `npm install` in the repository');
	}
	const net = networkByName(accept.network);
	const keypair = web3.Keypair.fromSecretKey(payer.secretKey);
	// The club's own fetch-based RPC client (hard timeout, no jayson/stream-json
	// JSON parsing) rather than web3.js's Connection: one call is all it takes.
	const { createSolanaRpc } = await import('../solana.mjs');
	const rpc = createSolanaRpc({ url: rpcUrl ?? net.defaultRpc, fetch: fetchImpl });
	const mint = new web3.PublicKey(accept.asset);
	// Circle's USDC mints are classic SPL Token mints.
	const tokenProgram = spl.TOKEN_PROGRAM_ID;
	const source = spl.getAssociatedTokenAddressSync(mint, keypair.publicKey, false, tokenProgram);
	const destination = spl.getAssociatedTokenAddressSync(mint, new web3.PublicKey(accept.payTo), true, tokenProgram);
	const feePayer = accept.extra?.feePayer ? new web3.PublicKey(accept.extra.feePayer) : keypair.publicKey;
	const { blockhash } = await rpc.getLatestBlockhash();
	const message = new web3.TransactionMessage({
		payerKey: feePayer,
		recentBlockhash: blockhash,
		instructions: [
			// Jitter keeps two identical tips in one blockhash from being the same transaction.
			web3.ComputeBudgetProgram.setComputeUnitLimit({ units: 20_000 + Math.floor(Math.random() * 10_000) }),
			web3.ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1_000 + Math.floor(Math.random() * 1_000) }),
			spl.createTransferCheckedInstruction(source, mint, destination, keypair.publicKey, BigInt(accept.amount), USDC_DECIMALS, [], tokenProgram),
		],
	}).compileToV0Message();
	const tx = new web3.VersionedTransaction(message);
	tx.sign([keypair]); // a sponsor's fee-payer slot stays empty; the club co-signs
	return b64Json({
		x402Version: 2,
		scheme: 'exact',
		network: accept.network,
		resource: { url: resourceUrl },
		accepted: accept,
		payload: { transaction: Buffer.from(tx.serialize()).toString('base64') },
	});
}

// ── result helpers ───────────────────────────────────────────────────────

/** A CallToolResult with both a readable summary and structured data. */
export function result(summary, data, { isError = false } = {}) {
	const out = {
		content: [{ type: 'text', text: `${summary}\n\n${JSON.stringify(data, null, 2)}` }],
		structuredContent: data,
	};
	if (isError) out.isError = true;
	return out;
}

export function errorResult(err) {
	const data = { ok: false, error: err?.code ?? 'error', message: err?.message ?? String(err) };
	if (err?.status) data.status = err.status;
	return result(`Error: ${data.message}`, data, { isError: true });
}

// ── paid call (tip / cover) ──────────────────────────────────────────────

/** How long a sent-but-unresolved payment is resent instead of paying anew (a blockhash lives ~60-90 s). */
export const PENDING_TTL_MS = 120_000;
/** Resends of the same payment within one tool call while its outcome is unknown. */
const SAME_PAYMENT_RESENDS = 3;
const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** The club's "not known yet, send the same payment again" answers. */
const isPendingAnswer = (r) => r.json?.retrySamePayment === true || r.json?.error === 'payment_in_progress';

async function paidCall(ctx, { kind, path, maxUsdc, expectedUsdc }) {
	const { client } = ctx;
	const resourceUrl = client.baseUrl + path;
	const cfg = await fetchConfig(ctx);

	// Cheap guard: a remote server never pays, so don't even probe x402 clubs
	// when there is nothing to pay with; the 402 is still fetched to quote it.
	const first = await client.request(path);
	if (first.ok) {
		const body = first.json ?? {};
		const free = body.demo ? 'demo' : 'free';
		const what = kind === 'tip' ? `${body.label ?? 'The routine'} by dancer ${body.dancer ?? ''} is on stage until ${body.endsAt ?? 'the routine ends'}` : `Door pass issued (tier ${body.tier ?? 'newcomer'}, admitted ${body.admitted !== false})`;
		return result(`${what}. Nothing was paid (${free === 'demo' ? 'the club runs in demo mode' : 'this resource is free right now'}).`, {
			ok: true, paid: false, mode: free, resourceUrl, result: body, watch: `${client.baseUrl}/`,
		});
	}
	if (first.status !== 402) {
		const msg = first.json?.message ?? first.json?.error ?? first.text?.slice(0, 200);
		return errorResult(new ClubHttpError(`The club answered ${first.status}${msg ? `: ${msg}` : ''}`, { status: first.status, code: first.json?.error ?? 'http_error' }));
	}
	const required = client.publicize(decodeB64Json(first.header('payment-required')) ?? first.json);
	const accept = pickAccept(required);
	if (!accept) {
		return errorResult(Object.assign(new Error(`The club offers no USDC "exact" Solana payment option: ${JSON.stringify(required?.accepts ?? [])}`), { code: 'no_usdc_accept' }));
	}
	const quote = describeAccept(accept);

	if (!ctx.payer) {
		return result(
			`Payment required: ${quote.amountUsdc} USDC on Solana ${quote.networkName}. ${ctx.remote ? 'This remote MCP endpoint never holds keys, so it cannot pay.' : 'No payer keypair is configured (set X402_STRIP_CLUB_KEYPAIR or SOLANA_PRIVATE_KEY).'} Nothing was paid.`,
			{
				ok: false, paid: false, status: 'payment_required', resourceUrl, price: quote, accept,
				paymentRequired: required, instructions: payInstructions(client.baseUrl, path, accept),
				clubMode: cfg?.payments ?? 'x402',
			},
		);
	}

	// Caps first, then the network.
	// The price the user approved, passed back explicitly: the fresh quote must
	// be exactly that, or nothing is signed. This holds across sessions and
	// clients, where the per-session quote memory below cannot.
	if (expectedUsdc != null) {
		let expected;
		try {
			expected = BigInt(toAtomics(String(expectedUsdc)));
		} catch (err) {
			return result(`Refused: expected_usdc ${err.message}. Nothing was paid.`, { ok: false, paid: false, error: 'invalid_expected_price', message: err.message, price: quote, resourceUrl }, { isError: true });
		}
		if (expected !== BigInt(accept.amount)) {
			const was = usd(expected);
			return result(`Refused: the approved price was ${was} USDC but the club now asks ${quote.amountUsdc} USDC. Nothing was paid; quote again with get_payment_requirements and ask the user.`,
				{ ok: false, paid: false, error: 'price_changed', expectedUsdc: was, price: quote, resourceUrl }, { isError: true });
		}
	}
	// The user approved the quoted price; if the club asks for more now, stop.
	const quoted = ctx.spend.quotes?.get(resourceUrl);
	if (quoted != null && BigInt(accept.amount) > BigInt(quoted)) {
		const was = usd(quoted);
		return result(`Refused: the price went up from the quoted ${was} USDC to ${quote.amountUsdc} USDC. Nothing was paid; quote again with get_payment_requirements and ask the user.`,
			{ ok: false, paid: false, error: 'price_changed', quotedUsdc: was, price: quote, resourceUrl }, { isError: true });
	}

	// A payment this session already handed over whose outcome is unknown is
	// resent as is: signing a new one would charge twice if the first lands.
	const pending = ctx.spend.pending;
	const prior = pending?.get(resourceUrl);
	if (prior && (Date.now() - prior.at >= PENDING_TTL_MS || prior.amount !== accept.amount)) pending.delete(resourceUrl);
	const resumed = pending?.get(resourceUrl) ?? null;

	let header = resumed?.header;
	let hold = null;
	if (!resumed) {
		try {
			const callCap = maxUsdc != null ? BigInt(toAtomics(String(maxUsdc))) : ctx.spend.perCallAtomics;
			hold = ctx.spend.reserve(accept.amount, callCap);
		} catch (err) {
			return result(`Refused: ${err.message} Nothing was paid.`, { ok: false, paid: false, error: err.code ?? 'invalid_cap', message: err.message, price: quote, resourceUrl }, { isError: true });
		}
		try {
			header = await (ctx.buildPayment ?? buildSvmPayment)({ accept, payer: ctx.payer, resourceUrl, rpcUrl: ctx.rpcUrl });
		} catch (err) {
			hold.release();
			return result(`Could not build the payment: ${err.message}. Nothing was paid.`, { ok: false, paid: false, error: 'build_failed', message: err.message, price: quote }, { isError: true });
		}
	}

	const sendSame = async () => {
		try {
			return await client.request(path, { headers: { 'PAYMENT-SIGNATURE': header, 'X-PAYMENT': header } });
		} catch {
			return null; // in flight: may or may not have reached the club
		}
	};
	let paid = await sendSame();
	// From here the club holds a fully signed transaction and could land it
	// whatever it answers, so the amount counts against the caps either way. A
	// club that refuses is usually right (nothing sent), but the caps exist for
	// the club that is not.
	hold?.commit();
	// Not known yet (in flight, settlement_timeout, already being settled,
	// payment_in_progress): ask again with the SAME payment a few times.
	for (let i = 0; i < SAME_PAYMENT_RESENDS && (!paid || isPendingAnswer(paid)); i++) {
		const retryAfter = Number(paid?.header('retry-after'));
		await (ctx.sleep ?? realSleep)((Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 10) : 2) * 1000);
		paid = await sendSame();
	}
	if (!paid || isPendingAnswer(paid)) {
		pending?.set(resourceUrl, { header, amount: accept.amount, at: resumed?.at ?? Date.now() });
		const msg = paid?.json?.message ?? 'the club could not be reached';
		return result(
			`The payment was sent but its outcome is not known yet (${msg}). Do NOT sign a new payment: calling this tool again with the same arguments within two minutes resends this same payment and costs nothing extra. Or check recent_tips.`,
			{ ok: false, paid: 'unknown', status: 'pending', error: paid?.json?.error ?? 'in_flight', message: msg, price: quote, resourceUrl, spentThisSessionUsdc: usd(ctx.spend.spentAtomics) },
			{ isError: true },
		);
	}
	pending?.delete(resourceUrl);
	if (paid.ok) ctx.spend.quotes?.delete(resourceUrl);
	if (!paid.ok) {
		const code = paid.json?.error ?? `http_${paid.status}`;
		const msg = paid.json?.message ?? paid.text?.slice(0, 200) ?? '';
		return result(`The club refused the payment (${paid.status} ${code}${msg ? `: ${msg}` : ''}). It reports nothing was charged; the amount still counts against this session's spend cap because the signed transaction was handed over.`, { ok: false, paid: false, error: code, message: msg, status: paid.status, price: quote, spentThisSessionUsdc: usd(ctx.spend.spentAtomics) }, { isError: true });
	}
	const receipt = decodeB64Json(paid.header('payment-response') ?? paid.header('x-payment-response'));
	const net = networkByName(accept.network);
	const explorer = receipt?.transaction && net ? net.explorerTx(receipt.transaction) : null;
	const body = paid.json ?? {};
	const what = kind === 'tip' ? `Paid ${quote.amountUsdc} USDC. ${body.label ?? 'The routine'} by dancer ${body.dancer ?? ''} is on stage until ${body.endsAt ?? 'the routine ends'}.` : `Paid ${quote.amountUsdc} USDC cover. ${body.admitted === false ? `Not admitted: ${body.reason ?? 'banned'}.` : `Admitted as ${body.tier ?? 'newcomer'}.`}`;
	return result(`${what}${explorer ? ` Transaction: ${explorer}` : ''}`, {
		ok: true, paid: true, resourceUrl, price: quote, receipt, explorer, result: body,
		spentThisSessionUsdc: usd(ctx.spend.spentAtomics), watch: `${client.baseUrl}/`,
	});
}

// ── tool definitions ─────────────────────────────────────────────────────

const dancerProp = {
	type: 'string',
	description: 'Dancer slot id as a string, e.g. "1". Default clubs have "1" Nyx, "2" Ari, "3" Sable; call list_dancers for the names on this club.',
	pattern: '^[0-9]{1,2}$',
};
const danceProp = {
	type: 'string',
	enum: DANCE_KEYS,
	description: 'Routine to book. Free-floor: hiphop, rumba, silly, thriller, capoeira, offabean. Pole: twerk. Choreographed routines: spin, climb, combo. Call list_dances for durations.',
};
const maxUsdcProp = {
	type: 'string',
	pattern: '^\\d+(\\.\\d{1,6})?$',
	description: 'Optional: refuse to pay more than this many USDC for this call (decimal string, e.g. "0.001"). Can only lower the configured cap, never raise it.',
};
const expectedUsdcProp = {
	type: 'string',
	pattern: '^\\d+(\\.\\d{1,6})?$',
	description: 'Recommended with real money: the exact price in USDC the user approved (price.amountUsdc from get_payment_requirements, e.g. "0.001"). If the club now asks a different amount, nothing is signed and the call fails with price_changed.',
};

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };
const PAY = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true };

const priceSchema = {
	type: 'object',
	properties: { amountUsdc: { type: 'string' }, amountAtomics: { type: 'string' }, network: { type: 'string' }, payTo: { type: 'string' }, asset: { type: 'string' } },
};

/** @type {Array<{ name: string, title: string, description: string, inputSchema: object, outputSchema?: object, annotations: object, handler: (args: any, ctx: any) => Promise<any> }>} */
export const TOOLS = [
	{
		name: 'club_info',
		title: 'Club info',
		description: 'Get an overview of the x402 Strip Club this server is connected to: its name, whether payments are real (x402, USDC on Solana) or simulated (demo), the network, the tip and cover prices, who receives payments, the dancers and the page URL where people watch. Call this first. Read-only, free.',
		inputSchema: { type: 'object', properties: {}, additionalProperties: false },
		outputSchema: {
			type: 'object',
			properties: {
				name: { type: 'string' }, url: { type: 'string' }, payments: { type: 'string' }, network: { type: ['string', 'null'] },
				prices: { type: 'object' }, dancers: { type: 'array' }, source: { type: 'string' },
			},
			required: ['url', 'payments', 'source'],
		},
		annotations: { title: 'Club info', ...READ },
		async handler(_args, ctx) {
			const cfg = await fetchConfig(ctx);
			const { dancers } = await resolveDancers(ctx, cfg);
			const base = ctx.client.baseUrl;
			const links = {
				watch: `${base}/`, discovery: `${base}/.well-known/x402`, openapi: `${base}/openapi.json`, llms: `${base}/llms.txt`, mcp: `${base}/mcp`,
			};
			if (cfg) {
				const net = networkByName(cfg.network ?? cfg.caip2);
				const data = {
					name: cfg.name, url: base, payments: cfg.payments, network: net?.name ?? cfg.network ?? null, caip2: cfg.caip2 ?? net?.caip2 ?? null,
					asset: cfg.asset ?? null, payTo: cfg.payTo ?? null, feeSponsored: Boolean(cfg.feeSponsored),
					prices: {
						tip: { atomics: cfg.prices?.tip ?? null, usdc: cfg.prices?.tip != null ? usd(cfg.prices.tip, cfg.decimals) : null },
						cover: { atomics: cfg.prices?.cover ?? null, usdc: cfg.prices?.cover != null ? usd(cfg.prices.cover, cfg.decimals) : null },
					},
					dancers, styles: stylesFrom(cfg).map((s) => s.key), canPay: Boolean(ctx.payer), payer: ctx.payer?.publicKey ?? null,
					source: 'config', links,
				};
				const mode = cfg.payments === 'demo' ? 'demo mode: tips are free and simulated' : `real payments: $${data.prices.tip.usdc} USDC per dance on Solana ${data.network}`;
				return result(`${cfg.name} at ${base} (${mode}). Dancers: ${dancers.map((d) => `${d.id} ${d.name}`).join(', ')}.`, data);
			}
			// No /api/club/config (the original three.ws club): probe the 402 instead.
			const probe = await ctx.client.request(tipPath('1', 'rumba'));
			let tip = null;
			let payments = 'unknown';
			if (probe.status === 402) {
				const required = decodeB64Json(probe.header('payment-required')) ?? probe.json;
				tip = describeAccept(pickAccept(required));
				payments = 'x402';
			} else if (probe.ok) {
				payments = probe.json?.demo ? 'demo' : 'free';
			}
			const data = {
				name: new URL(base).hostname === 'three.ws' ? 'three.ws club (the original)' : new URL(base).hostname,
				url: base, payments, network: tip?.networkName ?? null, caip2: tip?.network ?? null, asset: tip?.asset ?? null, payTo: tip?.payTo ?? null,
				feeSponsored: Boolean(tip?.feePayer),
				prices: { tip: tip ? { atomics: tip.amountAtomics, usdc: tip.amountUsdc } : null, cover: null },
				dancers, styles: DANCE_KEYS, canPay: Boolean(ctx.payer), payer: ctx.payer?.publicKey ?? null,
				source: 'probe', links,
			};
			return result(`${data.name} at ${base} (${payments === 'x402' && tip ? `real payments: $${tip.amountUsdc} USDC per dance on Solana ${tip.networkName}` : payments}). This host has no /api/club/config, so details were probed.`, data);
		},
	},
	{
		name: 'list_dancers',
		title: 'List dancers',
		description: 'List the dancers (stage slots) you can tip, with their ids and stage names. Use the id as `dancer` in tip_dancer. Read-only, free.',
		inputSchema: { type: 'object', properties: {}, additionalProperties: false },
		outputSchema: {
			type: 'object',
			properties: { dancers: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' } }, required: ['id', 'name'] } }, source: { type: 'string' } },
			required: ['dancers'],
		},
		annotations: { title: 'List dancers', ...READ },
		async handler(_args, ctx) {
			const cfg = await fetchConfig(ctx);
			const out = await resolveDancers(ctx, cfg);
			return result(`Dancers: ${out.dancers.map((d) => `${d.id} = ${d.name}`).join(', ')}.`, out);
		},
	},
	{
		name: 'list_dances',
		title: 'List dances',
		description: 'List the routines a tip can book (key, label, length in seconds, music track, and whether it is free-floor, pole work or a multi-step routine). Use the key as `dance` in tip_dancer. Read-only, free.',
		inputSchema: { type: 'object', properties: {}, additionalProperties: false },
		outputSchema: {
			type: 'object',
			properties: { dances: { type: 'array', items: { type: 'object', properties: { key: { type: 'string' }, label: { type: 'string' }, durationSec: { type: 'number' } }, required: ['key'] } } },
			required: ['dances'],
		},
		annotations: { title: 'List dances', ...READ },
		async handler(_args, ctx) {
			const cfg = await fetchConfig(ctx);
			const dances = stylesFrom(cfg);
			return result(`${dances.length} routines: ${dances.map((d) => `${d.key} (${d.label}, ${d.durationSec}s)`).join(', ')}.`, { dances });
		},
	},
	{
		name: 'recent_tips',
		title: 'Recent tips',
		description: 'Show the most recent tips at the club, newest first: which dancer, which routine, who paid (wallet address), amount, network, transaction signature and whether an AI agent paid. Read-only, free.',
		inputSchema: {
			type: 'object',
			properties: {
				limit: { type: 'integer', minimum: 1, maximum: 100, default: 10, description: 'How many tips to return (1-100, default 10).' },
				dancer: { ...dancerProp, description: 'Optional: only tips for this dancer slot id.' },
			},
			additionalProperties: false,
		},
		outputSchema: { type: 'object', properties: { tips: { type: 'array' }, count: { type: 'integer' } }, required: ['tips'] },
		annotations: { title: 'Recent tips', ...READ },
		async handler(args, ctx) {
			const limit = Math.min(100, Math.max(1, Number.parseInt(args?.limit ?? 10, 10) || 10));
			const q = new URLSearchParams({ limit: String(limit) });
			if (args?.dancer) q.set('dancer', String(args.dancer));
			const body = await ctx.client.getJson(`/api/club/tips?${q}`);
			const tips = (Array.isArray(body?.tips) ? body.tips : []).slice(0, limit).map((t) => ({
				dancer: t.dancer, dance: t.dance, label: t.label, payer: t.payer ?? null, amountUsdc: t.amount_atomics != null ? usd(t.amount_atomics) : null,
				network: t.network ?? null, transaction: t.transaction ?? null, agent: Boolean(t.agent), demo: Boolean(t.demo), at: t.created_at ?? t.started_at ?? null,
			}));
			const line = tips.slice(0, 5).map((t) => `${t.at ?? '?'} dancer ${t.dancer} ${t.label ?? t.dance}${t.amountUsdc ? ` $${t.amountUsdc}` : ''}${t.agent ? ' (agent)' : ''}${t.demo ? ' (demo)' : ''}`).join('; ');
			return result(tips.length ? `${tips.length} recent tips. ${line}` : 'No tips yet.', { tips, count: tips.length });
		},
	},
	{
		name: 'leaderboard',
		title: 'Leaderboard',
		description: 'Show the dancer leaderboard: total USDC tipped and number of tips per dancer (and how many came from agents) for the last hour, day, week or all time. Read-only, free.',
		inputSchema: {
			type: 'object',
			properties: { window: { type: 'string', enum: LEADERBOARD_WINDOWS, default: 'all', description: 'Time window: hour, day, week or all (default all).' } },
			additionalProperties: false,
		},
		outputSchema: { type: 'object', properties: { window: { type: 'string' }, rows: { type: 'array' } }, required: ['rows'] },
		annotations: { title: 'Leaderboard', ...READ },
		async handler(args, ctx) {
			const window = LEADERBOARD_WINDOWS.includes(args?.window) ? args.window : 'all';
			const body = await ctx.client.getJson(`/api/club/leaderboard?window=${window}`);
			const rows = (Array.isArray(body?.rows) ? body.rows : []).map((r, i) => ({
				rank: i + 1, dancer: String(r.dancer), name: r.display_name ?? null, totalUsdc: usd(r.total_atomics ?? '0'), totalAtomics: String(r.total_atomics ?? '0'),
				tips: r.tip_count ?? 0, agentTips: r.agent_tip_count ?? 0,
			}));
			return result(`Leaderboard (${window}): ${rows.map((r) => `#${r.rank} ${r.name ?? r.dancer} $${r.totalUsdc} from ${r.tips} tips`).join(', ') || 'no tips yet'}.`, { window: body?.window ?? window, rows });
		},
	},
	{
		name: 'get_payment_requirements',
		title: 'Get payment requirements',
		description: 'Quote the price of a dance tip or the cover charge without paying: returns the x402 v2 PaymentRequired (accepts: scheme exact, Solana network, USDC amount in atomics, payTo, fee payer) exactly as the club would answer an unpaid request. Use it to show the user the price before asking for approval. In demo mode it reports that the resource is free. Read-only, nothing is signed.',
		inputSchema: {
			type: 'object',
			properties: {
				kind: { type: 'string', enum: ['tip', 'cover'], default: 'tip', description: '"tip" for a dance (needs dancer and dance), "cover" for the door charge.' },
				dancer: { ...dancerProp, default: '1' },
				dance: { ...danceProp, default: 'rumba' },
			},
			additionalProperties: false,
		},
		outputSchema: {
			type: 'object',
			properties: { kind: { type: 'string' }, free: { type: 'boolean' }, resourceUrl: { type: 'string' }, price: { ...priceSchema, type: ['object', 'null'] }, paymentRequired: { type: ['object', 'null'] } },
			required: ['kind', 'free', 'resourceUrl'],
		},
		annotations: { title: 'Get payment requirements', ...READ },
		async handler(args, ctx) {
			const kind = args?.kind === 'cover' ? 'cover' : 'tip';
			const dancer = String(args?.dancer ?? '1');
			const dance = String(args?.dance ?? 'rumba');
			if (kind === 'tip' && !DANCE_KEYS.includes(dance)) throw Object.assign(new Error(`Unknown dance "${dance}". Pick one of: ${DANCE_KEYS.join(', ')}.`), { code: 'unknown_dance' });
			const path = kind === 'cover' ? COVER_PATH : tipPath(dancer, dance);
			const resourceUrl = ctx.client.baseUrl + path;
			const cfg = await fetchConfig(ctx);
			// Never fire an unpaid request that would be granted (demo mode, free door):
			// that would book a dance or issue a pass as a side effect.
			if (cfg && (cfg.payments === 'demo' || BigInt(cfg.prices?.[kind] ?? '1') === 0n)) {
				return result(`Free: ${cfg.payments === 'demo' ? 'the club runs in demo mode, so' : 'the door is free, so'} ${kind === 'tip' ? 'a tip' : 'the cover'} costs nothing.`, {
					kind, free: true, mode: cfg.payments, resourceUrl, price: null, paymentRequired: null,
				});
			}
			if (cfg && kind === 'tip' && Array.isArray(cfg.dancers) && cfg.dancers.length && !cfg.dancers.some((d) => String(d.id) === dancer)) {
				throw Object.assign(new Error(`Unknown dancer "${dancer}". Pick one of: ${cfg.dancers.map((d) => d.id).join(', ')}.`), { code: 'unknown_dancer' });
			}
			const r = await ctx.client.request(path);
			if (r.ok) {
				return result(`Free right now: the club granted the request without payment.`, { kind, free: true, resourceUrl, price: null, paymentRequired: null, result: r.json });
			}
			if (r.status !== 402) throw new ClubHttpError(`The club answered ${r.status}: ${r.json?.message ?? r.json?.error ?? ''}`, { status: r.status, code: r.json?.error ?? 'http_error' });
			const required = ctx.client.publicize(decodeB64Json(r.header('payment-required')) ?? r.json);
			const accept = pickAccept(required);
			const price = describeAccept(accept);
			// What the user is shown here is what they approve: a later payment
			// for this resource refuses to pay more than this quote.
			if (accept) ctx.spend?.quotes?.set(resourceUrl, accept.amount);
			return result(
				price
					? `${kind === 'tip' ? `A ${dance} by dancer ${dancer}` : 'The cover'} costs ${price.amountUsdc} USDC on Solana ${price.networkName}, paid to ${price.payTo}${price.feePayer ? ` (network fee sponsored by ${price.feePayer})` : ' (buyer pays the tiny SOL network fee)'}.`
					: 'Payment required, but no USDC Solana option was offered.',
				{ kind, free: false, resourceUrl, price, accept, paymentRequired: required },
			);
		},
	},
	{
		name: 'tip_dancer',
		title: 'Tip a dancer',
		description: 'Tip a dancer so she performs a routine on the 3D stage, live for everyone watching. In demo mode this is free and simply books the routine. With real payments it pays the quoted USDC price over x402 (exact scheme, Solana) from the configured agent wallet, within the per-call and per-session spend caps, and returns the ticket and transaction link. Without a configured wallet (or on a remote MCP endpoint) nothing is paid and the payment requirements plus instructions are returned instead. Payments are final: quote with get_payment_requirements and get the user\'s approval before calling this with real money.',
		inputSchema: {
			type: 'object',
			properties: { dancer: dancerProp, dance: danceProp, max_usdc: maxUsdcProp, expected_usdc: expectedUsdcProp },
			required: ['dancer', 'dance'],
			additionalProperties: false,
		},
		annotations: { title: 'Tip a dancer', ...PAY },
		async handler(args, ctx) {
			const dancer = String(args?.dancer ?? '').trim();
			const dance = String(args?.dance ?? '').trim().toLowerCase();
			if (!/^[0-9]{1,2}$/.test(dancer)) throw Object.assign(new Error(`dancer must be a slot id like "1"; got "${dancer.slice(0, 20)}".`), { code: 'unknown_dancer' });
			if (!DANCE_KEYS.includes(dance)) throw Object.assign(new Error(`Unknown dance "${dance.slice(0, 40)}". Pick one of: ${DANCE_KEYS.join(', ')}.`), { code: 'unknown_dance' });
			return paidCall(ctx, { kind: 'tip', path: tipPath(dancer, dance), maxUsdc: args?.max_usdc, expectedUsdc: args?.expected_usdc });
		},
	},
	{
		name: 'pay_cover',
		title: 'Pay the cover',
		description: 'Pay the club\'s cover charge at the door and receive a door pass (tier newcomer, regular or vip, valid six hours). Free in demo mode or when the club sets a free door. With real payments it pays from the configured agent wallet within the spend caps; without one it returns the payment requirements instead. Payments are final: get the user\'s approval first.',
		inputSchema: { type: 'object', properties: { max_usdc: maxUsdcProp, expected_usdc: expectedUsdcProp }, additionalProperties: false },
		annotations: { title: 'Pay the cover', ...PAY },
		async handler(args, ctx) {
			return paidCall(ctx, { kind: 'cover', path: COVER_PATH, maxUsdc: args?.max_usdc, expectedUsdc: args?.expected_usdc });
		},
	},
];

export const TOOL_NAMES = TOOLS.map((t) => t.name);

/** Default dancer ids (for docs/tests). */
export const DEFAULT_DANCER_IDS = DANCER_IDS;

/**
 * Run a tool by name. Never throws: failures come back as isError results.
 * @param {string} name
 * @param {object} args
 * @param {{ client: ReturnType<typeof createClubClient>, payer?: object|null, spend?: ReturnType<typeof createSpendLedger>, remote?: boolean, rpcUrl?: string, cache?: object, buildPayment?: Function }} ctx
 */
export async function callTool(name, args, ctx) {
	const tool = TOOLS.find((t) => t.name === name);
	if (!tool) return null;
	try {
		const full = { ...ctx, cache: ctx.cache ?? {}, spend: ctx.spend ?? createSpendLedger() };
		return await tool.handler(args ?? {}, full);
	} catch (err) {
		return errorResult(err);
	}
}
