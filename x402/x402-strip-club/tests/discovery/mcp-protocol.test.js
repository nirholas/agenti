// MCP protocol round trips against a fake club: negotiation, listing, calling,
// resources, prompts, errors and batches.

import { describe, it, expect } from 'vitest';

import { createMcpServer, LATEST_PROTOCOL_VERSION, validateArgs } from '../../server/mcp/protocol.mjs';
import { buildSvmPayment, createClubClient, createSpendLedger, isUsdcAccept, loadPayerFromEnv, pickAccept, TOOL_NAMES } from '../../server/mcp/tools.mjs';
import { fakeClubFetch, PAY_TO } from './_fake-club.js';

function server({ mode = 'three.ws', calls = [], ...rest } = {}) {
	const client = createClubClient({ baseUrl: 'https://club.test', fetch: fakeClubFetch({ mode, calls }) });
	return createMcpServer({ clientFor: () => client, ...rest });
}

const req = (id, method, params) => ({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) });
const call = (s, name, args = {}, id = 9) => s.handle(req(id, 'tools/call', { name, arguments: args }));

describe('initialize', () => {
	it('echoes a supported protocol version', async () => {
		for (const v of ['2025-06-18', '2025-03-26', '2024-11-05', '2025-11-25']) {
			const r = await server().handle(req(1, 'initialize', { protocolVersion: v, capabilities: {}, clientInfo: { name: 't', version: '1' } }));
			expect(r.result.protocolVersion).toBe(v);
		}
	});

	it('answers its latest version for an unknown one, with serverInfo and instructions', async () => {
		const r = await server().handle(req(1, 'initialize', { protocolVersion: '1999-01-01' }));
		expect(r.jsonrpc).toBe('2.0');
		expect(r.id).toBe(1);
		expect(r.result.protocolVersion).toBe(LATEST_PROTOCOL_VERSION);
		expect(r.result.serverInfo.name).toBe('x402-strip-club');
		expect(r.result.serverInfo.version).toMatch(/^\d+\.\d+\.\d+/);
		expect(r.result.capabilities.tools).toBeTruthy();
		expect(r.result.capabilities.resources).toBeTruthy();
		expect(r.result.capabilities.prompts).toBeTruthy();
		expect(r.result.instructions).toMatch(/approval/);
	});

	it('ignores notifications and answers ping', async () => {
		const s = server();
		expect(await s.handle({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull();
		expect(await s.handle(req(2, 'ping'))).toEqual({ jsonrpc: '2.0', id: 2, result: {} });
	});
});

describe('tools/list', () => {
	it('lists the eight tools with schemas and annotations', async () => {
		const s = server();
		await s.handle(req(1, 'initialize', { protocolVersion: '2025-06-18' }));
		const { result } = await s.handle(req(2, 'tools/list'));
		expect(result.tools.map((t) => t.name)).toEqual(TOOL_NAMES);
		expect(TOOL_NAMES).toEqual(['club_info', 'list_dancers', 'list_dances', 'recent_tips', 'leaderboard', 'get_payment_requirements', 'tip_dancer', 'pay_cover']);
		for (const t of result.tools) {
			expect(t.description.length).toBeGreaterThan(60);
			expect(t.inputSchema.type).toBe('object');
			expect(t.title).toBeTruthy();
			expect(typeof t.annotations.readOnlyHint).toBe('boolean');
			expect(t.annotations.openWorldHint).toBe(true);
			expect(t).not.toHaveProperty('handler');
		}
		const tip = result.tools.find((t) => t.name === 'tip_dancer');
		expect(tip.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
		expect(tip.inputSchema.required).toEqual(['dancer', 'dance']);
		expect(result.tools.find((t) => t.name === 'leaderboard').outputSchema).toBeTruthy();
	});

	it('drops title and outputSchema for 2025-03-26 clients', async () => {
		const s = server();
		await s.handle(req(1, 'initialize', { protocolVersion: '2025-03-26' }));
		const { result } = await s.handle(req(2, 'tools/list'));
		for (const t of result.tools) {
			expect(t).not.toHaveProperty('outputSchema');
			expect(t).not.toHaveProperty('title');
		}
		const r = await call(s, 'leaderboard', { window: 'day' });
		expect(r.result).not.toHaveProperty('structuredContent');
		expect(r.result.content[0].text).toMatch(/Nyx/);
	});
});

describe('tools/call', () => {
	it('recent_tips returns text and structured content', async () => {
		const calls = [];
		const r = await call(server({ calls }), 'recent_tips', { limit: 1 });
		expect(r.result.isError).toBeUndefined();
		expect(r.result.content[0].type).toBe('text');
		expect(r.result.structuredContent.tips).toHaveLength(1);
		expect(r.result.structuredContent.tips[0]).toMatchObject({ dancer: '2', amountUsdc: '0.001', agent: true });
		expect(calls).toContain('GET /api/club/tips?limit=1');
	});

	it('leaderboard ranks rows and converts atomics', async () => {
		const r = await call(server(), 'leaderboard', { window: 'week' });
		expect(r.result.structuredContent.window).toBe('week');
		expect(r.result.structuredContent.rows[0]).toMatchObject({ rank: 1, name: 'Nyx', totalUsdc: '0.005', tips: 5, agentTips: 4 });
	});

	it('club_info falls back to probing the 402 when /api/club/config is absent (three.ws)', async () => {
		const r = await call(server(), 'club_info');
		const d = r.result.structuredContent;
		expect(d.source).toBe('probe');
		expect(d.payments).toBe('x402');
		expect(d.network).toBe('mainnet');
		expect(d.payTo).toBe(PAY_TO);
		expect(d.prices.tip).toEqual({ atomics: '1000', usdc: '0.001' });
		expect(d.dancers.map((x) => x.name)).toEqual(['Nyx', 'Ari', 'Vesper']);
		expect(d.links.watch).toBe('https://club.test/');
	});

	it('club_info and list_dancers read /api/club/config when present', async () => {
		const s = server({ mode: 'x402' });
		const info = (await call(s, 'club_info')).result.structuredContent;
		expect(info).toMatchObject({ source: 'config', name: 'Test Club', payments: 'x402', network: 'mainnet', canPay: false });
		expect(info.prices.cover.usdc).toBe('0.01');
		const dancers = (await call(s, 'list_dancers')).result.structuredContent;
		expect(dancers).toEqual({ dancers: [{ id: '1', name: 'Nyx' }, { id: '2', name: 'Ari' }, { id: '3', name: 'Sable' }], source: 'config' });
		const dances = (await call(s, 'list_dances')).result.structuredContent.dances;
		expect(dances.find((d) => d.key === 'twerk')).toMatchObject({ pole: true, kind: 'pole' });
	});

	it('get_payment_requirements decodes the 402 and picks the USDC accept', async () => {
		const r = await call(server(), 'get_payment_requirements', { dancer: '2', dance: 'spin' });
		const d = r.result.structuredContent;
		expect(d.free).toBe(false);
		expect(d.resourceUrl).toBe('https://club.test/api/x402/dance-tip?dancer=2&dance=spin');
		expect(d.price).toMatchObject({ amountUsdc: '0.001', networkName: 'mainnet', payTo: PAY_TO, assetName: 'USDC', buyerPaysFee: true });
		expect(d.paymentRequired.x402Version).toBe(2);
	});

	it('get_payment_requirements never fires the paid route in demo mode', async () => {
		const calls = [];
		const r = await call(server({ mode: 'demo', calls }), 'get_payment_requirements', { kind: 'tip', dancer: '1', dance: 'rumba' });
		expect(r.result.structuredContent).toMatchObject({ free: true, mode: 'demo' });
		expect(calls.some((c) => c.includes('/api/x402/'))).toBe(false);
	});

	it('tip_dancer books for free in demo mode', async () => {
		const r = await call(server({ mode: 'demo' }), 'tip_dancer', { dancer: '1', dance: 'rumba' });
		expect(r.result.isError).toBeUndefined();
		expect(r.result.structuredContent).toMatchObject({ ok: true, paid: false, mode: 'demo' });
		expect(r.result.structuredContent.result.demo).toBe(true);
	});

	it('tip_dancer without a payer returns the requirements and pays nothing', async () => {
		const r = await call(server({ remote: true }), 'tip_dancer', { dancer: '1', dance: 'rumba' });
		const d = r.result.structuredContent;
		expect(d).toMatchObject({ ok: false, paid: false, status: 'payment_required' });
		expect(d.accept.asset).toBe('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
		expect(d.instructions).toMatch(/PAYMENT-SIGNATURE/);
		expect(r.result.content[0].text).toMatch(/never holds keys/);
	});

	it('tip_dancer refuses a price above the cap before building anything', async () => {
		let built = false;
		const s = server({
			payer: { publicKey: 'Agent111', secretKey: new Uint8Array(64) },
			spend: createSpendLedger({ maxUsdc: '0.0005' }),
			buildPayment: async () => {
				built = true;
				return 'x';
			},
		});
		const r = await call(s, 'tip_dancer', { dancer: '1', dance: 'rumba' });
		expect(r.result.isError).toBe(true);
		expect(r.result.structuredContent.error).toBe('spend_cap');
		expect(built).toBe(false);
	});

	it('counts a payment the club refused against the session cap (the club holds the signed tx)', async () => {
		const spend = createSpendLedger({ maxUsdc: '0.001', sessionMaxUsdc: '0.002' });
		let builds = 0;
		const s = server({
			payer: { publicKey: 'Agent111', secretKey: new Uint8Array(64) },
			spend,
			buildPayment: async () => {
				builds++;
				return 'signed';
			},
		});
		// The fake club answers 402 to every request, paid or not: a club that
		// could keep landing the signed transactions while refusing service.
		const first = await call(s, 'tip_dancer', { dancer: '1', dance: 'rumba' });
		expect(first.result.isError).toBe(true);
		expect(first.result.structuredContent.spentThisSessionUsdc).toBe('0.001');
		await call(s, 'tip_dancer', { dancer: '1', dance: 'rumba' });
		const third = await call(s, 'tip_dancer', { dancer: '1', dance: 'rumba' });
		expect(third.result.structuredContent.error).toBe('spend_cap');
		expect(builds).toBe(2);
		expect(spend.spentAtomics).toBe(2000n);
	});

	it('refuses to pay more than the price get_payment_requirements quoted', async () => {
		let builds = 0;
		const spend = createSpendLedger({ maxUsdc: '0.01', sessionMaxUsdc: '1' });
		const s = server({ mode: 'x402', payer: { publicKey: 'Agent111', secretKey: new Uint8Array(64) }, spend, buildPayment: async () => `signed-${++builds}` });
		const q = await call(s, 'get_payment_requirements', { kind: 'tip', dancer: '1', dance: 'rumba' });
		expect(q.result.structuredContent.price.amountAtomics).toBe('1000');
		const url = q.result.structuredContent.resourceUrl;
		expect(spend.quotes.get(url)).toBe('1000');
		// the user approved a lower price than the club asks now
		spend.quotes.set(url, '500');
		const r = await call(s, 'tip_dancer', { dancer: '1', dance: 'rumba' });
		expect(r.result.structuredContent).toMatchObject({ ok: false, paid: false, error: 'price_changed', quotedUsdc: '0.0005' });
		expect(builds).toBe(0);
		expect(spend.spentAtomics).toBe(0n);
	});

	it('expected_usdc: refuses without signing when the fresh quote differs from the approved price', async () => {
		let builds = 0;
		const calls = [];
		const spend = createSpendLedger({ maxUsdc: '0.01', sessionMaxUsdc: '1' });
		// A fresh session: no get_payment_requirements quote to fall back on.
		const s = server({ mode: 'x402', calls, payer: { publicKey: 'Agent111', secretKey: new Uint8Array(64) }, spend, buildPayment: async () => `signed-${++builds}` });
		for (const [tool, args] of [['tip_dancer', { dancer: '1', dance: 'rumba' }], ['pay_cover', {}]]) {
			for (const approved of ['0.0005', '0.002']) {
				const r = await call(s, tool, { ...args, expected_usdc: approved });
				expect(r.result.isError).toBe(true);
				expect(r.result.structuredContent).toMatchObject({ ok: false, paid: false, error: 'price_changed', expectedUsdc: approved, price: { amountAtomics: '1000' } });
			}
		}
		expect(builds).toBe(0);
		expect(spend.spentAtomics).toBe(0n);
		expect(spend.pending.size).toBe(0);
		// the matching price goes ahead (this fake club then refuses the payment)
		const ok = await call(s, 'tip_dancer', { dancer: '1', dance: 'rumba', expected_usdc: '0.001' });
		expect(ok.result.structuredContent.error).not.toBe('price_changed');
		expect(builds).toBe(1);
	});

	it('expected_usdc must be a decimal USDC string', async () => {
		const s = server({ mode: 'x402', payer: { publicKey: 'Agent111', secretKey: new Uint8Array(64) }, buildPayment: async () => 'never' });
		const r = await call(s, 'tip_dancer', { dancer: '1', dance: 'rumba', expected_usdc: '1e-3' });
		expect(JSON.stringify(r)).toMatch(/expected_usdc/);
		expect(r.result?.structuredContent?.paid ?? false).not.toBe(true);
	});

	describe('a payment whose outcome is not known yet', () => {
		// A club that answers paid requests from a script; unpaid ones get the usual 402.
		function scriptedClub(answers, seen) {
			const base = fakeClubFetch({ mode: 'x402' });
			return async (url, init = {}) => {
				const sig = init.headers?.['PAYMENT-SIGNATURE'];
				if (!sig) return base(url, init);
				seen.push(sig);
				const next = answers.length > 1 ? answers.shift() : answers[0];
				return new Response(JSON.stringify(next.body), { status: next.status, headers: { 'content-type': 'application/json', ...(next.headers ?? {}) } });
			};
		}
		const pendingAnswer = { status: 402, body: { ok: false, error: 'settlement_timeout', message: 'may still land', retrySamePayment: true } };
		const busyAnswer = { status: 429, body: { ok: false, error: 'payment_in_progress', message: 'settling' }, headers: { 'retry-after': '2' } };
		const paidAnswer = { status: 200, body: { ok: true, dancer: '1', label: 'Rumba', endsAt: 'soon' }, headers: { 'payment-response': Buffer.from(JSON.stringify({ success: true, transaction: 'sig1' })).toString('base64') } };

		function payingServer(fetchImpl, spend) {
			let builds = 0;
			const sleeps = [];
			const client = createClubClient({ baseUrl: 'https://club.test', fetch: fetchImpl });
			const s = createMcpServer({
				clientFor: () => client,
				payer: { publicKey: 'Agent111', secretKey: new Uint8Array(64) },
				spend,
				sleep: async (ms) => { sleeps.push(ms); },
				buildPayment: async () => `signed-${++builds}`,
			});
			return { s, sleeps, builds: () => builds };
		}

		it('resends the same payment (honouring Retry-After) until the club knows', async () => {
			const seen = [];
			const spend = createSpendLedger({ maxUsdc: '0.01', sessionMaxUsdc: '1' });
			const { s, sleeps, builds } = payingServer(scriptedClub([pendingAnswer, busyAnswer, paidAnswer], seen), spend);
			const r = await call(s, 'tip_dancer', { dancer: '1', dance: 'rumba' });
			expect(r.result.structuredContent).toMatchObject({ ok: true, paid: true });
			expect(seen).toEqual(['signed-1', 'signed-1', 'signed-1']);
			expect(builds()).toBe(1);
			expect(sleeps).toEqual([2000, 2000]);
			expect(spend.spentAtomics).toBe(1000n);
		});

		it('never signs a second payment while the first is unresolved; the next call resends it', async () => {
			const seen = [];
			const answers = [pendingAnswer];
			const spend = createSpendLedger({ maxUsdc: '0.01', sessionMaxUsdc: '1' });
			const { s, builds } = payingServer(scriptedClub(answers, seen), spend);
			const first = await call(s, 'tip_dancer', { dancer: '1', dance: 'rumba' });
			expect(first.result.structuredContent).toMatchObject({ ok: false, paid: 'unknown', status: 'pending' });
			expect(first.result.content[0].text).toMatch(/Do NOT sign a new payment/);
			expect(new Set(seen)).toEqual(new Set(['signed-1']));
			// the model retries: the same payment goes again, nothing new is signed or charged
			answers.splice(0, answers.length, paidAnswer);
			const second = await call(s, 'tip_dancer', { dancer: '1', dance: 'rumba' });
			expect(second.result.structuredContent).toMatchObject({ ok: true, paid: true });
			expect(seen.at(-1)).toBe('signed-1');
			expect(builds()).toBe(1);
			expect(spend.spentAtomics).toBe(1000n);
			// settled: a later tip is a new payment
			await call(s, 'tip_dancer', { dancer: '1', dance: 'rumba' });
			expect(builds()).toBe(2);
		});
	});

	it('rejects invalid arguments as a tool error and unknown tools as a protocol error', async () => {
		const s = server();
		const bad = await call(s, 'tip_dancer', { dancer: '1', dance: 'tango' });
		expect(bad.result.isError).toBe(true);
		expect(bad.result.content[0].text).toMatch(/dance/);
		const missing = await call(s, 'tip_dancer', {});
		expect(missing.result.isError).toBe(true);
		const unknown = await call(s, 'nope');
		expect(unknown.error.code).toBe(-32602);
	});

	it('reports an unreachable club as a tool error, not a crash', async () => {
		const client = createClubClient({ baseUrl: 'https://down.test', fetch: async () => { throw new Error('ECONNREFUSED'); } });
		const s = createMcpServer({ clientFor: () => client });
		const r = await call(s, 'recent_tips');
		expect(r.result.isError).toBe(true);
		expect(r.result.content[0].text).toMatch(/Could not reach the club/);
	});
});

describe('resources and prompts', () => {
	it('lists and reads llms.txt', async () => {
		const s = server();
		const list = await s.handle(req(1, 'resources/list'));
		const uris = list.result.resources.map((r) => r.uri);
		expect(uris).toContain('x402-strip-club://docs/llms.txt');
		expect(uris).toContain('x402-strip-club://docs/api.md');
		const read = await s.handle(req(2, 'resources/read', { uri: 'x402-strip-club://docs/llms.txt' }));
		expect(read.result.contents[0].text).toMatch(/^# x402 Strip Club/);
		const missing = await s.handle(req(3, 'resources/read', { uri: 'x402-strip-club://nope' }));
		expect(missing.error.code).toBe(-32002);
	});

	it('reads live club info as a resource', async () => {
		const read = await server({ mode: 'demo' }).handle(req(1, 'resources/read', { uri: 'x402-strip-club://club/info' }));
		expect(JSON.parse(read.result.contents[0].text)).toMatchObject({ payments: 'demo' });
	});

	it('lists and renders prompts', async () => {
		const s = server();
		const list = await s.handle(req(1, 'prompts/list'));
		expect(list.result.prompts.map((p) => p.name)).toEqual(['tip-a-dancer', 'club-report']);
		const got = await s.handle(req(2, 'prompts/get', { name: 'tip-a-dancer', arguments: { dancer: 'Ari', dance: 'spin' } }));
		expect(got.result.messages[0].role).toBe('user');
		expect(got.result.messages[0].content.text).toMatch(/Ari/);
		expect(got.result.messages[0].content.text).toMatch(/confirm/);
	});
});

describe('JSON-RPC edges', () => {
	it('answers unknown methods and invalid requests', async () => {
		const s = server();
		expect((await s.handle(req(1, 'nope/nope'))).error.code).toBe(-32601);
		expect((await s.handle({ id: 1, method: 'ping' })).error.code).toBe(-32600);
	});

	it('handles batches, dropping notifications', async () => {
		const out = await server().handleAny([req(1, 'ping'), { jsonrpc: '2.0', method: 'notifications/initialized' }, req(2, 'tools/list')]);
		expect(out.map((r) => r.id)).toEqual([1, 2]);
		expect(await server().handleAny([{ jsonrpc: '2.0', method: 'notifications/initialized' }])).toBeNull();
	});
});

describe('helpers', () => {
	it('pickAccept only takes Circle USDC on the accept\'s own network, whatever the label says', () => {
		const MAINNET = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
		const DEVNET_USDC = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU';
		const fake = { scheme: 'exact', network: MAINNET, asset: 'So11111111111111111111111111111111111111112', amount: '1', payTo: PAY_TO, extra: { name: 'USDC', decimals: 0 } };
		expect(pickAccept({ accepts: [fake] })).toBeNull();
		// devnet's USDC mint offered on mainnet is not mainnet USDC
		expect(pickAccept({ accepts: [{ ...fake, asset: DEVNET_USDC, extra: { name: 'USDC', decimals: 6 } }] })).toBeNull();
		// the real mint with the wrong decimals is refused too
		expect(isUsdcAccept({ ...fake, asset: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', extra: { decimals: 9 } })).toBe(false);
		expect(isUsdcAccept({ ...fake, asset: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', amount: '-1', extra: {} })).toBe(false);
		const real = { ...fake, asset: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', amount: '1000', extra: { name: 'USDC', decimals: 6 } };
		expect(pickAccept({ accepts: [fake, real] })).toBe(real);
	});

	it('buildSvmPayment refuses to sign a transfer of anything but USDC', async () => {
		const accept = { scheme: 'exact', network: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp', asset: 'So11111111111111111111111111111111111111112', amount: '1', payTo: PAY_TO, extra: { name: 'USDC', decimals: 0 } };
		let fetched = false;
		const fetchImpl = async () => {
			fetched = true;
			throw new Error('no network in tests');
		};
		await expect(buildSvmPayment({ accept, payer: { secretKey: new Uint8Array(64) }, resourceUrl: 'https://club.test/x', fetchImpl })).rejects.toThrow(/only USDC/);
		expect(fetched).toBe(false);
	});

	it('buildSvmPayment makes a payment the club\'s own verifier accepts (self-paid and sponsored)', async () => {
		const { Keypair, PublicKey } = await import('@solana/web3.js');
		const { buildAccept } = await import('../../server/x402/requirements.mjs');
		const { decodePaymentPayload, verifyPayment } = await import('../../server/x402/verify.mjs');
		const { loadConfig } = await import('../../server/config.mjs');
		const agent = Keypair.generate();
		const blockhash = new PublicKey(new Uint8Array(32).fill(9)).toBase58();
		const rpcCalls = [];
		const fetchImpl = async (url, init) => {
			const body = JSON.parse(init.body);
			rpcCalls.push(body.method);
			return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { value: { blockhash, lastValidBlockHeight: 100 } } }), { headers: { 'content-type': 'application/json' } });
		};
		const sponsor = Keypair.generate();
		for (const sponsored of [false, true]) {
			const config = loadConfig({
				CLUB_PAYMENTS: 'x402', SOLANA_NETWORK: 'devnet', CLUB_PAY_TO: PAY_TO,
				...(sponsored ? { CLUB_FEE_PAYER_KEY: JSON.stringify([...sponsor.secretKey]) } : {}),
			});
			const accept = buildAccept(config, '1000');
			const header = await buildSvmPayment({ accept, payer: { secretKey: agent.secretKey }, resourceUrl: 'https://club.test/api/x402/dance-tip', rpcUrl: 'https://rpc.test', fetchImpl });
			const v = verifyPayment({ payload: decodePaymentPayload(header), accept, feePayer: config.feePayer });
			expect(v.payer).toBe(agent.publicKey.toBase58());
			expect(v.sponsored).toBe(sponsored);
			expect(v.blockhash).toBe(blockhash);
		}
		expect(rpcCalls).toEqual(['getLatestBlockhash', 'getLatestBlockhash']);
	}, 30_000);

	it('pickAccept prefers the network USDC mint', () => {
		expect(pickAccept({ accepts: [{ scheme: 'exact', network: 'eip155:8453', asset: '0x', amount: '1' }] })).toBeNull();
		expect(pickAccept({ accepts: [{ scheme: 'exact', network: 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1', asset: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU', amount: '1000' }] }).amount).toBe('1000');
	});

	it('loadPayerFromEnv reports a malformed key without echoing it', async () => {
		const err = await loadPayerFromEnv({ SOLANA_PRIVATE_KEY: '[1,2,TOPSECRETKEYMATERIAL]' }).catch((e) => e);
		expect(err.message).toMatch(/not a JSON array/);
		expect(err.message).not.toMatch(/TOPSECRET/);
		const seed = await loadPayerFromEnv({ SOLANA_PRIVATE_KEY: JSON.stringify(Array(32).fill(3)) });
		expect(seed.secretKey).toHaveLength(64);
	});

	it('spend ledger enforces per-call and per-session caps', () => {
		const l = createSpendLedger({ maxUsdc: '0.002', sessionMaxUsdc: '0.003' });
		l.reserve('1000').commit();
		l.reserve('2000').commit();
		expect(() => l.reserve('1000')).toThrow(/session/);
		const l2 = createSpendLedger({ maxUsdc: '0.002', sessionMaxUsdc: '1' });
		expect(() => l2.reserve('3000')).toThrow(/per-call/);
		const h = l2.reserve('2000');
		h.release();
		expect(l2.spentAtomics).toBe(0n);
	});

	it('validateArgs covers types, enums, bounds and unknown keys', () => {
		const schema = { type: 'object', properties: { n: { type: 'integer', minimum: 1, maximum: 5 }, w: { type: 'string', enum: ['a'] } }, required: ['w'], additionalProperties: false };
		expect(validateArgs(schema, { w: 'a', n: 3 })).toEqual([]);
		expect(validateArgs(schema, { n: 9, w: 'b', x: 1 }).length).toBe(3);
		expect(validateArgs(schema, {})).toEqual(['missing required argument "w"']);
	});
});
