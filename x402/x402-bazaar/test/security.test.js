// Regression tests for the hardening pass: hostile catalog data, hostile query
// parameters, the Node server's request handling, and the CLI's argument paths.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyFilters, filterByNetwork, globMatch, normalizeItem, safeResource } from '../src/core/catalog.js';
import { handleRest } from '../src/core/rest.js';
import { clearMemo } from '../src/core/source.js';
import { publicPath, startServer, MAX_BODY_BYTES } from '../src/node-server.js';
import { SECURITY_HEADERS } from '../src/security-headers.js';
import server from '../src/server.js';
import { sampleArgs } from './samples.js';

const FIXTURE = fileURLToPath(new URL('./fixtures/catalog.json', import.meta.url));
const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8'));
const BIN = fileURLToPath(new URL('../bin/cli.js', import.meta.url));
const kv = { get: async (k, t) => (k === 'catalog/v1' ? (t === 'json' ? structuredClone(fixture) : JSON.stringify(fixture)) : null) };

// ------------------------------------------------------------------ glob / ReDoS

test('globMatch: literal, wildcard and case-insensitive matches', () => {
	assert.ok(globMatch('eip155:*', 'eip155:8453'));
	assert.ok(globMatch('*:8453', 'eip155:8453'));
	assert.ok(globMatch('EIP155:8453', 'eip155:8453'));
	assert.ok(globMatch('*', ''));
	assert.ok(globMatch('s*a*a', 'solana'));
	assert.ok(!globMatch('eip155:*', 'solana:5eykt'));
	assert.ok(!globMatch('eip155:845', 'eip155:8453'));
	// Regex metacharacters are literal.
	assert.ok(!globMatch('eip155:.*', 'eip155:8453'));
	assert.ok(globMatch('a.b', 'a.b'));
	assert.ok(!globMatch('a.b', 'axb'));
});

test('network filter: a pathological wildcard pattern stays fast (ReDoS regression)', () => {
	const evil = `${'*a'.repeat(59)}*b`; // 119 chars, inside the MCP schema's maxLength
	const items = Array.from({ length: 2000 }, () => ({ networks: ['a'.repeat(30)] }));
	const t0 = performance.now();
	assert.equal(filterByNetwork(items, evil).length, 0);
	assert.ok(performance.now() - t0 < 1000, `took ${performance.now() - t0} ms`);
});

test('network filter: aliases, comma lists and wildcards still work', () => {
	const items = fixture.items;
	const base = filterByNetwork(items, 'base');
	assert.ok(base.length > 0 && base.every((it) => it.networks.includes('eip155:8453')));
	const any = filterByNetwork(items, 'eip155:*,solana*');
	assert.ok(any.length >= base.length);
	assert.equal(applyFilters(items, { type: 'all', network: 'nope:*' }).length, 0);
});

// ------------------------------------------------------------------ hostile listings

const listing = (over = {}) => ({
	resource: 'https://api.example.com/v1/thing',
	type: 'http',
	accepts: [{ scheme: 'exact', network: 'base', asset: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', maxAmountRequired: '10000', payTo: '0xabc' }],
	...over,
});

test('normalizeItem: only absolute http(s) resources are kept', () => {
	for (const bad of ['javascript:alert(1)', 'data:text/html,<b>x</b>', '/relative/path', 'not a url', `https://x.example/${'a'.repeat(3000)}`, '']) {
		assert.equal(normalizeItem(listing({ resource: bad }), 'https://f.example'), null, bad.slice(0, 40));
	}
	assert.equal(safeResource('http://plain.example/x'), 'http://plain.example/x');
	assert.ok(normalizeItem(listing(), 'https://f.example'));
});

test('normalizeItem: third-party strings are bounded and typed', () => {
	const huge = 'x'.repeat(10000);
	const it = normalizeItem(
		listing({
			method: huge,
			lastUpdated: { evil: true },
			extensions: Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`ext${i}${huge}`, 1])),
			accepts: [
				{ network: huge, asset: huge, payTo: huge, scheme: huge, maxAmountRequired: '5000', maxTimeoutSeconds: 'soon' },
				{ network: 'base', maxAmountRequired: '12abc' },
				{ network: 'base', maxAmountRequired: { n: 1 } },
			],
		}),
		'https://f.example',
	);
	assert.ok(it.method.length <= 16);
	assert.equal(it.lastUpdated, null);
	assert.ok(it.extensions.length <= 20 && it.extensions.every((k) => k.length <= 60));
	assert.equal(it.accepts.length, 1, 'accepts with non-integer amounts are dropped');
	const a = it.accepts[0];
	assert.ok(a.network.length <= 80 && a.asset.length <= 128 && a.payTo.length <= 128 && a.scheme.length <= 40);
	assert.equal(a.maxTimeoutSeconds, null);
	const mcp = normalizeItem(listing({ type: 'mcp', toolName: huge }), 'https://f.example');
	assert.ok(mcp.toolName.length <= 200);
});

