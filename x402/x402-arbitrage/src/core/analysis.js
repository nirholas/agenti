// Aggregate views over an x402 catalog snapshot: provider profiles, cross-provider
// and cross-venue price arbitrage, and per-listing price context.
//
// Shared verbatim by x402-bazaar, x402-providers and x402-arbitrage (extracted from
// three.ws, Apache-2.0). Pure functions over normalized items from ./catalog.js.

import { hostOf, searchItems, usd } from './catalog.js';

const STOP_WORDS = new Set([
	'api', 'apis', 'service', 'endpoint', 'endpoints', 'paid', 'free', 'the', 'a', 'an', 'and', 'or',
	'of', 'for', 'to', 'on', 'in', 'by', 'tool', 'tools', 'mcp', 'http', 'x402', 'v1', 'v2',
]);

function normalizeWord(s) {
	return String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '');
}

export function tokenize(s) {
	return String(s || '')
		.toLowerCase()
		.split(/[^a-z0-9]+/g)
		.filter((w) => w && w.length >= 2 && !STOP_WORDS.has(w));
}

// A trailing route placeholder names the ARGUMENT, not the capability:
// `/token-safety/:address` and `/holder-analysis/:address` are different products.
const PLACEHOLDER_SEGMENT = /^(?::.+|\{.+\}|<.+>|\[.+\])$/;
// `/proxy/who-to-contact-api-97ccc0` → `who-to-contact-api`. The suffix must carry a
// digit to count as a hash, so `token-safety` keeps its second word.
const HASH_SUFFIX = /-(?![a-z]+$)[a-z0-9]{4,12}$/i;

function decodeSegment(seg) {
	try {
		return decodeURIComponent(seg);
	} catch {
		return seg;
	}
}

export function tailFromUrl(url) {
	try {
		const segs = new URL(url).pathname.replace(/\/+$/, '').split('/').filter(Boolean).map(decodeSegment);
		while (segs.length && PLACEHOLDER_SEGMENT.test(segs[segs.length - 1])) segs.pop();
		return (segs.pop() || '').replace(HASH_SUFFIX, '');
	} catch {
		return '';
	}
}

/**
 * Cluster key for "the same capability": the MCP tool name, else the first informative
 * words of the service name, else (stricter) of the URL tail. Null when unclusterable.
 */
// Per-listing tokens (service name, URL tail): pure functions of an immutable item,
// cached by identity. URL parsing here was the top cost at full-catalog size.
const TOKENS = new WeakMap();
function itemTokens(it) {
	let t = TOKENS.get(it);
	if (!t) {
		const tailWords = tokenize(tailFromUrl(it.resource));
		t = { name: tokenize(it.serviceName).slice(0, 3), tailWords, tail3: tailWords.slice(0, 3) };
		TOKENS.set(it, t);
	}
	return t;
}

export function capabilityKey(it, brands = NO_BRANDS) {
	if (it.type === 'mcp' && it.toolName) {
		const k = normalizeWord(it.toolName);
		return k ? `mcp:${k}` : null;
	}
	const { name, tail3: tail } = itemTokens(it);
	if (name.length && name.join('-').length >= 3 && !brands.has(name.join('-'))) return `http:${name.join('-')}`;
	if (tail.length >= 2 && tail.join('-').length >= 6) return `http:${tail.join('-')}`;
	return null;
}

const NO_BRANDS = new Set();

/**
 * Service names that are brands, not capabilities: one name on 3+ listings with 3+
 * different URL endpoints (a vendor calling every product "Acme Studio"). Keying on
 * such a name lumps unrelated products into one fake price spread, so listings that
 * carry it are keyed by their URL instead.
 */
export function brandNames(items) {
	const tails = new Map();
	for (const it of items) {
		if (it.type === 'mcp') continue;
		const { name, tailWords } = itemTokens(it);
		const n = name.join('-');
		if (!n) continue;
		if (!tails.has(n)) tails.set(n, new Set());
		tails.get(n).add(tailWords.join('-'));
	}
	return new Set([...tails].filter(([, t]) => t.size >= 3).map(([n]) => n));
}

