// Per-snapshot caches (search fields, capability keys, provider rows, arbitrage) must
// not change answers, must not leak caller mutations, and must keep full-catalog
// sizes tractable.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { searchItems } from '../src/core/catalog.js';
import { capabilityKey, brandNames, capabilityKeyer, findArbitrage, listProviders, priceContext } from '../src/core/analysis.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/catalog.json', import.meta.url), 'utf8'));

test('cached answers equal fresh answers', () => {
	const a = structuredClone(fixture.items);
	const b = structuredClone(fixture.items);
	assert.deepEqual(findArbitrage(a), findArbitrage(b));
	assert.deepEqual(findArbitrage(a), findArbitrage(a), 'second call from cache');
	assert.deepEqual(listProviders(a), listProviders(b));
	assert.deepEqual(searchItems(a, 'price'), searchItems(a, 'price'));
	const keyer = capabilityKeyer(a);
	assert.equal(keyer, capabilityKeyer(a), 'memoized per array');
	const brands = brandNames(a);
	for (const it of a) assert.equal(keyer(it), capabilityKey(it, brands));
});

test('caller mutations never reach the cache', () => {
	const items = structuredClone(fixture.items);
	const first = findArbitrage(items);
	assert.ok(first.opportunities.length > 0);
	first.opportunities[0].verdict = 'tampered';
	first.opportunities.length = 0;
	const again = findArbitrage(items);
	assert.ok(again.opportunities.length > 0);
	assert.notEqual(again.opportunities[0].verdict, 'tampered');
	const rows = listProviders(items);
	assert.throws(() => {
		rows[0].serviceCount = -1;
	}, TypeError);
	rows.length = 0;
	assert.ok(listProviders(items).length > 0);
});

test('different option sets are cached separately', () => {
	const items = structuredClone(fixture.items);
	const all = findArbitrage(items, { limit: 100 });
	const one = findArbitrage(items, { limit: 1 });
	assert.equal(one.opportunities.length, Math.min(1, all.opportunities.length));
	const http = findArbitrage(items, { type: 'http' });
	assert.ok(http.opportunities.every((o) => o.type === 'http'));
});

test('scale: 20k listings stay tractable (no quadratic paths)', { timeout: 120000 }, () => {
	const base = fixture.items;
	const items = Array.from({ length: 20000 }, (_, i) => {
		const b = base[i % base.length];
		const host = `h${i % 3000}.example.com`;
		return { ...b, resource: `${b.resource.replace(/^https?:\/\/[^/]+/, `https://${host}`)}/${i}`, host, uniqueKey: `${b.uniqueKey}#${i}` };
	});
	const t0 = performance.now();
	searchItems(items, 'token price');
	listProviders(items);
	findArbitrage(items);
	priceContext(items, items[3]);
	const cold = performance.now() - t0;
	const t1 = performance.now();
	searchItems(items, 'weather');
	listProviders(items);
	findArbitrage(items);
	priceContext(items, items[7]);
	const warm = performance.now() - t1;
	assert.ok(cold < 60000, `cold pass took ${Math.round(cold)} ms`);
	assert.ok(warm < cold, `warm ${Math.round(warm)} ms should beat cold ${Math.round(cold)} ms`);
});
