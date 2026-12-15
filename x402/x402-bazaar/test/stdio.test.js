// The published binary: MCP over stdio (what `npx -y <pkg>` runs) and the tool CLI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import server from '../src/server.js';
import { sampleArgs } from './samples.js';

const BIN = fileURLToPath(new URL('../bin/cli.js', import.meta.url));
const FIXTURE = fileURLToPath(new URL('./fixtures/catalog.json', import.meta.url));
const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8'));
const env = { ...process.env, X402_CATALOG_FILE: FIXTURE, CATALOG_TTL_SECONDS: '3600' };

test('stdio MCP: initialize, list and call every tool', { timeout: 30000 }, async () => {
	const child = spawn(process.execPath, [BIN], { env, stdio: ['pipe', 'pipe', 'pipe'] });
	const pending = new Map();
	let buf = '';
	child.stdout.on('data', (d) => {
		buf += d;
		let i;
		while ((i = buf.indexOf('\n')) >= 0) {
			const line = buf.slice(0, i).trim();
			buf = buf.slice(i + 1);
			if (!line) continue;
			const msg = JSON.parse(line);
			pending.get(msg.id)?.(msg);
		}
	});
	let id = 0;
	const send = (method, params) =>
		new Promise((resolve) => {
			const n = ++id;
			pending.set(n, resolve);
			child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method, params })}\n`);
		});
	try {
		const init = await send('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
		assert.equal(init.result.serverInfo.name, server.name);
		child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
		const list = await send('tools/list', {});
		assert.equal(list.result.tools.length, server.tools.length);
		for (const t of server.tools) {
			const r = await send('tools/call', { name: t.name, arguments: sampleArgs(t.name, fixture) });
			assert.notEqual(r.result?.isError, true, `${t.name}: ${JSON.stringify(r.result?.content || r.error)}`);
		}
		const prompts = await send('prompts/list', {});
		assert.ok(prompts.result.prompts.length >= 1);
	} finally {
		child.kill();
	}
});

test('CLI: call a tool and print JSON; --help and --version', () => {
	const first = server.tools.find((t) => t.name === 'catalog_status');
	const out = JSON.parse(execFileSync(process.execPath, [BIN, first.name], { env, encoding: 'utf8' }));
	assert.equal(out.listings, fixture.items.length);
	assert.match(execFileSync(process.execPath, [BIN, '--help'], { env, encoding: 'utf8' }), /Usage:/);
	assert.match(execFileSync(process.execPath, [BIN, '--version'], { env, encoding: 'utf8' }), /^\d+\.\d+\.\d+/);
});
