// src/static-api/: the club API answered inside the browser for the static
// demo. Same shapes as docs/api.md, demo payments, a room shared across tabs
// through BroadcastChannel and tips kept in localStorage.

import { describe, it, expect, afterEach, vi } from 'vitest';
import { createStaticApi, TIPS_KEY } from '../../src/static-api/api.js';

const BASE = 'https://nirholas.github.io/x402-strip-club/demo/';

function memStorage() {
	const m = new Map();
	return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), _m: m };
}

/** Two "tabs" on one in-process bus, standing in for BroadcastChannel. */
function busPair() {
	const ends = [];
	const make = () => {
		const listeners = [];
		const end = {
			postMessage: (data) => { for (const other of ends) if (other !== end) other._deliver(data); },
			addEventListener: (_t, fn) => listeners.push(fn),
			_deliver: (data) => { for (const fn of listeners) fn({ data: structuredClone(data) }); },
			close() {},
		};
		ends.push(end);
		return end;
	};
	return [make(), make()];
}

function api(opts = {}) {
	let n = 0;
	const clock = { t: Date.parse('2026-12-14T20:00:00Z') };
	const a = createStaticApi({ storage: memStorage(), now: () => clock.t, id: () => `id${++n}`, ...opts });
	const call = async (method, path, body) => {
		const [route, qs = ''] = path.split('?');
		const req = new Request(`${BASE}api/${route}${qs ? `?${qs}` : ''}`, {
			method, body: body ? JSON.stringify(body) : undefined, headers: body ? { 'content-type': 'application/json' } : {},
		});
		const res = await a.handle(req, route);
		return { status: res.status, headers: res.headers, body: res.status === 204 ? null : await res.json() };
	};
	return { a, call, clock };
}

