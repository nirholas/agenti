// x402 catalog core: discovery client, normalizer, snapshot format, filters and search.
//
// Shared verbatim by github.com/nirholas/x402-bazaar, x402-providers and x402-arbitrage
// (extracted from three.ws, Apache-2.0). Zero dependencies: it only needs `fetch`, so it
// uses only web-standard APIs (fetch, URL, AbortController): Node 22+, Cloudflare Workers.
//
// Discovery talks directly to each facilitator's `GET /discovery/resources` and accepts
// both wire versions of the x402 Bazaar extension:
//   - v1 facilitators (PayAI): flat items, network strings like "base" / "solana"
//   - v2 facilitators (CDP):   `extensions.bazaar.info`, CAIP-2 network ids
// None of the public facilitators expose server-side search, so search and every
// aggregate view (providers, arbitrage) are computed here over the merged catalog.

export const SNAPSHOT_SCHEMA = 'x402-catalog/1';

/** Public facilitators swept by default. Override with X402_FACILITATORS (comma separated). */
export const KNOWN_FACILITATORS = Object.freeze([
	'https://facilitator.payai.network',
	'https://api.cdp.coinbase.com/platform/v2/x402',
]);

export function facilitatorsFromEnv(env = {}) {
	const csv = env.X402_FACILITATORS || '';
	const list = csv
		.split(',')
		.map((s) => s.trim().replace(/\/+$/, ''))
		// https anywhere; plain http only on loopback (a facilitator on the same box).
		.filter((s) => /^https:\/\/[^\s/]+/i.test(s) || /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(s));
	return list.length ? [...new Set(list)] : [...KNOWN_FACILITATORS];
}

// USD stablecoins we can price. Amounts in other assets are shown in atomic units and
// left out of every USD comparison: pricing an 18-decimal token as 6-decimal USDC
// overstates it by 10^12.
const COMMON_ASSETS = {
	'0x833589fcd6edb6e08f4c7c32d4f71b54bda02913': { symbol: 'USDC', decimals: 6 }, // Base
	'0x036cbd53842c5426634e7929541ec2318f3dcf7e': { symbol: 'USDC', decimals: 6 }, // Base Sepolia
	'0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48': { symbol: 'USDC', decimals: 6 }, // Ethereum
	'0xdac17f958d2ee523a2206206994597c13d831ec7': { symbol: 'USDT', decimals: 6 }, // Ethereum
	'0x0b2c639c533813f4aa9d7837caf62653d097ff85': { symbol: 'USDC', decimals: 6 }, // Optimism
	'0xaf88d065e77c8cc2239327c5edb3a432268e5831': { symbol: 'USDC', decimals: 6 }, // Arbitrum
	'0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9': { symbol: 'USDT', decimals: 6 }, // Arbitrum
	'0x3c499c542cef5e3811e1192ce70d8cc03d5c3359': { symbol: 'USDC', decimals: 6 }, // Polygon
	'0xc2132d05d31c914a87c6611c10748aeb04b58e8f': { symbol: 'USDT', decimals: 6 }, // Polygon
	'0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e': { symbol: 'USDC', decimals: 6 }, // Avalanche
	'0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d': { symbol: 'USDC', decimals: 18 }, // BNB Chain
	'0x55d398326f99059ff775485246999027b3197955': { symbol: 'USDT', decimals: 18 }, // BNB Chain
	'0x79a02482a880bce3f13e09da970dc34db4cd24d1': { symbol: 'USDC', decimals: 6 }, // World Chain
	'0x74b7f16337b8972027f6196a17a631ac6de26d22': { symbol: 'USDC', decimals: 6 }, // X Layer
	'0xe15fc38f6d8c56af07bbcbe3baf5708a2bf42392': { symbol: 'USDC', decimals: 6 }, // Sei
	'0x754704bc059f8c67012fed69bc8a327a5aafb603': { symbol: 'USDC', decimals: 6 }, // Monad
	epjfwdd5aufqssqem2qn1xzybapc8g4weggkzwytdt1v: { symbol: 'USDC', decimals: 6 }, // Solana
	'4zmmc9srt5ri5x14gagxhahii3gnpaeerypjgzjdncdu': { symbol: 'USDC', decimals: 6 }, // Solana devnet
	es9vmfrzacermjfrf4h2fyd4kconky11mcce8benwnyb: { symbol: 'USDT', decimals: 6 }, // Solana
	31566704: { symbol: 'USDC', decimals: 6 }, // Algorand ASA
};
const USD_SYMBOLS = new Set(['USDC', 'USDT']);

