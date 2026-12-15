// The club's HTTP API, implemented in the browser for the static demo build.
//
// Same paths, status codes and JSON shapes as the Node server (docs/api.md),
// so the scene code cannot tell the two apart. Payments are always demo: paid
// routes return their resource straight away with `demo: true`.
//
// Pure with respect to its inputs: storage, the cross-tab channel, the clock
// and the id source are injected, so tests/client/static-api.test.js drives it
// in Node without a DOM. src/static-api/index.js wires it to window.fetch and
// window.EventSource.

import { STYLES, DANCER_IDS, InputError, buildTicket, pickDancer, pickStyle, styleChoreography } from '../../shared/styles.js';
import { PASS_TTL_SEC, tierFor } from '../../shared/door.js';
import { normalizeConfig } from '../config.js';

export const CHANNEL_NAME = 'x402-strip-club';
export const TIPS_KEY = 'x402-strip-club:tips:v1';
export const VISITS_KEY = 'x402-strip-club:visits:v1';
export const MAX_STORED_TIPS = 500;
export const PRESENCE_TTL_MS = 30_000;
const WINDOWS = { hour: 3600e3, day: 86400e3, week: 7 * 86400e3, all: Infinity };

const JSON_HEADERS = {
	'content-type': 'application/json; charset=utf-8',
	'cache-control': 'no-store',
	'access-control-allow-origin': '*',
	'access-control-expose-headers': 'PAYMENT-REQUIRED, PAYMENT-RESPONSE, X-PAYMENT-RESPONSE',
};

function json(status, body, extra = {}) {
	return new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...extra } });
}

function fail(status, error, message) {
	return json(status, { ok: false, error, message });
}

function memoryStorage() {
	const m = new Map();
	return {
		getItem: (k) => (m.has(k) ? m.get(k) : null),
		setItem: (k, v) => { m.set(k, String(v)); },
		removeItem: (k) => { m.delete(k); },
	};
}

