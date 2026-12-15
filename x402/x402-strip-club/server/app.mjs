// The club's HTTP application: every route in docs/api.md behind one
// `handle(req, res, next?)`. No listen(): server/index.mjs owns the socket,
// tests drive it on an ephemeral port, and Vite's dev server mounts it as
// connect middleware (pass `next` and anything that is not the API falls
// through to Vite).

import { randomBytes, randomUUID, createHash, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { PASS_TTL_SEC, normalizeWallet, tierFor } from '../shared/door.js';
import { STYLES, buildTicket, pickDancer, pickStyle, styleChoreography } from '../shared/styles.js';
import { isBase58OfLength } from './base58.mjs';
import { discoveryRoutes } from './discovery.mjs';
import { CORS_HEADERS, HttpError, PREFLIGHT_HEADERS, clientIp, limitKey, originFor, readBody, readJson, sendError, sendJson } from './http.mjs';
import { silentLogger } from './log.mjs';
import { Metrics } from './metrics.mjs';
import { Presence } from './presence.mjs';
import { RateLimiter } from './rate-limit.mjs';
import { createSolanaRpc, RpcError } from './solana.mjs';
import { SseHub } from './sse.mjs';
import { createStaticHandler } from './static.mjs';
import { CSP_REPORT_PATH, CspReportLog, cspHeaders, parseCspReports } from './csp.mjs';
import { encodeCheckout, prepareCheckout } from './x402/checkout.mjs';
import { acceptFor, COVER_PATH, encodeHeader, isCharged, paymentRequired, priceFor, TIP_PATH } from './x402/requirements.mjs';
import { recheckPayment, SETTLE_DEFAULTS, settlePayment } from './x402/settle.mjs';
import { decodePaymentPayload, PaymentError, verifyPayment } from './x402/verify.mjs';

/** Read-only methods the browser checkout may call through /api/solana-rpc. */
export const RPC_ALLOWLIST = Object.freeze([
	'getLatestBlockhash',
	'getBalance',
	'getTokenAccountBalance',
	'getTokenAccountsByOwner',
	'getAccountInfo',
	'getSignatureStatuses',
	'getMinimumBalanceForRentExemption',
]);
const RPC_MAX_BATCH = 10;
const CSP_REPORT_LIMIT_BYTES = 16 * 1024;

/**
 * Sponsored fees: a wallet whose payments keep landing failed costs the
 * sponsor a fee each time. After this many on-chain failures in the window the
 * club stops sponsoring that wallet until the window passes.
 */
export const SPONSOR_FAILURE_LIMIT = 5;
export const SPONSOR_FAILURE_WINDOW_MS = 60 * 60 * 1000;

/** Background sweep of `timeout` payments (bookkeeping only; see sweepPayments). */
export const SWEEP_INTERVAL_MS = 60_000;
/** A `timeout` the chain still cannot find after this long never landed. */
export const TIMEOUT_GIVE_UP_MS = 10 * 60 * 1000;

const LEADERBOARD_WINDOWS = Object.freeze({ hour: 3_600_000, day: 86_400_000, week: 604_800_000, all: null });

const MCP_CORS = Object.freeze({
	'Access-Control-Allow-Origin': '*',
	'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
	'Access-Control-Allow-Headers': 'content-type, mcp-session-id, mcp-protocol-version, authorization, last-event-id',
	'Access-Control-Expose-Headers': 'mcp-session-id',
	'Access-Control-Max-Age': '86400',
});

/** A stored tip as the API returns it: the row plus the choreography to replay it. */
export function tipRow(record) {
	return { ...record, agent: record.agent === true, ...(styleChoreography(record.dance) ?? {}) };
}

/**
 * User-Agent tokens of agent clients: the stdio MCP server sends
 * `x402-strip-club-mcp`, examples/tip-agent.mjs `x402-strip-club-agent`.
 * Self-declared, so it only labels a tip; the remote /mcp endpoint's own
 * calls are recognised by the per-process secret instead.
 */
export const AGENT_USER_AGENT = /\bx402-strip-club-(?:mcp|agent)\b/i;

const sha = (s) => createHash('sha256').update(String(s)).digest();

/** Header the remote MCP endpoint's loopback calls carry: `<process secret> <client ip>`. */
export const INTERNAL_CLIENT_HEADER = 'x-club-internal-client';
const isLoopback = (addr) => addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';

/**
 * @param {{
 *   config: ReturnType<import('./config.mjs').loadConfig>,
 *   store: import('./store/index.mjs').ClubStore,
 *   logger?: ReturnType<import('./log.mjs').createLogger>,
 *   solana?: ReturnType<typeof createSolanaRpc>,
 *   metrics?: Metrics,
 *   serveStatic?: boolean,
 *   settle?: { timeoutMs?: number, resendMs?: number, pollMs?: number, sleep?: (ms: number) => Promise<void> },
 *   presence?: Presence,
 * }} opts
 */
const escapeHtml = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Served at `/` when no built client (dist/) exists, e.g. an `npx x402-strip-club` API-only install. */
export function apiLandingPage(config, baseUrl) {
	const name = escapeHtml(config.name);
	const base = escapeHtml(baseUrl);
	const links = [
		['/api/club/config', 'Club config'],
		['/api/club/tips', 'Recent tips'],
		['/api/club/leaderboard', 'Leaderboard'],
		['/.well-known/x402', 'x402 discovery'],
		['/openapi.json', 'OpenAPI'],
		['/llms.txt', 'llms.txt'],
		['/.well-known/mcp.json', 'MCP server card'],
	].map(([href, label]) => `<li><a href="${href}">${label}</a> <code>${href}</code></li>`).join('');
	return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${name} API</title><meta name="description" content="${name}: an x402 payment API where tipping $0.001 USDC on Solana makes a 3D dancer perform. Humans and AI agents welcome.">
<link rel="alternate" type="text/plain" href="/llms.txt" title="LLM guide">
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:44rem;margin:3rem auto;padding:0 1rem;background:#0b0610;color:#eee}a{color:#ff5fd2}code{color:#9ee7ff}</style></head>
<body><h1>${name}</h1><p>This server runs the API only (no <code>dist/</code> build). Tip a dancer with x402: <code>GET ${base}/api/x402/dance-tip?dancer=1&amp;dance=spin</code>. AI agents can connect over MCP at <code>${base}/mcp</code>.</p>
<ul>${links}</ul><p>Run the 3D club: <a href="https://github.com/nirholas/x402-strip-club">github.com/nirholas/x402-strip-club</a> · <a href="https://three.ws/club">live club</a></p></body></html>`;
}

export function createApp({
	config,
	store,
	logger = silentLogger,
	solana = null,
	metrics = new Metrics(),
	serveStatic,
	settle: settleOptions = {},
	presence = new Presence(),
}) {
	const rpc = solana ?? createSolanaRpc({ url: config.rpcUrl });
	const limiter = new RateLimiter(config.rateLimits);
	const hub = new SseHub();
	const staticEnabled = serveStatic ?? existsSync(join(config.staticDir, 'index.html'));
	// Tool calls on the remote MCP endpoint reach the API over loopback. This
	// per-process secret lets them carry the real caller's address, so each
	// caller spends its own rate limit instead of everyone sharing 127.0.0.1's.
	const internalToken = randomBytes(24).toString('base64url');
	const internalTokenHash = sha(internalToken);
	const htmlHeaders = (req) => cspHeaders(config, originFor(req, config));
	const serveFile = staticEnabled ? createStaticHandler({ root: config.staticDir, logger, htmlHeaders }) : null;
	const cspLog = new CspReportLog();
	let closed = false;

	metrics.gauge('sse_clients', () => hub.size);
	metrics.gauge('presence_viewers', () => presence.count);

	const unsubscribe = store.onTip((tip) => hub.broadcast('tip', tipRow(tip)));

	// ── payment sweeper ──────────────────────────────────────────────────
	// Bookkeeping for payments nobody came back for. It never delivers or
	// marks a payment settled: a landed `timeout` stays collectable by the
	// buyer's retry (same payment header). It closes the ones that can never
	// land, reports landed-but-uncollected ones once, and applies the optional
	// retention for old settled/failed rows.
	const reportedUncollected = new Set();
	let lastPrune = 0;
	let sweeping = false;
	async function sweepPayments(now = Date.now()) {
		if (sweeping || config.payments !== 'x402') return;
		sweeping = true;
		try {
			const due = await store.listPayments({ status: 'timeout', updatedBefore: new Date(now - 30_000), limit: 50 });
			for (const p of due) {
				const state = await recheckPayment(rpc, p.signature);
				if (state === 'failed') {
					await store.updatePaymentStatus(p.signature, 'timeout', 'failed');
				} else if (state === 'confirmed') {
					if (!reportedUncollected.has(p.signature)) {
						if (reportedUncollected.size > 10_000) reportedUncollected.clear();
						reportedUncollected.add(p.signature);
						metrics.inc('payments_uncollected_total');
						logger.warn('a payment landed but the buyer has not collected it yet (it stays collectable with the same payment header)', { signature: p.signature, payer: p.payer, route: p.route, amount: p.amount_atomics });
					}
				} else if (now - Date.parse(p.updated_at) > TIMEOUT_GIVE_UP_MS) {
					// Not on chain long after its blockhash expired: it never landed.
					await store.updatePaymentStatus(p.signature, 'timeout', 'failed');
				}
			}
			if (config.paymentsRetentionDays && now - lastPrune > 3_600_000) {
				lastPrune = now;
				const removed = await store.prunePayments({ before: new Date(now - config.paymentsRetentionDays * 86_400_000), statuses: ['settled', 'failed'] });
				if (removed) logger.info('payments pruned', { removed, olderThanDays: config.paymentsRetentionDays });
			}
		} catch (err) {
			logger.warn('payment sweep failed', { err });
		} finally {
			sweeping = false;
		}
	}
	const sweepTimer = setInterval(() => sweepPayments(), SWEEP_INTERVAL_MS);
	sweepTimer.unref?.();
	const broadcastPresence = () => hub.broadcast('presence', { count: presence.count });
	// Viewers who close a tab stop heartbeating; notice them leaving.
	const pruneTimer = setInterval(() => {
		if (presence.prune()) broadcastPresence();
	}, 5_000);
	pruneTimer.unref?.();

	// ── x402 ─────────────────────────────────────────────────────────────

	const paymentFailed = (code) => metrics.inc('payments_failed_total', { reason: code });
	// A `pending` reservation older than any settlement can run belongs to a
	// process that died mid-settle (crash, forced exit, a lost DB write). It
	// is resumed like a timeout instead of blocking the payment forever.
	const stalePendingMs = (settleOptions.timeoutMs ?? SETTLE_DEFAULTS.timeoutMs) + 60_000;

	function send402(ctx, kind, err) {
		const status = err?.status ?? 402;
		const body = paymentRequired(config, { kind, url: ctx.resourceUrl, error: err?.code ?? 'payment_required', message: err?.message });
		const headers = { 'PAYMENT-REQUIRED': encodeHeader(body) };
		if (status === 503 || status === 429) headers['Retry-After'] = String(err?.retryAfterSec ?? 2);
		// Machine-readable twin of the message: the outcome is not known yet,
		// and the buyer should repeat the request with the SAME payment header
		// (not sign a new one) to learn it.
		const extra = err?.retrySamePayment ? { retrySamePayment: true } : {};
		sendJson(ctx.req, ctx.res, status, { ok: false, ...body, ...extra }, headers);
	}

	/**
	 * The x402 pipeline around a resource: free → fulfil; unpaid → 402;
	 * paid → verify, reserve, settle, fulfil, receipt.
	 * @param {any} ctx
	 * @param {'tip'|'cover'} kind
	 * @param {(p: { payer: string|null, transaction: string|null, demo: boolean, free: boolean,
	 *   requirement: { network: string, amount: string, asset: string } | null }) => Promise<object>} fulfil
	 * @param {(verified: import('./x402/verify.mjs').VerifiedPayment) => Promise<object|null>} [beforeSettle]
	 *   may answer without charging (the door turns a banned wallet away before it pays)
	 */
	async function paid(ctx, kind, fulfil, beforeSettle) {
		const { req, res } = ctx;
		if (!isCharged(config, kind)) {
			const demo = config.payments !== 'x402';
			const free = BigInt(priceFor(config, kind)) === 0n;
			const requirement = free ? null : { network: config.caip2, amount: priceFor(config, kind), asset: config.usdcMint };
			return sendJson(req, res, 200, await fulfil({ payer: null, transaction: null, demo, free, requirement }));
		}
		const header = req.headers['payment-signature'] ?? req.headers['x-payment'];
		if (!header) return send402(ctx, kind, null);

		const accept = acceptFor(config, kind);
		let verified;
		try {
			const payload = decodePaymentPayload(Array.isArray(header) ? header[0] : header);
			verified = verifyPayment({ payload, accept, feePayer: config.feePayer });
			if (beforeSettle) {
				const early = await beforeSettle(verified);
				if (early) return sendJson(req, res, 200, early);
			}
			await settleOnce(kind, verified);
		} catch (err) {
			if (!(err instanceof PaymentError)) throw err;
			paymentFailed(err.code);
			logger.info('x402 payment rejected', { route: kind, reason: err.code, signature: verified?.signature, payer: verified?.payer });
			return send402(ctx, kind, err);
		}

		metrics.inc('payments_settled_total');
		logger.info('x402 payment settled', { route: kind, signature: verified.signature, payer: verified.payer, amount: verified.amount });
		const body = await fulfil({
			payer: verified.payer,
			transaction: verified.signature,
			demo: false,
			free: false,
			requirement: { network: accept.network, amount: accept.amount, asset: accept.asset },
		});
		const receipt = encodeHeader({ success: true, transaction: verified.signature, network: accept.network, payer: verified.payer });
		sendJson(req, res, 200, body, { 'PAYMENT-RESPONSE': receipt, 'X-PAYMENT-RESPONSE': receipt });
	}

	/** Reserve the signature, settle it, record the outcome. Throws PaymentError. */
	async function settleOnce(kind, verified) {
		const { signature } = verified;
		if (verified.sponsored && verified.payer) {
			const failures = await store.countPayments({ payer: verified.payer, status: 'failed', since: new Date(Date.now() - SPONSOR_FAILURE_WINDOW_MS) });
			if (failures >= SPONSOR_FAILURE_LIMIT) {
				throw Object.assign(new PaymentError('sponsor_refused', `This wallet's recent payments failed on chain ${failures} times, so the club is not sponsoring its network fees for now. Check its USDC balance and try again within the hour.`, 429), { retryAfterSec: 600 });
			}
		}
		const staleBefore = new Date(Date.now() - stalePendingMs);
		const { reserved, payment, busy } = await store.reservePayment({
			signature, route: kind, payer: verified.payer, amount_atomics: verified.amount, network: config.caip2,
			// The sponsor pays the fee of every transaction that lands, failed or
			// not: one settlement in flight per wallet, so each is simulated
			// against the balance the previous one left.
			exclusivePayer: verified.sponsored, staleBefore,
		});
		if (busy) {
			// Nothing was reserved or sent for this one: the same header is still good.
			throw Object.assign(new PaymentError('payment_in_progress', 'Another payment from this wallet is still settling. Retry in a few seconds.', 429), { retrySamePayment: true });
		}
		if (!reserved) {
			// A payment that timed out may have landed since: the buyer retries the
			// same request with the same payment and gets the resource if it did.
			if (payment.status === 'timeout' && payment.route === kind) return resumeTimedOut(verified);
			if (payment.status === 'pending' && payment.route === kind && Date.parse(payment.updated_at) < staleBefore.getTime()
				&& (await store.updatePaymentStatus(signature, 'pending', 'timeout'))) {
				logger.warn('resuming a stale pending payment', { signature, since: payment.updated_at });
				return resumeTimedOut(verified);
			}
			if (payment.status === 'pending') {
				throw Object.assign(new PaymentError('replayed', 'This payment is already being settled.'), { retrySamePayment: true });
			}
			throw new PaymentError('replayed', 'This payment was already used. Sign a new transaction.');
		}
		try {
			await settlePayment({ rpc, verified, logger, ...settleOptions });
		} catch (err) {
			if (err instanceof PaymentError) {
				// Never sent and never sendable (already on chain): close it, so a
				// retry is answered from the store without another simulation.
				if (!err.sent && err.final) await store.updatePaymentStatus(signature, 'pending', 'failed');
				else if (!err.sent) await store.releasePayment(signature, 'pending');
				else await store.updatePaymentStatus(signature, 'pending', err.final ? 'failed' : 'timeout');
			} else {
				await store.updatePaymentStatus(signature, 'pending', 'timeout').catch(() => {});
			}
			throw err;
		}
		if (!(await store.updatePaymentStatus(signature, 'pending', 'settled'))) {
			throw new PaymentError('replayed', 'This payment was already used.');
		}
	}

	async function resumeTimedOut(verified) {
		const { signature } = verified;
		const state = await recheckPayment(rpc, signature);
		if (state === 'confirmed') {
			if (await store.updatePaymentStatus(signature, 'timeout', 'settled')) return;
			throw new PaymentError('replayed', 'This payment was already used.');
		}
		if (state === 'failed') {
			await store.updatePaymentStatus(signature, 'timeout', 'failed');
			throw new PaymentError('settlement_failed', 'The transaction landed but failed. Sign a new payment.');
		}
		let valid = false;
		try {
			valid = await rpc.isBlockhashValid(verified.blockhash);
		} catch {
			throw new PaymentError('rpc_unavailable', 'Could not check the payment\'s status. Try again shortly.', 503);
		}
		if (!valid) {
			await store.updatePaymentStatus(signature, 'timeout', 'failed');
			throw new PaymentError('settlement_timeout', 'The transaction expired without confirming. Nothing was charged; sign a new payment.');
		}
		if (!(await store.updatePaymentStatus(signature, 'timeout', 'pending'))) {
			throw new PaymentError('replayed', 'This payment is already being settled.');
		}
		try {
			await settlePayment({ rpc, verified, logger, simulate: false, ...settleOptions });
		} catch (err) {
			await store.updatePaymentStatus(signature, 'pending', err?.final ? 'failed' : 'timeout');
			throw err;
		}
		await store.updatePaymentStatus(signature, 'pending', 'settled');
	}

	// ── routes ───────────────────────────────────────────────────────────

	async function recordTip(ticket, agent = false) {
		const row = {
			ticket_id: ticket.ticketId,
			dancer: ticket.dancer,
			dance: ticket.dance,
			clip: ticket.clip,
			label: ticket.label,
			payer: ticket.payer,
			network: ticket.network,
			amount_atomics: ticket.amountAtomics,
			asset: ticket.asset,
			transaction: ticket.transaction,
			started_at: ticket.startsAt,
			ends_at: ticket.endsAt,
			demo: ticket.demo === true,
			agent: agent === true,
		};
		try {
			await store.insertTip(row);
			metrics.inc('tips_total');
		} catch (err) {
			// The buyer has paid and gets the dance; the ledger row is what failed.
			// The room still has to see it: the live stream normally comes from
			// the store, so announce it here.
			logger.error('tip settled but could not be recorded', { ticketId: ticket.ticketId, transaction: ticket.transaction, err });
			hub.broadcast('tip', tipRow({ ...row, created_at: new Date().toISOString() }));
		}
	}

	async function coverPass({ payer, transaction, demo, free, requirement }, banOverride) {
		const now = new Date();
		const wallet = normalizeWallet(payer);
		// After a settled payment the buyer gets a pass even if a lookup fails;
		// an unreadable ban list or tip count must not swallow paid money.
		const safely = async (fn, fallback) => {
			try {
				return await fn();
			} catch (err) {
				logger.error('door lookup failed; issuing the pass with defaults', { err });
				return fallback;
			}
		};
		const ban = banOverride ?? (wallet ? await safely(() => store.findBan(wallet), null) : null);
		const base = {
			ok: true,
			passId: randomUUID(),
			issuedAt: now.toISOString(),
			payer: payer ?? null,
			network: requirement?.network ?? null,
			amountAtomics: requirement?.amount ?? null,
			asset: requirement?.asset ?? null,
			transaction: transaction ?? null,
		};
		let pass;
		if (ban) {
			pass = { ...base, admitted: false, banned: true, reason: ban.reason || 'Not on the list tonight.', tier: 'banned', visits: 0, expiresAt: base.issuedAt };
		} else {
			const visits = wallet ? await safely(() => store.countTipsByPayer(wallet), 0) : 0;
			pass = {
				...base, admitted: true, banned: false, reason: null, tier: tierFor(visits), visits,
				expiresAt: new Date(now.getTime() + PASS_TTL_SEC * 1000).toISOString(),
			};
		}
		if (free) pass.free = true;
		if (demo) pass.demo = true;
		return pass;
	}

	const bearerMatches = (req, token) => {
		const m = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization ?? ''));
		return Boolean(m) && timingSafeEqual(sha(m[1].trim()), sha(token));
	};

	function requireAdmin(req) {
		if (!config.adminToken) throw new HttpError(404, 'not_found', 'No such route.');
		if (!bearerMatches(req, config.adminToken)) {
			throw new HttpError(401, 'unauthorized', 'Admin routes need `Authorization: Bearer <CLUB_ADMIN_TOKEN>`.', { 'WWW-Authenticate': 'Bearer' });
		}
	}

	const clubConfig = () => ({
		name: config.name,
		payments: config.payments,
		network: config.network,
		caip2: config.caip2,
		payTo: config.payTo ?? null,
		asset: config.usdcMint,
		decimals: config.decimals,
		prices: { tip: config.tipAtomics, cover: config.coverAtomics },
		feeSponsored: config.payments === 'x402' && Boolean(config.feePayer),
		dancers: config.dancers.map((d) => ({ ...d })),
		styles: Object.entries(STYLES).map(([key, s]) => {
			const out = { key, label: s.label, durationSec: s.durationSec, track: s.track };
			if (s.pole) out.pole = true;
			return out;
		}),
		assetOrigin: config.assetOrigin,
		rpcProxy: '/api/solana-rpc',
		static: false,
	});

	async function proxyRpcOne(call) {
		const id = call && typeof call === 'object' && 'id' in call ? call.id : null;
		const out = (fields) => ({ jsonrpc: '2.0', id, ...fields });
		if (!call || typeof call !== 'object' || Array.isArray(call) || typeof call.method !== 'string') {
			return out({ error: { code: -32600, message: 'Invalid request' } });
		}
		if (!RPC_ALLOWLIST.includes(call.method)) {
			return out({ error: { code: -32601, message: `Method not allowed through this proxy. Allowed: ${RPC_ALLOWLIST.join(', ')}` } });
		}
		if (call.params !== undefined && !Array.isArray(call.params)) return out({ error: { code: -32602, message: 'params must be an array' } });
		try {
			return out({ result: await rpc.call(call.method, call.params ?? []) });
		} catch (err) {
			if (err instanceof RpcError && !err.transport) {
				const error = { code: typeof err.code === 'number' ? err.code : -32000, message: err.message };
				if (err.data != null) error.data = err.data;
				return out({ error });
			}
			return out({ error: { code: -32003, message: 'Upstream RPC unavailable' }, upstreamDown: true });
		}
	}

	/** @type {Record<string, { name: string, methods: string[], bucket?: string, handler: (ctx: any) => Promise<void> }>} */
	const ROUTES = {
		'/api/health': {
			methods: ['GET'],
			handler: async ({ req, res }) => sendJson(req, res, 200, {
				ok: true, payments: config.payments, network: config.network, store: store.kind, version: config.version,
			}),
		},
		'/api/club/config': {
			methods: ['GET'],
			handler: async ({ req, res }) => sendJson(req, res, 200, clubConfig(), { 'Cache-Control': 'no-cache' }),
		},
		'/api/club/tips': {
			methods: ['GET'],
			handler: async ({ req, res, url }) => {
				const rawLimit = Number(url.searchParams.get('limit') ?? 20);
				const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.trunc(rawLimit))) : 20;
				const dancerRaw = url.searchParams.get('dancer');
				const dancer = dancerRaw ? pickDancer(dancerRaw) : null;
				const tips = await store.listTips({ limit, dancer });
				sendJson(req, res, 200, { tips: tips.map(tipRow) });
			},
		},
		'/api/club/tips/stream': {
			methods: ['GET'],
			handler: async ({ req, res, limitKey: ip }) => {
				if (!hub.admits(ip)) throw new HttpError(429, 'too_many_streams', 'Too many open live streams from this address.', { 'Retry-After': '10' });
				hub.open(req, res, ip, [['hello', { ts: Date.now() }], ['presence', { count: presence.count }]]);
			},
		},
		'/api/club/leaderboard': {
			methods: ['GET'],
			handler: async ({ req, res, url }) => {
				const window = url.searchParams.get('window') || 'all';
				if (!Object.hasOwn(LEADERBOARD_WINDOWS, window)) {
					throw new HttpError(400, 'invalid_window', `window must be one of ${Object.keys(LEADERBOARD_WINDOWS).join(', ')}.`);
				}
				const span = LEADERBOARD_WINDOWS[window];
				const totals = await store.tipTotals({ since: span ? new Date(Date.now() - span) : null });
				const byDancer = new Map(totals.map((t) => [t.dancer, t]));
				const rows = config.dancers.map((d) => ({
					dancer: d.id,
					display_name: d.name,
					total_atomics: byDancer.get(d.id)?.total_atomics ?? '0',
					tip_count: byDancer.get(d.id)?.tip_count ?? 0,
					agent_tip_count: byDancer.get(d.id)?.agent_tip_count ?? 0,
					unpaid_atomics: '0',
				}));
				rows.sort((a, b) => {
					const d = BigInt(b.total_atomics) - BigInt(a.total_atomics);
					return d > 0n ? 1 : d < 0n ? -1 : a.dancer.localeCompare(b.dancer);
				});
				sendJson(req, res, 200, { window, rows });
			},
		},
		'/api/club/presence': {
			methods: ['POST'],
			bucket: 'presence',
			handler: async ({ req, res, limitKey: ip }) => {
				const body = await readJson(req, config.bodyLimitBytes);
				const session = body.session;
				if (typeof session !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(session)) {
					throw new HttpError(400, 'invalid_session', '`session` must be a random id of 8 to 128 letters, digits, - or _.');
				}
				const r = presence.heartbeat(session, ip);
				if (r.changed) broadcastPresence();
				sendJson(req, res, 200, { count: r.count, counted: r.counted });
			},
		},
		[TIP_PATH]: {
			methods: ['GET'],
			bucket: 'paid',
			handler: async (ctx) => {
				const dancer = pickDancer(ctx.url.searchParams.get('dancer'));
				const style = pickStyle(ctx.url.searchParams.get('dance'));
				await paid(ctx, 'tip', async ({ payer, transaction, demo, requirement }) => {
					const ticket = buildTicket({ dancer, style, payer, requirement, ticketId: randomUUID(), transaction, demo });
					await recordTip(ticket, ctx.agent);
					return ticket;
				});
			},
		},
		[COVER_PATH]: {
			methods: ['GET'],
			bucket: 'paid',
			handler: async (ctx) => {
				await paid(ctx, 'cover', (p) => coverPass(p), async (verified) => {
					// Turn a banned wallet away before it pays rather than after.
					const ban = await store.findBan(normalizeWallet(verified.payer));
					return ban ? coverPass({ payer: verified.payer, transaction: null, demo: false, free: false, requirement: null }, ban) : null;
				});
			},
		},
		'/api/x402-checkout': {
			methods: ['POST'],
			bucket: 'checkout',
			handler: async ({ req, res, url }) => {
				const action = url.searchParams.get('action');
				if (action !== 'prepare' && action !== 'encode') {
					throw new HttpError(400, 'invalid_action', '`action` must be prepare or encode.');
				}
				const body = await readJson(req, config.bodyLimitBytes);
				const out = action === 'prepare'
					? await prepareCheckout({ config, rpc, body })
					: encodeCheckout({ config, body });
				sendJson(req, res, 200, out);
			},
		},
		'/api/solana-rpc': {
			methods: ['POST'],
			bucket: 'rpc',
			handler: async (ctx) => {
				const { req, res } = ctx;
				const buf = await readBody(req, config.bodyLimitBytes);
				let parsed;
				try {
					parsed = JSON.parse(buf.toString('utf8'));
				} catch {
					return sendJson(req, res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
				}
				const batch = Array.isArray(parsed);
				if (batch && (parsed.length === 0 || parsed.length > RPC_MAX_BATCH)) {
					return sendJson(req, res, 400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: `A batch holds 1 to ${RPC_MAX_BATCH} calls.` } });
				}
				// Each call is an upstream request on the operator's RPC plan: a
				// batch spends one token per call (the first was taken on entry).
				if (batch && parsed.length > 1) rateLimit(ctx, 'rpc', parsed.length - 1);
				const results = await Promise.all((batch ? parsed : [parsed]).map(proxyRpcOne));
				const down = results.some((r) => r.upstreamDown);
				for (const r of results) delete r.upstreamDown;
				sendJson(req, res, down && !batch ? 502 : 200, batch ? results : results[0]);
			},
		},
		[CSP_REPORT_PATH]: {
			methods: ['POST'],
			bucket: 'report',
			handler: async ({ req, res }) => {
				const buf = await readBody(req, CSP_REPORT_LIMIT_BYTES);
				let parsed;
				try {
					parsed = JSON.parse(buf.toString('utf8'));
				} catch {
					throw new HttpError(400, 'invalid_json', 'A CSP report is a JSON body.');
				}
				for (const v of parseCspReports(parsed)) {
					metrics.inc('csp_reports_total', { directive: v.directive });
					if (cspLog.fresh(v)) logger.warn('CSP violation', v);
				}
				res.writeHead(204, { 'Cache-Control': 'no-store' });
				res.end();
			},
		},
		'/api/admin/bans': {
			methods: ['GET', 'POST', 'DELETE'],
			bucket: 'admin',
			handler: async ({ req, res, url }) => {
				requireAdmin(req);
				if (req.method === 'GET' || req.method === 'HEAD') return sendJson(req, res, 200, { bans: await store.listBans() });
				const body = req.method === 'POST' || req.headers['content-length'] ? await readJson(req, config.bodyLimitBytes) : {};
				const wallet = normalizeWallet(body.wallet ?? url.searchParams.get('wallet'));
				if (!isBase58OfLength(wallet, 32)) throw new HttpError(400, 'invalid_wallet', '`wallet` must be a base58 Solana address.');
				if (req.method === 'DELETE') return sendJson(req, res, 200, { ok: true, removed: await store.removeBan(wallet) });
				const reason = body.reason == null ? null : String(body.reason).slice(0, 200);
				const ban = await store.addBan({ wallet, reason, banned_by: 'admin' });
				logger.info('wallet banned', { wallet, reason });
				sendJson(req, res, 200, { ok: true, ban });
			},
		},
	};

	// ── MCP (Streamable HTTP), loaded on first use ───────────────────────

	let mcpModule = null;
	const mcpHandlers = new Map();
	async function mcpHandlerFor(baseUrl) {
		if (mcpModule === null) {
			try {
				mcpModule = await import('./mcp/http.mjs');
			} catch (err) {
				if (err?.code !== 'ERR_MODULE_NOT_FOUND') logger.error('could not load the MCP server', { err });
				mcpModule = false;
			}
		}
		if (!mcpModule?.createMcpHttpHandler) return null;
		let h = mcpHandlers.get(baseUrl);
		if (!h) {
			// Host headers are client-controlled; keep the per-origin cache small.
			// Past the cap, build an uncached handler for this origin: handing
			// out another origin's handler would put its URLs in the answers.
			h = await mcpModule.createMcpHttpHandler({ config, baseUrl, internalToken });
			if (mcpHandlers.size < 8) mcpHandlers.set(baseUrl, h);
		}
		return h;
	}

	// ── dispatch ─────────────────────────────────────────────────────────

	async function serveDiscovery(ctx, route) {
		const { req, res } = ctx;
		const out = await route({ config, baseUrl: ctx.baseUrl, req });
		const status = out?.status ?? 200;
		const headers = { 'Access-Control-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff', ...(out?.headers ?? {}) };
		let body = out?.body ?? '';
		const hasType = Object.keys(headers).some((k) => k.toLowerCase() === 'content-type');
		if (typeof body !== 'string' && !Buffer.isBuffer(body)) {
			body = JSON.stringify(body, null, 2);
			if (!hasType) headers['Content-Type'] = 'application/json; charset=utf-8';
		} else if (!hasType) {
			headers['Content-Type'] = 'text/plain; charset=utf-8';
		}
		if (!Object.keys(headers).some((k) => k.toLowerCase() === 'cache-control')) headers['Cache-Control'] = 'public, max-age=300';
		// Without CLUB_PUBLIC_URL the URLs inside come from the Host header.
		if (!config.publicUrl) headers.Vary = 'Host';
		const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
		headers['Content-Length'] = buf.length;
		res.writeHead(status, headers);
		res.end(req.method === 'HEAD' ? undefined : buf);
	}

	function rateLimit(ctx, bucket, cost = 1) {
		const r = limiter.take(bucket, ctx.limitKey, cost);
		if (!r.ok) throw new HttpError(429, 'rate_limited', 'Too many requests. Slow down.', { 'Retry-After': String(r.retryAfterSec) });
	}

	/**
	 * @param {import('node:http').IncomingMessage} req
	 * @param {import('node:http').ServerResponse} res
	 * @param {() => void} [next] connect-style fallthrough (Vite dev server)
	 */
	/**
	 * The client address; for the MCP endpoint's own loopback calls (proven by
	 * the per-process secret), the address of the caller behind them.
	 * @returns {{ ip: string, viaMcp: boolean }}
	 */
	function caller(req) {
		const claimed = req.headers[INTERNAL_CLIENT_HEADER];
		if (typeof claimed === 'string' && isLoopback(req.socket?.remoteAddress ?? '')) {
			const space = claimed.indexOf(' ');
			const token = space > 0 ? claimed.slice(0, space) : '';
			const ip = claimed.slice(space + 1).trim();
			if (ip && ip.length <= 64 && timingSafeEqual(sha(token), internalTokenHash)) return { ip, viaMcp: true };
		}
		return { ip: clientIp(req, config.trustProxy), viaMcp: false };
	}

	async function handle(req, res, next) {
		let url;
		try {
			url = new URL(req.url ?? '/', 'http://club.invalid');
		} catch {
			return sendError(req, res, 400, 'bad_request', 'Malformed request URL.');
		}
		const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : url.pathname;
		const method = req.method ?? 'GET';
		const who = caller(req);
		// An agent tip: through this club's /mcp (proven), or from a client that
		// says it is an agent (stdio MCP server, tip-agent example).
		const agent = who.viaMcp || AGENT_USER_AGENT.test(String(req.headers['user-agent'] ?? ''));
		const ctx = { req, res, url, ip: who.ip, agent, baseUrl: originFor(req, config) };
		ctx.limitKey = limitKey(ctx.ip);
		ctx.resourceUrl = `${ctx.baseUrl}${url.pathname}${url.search}`;
		let label = 'not_found';
		res.once('finish', () => metrics.inc('http_requests_total', { route: label, status: res.statusCode }));

		try {
			if (closed) throw new HttpError(503, 'shutting_down', 'The server is shutting down.', { Connection: 'close' });

			if (path.startsWith('/api/') || path === '/api') {
				const route = ROUTES[path];
				if (method === 'OPTIONS') {
					label = route ? path : 'not_found';
					res.writeHead(204, PREFLIGHT_HEADERS);
					return res.end();
				}
				if (!route) throw new HttpError(404, 'not_found', `No route ${path}.`);
				label = path;
				const allowed = route.methods.includes('GET') ? [...route.methods, 'HEAD'] : route.methods;
				if (!allowed.includes(method)) {
					throw new HttpError(405, 'method_not_allowed', `${path} accepts ${route.methods.join(', ')}.`, { Allow: [...allowed, 'OPTIONS'].join(', ') });
				}
				rateLimit(ctx, route.bucket ?? 'api');
				return await route.handler(ctx);
			}

			if (path === '/mcp') {
				label = '/mcp';
				if (method === 'OPTIONS') {
					res.writeHead(204, MCP_CORS);
					return res.end();
				}
				rateLimit(ctx, 'api');
				const h = await mcpHandlerFor(ctx.baseUrl);
				if (!h) throw new HttpError(404, 'mcp_unavailable', 'This server was built without the MCP endpoint.');
				for (const [k, v] of Object.entries(MCP_CORS)) res.setHeader(k, v);
				return await h(req, res, { clientIp: ctx.ip });
			}

			const discovery = Object.hasOwn(discoveryRoutes, path) ? discoveryRoutes[path] : null;
			if (discovery && (method === 'GET' || method === 'HEAD')) {
				label = path;
				rateLimit(ctx, 'api');
				return await serveDiscovery(ctx, discovery);
			}
			if (discovery && method === 'OPTIONS') {
				label = path;
				res.writeHead(204, PREFLIGHT_HEADERS);
				return res.end();
			}

			if (path === '/metrics' && (method === 'GET' || method === 'HEAD')) {
				label = '/metrics';
				if (config.metricsToken && !bearerMatches(req, config.metricsToken)) {
					throw new HttpError(401, 'unauthorized', '/metrics needs `Authorization: Bearer <CLUB_METRICS_TOKEN>`.', { 'WWW-Authenticate': 'Bearer' });
				}
				const body = metrics.render();
				res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body) });
				return res.end(method === 'HEAD' ? undefined : body);
			}

			if (path === '/llms.txt' && (method === 'GET' || method === 'HEAD') && existsSync(config.llmsPath)) {
				label = '/llms.txt';
				const body = await readFile(config.llmsPath);
				res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'Content-Length': body.length });
				return res.end(method === 'HEAD' ? undefined : body);
			}

			if (next) {
				label = 'passthrough';
				return next();
			}
			if (serveFile && (await serveFile(req, res, url.pathname))) {
				label = 'static';
				return;
			}
			if (path === '/' && (method === 'GET' || method === 'HEAD')) {
				label = '/';
				const body = apiLandingPage(config, ctx.baseUrl);
				res.writeHead(200, { ...htmlHeaders(req), 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'Content-Length': Buffer.byteLength(body) });
				return res.end(method === 'HEAD' ? undefined : body);
			}
			throw new HttpError(404, 'not_found', `No route ${path}.`);
		} catch (err) {
			if (res.headersSent) {
				logger.error('request failed after headers were sent', { path, err });
				res.destroy();
				return;
			}
			if (err instanceof HttpError) return sendError(req, res, err.status, err.code, err.message, err.headers);
			if (err?.name === 'InputError') return sendError(req, res, 400, err.code, err.message);
			logger.error('unhandled request error', { method, path, err });
			return sendError(req, res, 500, 'internal_error', 'Something went wrong on the server.');
		}
	}

	return {
		handle,
		staticEnabled,
		metrics,
		presence,
		hub,
		sweepPayments,
		/** Ends live streams and timers. Does not close the store (the caller owns it). */
		close() {
			if (closed) return;
			closed = true;
			clearInterval(pruneTimer);
			clearInterval(sweepTimer);
			unsubscribe();
			hub.close();
			for (const h of mcpHandlers.values()) {
				try {
					h.close?.();
				} catch {
					/* best effort */
				}
			}
		},
	};
}
