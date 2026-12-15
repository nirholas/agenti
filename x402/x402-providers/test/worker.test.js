// End-to-end over the Worker's fetch handler, with the catalog served from a fake KV
// binding holding a real-data fixture: REST routes, MCP, the tool API, discovery docs
// and the static site fallthrough.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker from '../src/worker.js';
import server from '../src/server.js';
import { clearMemo } from '../src/core/source.js';
import { sampleArgs } from './samples.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/catalog.json', import.meta.url), 'utf8'));
const kv = { get: async (k, t) => (k === 'catalog/v1' ? (t === 'json' ? structuredClone(fixture) : JSON.stringify(fixture)) : null), put: async () => {} };
const env = { CATALOG: kv, ASSETS: { fetch: async (req) => new Response(`asset:${new URL(req.url).pathname}`, { headers: { 'content-type': 'text/html' } }) } };
const ctx = { waitUntil() {}, passThroughOnException() {} };
const call = (path, init) => worker.fetch(new Request(`https://test.example${path}`, init), env, ctx);
const getJson = async (path) => {
	const r = await call(path);
	return { status: r.status, body: await r.json(), headers: r.headers };
};
const rpc = async (method, params, id = 1) => {
	const r = await call('/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) });
	assert.equal(r.status, 200);
	return (await r.json());
};

test.beforeEach(() => clearMemo());

test('REST: list, search, paging and bad input', async () => {
	const list = await getJson('/api/bazaar/list?type=all&limit=5');
	assert.equal(list.status, 200);
	assert.equal(list.body.count, 5);
	assert.equal(list.body.total, fixture.items.length);
	assert.equal(list.headers.get('access-control-allow-origin'), '*');
	const search = await getJson('/api/bazaar/search?q=price&type=all');
	assert.equal(search.status, 200);
	assert.ok(search.body.resources.length > 0);
	assert.equal((await getJson('/api/bazaar/list?maxPrice=0.01')).status, 400);
	assert.equal((await getJson('/api/bazaar/list?type=ftp')).status, 400);
});

test('REST: providers directory and profile, arbitrage, context, stats, snapshot', async () => {
	const dir = await getJson('/api/bazaar/providers?limit=3');
	assert.equal(dir.body.providers.length, 3);
	const host = dir.body.providers[0].host;
	const prof = await getJson(`/api/bazaar/providers?host=${host}`);
	assert.equal(prof.body.host, host);
	assert.ok(Array.isArray(prof.body.listings));
	assert.equal((await getJson('/api/bazaar/providers?host=nope.invalid')).status, 404);
	const arb = await getJson('/api/bazaar/arbitrage?limit=3');
	assert.ok(arb.body.opportunities.length >= 1);
	assert.ok(arb.body.updatedAt);
	const it = fixture.items[0];
	const c = await getJson(`/api/bazaar/context?resource=${encodeURIComponent(it.resource)}${it.toolName ? `&toolName=${encodeURIComponent(it.toolName)}` : ''}`);
	assert.equal(c.status, 200);
	assert.equal(typeof c.body.summary, 'string');
	const stats = await getJson('/api/bazaar/stats');
	assert.equal(stats.body.listings, fixture.items.length);
	const snap = await getJson('/api/catalog.json');
	assert.equal(snap.body.schema, 'x402-catalog/1');
});

test('MCP: initialize, tools/list matches the definition, every tool answers', async () => {
	const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
	assert.equal(init.result.serverInfo.name, server.name);
	const { result } = await rpc('tools/list', {});
	assert.deepEqual(result.tools.map((t) => t.name).sort(), server.tools.map((t) => t.name).sort());
	for (const t of result.tools) {
		assert.ok(t.description.length > 60, `${t.name} needs a real description`);
		assert.equal(t.inputSchema.additionalProperties, false);
		assert.equal(t.annotations.readOnlyHint, true);
	}
	let id = 10;
	for (const t of server.tools) {
		const r = await rpc('tools/call', { name: t.name, arguments: sampleArgs(t.name, fixture) }, id++);
		assert.ok(!r.error, `${t.name}: ${JSON.stringify(r.error)}`);
		assert.notEqual(r.result.isError, true, `${t.name}: ${JSON.stringify(r.result.content)}`);
		assert.equal(typeof r.result.structuredContent, 'object');
	}
});

test('MCP: bad arguments are a tool error, not a crash', async () => {
	const t = server.tools.find((x) => x.inputSchema.required?.length);
	const r = await rpc('tools/call', { name: t.name, arguments: {} });
	assert.ok(r.error || r.result.isError);
});

test('tool REST API, OpenAPI and discovery documents', async () => {
	const t = server.tools[0];
	const r = await call(`/v1/tools/${t.name}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(sampleArgs(t.name, fixture)) });
	assert.equal(r.status, 200);
	const oa = await getJson('/openapi.json');
	assert.equal(oa.body.openapi.slice(0, 3), '3.1');
	const card = await getJson('/.well-known/mcp/server-card.json');
	assert.equal(card.status, 200);
	assert.equal((await getJson('/health')).body.ok, true);
});

test('site paths fall through to static assets', async () => {
	for (const p of ['/', '/llms.txt', '/robots.txt']) {
		const r = await call(p);
		assert.equal(await r.text(), `asset:${p}`);
	}
});