// One keyer per catalog array: brand detection scans the whole catalog, and every
// request against the same snapshot would otherwise redo it.
const KEYERS = new WeakMap();

/** A capabilityKey bound to the brand names found in `items` (memoized per array). */
export function capabilityKeyer(items) {
	let keyer = KEYERS.get(items);
	if (!keyer) {
		const brands = brandNames(items);
		const keys = new WeakMap();
		keyer = (it) => {
			let k = keys.get(it);
			if (k === undefined) keys.set(it, (k = capabilityKey(it, brands)));
			return k;
		};
		KEYERS.set(items, keyer);
	}
	return keyer;
}

export function capabilityLabel(key) {
	return String(key || '').replace(/^(mcp|http):/, '').replace(/-/g, ' ');
}

function median(nums) {
	if (!nums.length) return null;
	const s = [...nums].sort((a, b) => a - b);
	const m = Math.floor(s.length / 2);
	return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Percent of `values` at or below `value` (0..100), or null. */
export function percentile(values, value) {
	if (!values.length || value == null) return null;
	const below = values.filter((v) => v <= value).length;
	return Math.round((below / values.length) * 100);
}

// ---------------------------------------------------------------- providers

/** Group listings by provider host (the API operator, not the facilitator). */
export function groupByHost(items) {
	const by = new Map();
	for (const it of items) {
		if (!it.host) continue;
		if (!by.has(it.host)) by.set(it.host, []);
		by.get(it.host).push(it);
	}
	return by;
}

/** One provider's profile: breadth, price band, categories, networks, venues. */
export function summarizeProvider(host, items) {
	const prices = items.map((it) => it.usdPriceAtomic).filter((n) => n != null);
	const tagFreq = new Map();
	const networks = new Set();
	const facilitators = new Set();
	let http = 0;
	let mcp = 0;
	let iconUrl = null;
	let described = 0;
	let multiVenue = 0;
	for (const it of items) {
		if (!iconUrl && it.iconUrl) iconUrl = it.iconUrl;
		if (it.type === 'mcp') mcp++;
		else http++;
		if (it.description) described++;
		if (it.listedBy.length > 1) multiVenue++;
		for (const t of it.tags) tagFreq.set(t, (tagFreq.get(t) || 0) + 1);
		for (const n of it.networks) networks.add(n);
		for (const q of it.listedBy) facilitators.add(hostOf(q.facilitator));
	}
	const min = prices.length ? Math.min(...prices) : null;
	const max = prices.length ? Math.max(...prices) : null;
	const med = median(prices);
	// Listing-quality signals the catalog itself can prove. Uptime and latency need
	// probing and are deliberately not invented here.
	const signals = {
		describedPct: items.length ? Math.round((described / items.length) * 100) : 0,
		pricedPct: items.length ? Math.round((prices.length / items.length) * 100) : 0,
		multiVenueListings: multiVenue,
		facilitatorCount: facilitators.size,
	};
	return {
		host,
		iconUrl,
		serviceCount: items.length,
		httpCount: http,
		mcpCount: mcp,
		networks: [...networks],
		facilitators: [...facilitators],
		topTags: [...tagFreq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([t]) => t),
		minPriceAtomic: min,
		maxPriceAtomic: max,
		medianPriceAtomic: med,
		minPriceLabel: usd(min),
		maxPriceLabel: usd(max),
		medianPriceLabel: usd(med),
		signals,
	};
}

/** Provider directory, optionally filtered by text, tag or network. */
// Provider summaries per catalog array (pure, so safe to reuse across requests).
const PROVIDER_ROWS = new WeakMap();

export function listProviders(items, { query, tag, network, sort = 'services' } = {}) {
	let all = PROVIDER_ROWS.get(items);
	if (!all) {
		all = [...groupByHost(items).entries()].map(([h, list]) => Object.freeze(summarizeProvider(h, list)));
		PROVIDER_ROWS.set(items, all);
	}
	let rows = [...all];
	if (query) {
		const q = String(query).toLowerCase();
		const hosts = new Set(searchItems(items, q).map((it) => it.host));
		rows = rows.filter((p) => p.host.includes(q) || hosts.has(p.host));
	}
	if (tag) rows = rows.filter((p) => p.topTags.some((t) => t.toLowerCase() === String(tag).toLowerCase()));
	if (network) rows = rows.filter((p) => p.networks.some((n) => n === network || n.startsWith(String(network).replace(/\*$/, ''))));
	const cmp = {
		services: (a, b) => b.serviceCount - a.serviceCount || a.host.localeCompare(b.host),
		cheapest: (a, b) => (a.minPriceAtomic ?? Infinity) - (b.minPriceAtomic ?? Infinity),
		name: (a, b) => a.host.localeCompare(b.host),
	}[sort] || ((a, b) => b.serviceCount - a.serviceCount);
	return rows.sort(cmp);
}

/** Full profile for one host: summary plus its listings as a cheap→expensive ladder. */
export function providerProfile(items, host, { limit = 200 } = {}) {
	const h = String(host || '').toLowerCase().trim();
	const mine = items.filter((it) => it.host === h);
	if (!mine.length) return null;
	const listings = [...mine].sort((a, b) => {
		if (a.usdPriceAtomic == null && b.usdPriceAtomic == null) return 0;
		if (a.usdPriceAtomic == null) return 1;
		if (b.usdPriceAtomic == null) return -1;
		return a.usdPriceAtomic - b.usdPriceAtomic;
	});
	return { ...summarizeProvider(h, mine), listingTotal: mine.length, listings: listings.slice(0, limit) };
}

// ---------------------------------------------------------------- arbitrage

/**
 * Expand listings into priced venue quotes: one entry per (listing, facilitator) so
 * a resource quoted at different prices by two facilitators is two data points.
 */
function quotes(items) {
	const out = [];
	for (const it of items) {
		for (const q of it.listedBy) {
			const p = q.usdPriceAtomic ?? it.usdPriceAtomic;
			if (p != null && p > 0) out.push({ it, facilitator: hostOf(q.facilitator), usd: p });
		}
	}
	return out;
}

/** Same resource, two or more facilitators, different prices. */
export function venueSpreadQuotes(group) {
	const byRes = new Map();
	for (const q of group) {
		if (!byRes.has(q.it.resource)) byRes.set(q.it.resource, []);
		byRes.get(q.it.resource).push(q);
	}
	const out = [];
	for (const list of byRes.values()) {
		const facs = new Set(list.map((q) => q.facilitator));
		const ps = list.map((q) => q.usd);
		if (facs.size >= 2 && Math.max(...ps) > Math.min(...ps)) out.push(...list);
	}
	return out;
}

function quoteRow(q) {
	return {
		host: q.it.host,
		facilitator: q.facilitator,
		resource: q.it.resource,
		toolName: q.it.toolName || null,
		serviceName: q.it.serviceName || null,
		type: q.it.type,
		priceAtomic: q.usd,
		priceLabel: usd(q.usd),
		networks: q.it.networks,
		iconUrl: q.it.iconUrl || null,
	};
}

/**
 * Price-spread opportunities across the catalog. A group qualifies when it spans
 * `minProviders` distinct hosts (competing providers) or, at the default floor, when
 * one resource is quoted at different prices by different facilitators (cross-venue).
 * Sorted by absolute spread, then spread %.
 */
// Results per catalog array and option set; bounded per array.
const ARB_CACHE = new WeakMap();

export function findArbitrage(items, opts = {}) {
	const key = JSON.stringify([opts.minSpreadPct ?? 0, opts.minProviders ?? 2, opts.type ?? null, opts.query ?? null, opts.limit ?? 100]);
	let perItems = ARB_CACHE.get(items);
	if (!perItems) ARB_CACHE.set(items, (perItems = new Map()));
	const hit = perItems.get(key);
	if (hit) return structuredClone(hit);
	const result = computeArbitrage(items, opts);
	if (perItems.size >= 64) perItems.delete(perItems.keys().next().value);
	perItems.set(key, result);
	return structuredClone(result);
}

function computeArbitrage(items, { minSpreadPct = 0, minProviders = 2, type, query, limit = 100 } = {}) {
	let pool = type && type !== 'all' ? items.filter((it) => it.type === type) : items;
	if (query) pool = searchItems(pool, query);
	const groups = new Map();
	const keyOf = capabilityKeyer(items);
	for (const q of quotes(pool)) {
		const k = keyOf(q.it);
		if (!k) continue;
		if (!groups.has(k)) groups.set(k, []);
		groups.get(k).push(q);
	}
	const opps = [];
	for (const [key, group] of groups) {
		if (group.length < 2) continue;
		const hostsAll = new Set(group.map((q) => q.it.host).filter(Boolean));
		const list = hostsAll.size >= minProviders ? group : minProviders <= 2 ? venueSpreadQuotes(group) : [];
		if (list.length < 2) continue;
		const prices = list.map((q) => q.usd);
		const min = Math.min(...prices);
		const max = Math.max(...prices);
		if (max === min) continue;
		const spreadPct = ((max - min) / min) * 100;
		if (spreadPct < minSpreadPct) continue;
		const sorted = [...list].sort((a, b) => a.usd - b.usd);
		const ref = list.find((q) => q.it.serviceName) || list[0];
		const tags = new Set();
		for (const q of list) for (const t of q.it.tags) tags.add(t);
		const hosts = new Set(list.map((q) => q.it.host));
		opps.push({
			key,
			kind: hosts.size >= 2 ? 'cross-provider' : 'cross-venue',
			type: ref.it.type,
			// A brand-keyed group is labelled by its endpoint, not by the vendor's brand name.
			capability: ref.it.toolName || (key === `http:${tokenize(ref.it.serviceName).slice(0, 3).join('-')}` ? ref.it.serviceName : capabilityLabel(key)),
			serviceName: ref.it.serviceName || null,
			description: ref.it.description || '',
			iconUrl: ref.it.iconUrl || null,
			tags: [...tags].slice(0, 6),
			providerCount: hosts.size,
			facilitatorCount: new Set(list.map((q) => q.facilitator)).size,
			listingCount: list.length,
			minPriceAtomic: min,
			maxPriceAtomic: max,
			minPriceLabel: usd(min),
			maxPriceLabel: usd(max),
			spreadAtomic: max - min,
			spreadPct,
			cheaperPct: Math.round((1 - min / max) * 100),
			priceRatio: Math.round((max / min) * 10) / 10,
			verdict: `Pay ${usd(min)} at ${sorted[0].it.host} instead of ${usd(max)} at ${sorted[sorted.length - 1].it.host}: ${Math.round((1 - min / max) * 100)}% cheaper (the priciest listing costs ${Math.round((max / min) * 10) / 10}x). Check the listings return the same thing before routing volume.`,
			cheapest: quoteRow(sorted[0]),
			mostExpensive: quoteRow(sorted[sorted.length - 1]),
			providers: sorted.map(quoteRow),
		});
	}
	opps.sort((a, b) => b.spreadAtomic - a.spreadAtomic || b.spreadPct - a.spreadPct);
	return { totalGroups: opps.length, opportunities: opps.slice(0, limit) };
}

/** Peers of one listing: other listings with the same capability key. */
export function peersOf(items, target, keyOf = capabilityKeyer(items)) {
	const k = keyOf(target);
	if (!k) return [];
	return items.filter((it) => it.uniqueKey !== target.uniqueKey && keyOf(it) === k);
}

/**
 * Where a listing's price sits among its peers, cheaper alternatives, and a verdict.
 * Deterministic: every claim is computed from the catalog.
 */
export function priceContext(items, target, { alternatives = 5 } = {}) {
	const keyOf = capabilityKeyer(items);
	const peers = peersOf(items, target, keyOf);
	const siblings = items.filter((it) => it.uniqueKey !== target.uniqueKey && it.host === target.host);
	const price = target.usdPriceAtomic;
	const peerPrices = peers.map((p) => p.usdPriceAtomic).filter((n) => n != null);
	const all = price != null ? [...peerPrices, price] : peerPrices;
	const pct = price != null && peerPrices.length ? percentile(all, price) : null;
	let sentiment = 'neutral';
	if (pct != null) sentiment = pct <= 25 ? 'up' : pct >= 75 ? 'down' : 'neutral';
	const cheaper = peers
		.filter((p) => p.usdPriceAtomic != null && price != null && p.usdPriceAtomic < price)
		.sort((a, b) => a.usdPriceAtomic - b.usdPriceAtomic)
		.slice(0, alternatives)
		.map((p) => ({
			resource: p.resource,
			toolName: p.toolName || null,
			host: p.host,
			serviceName: p.serviceName || null,
			priceAtomic: p.usdPriceAtomic,
			priceLabel: usd(p.usdPriceAtomic),
			savingsPct: Math.round(((price - p.usdPriceAtomic) / price) * 100),
		}));
	const name = target.serviceName || target.toolName || target.host || 'This listing';
	const sentences = [];
	if (peerPrices.length) {
		if (pct == null) sentences.push(`${peers.length + 1} listings cover this capability.`);
		else if (pct <= 25) sentences.push(`${name} is in the cheapest quarter of ${peers.length + 1} comparable listings.`);
		else if (pct >= 75) sentences.push(`${name} is in the priciest quarter of ${peers.length + 1} comparable listings.`);
		else sentences.push(`${name} sits mid-pack among ${peers.length + 1} comparable listings.`);
	} else {
		sentences.push(`No comparable listing was found for ${name}, so there is no price to compare against.`);
	}
	if (cheaper.length) sentences.push(`The cheapest alternative is ${cheaper[0].priceLabel} at ${cheaper[0].host} (${cheaper[0].savingsPct}% less).`);
	if (target.host) {
		sentences.push(
			siblings.length
				? `${target.host} lists ${siblings.length + 1} paid endpoints in the catalog.`
				: `${target.host} is a single-endpoint provider in the current catalog.`,
		);
	}
	return {
		summary: sentences.join(' '),
		sentiment,
		stats: {
			capability: keyOf(target),
			peerCount: peers.length,
			targetPriceAtomic: price,
			peerPriceMinAtomic: peerPrices.length ? Math.min(...peerPrices) : null,
			peerPriceMaxAtomic: peerPrices.length ? Math.max(...peerPrices) : null,
			peerPriceMedianAtomic: median(peerPrices),
			pricePercentile: pct,
			providerSiblingsCount: siblings.length,
			facilitators: target.listedBy.map((q) => hostOf(q.facilitator)),
		},
		cheaperAlternatives: cheaper,
	};
}

/**
 * Cheapest listings for a capability described in words: search, then rank by USDC
 * price, and report the spread between the cheapest and the median match.
 */
export function cheapestFor(items, query, { type, limit = 10 } = {}) {
	let pool = type && type !== 'all' ? items.filter((it) => it.type === type) : items;
	const matches = searchItems(pool, query).filter((it) => it.usdPriceAtomic != null);
	const ranked = [...matches].sort((a, b) => a.usdPriceAtomic - b.usdPriceAtomic);
	const prices = ranked.map((it) => it.usdPriceAtomic);
	const med = median(prices);
	const best = ranked[0] || null;
	return {
		query,
		matchCount: ranked.length,
		cheapestPriceLabel: best ? usd(best.usdPriceAtomic) : null,
		medianPriceLabel: usd(med),
		savingsVsMedianPct: best && med ? Math.round(((med - best.usdPriceAtomic) / med) * 100) : null,
		results: ranked.slice(0, limit),
	};
}