describe('static API routes', () => {
	it('serves a demo, static ClubConfig with the three dancers', async () => {
		const { call } = api();
		const { status, body } = await call('GET', 'club/config');
		expect(status).toBe(200);
		expect(body.payments).toBe('demo');
		expect(body.static).toBe(true);
		expect(body.payTo).toBeNull();
		expect(body.prices).toEqual({ tip: '1000', cover: '10000' });
		expect(body.dancers.map((d) => d.name)).toEqual(['Nyx', 'Ari', 'Sable']);
		const health = await call('GET', 'health');
		expect(health.body).toMatchObject({ ok: true, payments: 'demo', network: 'mainnet', store: 'memory' });
	});

	it('sends CORS and exposes the payment headers', async () => {
		const { headers } = await api().call('GET', 'club/tips');
		expect(headers.get('access-control-allow-origin')).toBe('*');
		expect(headers.get('access-control-expose-headers')).toContain('PAYMENT-RESPONSE');
	});

	it('sells a dance for free in demo mode and records the tip', async () => {
		const { call } = api();
		const tip = await call('GET', 'x402/dance-tip?dancer=2&dance=hiphop');
		expect(tip.status).toBe(200);
		expect(tip.body).toMatchObject({
			ok: true, dancer: '2', dance: 'hiphop', label: 'Hip Hop', demo: true, payer: null,
			amountAtomics: '1000', network: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp', durationSec: 12, track: 'hiphop',
		});
		expect(tip.body.ticketId).toMatch(/^demo_/);

		const { body } = await call('GET', 'club/tips?limit=5');
		expect(body.tips).toHaveLength(1);
		expect(body.tips[0]).toMatchObject({
			ticket_id: tip.body.ticketId, dancer: '2', dance: 'hiphop', amount_atomics: '1000',
			agent: false, demo: true, durationSec: 12, track: 'hiphop', transaction: null,
		});
		expect(body.tips[0].created_at).toBe('2026-12-14T20:00:00.000Z');
	});

	it('carries the choreography of sequence and pole routines', async () => {
		const { call } = api();
		await call('GET', 'x402/dance-tip?dancer=1&dance=combo');
		await call('GET', 'x402/dance-tip?dancer=1&dance=twerk');
		const { body } = await call('GET', 'club/tips');
		expect(body.tips[0].pole).toBe(true);
		expect(body.tips[1].sequence.length).toBeGreaterThan(1);
	});

	it('rejects bad input with the contract error shape', async () => {
		const { call } = api();
		const badDancer = await call('GET', 'x402/dance-tip?dancer=7&dance=hiphop');
		expect(badDancer.status).toBe(400);
		expect(badDancer.body).toMatchObject({ ok: false, error: 'unknown_dancer' });
		expect(badDancer.body.message).toBeTruthy();
		expect((await call('GET', 'x402/dance-tip?dancer=1&dance=moonwalk')).body.error).toBe('unknown_dance');
		expect((await call('GET', 'club/tips?limit=500')).status).toBe(400);
		expect((await call('GET', 'club/leaderboard?window=year')).status).toBe(400);
		expect((await call('GET', 'nope')).status).toBe(404);
		expect((await call('POST', 'club/tips')).status).toBe(405);
		const checkout = await call('POST', 'x402-checkout?action=prepare', {});
		expect(checkout.status).toBe(400);
		expect(checkout.body.error).toBe('demo_mode');
	});

	it('ranks the leaderboard by total, one row per dancer, within the window', async () => {
		const { call, clock } = api();
		await call('GET', 'x402/dance-tip?dancer=3&dance=rumba');
		clock.t += 2 * 3600e3;
		await call('GET', 'x402/dance-tip?dancer=2&dance=rumba');
		await call('GET', 'x402/dance-tip?dancer=2&dance=silly');

		const day = await call('GET', 'club/leaderboard?window=day');
		expect(day.body.window).toBe('day');
		expect(day.body.rows.map((r) => [r.dancer, r.total_atomics, r.tip_count])).toEqual([
			['2', '2000', 2], ['3', '1000', 1], ['1', '0', 0],
		]);
		expect(day.body.rows[0]).toMatchObject({ display_name: 'Ari', agent_tip_count: 0, unpaid_atomics: '0' });

		const hour = await call('GET', 'club/leaderboard?window=hour');
		expect(hour.body.rows.map((r) => r.total_atomics)).toEqual(['2000', '0', '0']);
	});

	it('issues a demo cover pass for the night', async () => {
		const { call } = api();
		const { status, body } = await call('GET', 'x402/club-cover');
		expect(status).toBe(200);
		expect(body).toMatchObject({ ok: true, admitted: true, banned: false, tier: 'newcomer', visits: 0, demo: true, payer: null, amountAtomics: '10000' });
		expect(Date.parse(body.expiresAt) - Date.parse(body.issuedAt)).toBe(6 * 3600e3);
	});

	it('marks a free door', async () => {
		const { body } = await api({ config: { prices: { tip: '1000', cover: '0' } } }).call('GET', 'x402/club-cover');
		expect(body.free).toBe(true);
	});
});

describe('the room', () => {
	it('persists tips in storage so a reload (a new instance) still has them', async () => {
		const storage = memStorage();
		const first = api({ storage });
		await first.call('GET', 'x402/dance-tip?dancer=1&dance=thriller');
		expect(JSON.parse(storage.getItem(TIPS_KEY))).toHaveLength(1);
		const reloaded = api({ storage });
		const { body } = await reloaded.call('GET', 'club/tips');
		expect(body.tips.map((t) => t.dance)).toEqual(['thriller']);
	});

	it('survives corrupt storage', async () => {
		const storage = memStorage();
		storage.setItem(TIPS_KEY, '{not json');
		const { body } = await api({ storage }).call('GET', 'club/tips');
		expect(body.tips).toEqual([]);
	});

	it('pushes a tip to its own subscribers and to the other tab', async () => {
		const [busA, busB] = busPair();
		const storage = memStorage();
		const tabA = api({ storage, channel: busA });
		const tabB = api({ storage, channel: busB });
		const seenA = [];
		const seenB = [];
		tabA.a.subscribe((event, data) => seenA.push([event, data]));
		tabB.a.subscribe((event, data) => seenB.push([event, data]));
		await tabA.call('GET', 'x402/dance-tip?dancer=3&dance=capoeira');
		expect(seenA.filter(([e]) => e === 'tip')).toHaveLength(1);
		expect(seenB.filter(([e]) => e === 'tip').map(([, row]) => row.dance)).toEqual(['capoeira']);
	});

	it('counts viewers across tabs and forgets them after 30s', async () => {
		const [busA, busB] = busPair();
		const tabA = api({ channel: busA });
		const tabB = api({ channel: busB });
		const a = await tabA.call('POST', 'club/presence', { session: 'viewer-a' });
		expect(a.body).toEqual({ count: 1, counted: true });
		const b = await tabB.call('POST', 'club/presence', { session: 'viewer-b' });
		expect(b.body.count).toBe(2);
		expect(tabA.a.presenceCount()).toBe(2);
		tabA.clock.t += 31_000;
		expect(tabA.a.presenceCount()).toBe(1);
	});
});