const NETWORK_ALIASES = {
	base: 'eip155:8453',
	'base-sepolia': 'eip155:84532',
	ethereum: 'eip155:1',
	arbitrum: 'eip155:42161',
	optimism: 'eip155:10',
	polygon: 'eip155:137',
	avalanche: 'eip155:43114',
	sei: 'eip155:1329',
	solana: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
	'solana-devnet': 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1',
};

export const NETWORK_NAMES = {
	'eip155:8453': 'Base',
	'eip155:84532': 'Base Sepolia',
	'eip155:1': 'Ethereum',
	'eip155:42161': 'Arbitrum',
	'eip155:10': 'Optimism',
	'eip155:137': 'Polygon',
	'eip155:43114': 'Avalanche',
	'eip155:1329': 'Sei',
	'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp': 'Solana',
	'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1': 'Solana Devnet',
};

export function normalizeNetwork(net) {
	if (!net) return '';
	const n = String(net).trim();
	return NETWORK_ALIASES[n.toLowerCase()] || (n.includes(':') ? n : n.toLowerCase());
}

export function networkFamily(net) {
	const n = normalizeNetwork(net);
	if (n.startsWith('eip155:')) return 'evm';
	if (n.startsWith('solana')) return 'solana';
	return 'unknown';
}

export function assetInfo(asset) {
	const known = asset ? COMMON_ASSETS[String(asset).toLowerCase()] : null;
	return known ? { ...known, usd: USD_SYMBOLS.has(known.symbol) } : { symbol: '', decimals: null, usd: false };
}

/** Normalize an amount in a known USD stablecoin to 6-decimal "USD atomic" units, or null. */
export function toUsdAtomic(amountAtomic, info) {
	if (!info?.usd) return null;
	try {
		const a = BigInt(String(amountAtomic));
		const d = info.decimals;
		const v = d >= 6 ? a / 10n ** BigInt(d - 6) : a * 10n ** BigInt(6 - d);
		return Number(v);
	} catch {
		return null;
	}
}

/** "$0.001" style label for a USD atomic (6dp) amount. */
export function usd(atomic) {
	if (atomic == null) return null;
	const s = formatAmount(atomic, { decimals: 6, symbol: '' });
	return s ? `$${s}` : null;
}

/** Atomic units (6 decimals unless the asset says otherwise) to a short human label. */
export function formatAmount(atomic, { decimals = 6, symbol = 'USDC' } = {}) {
	if (atomic == null || atomic === '') return '';
	const n = Number(atomic) / 10 ** decimals;
	if (!Number.isFinite(n)) return '';
	let s;
	if (n === 0) s = '0';
	else if (n < 0.01) s = n.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
	else if (n < 1) s = n.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
	else s = n.toFixed(2);
	return symbol ? `${s} ${symbol}` : s;
}

/** USDC dollars (number) to atomic units as a decimal string, or null when unbounded. */
export function usdcToAtomic(usd) {
	const atomic = Math.round(Number(usd) * 1_000_000);
	if (!Number.isFinite(atomic)) return null;
	if (atomic <= 0) return '0';
	return BigInt(atomic).toString();
}

// Facilitator URLs repeat on every listing; parsing them per call dominated provider
// and arbitrage profiles at full-catalog size. Bounded so arbitrary input cannot grow it.
const HOST_CACHE = new Map();
export function hostOf(url) {
	const key = String(url ?? '');
	const hit = HOST_CACHE.get(key);
	if (hit !== undefined) return hit;
	let host = '';
	try {
		host = new URL(key).host.toLowerCase();
	} catch {
		/* not a URL */
	}
	if (HOST_CACHE.size >= 2048) HOST_CACHE.clear();
	HOST_CACHE.set(key, host);
	return host;
}

