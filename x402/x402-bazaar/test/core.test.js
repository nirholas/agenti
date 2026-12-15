import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	applyFilters,
	buildSnapshot,
	filterByMaxPrice,
	filterByNetwork,
	mergeItems,
	normalizeItem,
	normalizeNetwork,
	searchItems,
	sweepFacilitator,
	usd,
} from '../src/core/catalog.js';

const BASE_USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
const BSC_USDT = '0x55d398326f99059ff775485246999027b3197955';

const v1 = (resource, amount, extra = {}) => ({
	resource,
	type: 'http',
	accepts: [{ scheme: 'exact', network: 'base', maxAmountRequired: String(amount), asset: BASE_USDC, payTo: '0xabc', resource }],
	metadata: { name: 'Weather Now', description: 'Current weather by city', tags: ['weather'] },
	...extra,
});

const v2mcp = (resource, tool, amount) => ({
	resource: { url: resource, description: 'MCP server' },
	accepts: [{ scheme: 'exact', network: 'eip155:8453', amount: String(amount), asset: BASE_USDC, payTo: '0xdef' }],
	extensions: { bazaar: { info: { input: { type: 'mcp', toolName: tool } }, category: 'data' } },
});

test('normalizes v1 (PayAI) items: aliases, metadata, USD price', () => {
	const it = normalizeItem(v1('https://a.example/weather', 10000), 'https://facilitator.payai.network/');
	assert.equal(it.type, 'http');
	assert.equal(it.serviceName, 'Weather Now');
	assert.deepEqual(it.networks, ['eip155:8453']);
	assert.equal(it.usdPriceAtomic, 10000);
	assert.equal(it.minPriceLabel, '$0.01');
	assert.equal(it.host, 'a.example');
	assert.equal(it.facilitator, 'https://facilitator.payai.network');
	assert.deepEqual(it.listedBy, [{ facilitator: 'https://facilitator.payai.network', usdPriceAtomic: 10000 }]);
});

test('normalizes v2 (CDP) MCP items with the bazaar extension', () => {
	const it = normalizeItem(v2mcp('https://m.example/mcp', 'get_quote', 5000), 'https://cdp.example');
	assert.equal(it.type, 'mcp');
	assert.equal(it.toolName, 'get_quote');
	assert.equal(it.uniqueKey, 'https://m.example/mcp#get_quote');
	assert.deepEqual(it.tags, ['data']);
	assert.equal(it.method, 'MCP');
});

test('18-decimal stablecoins are normalized, unknown assets are never priced as USD', () => {
	const bsc = normalizeItem({ resource: 'https://b.example/x', accepts: [{ network: 'eip155:56', amount: '10000000000000000', asset: BSC_USDT }] }, 'f');
	assert.equal(bsc.usdPriceAtomic, 10000); // 0.01 USDT
	const odd = normalizeItem({ resource: 'https://c.example/x', accepts: [{ network: 'xrpl:0', amount: '1000', asset: 'XRP' }] }, 'f');
	assert.equal(odd.usdPriceAtomic, null);
	assert.equal(odd.accepts[0].priceLabel, '1000 atomic units');
});

test('rejects items without a resource', () => {
	assert.equal(normalizeItem({ accepts: [] }, 'f'), null);
	assert.equal(normalizeItem(null, 'f'), null);
});

test('network filter: aliases, wildcards, lists, and literal metacharacters', () => {
	const items = [normalizeItem(v1('https://a.example/1', 1), 'f'), normalizeItem({ resource: 'https://s.example/2', accepts: [{ network: 'solana', amount: '1', asset: 'x' }] }, 'f')];
	assert.equal(filterByNetwork(items, 'base').length, 1);
	assert.equal(filterByNetwork(items, 'eip155:*').length, 1);
	assert.equal(filterByNetwork(items, 'solana:*').length, 1);
	assert.equal(filterByNetwork(items, 'base,solana').length, 2);
	assert.equal(filterByNetwork(items, '?').length, 0);
});

test('price cap compares USD-normalized amounts and rejects decimals', () => {
	const items = [normalizeItem(v1('https://a.example/1', 1000), 'f'), normalizeItem(v1('https://a.example/2', 50000), 'f')];
	assert.equal(filterByMaxPrice(items, '10000').length, 1);
	assert.throws(() => filterByMaxPrice(items, '0.01'), TypeError);
	assert.equal(applyFilters(items, { maxPriceUsdc: 0.05 }).length, 2);
});

test('search ranks name hits above description hits and needs every term', () => {
	const a = normalizeItem(v1('https://a.example/1', 1), 'f');
	const b = normalizeItem({ ...v1('https://b.example/2', 1), metadata: { name: 'Geo', description: 'weather adjacent data' } }, 'f');
	const r = searchItems([b, a], 'weather');
	assert.equal(r[0].resource, 'https://a.example/1');
	assert.equal(searchItems([a, b], 'weather nonexistentterm').length, 0);
});

test('merge keeps every venue quote for the same resource', () => {
	const p = normalizeItem(v1('https://a.example/1', 1000), 'https://payai.example');
	const c = normalizeItem(v1('https://a.example/1', 3000), 'https://cdp.example');
	const [m] = mergeItems([[p], [c]]);
	assert.deepEqual(m.listedBy.map((q) => q.usdPriceAtomic), [1000, 3000]);
});

function fakeFacilitator(total, { replay = false } = {}) {
	const calls = [];
	const fetchImpl = async (url) => {
		const u = new URL(url);
		const offset = replay ? 0 : Number(u.searchParams.get('offset'));
		const limit = Number(u.searchParams.get('limit'));
		calls.push(offset);
		const items = [];
		for (let i = offset; i < Math.min(total, offset + limit); i++) items.push(v1(`https://h${i % 7}.example/r${i}`, 1000 + i));
		return new Response(JSON.stringify({ items, pagination: { total } }), { headers: { 'content-type': 'application/json' } });
	};
	return { fetchImpl, calls };
}

test('sweep pages in parallel up to maxItems', async () => {
	const { fetchImpl, calls } = fakeFacilitator(1000);
	const r = await sweepFacilitator('https://f.example', { maxItems: 650, pageSize: 200, fetchImpl });
	assert.equal(r.items.length, 650);
	assert.equal(r.total, 1000);
	assert.deepEqual(calls.sort((a, b) => a - b), [0, 200, 400, 600]);
});

test('sweep stops when a facilitator ignores offset', async () => {
	const { fetchImpl, calls } = fakeFacilitator(1000, { replay: true });
	const r = await sweepFacilitator('https://f.example', { maxItems: 5000, pageSize: 200, concurrency: 1, fetchImpl });
	assert.ok(calls.length <= 2);
	assert.equal(new Set(r.items.map((i) => i.resource)).size, 200);
});

test('snapshot records a failed facilitator instead of throwing', async () => {
	const ok = fakeFacilitator(50).fetchImpl;
	const fetchImpl = async (url) => (url.includes('down.example') ? new Response('nope', { status: 503 }) : ok(url));
	const s = await buildSnapshot({ facilitators: ['https://up.example', 'https://down.example'], types: ['http'], fetchImpl });
	assert.equal(s.schema, 'x402-catalog/1');
	assert.equal(s.count, 50);
	assert.equal(s.sources.find((x) => x.facilitator.includes('down')).ok, false);
	assert.match(s.errors[0].error, /503/);
});

test('usd labels', () => {
	assert.equal(usd(1000), '$0.001');
	assert.equal(usd(1_500_000), '$1.50');
	assert.equal(usd(null), null);
	assert.equal(normalizeNetwork('Base'), 'eip155:8453');
});
