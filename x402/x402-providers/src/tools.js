// MCP / REST tool library over the x402 catalog. Each repo's src/server.js picks the
// tools that are its product; the definitions are shared so every deployment answers
// the same question the same way.

import { ToolError } from '@nirholas/agent-api-kit';
import { allSourcesFailed, applyFilters, catalogStats, findItem, hostOf, searchItems, slim, sortByPriceAsc, sourceErrorText, usd } from './core/catalog.js';
import { cheapestFor, findArbitrage, listProviders, priceContext, providerProfile } from './core/analysis.js';
import { getSnapshot } from './core/source.js';

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

async function catalog(ctx) {
	const snap = await getSnapshot(ctx?.env || {});
	if (allSourcesFailed(snap)) throw new ToolError(`x402 discovery is unreachable right now: ${sourceErrorText(snap)}`);
	return snap;
}

const freshness = (snap) => ({ generatedAt: snap.generatedAt, listingsInCatalog: snap.items.length, degradedSources: snap.errors.map((e) => `${hostOf(e.facilitator)} (${e.type})`) });

// ---------------------------------------------------------------- shared schema parts

const S = {
	query: { type: 'string', minLength: 1, maxLength: 200, description: 'What you need in plain words, e.g. "weather forecast", "image upscale", "token price", "web search".' },
	type: { type: 'string', enum: ['http', 'mcp', 'all'], default: 'all', description: '"http" for paid HTTP APIs, "mcp" for paid MCP tools, "all" for both.' },
	network: { type: 'string', maxLength: 120, description: 'CAIP-2 network or alias; `*` wildcard and comma lists allowed. e.g. "base", "eip155:8453", "solana", "eip155:*".' },
	maxPrice: { type: 'number', minimum: 0, maximum: 1000, description: 'Only listings at or below this price, in US dollars (e.g. 0.01).' },
	tag: { type: 'string', maxLength: 60, description: 'Exact category tag, e.g. "crypto", "ai", "search".' },
	limit: (d, max = 100) => ({ type: 'integer', minimum: 1, maximum: max, default: d, description: `How many rows to return (1-${max}).` }),
	offset: { type: 'integer', minimum: 0, maximum: 100000, default: 0, description: 'Skip this many matches (paging).' },
	resource: { type: 'string', format: 'uri', maxLength: 2048, description: 'The listing\'s resource URL, exactly as returned by search or list tools.' },
	toolName: { type: 'string', maxLength: 200, description: 'For MCP listings: the tool name on that resource.' },
	host: { type: 'string', minLength: 3, maxLength: 253, description: 'Provider host name, e.g. "api.example.com" (no scheme, no path).' },
};

const obj = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const out = (properties) => ({ type: 'object', properties });

function cleanHost(h) {
	const s = String(h || '').trim().toLowerCase();
	try {
		return s.includes('://') ? new URL(s).host : s.replace(/\/.*$/, '');
	} catch {
		return s;
	}
}

function detail(it) {
	return {
		...slim(it),
		accepts: it.accepts.map((a) => ({
			network: a.network,
			scheme: a.scheme,
			asset: a.asset,
			symbol: a.symbol || undefined,
			amountAtomic: a.amountAtomic,
			price: a.priceLabel,
			payTo: a.payTo || undefined,
			maxTimeoutSeconds: a.maxTimeoutSeconds ?? undefined,
		})),
		listedBy: it.listedBy.map((q) => ({ facilitator: hostOf(q.facilitator), price: usd(q.usdPriceAtomic) })),
		extensions: it.extensions.length ? it.extensions : undefined,
		inputSchema: it.input || undefined,
		outputSchema: it.output || undefined,
		lastUpdated: it.lastUpdated || undefined,
		howToPay:
			'Call the resource without payment to receive its HTTP 402 challenge, sign one of `accepts` with an x402 client (e.g. @x402/fetch, x402-fetch, or an agent wallet), then retry with the X-PAYMENT (v1) or PAYMENT-SIGNATURE (v2) header.',
	};
}

// ---------------------------------------------------------------- tools