function defaultId() {
	const bytes = new Uint8Array(8);
	globalThis.crypto.getRandomValues(bytes);
	return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * @param {object} [opts]
 * @param {{ getItem(k:string):string|null, setItem(k:string,v:string):void }} [opts.storage] localStorage or a stand-in
 * @param {{ postMessage(m:any):void, addEventListener?:Function, onmessage?:any, close?:Function }|null} [opts.channel] BroadcastChannel to other tabs
 * @param {() => number} [opts.now] clock (ms)
 * @param {() => string} [opts.id] random id source (hex)
 * @param {object} [opts.config] raw ClubConfig overrides (name, network, prices, dancers, assetOrigin)
 * @param {string} [opts.version]
 */
export function createStaticApi({ storage = memoryStorage(), channel = null, now = () => Date.now(), id = defaultId, config = {}, version = '0.0.0' } = {}) {
	const cfg = normalizeConfig({ ...config, payments: 'demo', payTo: null, rpcProxy: null, static: true });
	const session = id();
	/** @type {Set<(event: string, data: any) => void>} */
	const listeners = new Set();
	/** session → last beat (ms) for every viewer of this origin, this tab included */
	const sessions = new Map();
	/** sessions this tab has beaten for, so a newly opened tab can learn them */
	const ownSessions = new Set();
	let lastCount = 0;

	// ── storage ──────────────────────────────────────────────────────────
	function readTips() {
		try {
			const rows = JSON.parse(storage.getItem(TIPS_KEY) || '[]');
			return Array.isArray(rows) ? rows.filter((r) => r && typeof r.ticket_id === 'string') : [];
		} catch {
			return [];
		}
	}

	function writeTips(rows) {
		try {
			storage.setItem(TIPS_KEY, JSON.stringify(rows.slice(0, MAX_STORED_TIPS)));
		} catch {
			// Quota or private mode: the room still works, it just forgets on reload.
		}
	}

	/** Insert newest-first, re-reading first so two tabs writing at once both land. */
	function persistTip(row) {
		const rows = readTips().filter((r) => r.ticket_id !== row.ticket_id);
		rows.unshift(row);
		rows.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
		writeTips(rows);
	}

	function visits() {
		const n = Number(storage.getItem?.(VISITS_KEY) || 0);
		return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
	}

	// ── the room ─────────────────────────────────────────────────────────
	function emit(event, data) {
		for (const fn of listeners) {
			try { fn(event, data); } catch { /* a broken subscriber must not stop the rest */ }
		}
	}

	function broadcast(msg) {
		try { channel?.postMessage(msg); } catch { /* closed channel */ }
	}

	function presenceCount() {
		const t = now();
		for (const [s, ts] of sessions) if (t - ts > PRESENCE_TTL_MS) sessions.delete(s);
		return Math.max(1, sessions.size);
	}

	function notePresence(s, ts) {
		sessions.set(s, ts);
		const count = presenceCount();
		if (count !== lastCount) {
			lastCount = count;
			emit('presence', { count });
		}
		return count;
	}

	function onChannelMessage(msg) {
		if (!msg || typeof msg !== 'object') return;
		if (msg.type === 'tip' && msg.row?.ticket_id) emit('tip', msg.row);
		else if (msg.type === 'presence' && typeof msg.session === 'string') notePresence(msg.session, Number(msg.ts) || now());
		else if (msg.type === 'hello') {
			// A tab just opened: tell it who is watching here, so its count is
			// right before our next heartbeat.
			for (const s of ownSessions) {
				const ts = sessions.get(s);
				if (ts != null) broadcast({ type: 'presence', session: s, ts });
			}
		}
	}

	if (channel) {
		const handler = (e) => onChannelMessage(e?.data);
		if (typeof channel.addEventListener === 'function') channel.addEventListener('message', handler);
		else channel.onmessage = handler;
		broadcast({ type: 'hello', session });
	}

	function recordTip(ticket) {
		const choreo = styleChoreography(ticket.dance) || {};
		const row = {
			ticket_id: ticket.ticketId,
			dancer: ticket.dancer,
			dance: ticket.dance,
			clip: ticket.clip,
			label: ticket.label,
			payer: null,
			network: ticket.network,
			amount_atomics: ticket.amountAtomics,
			asset: ticket.asset,
			transaction: null,
			started_at: ticket.startsAt,
			ends_at: ticket.endsAt,
			created_at: ticket.startsAt,
			agent: false,
			demo: true,
			...choreo,
		};
		persistTip(row);
		emit('tip', row);
		broadcast({ type: 'tip', row });
		return row;
	}

	function requirement(kind) {
		return { network: cfg.caip2, amount: cfg.prices[kind], asset: cfg.asset };
	}

	// ── routes ───────────────────────────────────────────────────────────
	const routes = {
		'GET health': () => json(200, { ok: true, payments: 'demo', network: cfg.network, store: 'memory', static: true, version }),

		'GET club/config': () => json(200, cfg),

		'GET club/tips': (url) => {
			const limitRaw = url.searchParams.get('limit');
			let limit = limitRaw == null || limitRaw === '' ? 20 : Number(limitRaw);
			if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
				throw new InputError('bad_limit', 'limit must be an integer from 1 to 100');
			}
			const dancerRaw = url.searchParams.get('dancer');
			const dancer = dancerRaw ? pickDancer(dancerRaw) : null;
			const tips = readTips().filter((r) => !dancer || r.dancer === dancer).slice(0, limit);
			return json(200, { tips });
		},

		'GET club/leaderboard': (url) => {
			const win = url.searchParams.get('window') || 'day';
			if (!Object.hasOwn(WINDOWS, win)) throw new InputError('bad_window', 'window must be one of hour, day, week, all');
			const since = now() - WINDOWS[win];
			const totals = new Map(DANCER_IDS.map((d) => [d, { total: 0n, count: 0 }]));
			for (const r of readTips()) {
				if (!totals.has(r.dancer)) continue;
				if (Date.parse(r.created_at) < since) continue;
				const t = totals.get(r.dancer);
				t.total += BigInt(r.amount_atomics || '0');
				t.count += 1;
			}
			const rows = DANCER_IDS.map((d) => ({
				dancer: d,
				display_name: cfg.dancers.find((x) => x.id === d)?.name ?? `Dancer ${d}`,
				total_atomics: totals.get(d).total.toString(),
				tip_count: totals.get(d).count,
				agent_tip_count: 0,
				unpaid_atomics: '0',
			}));
			rows.sort((a, b) => {
				const diff = BigInt(b.total_atomics) - BigInt(a.total_atomics);
				if (diff !== 0n) return diff > 0n ? 1 : -1;
				return a.dancer.localeCompare(b.dancer);
			});
			return json(200, { window: win, rows });
		},

		'POST club/presence': async (url, req) => {
			let body = {};
			try { body = await req.json(); } catch { /* empty body counts as this tab */ }
			const s = typeof body?.session === 'string' && body.session ? body.session.slice(0, 64) : session;
			const ts = now();
			ownSessions.add(s);
			const count = notePresence(s, ts);
			broadcast({ type: 'presence', session: s, ts });
			return json(200, { count, counted: true });
		},

		'GET x402/dance-tip': (url) => {
			const dancer = pickDancer(url.searchParams.get('dancer'));
			const style = pickStyle(url.searchParams.get('dance'));
			const ticket = buildTicket({
				dancer,
				style,
				now: new Date(now()),
				requirement: requirement('tip'),
				ticketId: `demo_${id()}`,
				demo: true,
			});
			recordTip(ticket);
			try { storage.setItem(VISITS_KEY, String(visits() + 1)); } catch {}
			return json(200, ticket);
		},

		'GET x402/club-cover': () => {
			const issued = new Date(now());
			const free = BigInt(cfg.prices.cover) === 0n;
			const v = visits();
			const pass = {
				ok: true,
				admitted: true,
				banned: false,
				reason: null,
				tier: tierFor(v),
				visits: v,
				passId: `demo_${id()}`,
				issuedAt: issued.toISOString(),
				expiresAt: new Date(issued.getTime() + PASS_TTL_SEC * 1000).toISOString(),
				payer: null,
				network: cfg.caip2,
				amountAtomics: cfg.prices.cover,
				asset: cfg.asset,
				transaction: null,
				demo: true,
			};
			if (free) pass.free = true;
			return json(200, pass);
		},

		'POST x402-checkout': () => fail(400, 'demo_mode', 'The static demo takes no real payments, so there is nothing to prepare or sign. Run the server with CLUB_PAYMENTS=x402 for real USDC tips.'),
		'POST solana-rpc': () => fail(400, 'demo_mode', 'The static demo has no Solana RPC proxy.'),
	};

	/**
	 * Answer one API request. `path` is the route below /api/ (e.g. 'club/tips').
	 * @param {Request} req
	 * @param {string} path
	 */
	async function handle(req, path) {
		const url = new URL(req.url);
		const method = req.method.toUpperCase();
		if (method === 'OPTIONS') {
			return new Response(null, {
				status: 204,
				headers: {
					...JSON_HEADERS,
					'access-control-allow-methods': 'GET, POST, OPTIONS',
					'access-control-allow-headers': 'content-type, payment-signature, x-payment',
				},
			});
		}
		const route = path.replace(/\/+$/, '');
		const fn = routes[`${method === 'HEAD' ? 'GET' : method} ${route}`];
		if (!fn) {
			const known = Object.keys(routes).some((k) => k.split(' ')[1] === route);
			return known
				? fail(405, 'method_not_allowed', `${method} is not allowed on /api/${route}`)
				: fail(404, 'not_found', `No route /api/${route} in the static demo`);
		}
		try {
			return await fn(url, req);
		} catch (err) {
			if (err instanceof InputError) return fail(400, err.code, err.message);
			return fail(500, 'internal', err?.message || 'internal error');
		}
	}

	return {
		handle,
		config: cfg,
		session,
		/** Subscribe to room events ('tip', 'presence'). Returns an unsubscribe. */
		subscribe(fn) {
			listeners.add(fn);
			return () => listeners.delete(fn);
		},
		presenceCount,
		/** Feed a cross-tab message by hand (tests). */
		_receive: onChannelMessage,
		close() {
			listeners.clear();
			try { channel?.close?.(); } catch {}
		},
		styles: Object.keys(STYLES),
	};
}
