// Smoke test: spawn bin/mcp.mjs against a real app on a random port and talk
// to it over stdio, one JSON-RPC message per line.

import { spawn, spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startApp } from '../server/_helpers.js';

const BIN = resolve(dirname(fileURLToPath(import.meta.url)), '../../bin/mcp.mjs');

function session(args, env = {}) {
	const child = spawn(process.execPath, [BIN, ...args], { env: { ...process.env, X402_STRIP_CLUB_KEYPAIR: '', SOLANA_PRIVATE_KEY: '', ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
	const waiting = new Map();
	let buf = '';
	let stderr = '';
	child.stderr.on('data', (d) => {
		stderr += d;
	});
	child.stdout.on('data', (d) => {
		buf += d;
		let i;
		while ((i = buf.indexOf('\n')) !== -1) {
			const line = buf.slice(0, i);
			buf = buf.slice(i + 1);
			const msg = JSON.parse(line);
			waiting.get(msg.id)?.(msg);
		}
	});
	return {
		child,
		get stderr() {
			return stderr;
		},
		send(msg) {
			child.stdin.write(`${JSON.stringify(msg)}\n`);
		},
		request(id, method, params) {
			return new Promise((res) => {
				waiting.set(id, res);
				this.send({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) });
			});
		},
	};
}

// Each test spawns Node; on a loaded machine process start-up alone can pass
// vitest's 5 s default, which says nothing about the server.
describe('bin/mcp.mjs over stdio', { timeout: 30_000 }, () => {
	let t;
	let s;
	beforeAll(async () => {
		t = await startApp();
		s = session(['--url', t.base]);
	}, 30_000);
	afterAll(async () => {
		s.child.kill();
		await t.close();
	});

	it('initializes, lists tools and calls one', async () => {
		const init = await s.request(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'vitest', version: '1' } });
		expect(init.result.protocolVersion).toBe('2025-06-18');
		s.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
		const list = await s.request(2, 'tools/list');
		expect(list.result.tools).toHaveLength(8);
		const tip = await s.request(3, 'tools/call', { name: 'tip_dancer', arguments: { dancer: '2', dance: 'rumba' } });
		expect(tip.result.structuredContent).toMatchObject({ ok: true, mode: 'demo' });
		const lb = await s.request(4, 'tools/call', { name: 'leaderboard', arguments: { window: 'all' } });
		expect(lb.result.structuredContent.rows.find((r) => r.dancer === '2').tips).toBe(1);
		expect(s.stderr).toContain(`club: ${t.base}`);
	});

	it('answers a parse error without dying', async () => {
		s.child.stdin.write('not json\n');
		const ping = await s.request(5, 'ping');
		expect(ping.result).toEqual({});
	});
});

describe('bin/mcp.mjs flags', { timeout: 30_000 }, () => {
	it('--help and --version', () => {
		const help = spawnSync(process.execPath, [BIN, '--help'], { encoding: 'utf8' });
		expect(help.status).toBe(0);
		expect(help.stdout).toMatch(/X402_STRIP_CLUB_KEYPAIR/);
		const version = spawnSync(process.execPath, [BIN, '--version'], { encoding: 'utf8' });
		expect(version.stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/);
	});

	it('exits when stdin closes', () => {
		const r = spawnSync(process.execPath, [BIN, '--url', 'http://127.0.0.1:9'], { input: '{"jsonrpc":"2.0","id":1,"method":"ping"}\n', encoding: 'utf8', timeout: 25_000 });
		expect(r.status).toBe(0);
		expect(JSON.parse(r.stdout.trim())).toEqual({ jsonrpc: '2.0', id: 1, result: {} });
	});
});