export const searchServices = {
	name: 'search_services',
	title: 'Search the x402 Bazaar',
	description:
		'Search every paid API and MCP tool listed across the public x402 facilitators (PayAI, Coinbase CDP, and any configured) in one merged, deduplicated catalog. Use it when an agent needs a capability it can buy per call with stablecoins, no account or API key. Returns ranked listings with price in USD, networks, provider host and the facilitators that list it; call get_service on a result before paying.',
	annotations: READ,
	inputSchema: obj({ query: S.query, type: S.type, network: S.network, max_price_usd: S.maxPrice, tag: S.tag, limit: S.limit(20), offset: S.offset }, ['query']),
	outputSchema: out({ total: { type: 'integer' }, results: { type: 'array' }, catalog: { type: 'object' } }),
	async handler(a, ctx) {
		const snap = await catalog(ctx);
		const rows = applyFilters(searchItems(snap.items, a.query), { type: a.type, network: a.network, maxPriceUsdc: a.max_price_usd, tag: a.tag });
		return { query: a.query, total: rows.length, offset: a.offset, results: rows.slice(a.offset, a.offset + a.limit).map(slim), catalog: freshness(snap) };
	},
};

export const listServices = {
	name: 'list_services',
	title: 'Browse the x402 Bazaar',
	description:
		'Browse the merged x402 catalog without a query: "what can an agent pay for?" Filter by type (http/mcp), network, max price, tag or provider host, optionally sorted cheapest first. Use search_services instead when you know what you need.',
	annotations: READ,
	inputSchema: obj({ type: S.type, network: S.network, max_price_usd: S.maxPrice, tag: S.tag, host: S.host, sort: { type: 'string', enum: ['price', 'catalog'], default: 'price', description: '"price" = cheapest first; "catalog" = facilitator order.' }, limit: S.limit(30), offset: S.offset }),
	outputSchema: out({ total: { type: 'integer' }, results: { type: 'array' } }),
	async handler(a, ctx) {
		const snap = await catalog(ctx);
		let rows = applyFilters(snap.items, { type: a.type, network: a.network, maxPriceUsdc: a.max_price_usd, tag: a.tag, host: a.host ? cleanHost(a.host) : null });
		if (a.sort === 'price') rows = sortByPriceAsc(rows);
		return { total: rows.length, offset: a.offset, results: rows.slice(a.offset, a.offset + a.limit).map(slim), catalog: freshness(snap) };
	},
};

