// The Streamable HTTP transport, standalone (fake club) and mounted in the real
// app at /mcp (demo and x402 modes, including a real paid tip through the
// stdio-side tools with a fake RPC).

import { createServer } from 'node:http';

import { Keypair, PublicKey } from '@solana/web3.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createMcpHttpHandler } from '../../server/mcp/http.mjs';
import { createMcpServer } from '../../server/mcp/protocol.mjs';
import { buildSvmPayment, createClubClient, createSpendLedger } from '../../server/mcp/tools.mjs';
import { startApp, x402Env } from '../server/_helpers.js';
import { fakeClubFetch } from './_fake-club.js';

const post = (url, body, headers = {}) => fetch(url, {
	method: 'POST',
	headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
	body: typeof body === 'string' ? body : JSON.stringify(body),
});
const rpc = (id, method, params) => ({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) });

describe('createMcpHttpHandler (standalone)', () => {
	let server;
	let url;
	beforeAll(async () => {
		const handler = createMcpHttpHandler({ config: {}, baseUrl: 'https://club.test', fetch: fakeClubFetch({ mode: 'x402' }), apiBase: 'https://club.test' });
		server = createServer((req, res) => handler(req, res));
		await new Promise((r) => server.listen(0, '127.0.0.1', r));
		url = `http://127.0.0.1:${server.address().port}/mcp`;
	});
	afterAll(() => new Promise((r) => server.close(r)));

	it('initializes over POST with JSON', async () => {
		const res = await post(url, rpc(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } }));
		expect(res.status).toBe(200);
		expect(res.headers.get('content-type')).toMatch(/application\/json/);
		expect(res.headers.get('mcp-protocol-version')).toBe('2025-06-18');
		const body = await res.json();
		expect(body.result.serverInfo.name).toBe('x402-strip-club');
	});

	it('answers 202 to notifications, 405 to GET, 200 to DELETE', async () => {
		expect((await post(url, { jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202);
		const get = await fetch(url);
		expect(get.status).toBe(405);
		expect(get.headers.get('allow')).toMatch(/POST/);
		expect((await fetch(url, { method: 'DELETE' })).status).toBe(200);
	});

	it('supports batches and the protocol version header', async () => {
		const res = await post(url, [rpc(1, 'tools/list'), rpc(2, 'ping')], { 'mcp-protocol-version': '2025-03-26' });
		const out = await res.json();
		expect(out.map((r) => r.id)).toEqual([1, 2]);
		expect(out[0].result.tools[0]).not.toHaveProperty('outputSchema');
	});

	it('rejects bad JSON, bad versions and bad content types', async () => {
		const bad = await post(url, '{nope');
		expect(bad.status).toBe(400);
		expect((await bad.json()).error.code).toBe(-32700);
		expect((await post(url, rpc(1, 'ping'), { 'mcp-protocol-version': '1999-01-01' })).status).toBe(400);
		expect((await post(url, 'x', { 'content-type': 'text/plain' })).status).toBe(415);
	});

	it('never pays: tip_dancer returns the requirements', async () => {
		const out = await (await post(url, rpc(3, 'tools/call', { name: 'tip_dancer', arguments: { dancer: '1', dance: 'rumba' } }))).json();
		expect(out.result.structuredContent).toMatchObject({ paid: false, status: 'payment_required' });
	});
});

describe('/mcp mounted in the app, demo mode', () => {
	let t;
	beforeAll(async () => {
		t = await startApp();
	});
	afterAll(() => t.close());

	it('tips for free and the tip shows up in recent_tips', async () => {
		const tip = await (await post(`${t.base}/mcp`, rpc(1, 'tools/call', { name: 'tip_dancer', arguments: { dancer: '3', dance: 'combo' } }))).json();
		expect(tip.result.structuredContent).toMatchObject({ ok: true, paid: false, mode: 'demo' });
		expect(tip.result.structuredContent.result).toMatchObject({ dancer: '3', dance: 'combo', demo: true });
		const recent = await (await post(`${t.base}/mcp`, rpc(2, 'tools/call', { name: 'recent_tips', arguments: { limit: 5 } }))).json();
		expect(recent.result.structuredContent.tips[0]).toMatchObject({ dancer: '3', dance: 'combo', demo: true });
	});

	it('club_info reads the server config', async () => {
		const out = await (await post(`${t.base}/mcp`, rpc(1, 'tools/call', { name: 'club_info', arguments: {} }))).json();
		expect(out.result.structuredContent).toMatchObject({ source: 'config', payments: 'demo', name: 'x402 Strip Club' });
		expect(out.result.structuredContent.dancers.map((d) => d.name)).toEqual(['Nyx', 'Ari', 'Sable']);
	});

	it('uses the loopback socket, not the Host header, for its own API calls', async () => {
		const out = await (await post(`${t.base}/mcp`, rpc(1, 'tools/call', { name: 'leaderboard', arguments: {} }), { host: 'evil.invalid' })).json();
		expect(out.result.isError).toBeUndefined();
		expect(out.result.structuredContent.rows.length).toBe(3);
	});
});

describe('/mcp and the stdio tools against an x402 club', () => {
	let t;
	beforeAll(async () => {
		t = await startApp({ env: x402Env({ sponsored: true }) });
	});
	afterAll(() => t.close());

	it('the remote endpoint quotes the price and holds no key', async () => {
		const q = await (await post(`${t.base}/mcp`, rpc(1, 'tools/call', { name: 'get_payment_requirements', arguments: { dancer: '1', dance: 'rumba' } }))).json();
		expect(q.result.structuredContent.price).toMatchObject({ amountAtomics: '1000', networkName: 'devnet', buyerPaysFee: false });
		const tip = await (await post(`${t.base}/mcp`, rpc(2, 'tools/call', { name: 'tip_dancer', arguments: { dancer: '1', dance: 'rumba' } }))).json();
		expect(tip.result.structuredContent).toMatchObject({ paid: false, status: 'payment_required' });
	});

	it('a stdio-side server with an agent key pays, within caps', async () => {
		const agent = Keypair.fromSeed(new Uint8Array(32).fill(9));
		const payer = { secretKey: agent.secretKey, publicKey: agent.publicKey.toBase58() };
		// Answer the blockhash call the payment builder makes.
		const rpcFetch = async (_url, init) => {
			const body = JSON.parse(init.body);
			return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { context: { slot: 1 }, value: { blockhash: new PublicKey(new Uint8Array(32).fill(7)).toBase58(), lastValidBlockHeight: 1000 } } }), { headers: { 'content-type': 'application/json' } });
		};
		const spend = createSpendLedger({ maxUsdc: '0.01', sessionMaxUsdc: '0.0015' });
		const client = createClubClient({ baseUrl: t.base });
		const s = createMcpServer({
			clientFor: () => client, payer, spend,
			buildPayment: (opts) => buildSvmPayment({ ...opts, rpcUrl: 'http://rpc.invalid', fetchImpl: rpcFetch }),
		});
		const r = await s.handle(rpc(1, 'tools/call', { name: 'tip_dancer', arguments: { dancer: '2', dance: 'spin' } }));
		const d = r.result.structuredContent;
		expect(r.result.isError).toBeUndefined();
		expect(d).toMatchObject({ ok: true, paid: true, spentThisSessionUsdc: '0.001' });
		expect(d.receipt).toMatchObject({ success: true, payer: payer.publicKey });
		expect(d.explorer).toMatch(/solscan\.io\/tx\/.+cluster=devnet/);
		expect(d.result).toMatchObject({ dancer: '2', dance: 'spin', payer: payer.publicKey });
		expect(t.rpc.calls.sendRaw.length).toBeGreaterThan(0);

		// Session cap 0.0015: a second 0.001 tip would exceed it.
		const again = await s.handle(rpc(2, 'tools/call', { name: 'tip_dancer', arguments: { dancer: '2', dance: 'spin' } }));
		expect(again.result.isError).toBe(true);
		expect(again.result.structuredContent.error).toBe('spend_cap');
	});

	it('a per-call max_usdc below the price refuses before signing', async () => {
		const agent = Keypair.fromSeed(new Uint8Array(32).fill(10));
		const s = createMcpServer({
			clientFor: () => createClubClient({ baseUrl: t.base }),
			payer: { secretKey: agent.secretKey, publicKey: agent.publicKey.toBase58() },
			spend: createSpendLedger(),
			buildPayment: () => {
				throw new Error('must not build');
			},
		});
		const r = await s.handle(rpc(1, 'tools/call', { name: 'pay_cover', arguments: { max_usdc: '0.001' } }));
		expect(r.result.structuredContent.error).toBe('spend_cap');
	});
});
