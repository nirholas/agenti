import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mergeItems, normalizeItem } from '../src/core/catalog.js';
import { capabilityKey, capabilityKeyer, cheapestFor, findArbitrage, listProviders, priceContext, providerProfile, tailFromUrl } from '../src/core/analysis.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/catalog.json', import.meta.url), 'utf8'));
const BASE_USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
const item = (resource, amount, name = '', fac = 'https://f1.example') =>
	normalizeItem({ resource, accepts: [{ network: 'base', amount: String(amount), asset: BASE_USDC }], metadata: { name } }, fac);

test('route placeholders and hash suffixes do not become the capability', () => {
	assert.equal(tailFromUrl('https://x.example/api/token-safety/:address'), 'token-safety');
	assert.equal(tailFromUrl('https://x.example/api/holders/%7Bmint%7D'), 'holders');
	assert.equal(tailFromUrl('https://x.example/proxy/who-to-contact-api-97ccc0'), 'who-to-contact-api');
	assert.equal(tailFromUrl('https://x.example/token-safety'), 'token-safety');
});

test('capability keys: MCP tool name, service name, strict URL fallback', () => {
	assert.equal(capabilityKey({ type: 'mcp', toolName: 'get_price' }), 'mcp:getprice');
	assert.equal(capabilityKey(item('https://a.example/x', 1, 'Token Price API')), 'http:token-price');
	assert.equal(capabilityKey(item('https://a.example/buy', 1)), null);
});

test('cross-provider arbitrage finds the spread and the verdict', () => {
	const items = [item('https://cheap.example/p', 1000, 'Token Price'), item('https://pricey.example/p', 20000, 'Token Price'), item('https://mid.example/p', 5000, 'Token Price')];
	const { opportunities } = findArbitrage(items);
	assert.equal(opportunities.length, 1);
	const o = opportunities[0];
	assert.equal(o.kind, 'cross-provider');
	assert.equal(o.cheapest.host, 'cheap.example');
	assert.equal(o.mostExpensive.host, 'pricey.example');
	assert.equal(Math.round(o.spreadPct), 1900);
	assert.match(o.verdict, /\$0\.001 at cheap\.example/);
});

test('cross-venue arbitrage: one resource, two facilitators, two prices', () => {
	const merged = mergeItems([[item('https://one.example/svc/quote-engine', 1000, 'Quote Engine', 'https://payai.example')], [item('https://one.example/svc/quote-engine', 4000, 'Quote Engine', 'https://cdp.example')]]);
	const { opportunities } = findArbitrage(merged);
	assert.equal(opportunities.length, 1);
	assert.equal(opportunities[0].kind, 'cross-venue');
	assert.equal(opportunities[0].facilitatorCount, 2);
	assert.equal(findArbitrage(merged, { minProviders: 3 }).opportunities.length, 0);
});

test('one host with price tiers is not arbitrage', () => {
	const items = [item('https://solo.example/a', 1000, 'Token Price'), item('https://solo.example/b', 9000, 'Token Price')];
	assert.equal(findArbitrage(items).opportunities.length, 0);
});

test('fixture: arbitrage, providers and context run on real catalog data', () => {
	const arb = findArbitrage(fixture.items, { limit: 5 });
	assert.ok(arb.totalGroups >= 1);
	for (const o of arb.opportunities) assert.ok(o.maxPriceAtomic > o.minPriceAtomic);
	const dir = listProviders(fixture.items);
	assert.ok(dir.length > 10);
	assert.ok(dir[0].serviceCount >= dir[dir.length - 1].serviceCount);
	const prof = providerProfile(fixture.items, dir[0].host, { limit: 5 });
	assert.equal(prof.host, dir[0].host);
	assert.ok(prof.listings.length <= 5);
	const priced = prof.listings.map((l) => l.usdPriceAtomic).filter((n) => n != null);
	assert.deepEqual(priced, [...priced].sort((a, b) => a - b));
	const keyOf = capabilityKeyer(fixture.items);
	const target = fixture.items.find((it) => keyOf(it) === arb.opportunities[0].key);
	const ctx = priceContext(fixture.items, target);
	assert.ok(ctx.stats.peerCount >= 1);
	assert.ok(['up', 'down', 'neutral'].includes(ctx.sentiment));
});

test('price context lists cheaper alternatives with savings', () => {
	const items = [item('https://a.example/p', 10000, 'Token Price'), item('https://b.example/p', 2000, 'Token Price'), item('https://c.example/p', 5000, 'Token Price')];
	const ctx = priceContext(items, items[0]);
	assert.equal(ctx.sentiment, 'down');
	assert.equal(ctx.cheaperAlternatives[0].host, 'b.example');
	assert.equal(ctx.cheaperAlternatives[0].savingsPct, 80);
});

test('cheapest_for ranks matches by price and reports savings vs median', () => {
	const items = [item('https://a.example/p', 9000, 'Token Price'), item('https://b.example/p', 1000, 'Token Price'), item('https://c.example/p', 4000, 'Token Price')];
	const r = cheapestFor(items, 'token price');
	assert.equal(r.results[0].host, 'b.example');
	assert.equal(r.cheapestPriceLabel, '$0.001');
	assert.equal(r.savingsVsMedianPct, 75);
});

test('a brand name on many different endpoints is not one capability', () => {
	const items = [
		item('https://v1.example/api/krx-financials', 1000, 'Acme Studio'),
		item('https://v2.example/api/sec-edgar-filings', 20000, 'Acme Studio'),
		item('https://v3.example/api/fx-rates-live', 5000, 'Acme Studio'),
	];
	assert.equal(findArbitrage(items).opportunities.length, 0);
});

test('verdict states the saving as a share of the higher price', () => {
	const items = [item('https://cheap.example/p', 1000, 'Token Price'), item('https://pricey.example/p', 20000, 'Token Price')];
	const [o] = findArbitrage(items).opportunities;
	assert.equal(o.cheaperPct, 95);
	assert.equal(o.priceRatio, 20);
	assert.match(o.verdict, /95% cheaper/);
});
