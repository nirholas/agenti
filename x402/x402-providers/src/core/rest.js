// REST routes, wire-compatible with three.ws's /api/bazaar/* endpoints, so the
// pages, existing clients and the three.ws API docs work against any deployment.
//
//   GET /api/catalog.json        the raw snapshot (share one sweep across deployments)
//   GET /api/bazaar/list         filtered catalog page
//   GET /api/bazaar/search       ranked text search
//   GET /api/bazaar/providers    provider directory, or one profile with ?host=
//   GET /api/bazaar/arbitrage    price-spread opportunities
//   GET /api/bazaar/context      price context for one listing
//   GET /api/bazaar/stats        catalog stats and source health

import { allSourcesFailed, applyFilters, catalogStats, findItem, hostOf, parseAtomicAmount, searchItems, sortByPriceAsc, sourceErrorText } from './catalog.js';
import { findArbitrage, listProviders, priceContext, providerProfile } from './analysis.js';
import { getSnapshot } from './source.js';

const CORS = {
	'access-control-allow-origin': '*',
	'access-control-allow-methods': 'GET, OPTIONS',
	'access-control-allow-headers': 'content-type, authorization, x-api-key',
	'access-control-max-age': '86400',
};

export function json(body, status = 200, { maxAge = 30 } = {}) {
	return new Response(JSON.stringify(body), {
		status,
		headers: {
			'content-type': 'application/json; charset=utf-8',
			'cache-control': status === 200 ? `public, max-age=${maxAge}, stale-while-revalidate=${maxAge * 4}` : 'no-store',
			...CORS,
		},
	});
}

const fail = (status, code, message) => json({ error: code, message }, status);

function clampInt(v, fallback, min, max) {
	if (v == null || v === '') return fallback;
	const n = Number(v);
	if (!Number.isFinite(n)) return fallback;
	return Math.max(min, Math.min(max, Math.floor(n)));
}

function clampNum(v, fallback, min, max) {
	if (v == null || v === '') return fallback;
	const n = Number(v);
	if (!Number.isFinite(n)) return fallback;
	return Math.max(min, Math.min(max, n));
}

function filtersFrom(p) {
	const type = (p.get('type') || 'http').toLowerCase();
	if (!['http', 'mcp', 'all'].includes(type)) return { error: 'type must be "http", "mcp" or "all"' };
	const maxPrice = (p.get('maxPrice') || '').trim() || null;
	if (maxPrice != null && parseAtomicAmount(maxPrice) === null) {
		return { error: 'maxPrice must be an atomic integer amount (e.g. 10000 = 0.01 USDC)' };
	}
	return {
		type,
		network: p.get('network') || null,
		maxPrice,
		asset: p.get('asset') || null,
		extension: p.get('extension') || null,
		tag: p.get('tag') || null,
		host: p.get('host') || null,
	};
}

// Longest accepted value per query parameter, matching the MCP tool schemas. Longer
// values are rejected up front instead of being matched against every listing.
const PARAM_MAX = { q: 200, query: 200, network: 120, tag: 60, host: 253, asset: 128, extension: 60, resource: 2048, toolName: 200, maxPrice: 40, sort: 20, type: 10 };

export function paramError(p) {
	for (const [k, max] of Object.entries(PARAM_MAX)) {
		const v = p.get(k);
		if (v != null && v.length > max) return `${k} is longer than ${max} characters`;
	}
	return null;
}

function clientIp(request) {
	return request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
}

/** Per-IP limit for the REST API, using the same FREE_LIMITER binding as the tool API. Fails open. */
async function underLimit(env, request) {
	const binding = env.REST_LIMITER || env.FREE_LIMITER;
	if (!binding || typeof binding.limit !== 'function') return true;
	try {
		return (await binding.limit({ key: `rest:${clientIp(request)}` })).success !== false;
	} catch {
		return true;
	}
}

const sourcesOf = (s) => ({ sources: s.sources, errors: s.errors, generatedAt: s.generatedAt });

