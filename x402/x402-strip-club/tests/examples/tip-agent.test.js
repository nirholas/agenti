// examples/tip-agent.mjs end to end: the script runs as a child process
// against a real club server (fake Solana behind it) and a stub RPC that only
// answers getLatestBlockhash, the one call the script makes itself.

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Keypair } from '@solana/web3.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { BLOCKHASH, call, startApp, x402Env } from '../server/_helpers.js';

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), '../../examples/tip-agent.mjs');

function run(args) {
	return new Promise((resolveRun) => {
		const child = spawn(process.execPath, [SCRIPT, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
		let out = '';
		child.stdout.on('data', (d) => (out += d));
		child.stderr.on('data', (d) => (out += d));
		child.on('close', (code) => resolveRun({ code, out }));
	});
}

async function stubRpc() {
	const server = createServer((req, res) => {
		let body = '';
		req.on('data', (d) => (body += d));
		req.on('end', () => {
			const msg = JSON.parse(body);
			const answer = (m) => ({ jsonrpc: '2.0', id: m.id, result: { context: { slot: 1 }, value: { blockhash: BLOCKHASH, lastValidBlockHeight: 100 } } });
			res.writeHead(200, { 'content-type': 'application/json' });
			res.end(JSON.stringify(Array.isArray(msg) ? msg.map(answer) : answer(msg)));
		});
	});
	await new Promise((r) => server.listen(0, '127.0.0.1', r));
	return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
}

describe('examples/tip-agent.mjs', { timeout: 90_000 }, () => {
	let dir;
	let keypair;
	let rpc;
	beforeAll(async () => {
		dir = mkdtempSync(join(tmpdir(), 'tip-agent-'));
		keypair = join(dir, 'agent.json');
		writeFileSync(keypair, JSON.stringify([...Keypair.generate().secretKey]));
		rpc = await stubRpc();
	});
	afterAll(async () => {
		await rpc.close();
		rmSync(dir, { recursive: true, force: true });
	});

	it('--dry-run in demo mode books nothing', async () => {
		const t = await startApp();
		try {
			const r = await run(['--url', t.base, '--dry-run']);
			expect(r.code).toBe(0);
			expect(r.out).toMatch(/nothing booked/);
			expect((await call(t.base, '/api/club/tips')).body.tips).toHaveLength(0);
		} finally {
			await t.close();
		}
	});

	for (const [label, env, extra] of [
		['pays a self-paid tip it built itself', x402Env(), []],
		['pays a sponsored tip it built itself', x402Env({ sponsored: true }), []],
		['pays through the checkout after verifying what the club prepared', x402Env({ sponsored: true }), ['--use-checkout']],
	]) {
		it(label, async () => {
			const t = await startApp({ env });
			try {
				const r = await run(['--url', t.base, '--keypair', keypair, '--rpc', rpc.url, '--dancer', '2', '--dance', 'spin', ...extra]);
				expect(r.out).toMatch(/Paid\. Transaction/);
				expect(r.code).toBe(0);
				const tips = (await call(t.base, '/api/club/tips')).body.tips;
				expect(tips).toHaveLength(1);
				expect(tips[0]).toMatchObject({ dancer: '2', dance: 'spin', amount_atomics: '1000' });
				expect(t.rpc.calls.sendRaw).toHaveLength(1);
			} finally {
				await t.close();
			}
		});
	}

	it('resends the same payment while the club cannot tell yet, and never signs a second', async () => {
		const t = await startApp({ env: x402Env() });
		t.rpc.state.confirmAfterSends = null; // the first settlement times out
		let checks = 0;
		const getStatuses = t.rpc.getSignatureStatuses.bind(t.rpc);
		t.rpc.getSignatureStatuses = async (sigs, opts) => {
			// landed by the time the buyer asks again (a history search)
			if (opts?.searchTransactionHistory && ++checks > 1) t.rpc.state.confirmAfterSends = 0;
			return getStatuses(sigs, opts);
		};
		try {
			const r = await run(['--url', t.base, '--keypair', keypair, '--rpc', rpc.url]);
			expect(r.out).toMatch(/asking again with the same payment/);
			expect(r.out).toMatch(/Paid\. Transaction/);
			expect(r.code).toBe(0);
			expect(new Set(t.rpc.calls.sendRaw).size).toBe(1);
			expect((await call(t.base, '/api/club/tips')).body.tips).toHaveLength(1);
		} finally {
			await t.close();
		}
	});
});