export const getService = {
	name: 'get_service',
	title: 'Get one x402 listing with payment terms',
	description:
		'Full detail for one x402 listing by resource URL (plus tool_name for MCP listings): every payment option (network, asset, atomic amount, payTo recipient, timeout), the facilitators that list it and the price each quotes, and its input/output schema when published. Call this before paying so the amount, recipient and input shape are confirmed.',
	annotations: READ,
	inputSchema: obj({ resource_url: S.resource, tool_name: S.toolName }, ['resource_url']),
	outputSchema: out({ resource: { type: 'string' }, accepts: { type: 'array' } }),
	async handler(a, ctx) {
		const snap = await catalog(ctx);
		const it = findItem(snap.items, a.resource_url, a.tool_name);
		if (!it) throw new ToolError(`No x402 listing for ${a.resource_url}${a.tool_name ? ` #${a.tool_name}` : ''} in the current catalog (${snap.items.length} listings, ${snap.generatedAt}). Use search_services to find it.`);
		return detail(it);
	},
};

export const serviceContext = {
	name: 'service_context',
	title: 'Price context for one x402 listing',
	description:
		'Where one listing\'s price sits against every comparable listing (same capability, clustered by tool name / service name / URL), its percentile, cheaper alternatives with savings, and how many endpoints its provider runs. Deterministic: every number is computed from the catalog. Use it to decide whether a price is fair before paying.',
	annotations: READ,
	inputSchema: obj({ resource_url: S.resource, tool_name: S.toolName, alternatives: { type: 'integer', minimum: 0, maximum: 20, default: 5, description: 'How many cheaper alternatives to list.' } }, ['resource_url']),
	outputSchema: out({ summary: { type: 'string' }, sentiment: { type: 'string' }, stats: { type: 'object' }, cheaperAlternatives: { type: 'array' } }),
	async handler(a, ctx) {
		const snap = await catalog(ctx);
		const it = findItem(snap.items, a.resource_url, a.tool_name);
		if (!it) throw new ToolError(`No x402 listing for ${a.resource_url} in the current catalog. Use search_services to find it.`);
		return { listing: slim(it), ...priceContext(snap.items, it, { alternatives: a.alternatives }), catalog: freshness(snap) };
	},
};

export const priceCheck = { ...serviceContext, name: 'price_check', title: 'Is this x402 price fair?', description: 'Check one x402 listing\'s price against every comparable listing: percentile, peer min/median/max, and cheaper alternatives with the % you would save. Use it before routing paid calls to an endpoint, or to audit what an agent is already paying.' };

export const catalogStatus = {
	name: 'catalog_status',
	title: 'x402 catalog health and size',
	description:
		'How big and how fresh the merged x402 catalog is: listings and providers, counts per type, network and facilitator, the top category tags, when the snapshot was taken, and any facilitator that failed. Use it to judge coverage before trusting an empty search.',
	annotations: READ,
	inputSchema: obj({}),
	outputSchema: out({ listings: { type: 'integer' }, providers: { type: 'integer' }, generatedAt: { type: 'string' } }),
	async handler(_a, ctx) {
		return catalogStats(await catalog(ctx));
	},
};

export const listProvidersTool = {
	name: 'list_providers',
	title: 'x402 provider directory',
	description:
		'Directory of every operator selling paid APIs or MCP tools over x402, aggregated from all facilitators by resource host: listing count, HTTP vs MCP, price band (min/median/max USD), top categories, networks, which facilitators list them, and listing-quality signals. Filter by text, tag or network; sort by size, price or name.',
	annotations: READ,
	inputSchema: obj({ query: { ...S.query, minLength: 0, description: 'Optional text matched against host names and their listings.' }, tag: S.tag, network: S.network, sort: { type: 'string', enum: ['services', 'cheapest', 'name'], default: 'services' }, limit: S.limit(25, 200), offset: S.offset }),
	outputSchema: out({ totalProviders: { type: 'integer' }, providers: { type: 'array' } }),
	async handler(a, ctx) {
		const snap = await catalog(ctx);
		const all = listProviders(snap.items, { query: a.query, tag: a.tag, network: a.network, sort: a.sort });
		return { totalProviders: all.length, offset: a.offset, providers: all.slice(a.offset, a.offset + a.limit), catalog: freshness(snap) };
	},
};

export const getProvider = {
	name: 'get_provider',
	title: 'x402 provider profile',
	description:
		'Profile for one x402 provider host: every endpoint it exposes as a cheap-to-expensive price ladder, its price band, categories, networks, the facilitators that list it, and listing-quality signals (share described, share priced, multi-venue listings). Use it to evaluate an operator before routing money to it.',
	annotations: READ,
	inputSchema: obj({ host: S.host, limit: S.limit(50, 500) }, ['host']),
	outputSchema: out({ host: { type: 'string' }, serviceCount: { type: 'integer' }, listings: { type: 'array' } }),
	async handler(a, ctx) {
		const snap = await catalog(ctx);
		const host = cleanHost(a.host);
		const p = providerProfile(snap.items, host, { limit: a.limit });
		if (!p) throw new ToolError(`No x402 listings from ${host} in the current catalog. Use list_providers to find hosts.`);
		return { ...p, listings: p.listings.map(slim), catalog: freshness(snap) };
	},
};

export const compareProviders = {
	name: 'compare_providers',
	title: 'Compare x402 providers side by side',
	description:
		'Side-by-side comparison of 2 to 6 x402 provider hosts: listing count, price band, categories, networks, facilitators and quality signals, plus which is cheapest and which is broadest. Use it when choosing between operators offering similar services.',
	annotations: READ,
	inputSchema: obj({ hosts: { type: 'array', items: S.host, minItems: 2, maxItems: 6, description: 'Provider hosts to compare.' } }, ['hosts']),
	outputSchema: out({ providers: { type: 'array' }, missing: { type: 'array' } }),
	async handler(a, ctx) {
		const snap = await catalog(ctx);
		const found = [];
		const missing = [];
		for (const h of a.hosts.map(cleanHost)) {
			const p = providerProfile(snap.items, h, { limit: 0 });
			if (p) found.push({ ...p, listings: undefined });
			else missing.push(h);
		}
		if (!found.length) throw new ToolError(`None of ${a.hosts.join(', ')} has listings in the current catalog.`);
		const priced = found.filter((p) => p.minPriceAtomic != null);
		return {
			providers: found,
			missing,
			cheapestEntryPrice: priced.length ? priced.reduce((x, y) => (y.minPriceAtomic < x.minPriceAtomic ? y : x)).host : null,
			broadest: found.reduce((x, y) => (y.serviceCount > x.serviceCount ? y : x)).host,
			catalog: freshness(snap),
		};
	},
};

export const findArbitrageTool = {
	name: 'find_arbitrage',
	title: 'x402 price arbitrage tape',
	description:
		'Live price spreads across the x402 market: listings clustered by capability (same MCP tool, same service, same endpoint), with the cheapest and priciest provider, spread % and absolute spread, and a pay-cheapest verdict. Covers cross-provider spreads and cross-venue spreads (one resource quoted at different prices by different facilitators). Filter by minimum spread, provider count, type or text.',
	annotations: READ,
	inputSchema: obj({ query: { ...S.query, description: 'Optional: only capabilities matching this text.' }, type: S.type, min_spread_pct: { type: 'number', minimum: 0, maximum: 1000000, default: 0, description: 'Drop opportunities whose spread is below this percent.' }, min_providers: { type: 'integer', minimum: 2, maximum: 10, default: 2, description: 'Require at least this many distinct provider hosts (2 also admits cross-venue spreads).' }, limit: S.limit(20, 200) }),
	outputSchema: out({ totalGroups: { type: 'integer' }, opportunities: { type: 'array' } }),
	async handler(a, ctx) {
		const snap = await catalog(ctx);
		const r = findArbitrage(snap.items, { query: a.query, type: a.type, minSpreadPct: a.min_spread_pct, minProviders: a.min_providers, limit: a.limit });
		return { ...r, caveat: 'A spread is only a real saving if both listings return the same thing; compare schemas and provider signals before routing volume.', catalog: freshness(snap) };
	},
};

export const cheapestForTool = {
	name: 'cheapest_for',
	title: 'Cheapest x402 listing for a capability',
	description:
		'Describe a capability in words and get every matching x402 listing ranked by USD price, the cheapest price, the median, and how much the cheapest saves against the median. The fastest way for an agent to stop overpaying for a paid API call.',
	annotations: READ,
	inputSchema: obj({ query: S.query, type: S.type, network: S.network, limit: S.limit(10, 100) }, ['query']),
	outputSchema: out({ matchCount: { type: 'integer' }, cheapestPriceLabel: { type: ['string', 'null'] }, results: { type: 'array' } }),
	async handler(a, ctx) {
		const snap = await catalog(ctx);
		const pool = a.network ? applyFilters(snap.items, { network: a.network }) : snap.items;
		const r = cheapestFor(pool, a.query, { type: a.type, limit: a.limit });
		return { ...r, results: r.results.map(slim), catalog: freshness(snap) };
	},
};

export const PROMPTS = {
	findAndPay: {
		name: 'find_paid_api',
		title: 'Find the right paid API',
		description: 'Find, price-check and prepare to pay for an x402 API that does a task.',
		arguments: [{ name: 'task', description: 'What the API should do', required: true }],
		render: ({ task }) => [
			{ role: 'user', content: { type: 'text', text: `I need an API that can: ${task}\n\n1. search_services for it (type "all").\n2. For the best 3 matches, run service_context to see if the price is fair.\n3. get_service on the winner and show me exactly what I would pay, to whom, on which network, and the input it expects.` } },
		],
	},
	auditProvider: {
		name: 'audit_provider',
		title: 'Audit an x402 provider',
		description: 'Evaluate an x402 provider before routing paid traffic to it.',
		arguments: [{ name: 'host', description: 'Provider host, e.g. api.example.com', required: true }],
		render: ({ host }) => [
			{ role: 'user', content: { type: 'text', text: `Audit the x402 provider ${host}: run get_provider, summarize what it sells and its price band, list its quality signals, then compare it with the two most similar providers via compare_providers. Finish with a clear recommendation.` } },
		],
	},
	stopOverpaying: {
		name: 'stop_overpaying',
		title: 'Stop overpaying for paid APIs',
		description: 'Find where an agent could pay less for the same x402 capability.',
		arguments: [{ name: 'capability', description: 'Optional: a capability to focus on', required: false }],
		render: ({ capability }) => [
			{ role: 'user', content: { type: 'text', text: `${capability ? `Focus on: ${capability}. ` : ''}Run find_arbitrage (min_spread_pct 50) and cheapest_for on the top capabilities. For each, give the cheapest provider, the price, the % saved, and a one-line caveat if the listings may not be equivalent.` } },
		],
	},
};

export const RESOURCES = {
	stats: {
		uri: 'x402://catalog/stats',
		name: 'catalog-stats',
		title: 'x402 catalog stats',
		description: 'Size, freshness and source health of the merged x402 catalog.',
		mimeType: 'application/json',
		read: async (ctx) => JSON.stringify(catalogStats(await catalog(ctx)), null, 2),
	},
};