// ------------------------------------------------------------------ REST boundary

const rest = (path, env = {}, headers = {}) => handleRest(new Request(`https://t.example${path}`, { headers }), { CATALOG: kv, ...env });

test('REST: over-long parameters are rejected with 400 before any work', async () => {
	clearMemo();
	for (const [k, n] of [['q', 201], ['network', 121], ['tag', 61], ['host', 254], ['resource', 2049]]) {
		const route = k === 'resource' ? 'context' : k === 'host' ? 'providers' : 'search';
		const r = await rest(`/api/bazaar/${route}?${k}=${'a'.repeat(n)}`);
		assert.equal(r.status, 400, `${k}`);
		assert.match((await r.json()).message, new RegExp(k));
	}
	assert.equal((await rest('/api/bazaar/search?q=weather')).status, 200);
});

test('REST: per-IP limiter answers 429 with Retry-After, and fails open', async () => {
	clearMemo();
	const seen = [];
	const deny = { limit: async ({ key }) => (seen.push(key), { success: false }) };
	const r = await rest('/api/bazaar/stats', { FREE_LIMITER: deny }, { 'cf-connecting-ip': '203.0.113.9' });
	assert.equal(r.status, 429);
	assert.equal(r.headers.get('retry-after'), '60');
	assert.deepEqual(seen, ['rest:203.0.113.9']);
	const broken = { limit: async () => { throw new Error('limiter down'); } };
	assert.equal((await rest('/api/bazaar/stats', { FREE_LIMITER: broken })).status, 200);
	const allow = { limit: async () => ({ success: true }) };
	assert.equal((await rest('/api/bazaar/stats', { REST_LIMITER: allow, FREE_LIMITER: deny })).status, 200, 'REST_LIMITER wins');
});

// ------------------------------------------------------------------ Node server

test('publicPath: traversal, encoded traversal, sibling prefixes and malformed escapes are refused', () => {
	const root = '/srv/app/public';
	assert.equal(publicPath('/index.html', root), join(root, 'index.html'));
	assert.equal(publicPath('/', root), join(root, 'index.html'));
	for (const bad of ['/../secret', '/%2e%2e/secret', '/..%2fsecret', '/../public-evil/x', '/%E0%A4%A', '/a%00b']) {
		assert.equal(publicPath(bad, root), null, bad);
	}
});

test('Node server: security headers, 404 page, oversized bodies, malformed paths', { timeout: 20000 }, async () => {
	const logs = [];
	const srv = await startServer({ port: 0, host: '127.0.0.1', env: { CATALOG: kv }, log: (e) => logs.push(e) });
	const base = `http://127.0.0.1:${srv.address().port}`;
	try {
		const home = await fetch(`${base}/`);
		assert.equal(home.status, 200);
		for (const [k, v] of Object.entries(SECURITY_HEADERS)) assert.equal(home.headers.get(k), v, k);
		await home.arrayBuffer();

		const missing = await fetch(`${base}/definitely-not-here`);
		assert.equal(missing.status, 404);
		assert.match(await missing.text(), /Not found/);

		const malformed = await fetch(`${base}/%E0%A4%A`);
		assert.equal(malformed.status, 404, 'malformed escapes are a 404, not a 500');
		await malformed.arrayBuffer();

		const big = await new Promise((ok, fail) => {
			const req = http.request(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': MAX_BODY_BYTES + 1 } }, (res) => {
				let b = '';
				res.on('data', (d) => (b += d));
				res.on('end', () => ok({ status: res.statusCode, body: b }));
			});
			req.on('error', fail);
			req.end('{}');
		});
		assert.equal(big.status, 413);
		assert.match(big.body, /payload_too_large/);

		const api = await fetch(`${base}/api/bazaar/stats`);
		assert.equal(api.status, 200);
		await api.json();
		assert.ok(logs.some((e) => e.path === '/api/bazaar/stats' && e.status === 200 && typeof e.ms === 'number'));
		assert.ok(!logs.some((e) => e.status === 500));
	} finally {
		srv.close();
	}
});