/** Handle a REST path, or return null when the path is not ours. */
export async function handleRest(request, env = {}) {
	const url = new URL(request.url);
	const path = url.pathname.replace(/\/+$/, '');
	if (!path.startsWith('/api/bazaar/') && path !== '/api/catalog.json') return null;
	if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
	if (request.method !== 'GET' && request.method !== 'HEAD') return fail(405, 'method_not_allowed', 'GET only');
	const p = url.searchParams;
	const bad = paramError(p);
	if (bad) return fail(400, 'bad_request', bad);
	if (!(await underLimit(env, request))) {
		const r = fail(429, 'rate_limited', 'Too many requests from this address; slow down or use the MCP / tool API with an API key.');
		r.headers.set('retry-after', '60');
		return r;
	}

	let snap;
	try {
		snap = await getSnapshot(env);
	} catch (e) {
		return fail(502, 'facilitator_error', String(e?.message || e));
	}
	if (allSourcesFailed(snap)) return fail(502, 'facilitator_error', sourceErrorText(snap));
	const items = snap.items;

	switch (path) {
		case '/api/catalog.json':
			return json(snap, 200, { maxAge: 120 });

		case '/api/bazaar/stats':
			return json(catalogStats(snap), 200, { maxAge: 60 });

		case '/api/bazaar/list':
		case '/api/bazaar/search': {
			const f = filtersFrom(p);
			if (f.error) return fail(400, 'bad_request', f.error);
			const isSearch = path.endsWith('/search');
			const query = isSearch ? p.get('query') || p.get('q') || '' : '';
			let rows = isSearch ? searchItems(items, query) : items;
			rows = applyFilters(rows, f);
			if (!isSearch && p.get('sort') === 'price') rows = sortByPriceAsc(rows);
			const limit = clampInt(p.get('limit'), isSearch ? 50 : 200, 1, isSearch ? 500 : 200);
			const offset = clampInt(p.get('offset'), 0, 0, 1_000_000);
			const page = rows.slice(offset, offset + limit);
			const body = { type: f.type, count: page.length, total: rows.length, offset, ...sourcesOf(snap) };
			if (isSearch) Object.assign(body, { query, resources: page });
			else body.items = page;
			return json(body, 200, { maxAge: 15 });
		}

		case '/api/bazaar/providers': {
			const host = (p.get('host') || '').toLowerCase().trim();
			const limit = clampInt(p.get('limit'), 200, 1, 1000);
			if (host) {
				const prof = providerProfile(items, host, { limit });
				if (!prof) return fail(404, 'not_found', `no listings for host ${host}`);
				const listings = prof.listings.map((it) => ({
					...it,
					facilitator: hostOf(it.facilitator),
					priceAtomic: it.usdPriceAtomic,
					priceLabel: it.minPriceLabel || null,
					input: undefined,
					output: undefined,
				}));
				return json({ ...prof, listings });
			}
			const all = listProviders(items, { query: p.get('q') || p.get('query'), tag: p.get('tag'), network: p.get('network'), sort: p.get('sort') || 'services' });
			return json({ count: Math.min(all.length, limit), totalProviders: all.length, providers: all.slice(0, limit), updatedAt: snap.generatedAt, ...sourcesOf(snap) });
		}

		case '/api/bazaar/arbitrage': {
			const type = (p.get('type') || 'all').toLowerCase();
			const r = findArbitrage(items, {
				minSpreadPct: clampNum(p.get('minSpreadPct'), 0, 0, 1_000_000),
				minProviders: clampInt(p.get('minProviders'), 2, 1, 10),
				type: ['http', 'mcp'].includes(type) ? type : undefined,
				query: p.get('q') || p.get('query') || undefined,
				limit: clampInt(p.get('limit'), 100, 1, 500),
			});
			return json({ count: r.opportunities.length, totalGroups: r.totalGroups, opportunities: r.opportunities, updatedAt: snap.generatedAt, ...sourcesOf(snap) });
		}

		case '/api/bazaar/context': {
			const resource = p.get('resource');
			if (!resource) return fail(400, 'bad_request', 'resource is required');
			const target = findItem(items, resource, p.get('toolName') || '');
			if (!target) return fail(404, 'not_found', 'service not in current catalog');
			const ctx = priceContext(items, target);
			const citations = [
				{ label: `${ctx.stats.peerCount} peer listings`, url: `https://three.ws/bazaar?q=${encodeURIComponent(target.serviceName || target.toolName || target.host)}`, kind: 'peers' },
				{ label: target.host, url: `https://three.ws/providers?host=${encodeURIComponent(target.host)}`, kind: 'provider' },
			];
			return json({ ...ctx, citations, source: 'deterministic' }, 200, { maxAge: 300 });
		}
	}
	return fail(404, 'not_found', `no route ${path}`);
}