const clip = (s, n) => {
	const t = String(s ?? '').trim();
	return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

// Input/output schemas are kept when they are small enough to be useful to a caller
// deciding how to call a service, and dropped (with a flag) when they would bloat the
// snapshot: a handful of listings ship multi-hundred-KB schemas.
const SCHEMA_MAX_BYTES = 6 * 1024;
const ATOMIC_RE = /^\d{1,78}$/;
const MAX_ACCEPTS = 16;
const MAX_RESOURCE = 2048;

/** The resource URL if it is an absolute http(s) URL of sane length, else ''. */
export function safeResource(raw) {
	if (typeof raw !== 'string' || !raw || raw.length > MAX_RESOURCE) return '';
	try {
		const u = new URL(raw);
		return u.protocol === 'https:' || u.protocol === 'http:' ? raw : '';
	} catch {
		return '';
	}
}

function boundedSchema(value) {
	if (value == null) return null;
	try {
		const s = JSON.stringify(value);
		return s.length <= SCHEMA_MAX_BYTES ? value : { truncated: true, bytes: s.length };
	} catch {
		return null;
	}
}

/**
 * Normalize one raw discovery item (either wire version) into the snapshot shape.
 * The result is compact and JSON-safe: no raw facilitator payload is kept.
 */
export function normalizeItem(item, facilitator) {
	if (!item || typeof item !== 'object') return null;
	const accepts = Array.isArray(item.accepts) ? item.accepts : [];
	const primary = accepts[0] || {};
	const bazaarExt = item?.extensions?.bazaar || null;
	const bazaarInfo = bazaarExt?.info || item?.inputSchema || null;
	const input = bazaarInfo?.input || bazaarInfo || null;
	const isMcp = input?.type === 'mcp' || item.type === 'mcp';
	const toolName = isMcp ? clip(input?.toolName || item.toolName || '', 200) : '';
	const resource = safeResource(
		typeof item.resource === 'string' ? item.resource : item.resource?.url || primary?.resource || '',
	);
	if (!resource) return null;

	const resourceMeta = typeof item.resource === 'object' && item.resource ? item.resource : {};
	const serviceMeta = bazaarInfo?.service || {};
	// v1 lists carry the human-facing fields on `metadata`; reading only the bazaar
	// extension leaves every metadata-carrying listing nameless and tagless.
	const listMeta = item.metadata && typeof item.metadata === 'object' ? item.metadata : {};
	const first = (...v) => v.find((x) => typeof x === 'string' && x.trim()) || '';
	const description = first(
		item.description,
		resourceMeta.description,
		listMeta.description,
		serviceMeta.description,
		bazaarExt?.description,
		primary?.description,
	);
	const serviceName = first(
		resourceMeta.serviceName,
		resourceMeta.name,
		listMeta.serviceName,
		listMeta.name,
		serviceMeta.name,
		bazaarExt?.name,
	);
	const iconUrl = first(
		resourceMeta.iconUrl,
		resourceMeta.icon,
		listMeta.iconUrl,
		listMeta.icon,
		serviceMeta.icon,
		serviceMeta.iconUrl,
		bazaarExt?.icon,
		bazaarExt?.iconUrl,
	);
	const rawTags =
		[resourceMeta.tags, item.tags, listMeta.tags, serviceMeta.tags, bazaarExt?.tags].find(
			(t) => Array.isArray(t) && t.length,
		) || [];
	const category = first(bazaarExt?.category, serviceMeta.category, listMeta.category, resourceMeta.category);
	const tags = [...new Set([category, ...rawTags].filter((t) => typeof t === 'string' && t.trim()).map((t) => clip(t, 40)))].slice(0, 10);

	const norm = accepts
		.filter((a) => a && typeof a === 'object' && ATOMIC_RE.test(String(a.amount ?? a.maxAmountRequired ?? '0')))
		.slice(0, MAX_ACCEPTS)
		.map((a) => {
			const network = clip(normalizeNetwork(typeof a.network === 'string' ? a.network : ''), 80);
			const amountAtomic = String(a.amount ?? a.maxAmountRequired ?? '0');
			const info = assetInfo(a.asset);
			return {
				scheme: clip(typeof a.scheme === 'string' && a.scheme ? a.scheme : 'exact', 40),
				network,
				asset: clip(typeof a.asset === 'string' ? a.asset : '', 128),
				symbol: info.symbol,
				decimals: info.decimals,
				amountAtomic,
				usdAtomic: toUsdAtomic(amountAtomic, info),
				priceLabel: info.symbol ? formatAmount(amountAtomic, info) : `${amountAtomic} atomic units`,
				payTo: clip(typeof a.payTo === 'string' ? a.payTo : '', 128),
				maxTimeoutSeconds: Number.isFinite(a.maxTimeoutSeconds) ? a.maxTimeoutSeconds : null,
				family: networkFamily(network),
			};
		});

	const usdPriceAtomic = minUsdAtomic(norm);
	const minAccept = norm.find((a) => a.usdAtomic != null && a.usdAtomic === usdPriceAtomic) || norm[0];
	const method = first(item.method, input?.method, listMeta.method, primary?.method) || (isMcp ? 'MCP' : '');
	const fac = String(facilitator || '').replace(/\/+$/, '');

	return {
		type: isMcp ? 'mcp' : 'http',
		resource,
		toolName,
		uniqueKey: isMcp ? `${resource}#${toolName}` : resource,
		host: hostOf(resource),
		serviceName: clip(serviceName, 120),
		description: clip(description, 600),
		iconUrl: /^https:\/\//i.test(iconUrl) ? iconUrl : '',
		tags,
		method: clip(method, 16).toUpperCase(),
		accepts: norm,
		// Cheapest price across accepts in a known USD stablecoin, as 6-decimal atomic
		// units (10000 = $0.01). Null when no accept is in a USD stablecoin we know.
		usdPriceAtomic,
		minPriceLabel: usdPriceAtomic != null ? usd(usdPriceAtomic) : minAccept ? minAccept.priceLabel : '',
		networks: [...new Set(norm.map((a) => a.network).filter(Boolean))],
		families: [...new Set(norm.map((a) => a.family))],
		extensions: item.extensions && typeof item.extensions === 'object' ? Object.keys(item.extensions).slice(0, 20).map((k) => clip(k, 60)) : [],
		input: boundedSchema(input),
		output: boundedSchema(bazaarInfo?.output),
		lastUpdated: typeof item.lastUpdated === 'string' || typeof item.lastUpdated === 'number' ? clip(item.lastUpdated, 40) : null,
		facilitator: fac,
		// Every facilitator that lists this resource, with the price it quotes. Keeping
		// the per-venue quote (instead of collapsing duplicates) is what makes cross-venue
		// arbitrage visible: one resource, two facilitators, two prices.
		listedBy: [{ facilitator: fac, usdPriceAtomic }],
	};
}

/** Cheapest positive USD-stablecoin amount across accepts (6dp atomic), or null. */
export function minUsdAtomic(accepts) {
	let min = null;
	for (const a of accepts || []) {
		const n = a?.usdAtomic;
		if (n != null && Number.isFinite(n) && n > 0 && (min == null || n < min)) min = n;
	}
	return min;
}

// ---------------------------------------------------------------- fetching

// One retry for rate limiting / brief unavailability, honoring Retry-After (capped).
const RETRY_STATUS = new Set([429, 503]);
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

async function fetchJson(url, opts = {}) {
	try {
		return await fetchJsonOnce(url, opts);
	} catch (e) {
		if (!RETRY_STATUS.has(e?.status) || opts.retries === 0) throw e;
		const wait = Math.min(Math.max(Number(e.retryAfter) || 1, 0.25), 5) * 1000;
		await sleep(opts.retryDelayMs ?? wait);
		return fetchJsonOnce(url, opts);
	}
}

async function fetchJsonOnce(url, { timeoutMs = 20000, fetchImpl = fetch, maxBytes = 16 * 1024 * 1024 } = {}) {
	const ctrl = new AbortController();
	const t = setTimeout(() => ctrl.abort(), timeoutMs);
	try {
		const r = await fetchImpl(url, {
			headers: { accept: 'application/json', 'user-agent': 'x402-catalog/1 (+https://github.com/nirholas/x402-bazaar)' },
			signal: ctrl.signal,
			redirect: 'follow',
		});
		if (!r.ok) {
			const body = await r.text().catch(() => '');
			throw Object.assign(new Error(`HTTP ${r.status} from ${hostOf(url)}: ${body.slice(0, 160)}`), { status: r.status, retryAfter: r.headers.get('retry-after') });
		}
		const len = Number(r.headers.get('content-length') || 0);
		if (len > maxBytes) throw new Error(`response from ${hostOf(url)} is ${len} bytes, over the ${maxBytes} cap`);
		const text = await r.text();
		if (text.length > maxBytes) throw new Error(`response from ${hostOf(url)} over the ${maxBytes} byte cap`);
		return JSON.parse(text);
	} finally {
		clearTimeout(t);
	}
}

function rawKey(item) {
	const url = typeof item?.resource === 'string' ? item.resource : item?.resource?.url || '';
	const info = item?.extensions?.bazaar?.info || item?.inputSchema || null;
	const input = info?.input || info || null;
	const tool = input?.type === 'mcp' ? input?.toolName || '' : '';
	return tool ? `${url}#${tool}` : url;
}

/**
 * Page through one facilitator's discovery list. The first page tells us the total;
 * the rest are fetched `concurrency` at a time, bounded by `maxItems`. A facilitator
 * that ignores `offset` (replays page one) is detected and the sweep stops.
 */
export async function sweepFacilitator(facilitator, { type = 'http', maxItems = 1000, pageSize = 200, concurrency = 4, fetchImpl, timeoutMs } = {}) {
	const base = `${String(facilitator).replace(/\/+$/, '')}/discovery/resources`;
	const page = async (offset) => {
		const u = new URL(base);
		if (type) u.searchParams.set('type', type);
		u.searchParams.set('limit', String(pageSize));
		u.searchParams.set('offset', String(offset));
		const body = await fetchJson(u.toString(), { fetchImpl, timeoutMs });
		const items = Array.isArray(body?.items) ? body.items : Array.isArray(body) ? body : [];
		return { items, total: body?.pagination?.total ?? null };
	};
	const first = await page(0);
	const out = [...first.items];
	const seen = new Set(first.items.map(rawKey));
	const total = first.total;
	if (first.items.length < pageSize || out.length >= maxItems) return { items: out.slice(0, maxItems), total: total ?? out.length };
	const want = Math.min(maxItems, total ?? maxItems);
	const offsets = [];
	for (let o = first.items.length; o < want; o += pageSize) offsets.push(o);
	let stop = false;
	for (let i = 0; i < offsets.length && !stop; i += concurrency) {
		const batch = await Promise.all(offsets.slice(i, i + concurrency).map((o) => page(o)));
		for (const p of batch) {
			let fresh = 0;
			for (const it of p.items) {
				const k = rawKey(it);
				if (!seen.has(k)) {
					seen.add(k);
					fresh++;
				}
				out.push(it);
			}
			if (p.items.length === 0 || fresh === 0 || p.items.length < pageSize) stop = true;
		}
	}
	return { items: out.slice(0, maxItems), total: total ?? out.length };
}

/** Merge listings that share a uniqueKey, keeping every venue's quote. */
export function mergeItems(lists) {
	const byKey = new Map();
	for (const it of lists.flat()) {
		if (!it?.uniqueKey) continue;
		const prev = byKey.get(it.uniqueKey);
		if (!prev) {
			byKey.set(it.uniqueKey, it);
			continue;
		}
		for (const q of it.listedBy) {
			if (!prev.listedBy.some((p) => p.facilitator === q.facilitator)) prev.listedBy.push(q);
		}
		// Prefer the richer metadata when two venues describe the same resource.
		if (!prev.description && it.description) prev.description = it.description;
		if (!prev.serviceName && it.serviceName) prev.serviceName = it.serviceName;
		if (!prev.iconUrl && it.iconUrl) prev.iconUrl = it.iconUrl;
		if (!prev.tags.length && it.tags.length) prev.tags = it.tags;
		if (!prev.input && it.input) prev.input = it.input;
	}
	return [...byKey.values()];
}

/**
 * Sweep every facilitator for both listing types and build a snapshot.
 * Partial failure is recorded per source, never thrown: one facilitator being down
 * must not empty the catalog.
 */
export async function buildSnapshot({ facilitators = [...KNOWN_FACILITATORS], types = ['http', 'mcp'], maxItems = 1000, concurrency = 4, fetchImpl, timeoutMs, now = () => new Date() } = {}) {
	const jobs = [];
	for (const f of facilitators) for (const type of types) jobs.push({ f, type });
	const settled = await Promise.allSettled(
		jobs.map(async ({ f, type }) => {
			const { items, total } = await sweepFacilitator(f, { type, maxItems, concurrency, fetchImpl, timeoutMs });
			// Some facilitators ignore `type`; filter here so the catalog stays consistent.
			const normalized = items.map((it) => normalizeItem(it, f)).filter((it) => it && it.type === type);
			return { normalized, total };
		}),
	);
	const sources = [];
	const errors = [];
	const lists = [];
	settled.forEach((r, i) => {
		const { f, type } = jobs[i];
		if (r.status === 'fulfilled') {
			lists.push(r.value.normalized);
			sources.push({ facilitator: f, type, ok: true, count: r.value.normalized.length, total: r.value.total });
		} else {
			const msg = String(r.reason?.message || r.reason || 'error').slice(0, 300);
			sources.push({ facilitator: f, type, ok: false, count: 0, total: null });
			errors.push({ facilitator: f, type, error: msg });
		}
	});
	const items = mergeItems(lists);
	return { schema: SNAPSHOT_SCHEMA, generatedAt: now().toISOString(), facilitators, maxItemsPerSource: maxItems, sources, errors, count: items.length, items };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Keep a failed source's listings from the previous snapshot instead of dropping them.
 * For each (facilitator, type) that failed in `next`, listings of that type that the
 * previous snapshot had from that facilitator are merged back in, carrying only that
 * facilitator's quote. The source records how many were carried and when it last
 * answered (`lastOkAt`); after `maxAgeMs` (default 7 days) they are dropped.
 * Returns a new snapshot; neither input is modified.
 */
export function carryOver(next, prev, { maxAgeMs = 7 * DAY_MS, now = Date.now() } = {}) {
	if (!isSnapshot(next) || !isSnapshot(prev)) return next;
	const prevSource = (f, type) => (prev.sources || []).find((s) => s.facilitator === f && s.type === type);
	const strip = (u) => String(u || '').replace(/\/+$/, '');
	const carried = [];
	const sources = next.sources.map((s) => {
		if (s.ok) return s;
		const ps = prevSource(s.facilitator, s.type);
		if (!ps) return s;
		const lastOkAt = ps.ok ? prev.generatedAt : ps.lastOkAt;
		if (!lastOkAt || now - Date.parse(lastOkAt) > maxAgeMs) return s;
		const fac = strip(s.facilitator);
		const mine = [];
		for (const it of prev.items) {
			if (it.type !== s.type) continue;
			const quote = (it.listedBy || []).find((q) => strip(q.facilitator) === fac);
			if (!quote) continue;
			mine.push({ ...it, facilitator: fac, listedBy: [{ ...quote }], tags: [...(it.tags || [])] });
		}
		carried.push(mine);
		return { ...s, carried: mine.length, lastOkAt };
	});
	if (!carried.length) return next;
	const fresh = next.items.map((it) => ({ ...it, listedBy: it.listedBy.map((q) => ({ ...q })) }));
	const items = mergeItems([fresh, ...carried]);
	return { ...next, sources, count: items.length, items };
}

export function isSnapshot(s) {
	return Boolean(s && s.schema === SNAPSHOT_SCHEMA && Array.isArray(s.items));
}

/** True when every source failed: an outage, not an empty market. */
export function allSourcesFailed(snapshot) {
	const s = snapshot?.sources || [];
	return s.length > 0 && s.every((x) => !x.ok);
}

export function sourceErrorText(snapshot) {
	return (snapshot?.errors || []).map((e) => `${e.facilitator} (${e.type}): ${e.error}`).join('; ') || 'no facilitator answered';
}

// ---------------------------------------------------------------- filters + search

/** A non-negative integer amount in atomic units, as BigInt, or null. */
export function parseAtomicAmount(value) {
	const s = String(value ?? '').trim();
	return /^\d+$/.test(s) ? BigInt(s) : null;
}

export function filterByType(items, type) {
	if (!type || type === 'all') return items;
	return items.filter((it) => it.type === type);
}

export function filterByMaxPrice(items, atomicMax, asset = null) {
	const max = parseAtomicAmount(atomicMax);
	if (max === null) throw new TypeError(`maxPrice must be an atomic integer amount, got "${atomicMax}"`);
	const want = asset ? String(asset).toLowerCase() : null;
	return items.filter((it) =>
		it.accepts.some((a) => {
			if (want && String(a.asset).toLowerCase() !== want && String(a.symbol).toLowerCase() !== want) return false;
			if (a.usdAtomic != null) return BigInt(a.usdAtomic) <= max;
			// Unpriceable asset: only an explicit asset filter makes a raw comparison meaningful.
			if (!want) return false;
			try {
				return BigInt(a.amountAtomic || 0) <= max;
			} catch {
				return false;
			}
		}),
	);
}

/**
 * Case-insensitive glob match where `*` is the only wildcard and every other
 * character is literal. Linear-time two-pointer match instead of a RegExp: a
 * pattern such as `*a*a*a…*b` compiles to nested `.*` groups that backtrack
 * combinatorially, and the pattern comes straight from callers.
 */
export function globMatch(pattern, text) {
	const p = String(pattern).toLowerCase();
	const t = String(text).toLowerCase();
	const star = p.indexOf('*');
	if (star === -1) return p === t;
	if (star === p.length - 1) return t.startsWith(p.slice(0, -1));
	return globScan(p, t);
}

function globScan(p, t) {
	let pi = 0;
	let ti = 0;
	let star = -1;
	let mark = 0;
	while (ti < t.length) {
		if (pi < p.length && p[pi] !== '*' && p[pi] === t[ti]) {
			pi++;
			ti++;
		} else if (pi < p.length && p[pi] === '*') {
			star = pi++;
			mark = ti;
		} else if (star !== -1) {
			pi = star + 1;
			ti = ++mark;
		} else {
			return false;
		}
	}
	while (pi < p.length && p[pi] === '*') pi++;
	return pi === p.length;
}

export function filterByNetwork(items, pattern) {
	if (!pattern) return items;
	const patterns = String(pattern)
		.split(',')
		.map((p) => p.trim())
		.filter(Boolean)
		.slice(0, 20)
		.map((p) => NETWORK_ALIASES[p.toLowerCase()] || p);
	return items.filter((it) => it.networks.some((n) => patterns.some((pat) => globMatch(pat, n))));
}

export function filterByExtension(items, ext) {
	if (!ext) return items;
	return items.filter((it) => it.extensions.includes(ext));
}

export function filterByTag(items, tag) {
	if (!tag) return items;
	const t = String(tag).toLowerCase();
	return items.filter((it) => it.tags.some((x) => x.toLowerCase() === t));
}

export function filterByHost(items, host) {
	if (!host) return items;
	const h = String(host).toLowerCase();
	return items.filter((it) => it.host === h);
}

export function sortByPriceAsc(items) {
	const v = (it) => it.usdPriceAtomic ?? Number.MAX_SAFE_INTEGER;
	return [...items].sort((a, b) => v(a) - v(b));
}

/** Apply the common query filters; throws TypeError on a malformed price cap. */
export function applyFilters(items, { type, network, maxPrice, maxPriceUsdc, asset, extension, tag, host } = {}) {
	let out = filterByType(items, type);
	if (network) out = filterByNetwork(out, network);
	if (maxPrice != null && maxPrice !== '') out = filterByMaxPrice(out, maxPrice, asset);
	if (maxPriceUsdc != null) {
		const cap = usdcToAtomic(maxPriceUsdc);
		if (cap !== null) out = filterByMaxPrice(out, cap, asset);
	}
	if (extension) out = filterByExtension(out, extension);
	if (tag) out = filterByTag(out, tag);
	if (host) out = filterByHost(out, host);
	return out;
}

// Lower-cased search fields per listing. Snapshot items are never mutated, so the
// cache is keyed on object identity and is collected with the snapshot.
const SEARCH_FIELDS = new WeakMap();
function searchFields(it) {
	let f = SEARCH_FIELDS.get(it);
	if (!f) {
		const name = (it.serviceName || '').toLowerCase();
		const desc = (it.description || '').toLowerCase();
		const tool = (it.toolName || '').toLowerCase();
		const tags = it.tags.map((t) => t.toLowerCase());
		f = { name, desc, tool, tags, hay: [name, desc, (it.resource || '').toLowerCase(), tool, ...tags].filter(Boolean).join(' ') };
		SEARCH_FIELDS.set(it, f);
	}
	return f;
}

/** Every term must hit; name, tag and tool-name hits weigh more than body text. */
export function scoreItem(it, terms) {
	const f = searchFields(it);
	let score = 0;
	for (const t of terms) {
		if (!f.hay.includes(t)) return 0;
		if (f.name.includes(t)) score += 4;
		if (f.tags.some((tag) => tag.includes(t))) score += 3;
		if (f.tool.includes(t)) score += 3;
		if (f.desc.includes(t)) score += 2;
		score += 1;
	}
	return score;
}

export function searchItems(items, query) {
	const terms = String(query || '').trim().toLowerCase().split(/\s+/g).filter(Boolean);
	if (!terms.length) return items;
	return items
		.map((it) => ({ it, s: scoreItem(it, terms) }))
		.filter((x) => x.s > 0)
		.sort((a, b) => b.s - a.s || (a.it.usdPriceAtomic ?? Infinity) - (b.it.usdPriceAtomic ?? Infinity))
		.map((x) => x.it);
}

export function findItem(items, resource, toolName) {
	const key = toolName ? `${resource}#${toolName}` : resource;
	return items.find((it) => it.uniqueKey === key) || (toolName ? null : items.find((it) => it.resource === resource)) || null;
}

/** Compact public view of one listing for list responses (drops schemas). */
export function slim(it) {
	return {
		type: it.type,
		resource: it.resource,
		toolName: it.toolName || undefined,
		host: it.host,
		serviceName: it.serviceName || undefined,
		description: it.description || undefined,
		iconUrl: it.iconUrl || undefined,
		tags: it.tags.length ? it.tags : undefined,
		method: it.method || undefined,
		price: it.minPriceLabel || undefined,
		priceUsdAtomic: it.usdPriceAtomic ?? undefined,
		networks: it.networks,
		facilitators: it.listedBy.map((q) => hostOf(q.facilitator)),
	};
}

/** Catalog-level stats: counts per type, network, facilitator, top tags. */
export function catalogStats(snapshot) {
	const items = snapshot?.items || [];
	const byType = {};
	const byNetwork = {};
	const byFacilitator = {};
	const tagFreq = new Map();
	const hosts = new Set();
	for (const it of items) {
		byType[it.type] = (byType[it.type] || 0) + 1;
		for (const n of it.networks) byNetwork[n] = (byNetwork[n] || 0) + 1;
		for (const q of it.listedBy) {
			const h = hostOf(q.facilitator);
			byFacilitator[h] = (byFacilitator[h] || 0) + 1;
		}
		for (const t of it.tags) tagFreq.set(t, (tagFreq.get(t) || 0) + 1);
		if (it.host) hosts.add(it.host);
	}
	return {
		generatedAt: snapshot?.generatedAt || null,
		listings: items.length,
		providers: hosts.size,
		byType,
		byNetwork: Object.fromEntries(Object.entries(byNetwork).map(([k, v]) => [NETWORK_NAMES[k] ? `${k} (${NETWORK_NAMES[k]})` : k, v])),
		byFacilitator,
		topTags: [...tagFreq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([tag, count]) => ({ tag, count })),
		sources: snapshot?.sources || [],
		errors: snapshot?.errors || [],
	};
}
