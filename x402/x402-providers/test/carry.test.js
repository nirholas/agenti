// A refresh where one facilitator fails (for example Coinbase CDP answering 429 to
// Cloudflare egress IPs) must keep that facilitator's previous listings, for a while.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSnapshot, carryOver, normalizeItem, SNAPSHOT_SCHEMA } from '../src/core/catalog.js';
import { KV_KEY, clearMemo, refreshKv } from '../src/core/source.js';

const A = 'https://a.example';
const B = 'https://b.example';
const raw = (path, amount = '10000') => ({
	resource: `https://api.example.com/${path}`,
	type: 'http',
	accepts: [{ scheme: 'exact', network: 'base', asset: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', maxAmountRequired: amount, payTo: '0xabc' }],
	metadata: { name: path },
});
const snap = (generatedAt, sources, items) => ({ schema: SNAPSHOT_SCHEMA, generatedAt, facilitators: [A, B], sources, errors: [], count: items.length, items });
const merge = (...pairs) => {
	// one item listed by several facilitators: [raw, fac] pairs → merged normalized item
	const [first, ...rest] = pairs.map(([r, f]) => normalizeItem(r, f));
	for (const o of rest) first.listedBy.push(...o.listedBy);
	return first;
};

const prev = snap(
	'2026-12-14T00:00:00.000Z',
	[
		{ facilitator: A, type: 'http', ok: true, count: 1 },
		{ facilitator: B, type: 'http', ok: true, count: 2 },
	],
	[merge([raw('shared'), A], [raw('shared', '20000'), B]), normalizeItem(raw('only-b'), B)],
);

test('carryOver: a failed source keeps its previous listings with only its own quote', () => {
	const next = snap('2026-12-14T01:00:00.000Z', [{ facilitator: A, type: 'http', ok: true, count: 1 }, { facilitator: B, type: 'http', ok: false, count: 0 }], [normalizeItem(raw('shared', '9000'), A)]);
	const out = carryOver(next, prev, { now: Date.parse('2026-12-14T01:00:00.000Z') });
	assert.equal(out.count, 2);
	const b = out.sources.find((s) => s.facilitator === B);
	assert.equal(b.carried, 2);
	assert.equal(b.lastOkAt, prev.generatedAt);
	const shared = out.items.find((it) => it.resource.endsWith('/shared'));
	assert.deepEqual(shared.listedBy.map((q) => [q.facilitator, q.usdPriceAtomic]).sort(), [[A, 9000], [B, 20000]], 'fresh A quote + carried B quote');
	assert.ok(out.items.find((it) => it.resource.endsWith('/only-b')));
	assert.equal(next.items[0].listedBy.length, 1, 'input not mutated');
	assert.equal(prev.items[0].listedBy.length, 2, 'previous not mutated');
});

test('carryOver: stops after maxAge, and chains lastOkAt through carried snapshots', () => {
	const failedB = (at) => snap(at, [{ facilitator: A, type: 'http', ok: true, count: 0 }, { facilitator: B, type: 'http', ok: false, count: 0 }], []);
	const later = carryOver(failedB('2026-12-15T00:00:00.000Z'), prev, { now: Date.parse('2026-12-15T00:00:00.000Z') });
	assert.equal(later.sources[1].lastOkAt, prev.generatedAt);
	const chained = carryOver(failedB('2026-12-16T00:00:00.000Z'), later, { now: Date.parse('2026-12-16T00:00:00.000Z') });
	assert.equal(chained.sources[1].lastOkAt, prev.generatedAt, 'age counts from the last real answer');
	assert.equal(chained.sources[1].carried, 2);
	const expired = carryOver(failedB('2026-12-22T00:00:00.000Z'), chained, { now: Date.parse('2026-12-22T00:00:00.000Z') });
	assert.equal(expired.count, 0);
	assert.equal(expired.sources[1].carried, undefined);
});

test('carryOver: no previous snapshot, or nothing failed, changes nothing', () => {
	const next = snap('2026-12-14T01:00:00.000Z', [{ facilitator: A, type: 'http', ok: true, count: 0 }], []);
	assert.equal(carryOver(next, null), next);
	assert.equal(carryOver(next, prev), next);
});

function fakeFacilitators(statusFor) {
	return async (url) => {
		const u = new URL(url);
		const st = statusFor(u.origin);
		if (st !== 200) return new Response('slow down', { status: st, headers: { 'retry-after': '0' } });
		const items = u.searchParams.get('type') === 'http' && Number(u.searchParams.get('offset') || 0) === 0 ? [raw(u.hostname === 'a.example' ? 'from-a' : 'from-b')] : [];
		return new Response(JSON.stringify({ items, pagination: { total: items.length } }), { headers: { 'content-type': 'application/json' } });
	};
}

test('refreshKv: a rate-limited facilitator keeps its listings in KV', async () => {
	const store = new Map([[KV_KEY, JSON.stringify(prev)]]);
	const kv = { get: async (k, t) => (store.has(k) ? (t === 'json' ? JSON.parse(store.get(k)) : store.get(k)) : null), put: async (k, v) => void store.set(k, v) };
	const realFetch = globalThis.fetch;
	globalThis.fetch = fakeFacilitators((origin) => (origin === B ? 429 : 200));
	try {
		clearMemo();
		const r = await refreshKv({ CATALOG: kv, X402_FACILITATORS: `${A},${B}`, SNAPSHOT_MAX_ITEMS: '10' });
		const written = JSON.parse(store.get(KV_KEY));
		const bHttp = written.sources.find((s) => s.facilitator === B && s.type === 'http');
		assert.equal(bHttp.ok, false);
		assert.equal(bHttp.carried, 2);
		assert.ok(written.items.some((it) => it.resource.endsWith('/from-a')), 'fresh A listing');
		assert.ok(written.items.some((it) => it.resource.endsWith('/only-b')), 'carried B listing');
		assert.equal(r.count, written.count);
	} finally {
		globalThis.fetch = realFetch;
	}
});

test('fetch: one retry on 429 before a source is marked failed', async () => {
	let calls = 0;
	const fetchImpl = async (url) => {
		calls++;
		if (calls === 1) return new Response('busy', { status: 429, headers: { 'retry-after': '0' } });
		return fakeFacilitators(() => 200)(url);
	};
	const s = await buildSnapshot({ facilitators: [A], types: ['http'], maxItems: 10, fetchImpl });
	assert.equal(s.sources[0].ok, true);
	assert.equal(s.count, 1);
	assert.equal(calls, 2);
});