// ------------------------------------------------------------------ CLI

const cli = (args, input) => spawnSync(process.execPath, [BIN, ...args], { input, encoding: 'utf8', env: { ...process.env, X402_CATALOG_FILE: FIXTURE }, timeout: 20000 });

test('CLI: --input JSON, --input - from stdin, tool --help and exit codes', () => {
	// Every repo ships a different tool set: use one that takes a string argument.
	const tool = server.tools.find((t) => Object.values(t.inputSchema?.properties || {}).some((v) => v.type === 'string')) || server.tools[0];
	const args = JSON.stringify(sampleArgs(tool.name, fixture));
	const viaFlag = cli([tool.name, '--input', args]);
	assert.equal(viaFlag.status, 0, viaFlag.stderr);
	const viaStdin = cli([tool.name, '--input', '-'], args);
	assert.equal(viaStdin.status, 0, viaStdin.stderr);
	assert.deepEqual(JSON.parse(viaFlag.stdout), JSON.parse(viaStdin.stdout));

	const help = cli([tool.name, '--help']);
	assert.equal(help.status, 0);
	assert.match(help.stdout, /Arguments:/);
	for (const k of Object.keys(tool.inputSchema?.properties || {})) assert.match(help.stdout, new RegExp(`--${k}`));

	assert.equal(cli([tool.name, '--input', '[1,2]']).status, 2);
	assert.equal(cli([tool.name, '--input', '{not json']).status, 2);
	assert.equal(cli(['no_such_tool']).status, 2);
});

const runAsync = (args, env) =>
	new Promise((ok) => {
		const child = spawn(process.execPath, [BIN, ...args], { env: { ...process.env, ...env } });
		let out = '';
		child.stdout.on('data', (d) => (out += d));
		child.on('close', (status) => ok({ status, stdout: out }));
	});

test('CLI doctor: passes against a working facilitator, fails on a dead one', { timeout: 30000 }, async () => {
	const fake = http.createServer((req, res) => {
		res.writeHead(200, { 'content-type': 'application/json' });
		res.end(JSON.stringify({ items: [{ resource: 'https://a.example/x', type: 'http', accepts: [] }], pagination: { total: 42 } }));
	});
	await new Promise((ok) => fake.listen(0, '127.0.0.1', ok));
	try {
		const good = await runAsync(['doctor'], { X402_FACILITATORS: `http://127.0.0.1:${fake.address().port}` });
		assert.equal(good.status, 0, good.stdout);
		assert.match(good.stdout, /42 HTTP listings/);
		const bad = await runAsync(['doctor'], { X402_FACILITATORS: 'http://127.0.0.1:9' });
		assert.equal(bad.status, 1, bad.stdout);
		assert.match(bad.stdout, /FAIL/);
	} finally {
		fake.close();
	}
});

// ------------------------------------------------------------------ receipt links (bazaar page)

const EXPLORER = fileURLToPath(new URL('../public/explorer.js', import.meta.url));
test('explorerLink: exact networks and validated transaction ids', { skip: !existsSync(EXPLORER) && 'no receipt page in this repo' }, async () => {
	const { explorerLink } = await import(EXPLORER);
	const evm = `0x${'ab'.repeat(32)}`;
	const sol = '5'.repeat(88);
	assert.equal(explorerLink('eip155:8453', evm), `https://basescan.org/tx/${evm}`);
	assert.equal(explorerLink('eip155:84532', evm), `https://sepolia.basescan.org/tx/${evm}`, 'Base Sepolia is not mainnet');
	assert.equal(explorerLink('base-sepolia', evm), `https://sepolia.basescan.org/tx/${evm}`);
	assert.equal(explorerLink('eip155:10', evm), `https://optimistic.etherscan.io/tx/${evm}`);
	assert.equal(explorerLink('eip155:100', evm), null, 'no substring matches');
	assert.equal(explorerLink('eip155:1370', evm), null);
	assert.equal(explorerLink('solana', sol), `https://solscan.io/tx/${sol}`);
	assert.equal(explorerLink('solana-devnet', sol), `https://solscan.io/tx/${sol}?cluster=devnet`);
	assert.equal(explorerLink('eip155:8453', `${evm}"><img src=x onerror=alert(1)>`), null, 'hostile tx id');
	assert.equal(explorerLink('solana', 'javascript:alert(1)'), null);
	assert.equal(explorerLink('', evm), null);
});