describe('installStaticApi', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	});

	async function install() {
		vi.resetModules();
		vi.stubEnv('BASE_URL', './');
		vi.stubGlobal('document', { baseURI: BASE });
		const native = vi.fn(async () => new Response('network'));
		class NativeES { constructor(url) { this.url = url; this.native = true; } }
		const win = {
			fetch: native,
			EventSource: NativeES,
			location: { href: BASE, origin: new URL(BASE).origin },
			document: { baseURI: BASE },
			localStorage: memStorage(),
			BroadcastChannel: undefined,
			addEventListener() {},
		};
		const { installStaticApi } = await import('../../src/static-api/index.js');
		installStaticApi({ win });
		return { win, native, NativeES };
	}

	it('answers same-origin /api/ requests under the base and passes the rest through', async () => {
		const { win, native } = await install();
		const cfg = await (await win.fetch('api/club/config')).json();
		expect(cfg.static).toBe(true);
		const tip = await (await win.fetch(new Request(`${BASE}api/x402/dance-tip?dancer=1&dance=silly`))).json();
		expect(tip.demo).toBe(true);
		expect(native).not.toHaveBeenCalled();

		await win.fetch('https://three.ws/avatars/default.glb');
		await win.fetch(`${BASE}club/venue/club-venue.glb`);
		// /api/ outside the base path belongs to someone else.
		await win.fetch('https://nirholas.github.io/api/club/config');
		expect(native).toHaveBeenCalledTimes(3);
	});

	it('turns the tips stream into a local event source', async () => {
		const { win, NativeES } = await install();
		const es = new win.EventSource(`${BASE}api/club/tips/stream`);
		expect(es.native).toBeUndefined();
		const events = [];
		await new Promise((resolve) => {
			es.addEventListener('hello', () => events.push('hello'));
			es.addEventListener('tip', (e) => { events.push(JSON.parse(e.data).dance); resolve(); });
			es.onopen = () => {
				events.push('open');
				setTimeout(() => win.fetch('api/x402/dance-tip?dancer=2&dance=rumba'), 0);
			};
		});
		expect(events).toEqual(['open', 'hello', 'rumba']);
		es.close();
		expect(es.readyState).toBe(2);
		const other = new win.EventSource('https://elsewhere.example/stream');
		expect(other).toBeInstanceOf(NativeES);
	});
});

describe('presence handshake', () => {
	it('a newly opened tab learns the viewers already in the room', async () => {
		const ends = [];
		const make = () => {
			const listeners = [];
			const end = {
				postMessage: (data) => { for (const o of ends) if (o !== end) o._deliver(data); },
				addEventListener: (_t, fn) => listeners.push(fn),
				_deliver: (data) => { for (const fn of listeners) fn({ data }); },
			};
			ends.push(end);
			return end;
		};
		const t = Date.parse('2026-12-14T20:00:00Z');
		const first = createStaticApi({ channel: make(), now: () => t });
		await first.handle(new Request(`${BASE}api/club/presence`, { method: 'POST', body: JSON.stringify({ session: 'early' }) }), 'club/presence');
		const late = createStaticApi({ channel: make(), now: () => t });
		expect(late.presenceCount()).toBe(1);
		const res = await late.handle(new Request(`${BASE}api/club/presence`, { method: 'POST', body: JSON.stringify({ session: 'late' }) }), 'club/presence');
		expect((await res.json()).count).toBe(2);
	});
});
