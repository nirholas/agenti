// The store contract (server/store/index.mjs), run against the memory store
// and, when CLUB_TEST_DATABASE_URL (CI) or TEST_DATABASE_URL points at a
// scratch Postgres database, the Postgres store too. Both must answer
// identically.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createMemoryStore } from '../../server/store/memory.mjs';

const tip = (n, extra = {}) => ({
	ticket_id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
	dancer: '1',
	dance: 'rumba',
	clip: 'rumba',
	label: 'Rumba',
	payer: 'Payer1111111111111111111111111111111111111',
	network: 'solana:test',
	amount_atomics: '1000',
	asset: 'Mint',
	transaction: `sig${n}-${Math.random()}`,
	started_at: new Date(),
	ends_at: new Date(Date.now() + 14_000),
	demo: false,
	...extra,
});

const DATABASE_URL = process.env.CLUB_TEST_DATABASE_URL || process.env.TEST_DATABASE_URL;
const targets = [['memory', async () => createMemoryStore()]];
if (DATABASE_URL) {
	targets.push(['postgres', async () => {
		const { createPostgresStore } = await import('../../server/store/postgres.mjs');
		return createPostgresStore({ url: DATABASE_URL });
	}]);
}

describe.each(targets)('%s store', (_kind, make) => {
	let store;
	beforeAll(async () => {
		store = await make();
		await store.init();
	});
	afterAll(() => store.close());

	it('records tips, lists newest first and notifies listeners', async () => {
		const seen = [];
		const off = store.onTip((t) => seen.push(t.ticket_id));
		const a = await store.insertTip(tip(1));
		const b = await store.insertTip(tip(2, { dancer: '2', amount_atomics: '3000' }));
		await new Promise((r) => setTimeout(r, 50));
		off();
		expect(a.ticket_id).toBe(tip(1).ticket_id);
		expect(typeof a.created_at).toBe('string');
		expect(seen).toEqual(expect.arrayContaining([a.ticket_id, b.ticket_id]));
		const list = await store.listTips({ limit: 2 });
		expect(list.map((t) => t.ticket_id)).toEqual([b.ticket_id, a.ticket_id]);
		expect((await store.listTips({ dancer: '2' })).every((t) => t.dancer === '2')).toBe(true);
	});

	it('totals per dancer, all time and windowed', async () => {
		const all = await store.tipTotals();
		const two = all.find((r) => r.dancer === '2');
		expect(BigInt(two.total_atomics)).toBeGreaterThanOrEqual(3000n);
		const future = await store.tipTotals({ since: new Date(Date.now() + 60_000) });
		expect(future).toEqual([]);
		expect(await store.countTipsByPayer(tip(1).payer)).toBeGreaterThanOrEqual(2);
	});

	it('keeps the agent flag and counts agent tips per dancer', async () => {
		const before = (await store.tipTotals()).find((r) => r.dancer === '3')?.agent_tip_count ?? 0;
		const human = await store.insertTip(tip(3, { dancer: '3' }));
		const bot = await store.insertTip(tip(4, { dancer: '3', agent: true }));
		expect(human.agent).toBe(false);
		expect(bot.agent).toBe(true);
		const listed = await store.listTips({ dancer: '3', limit: 2 });
		expect(listed.map((t) => t.agent)).toEqual([true, false]);
		const all = (await store.tipTotals()).find((r) => r.dancer === '3');
		expect(all.agent_tip_count).toBe(before + 1);
		const windowed = (await store.tipTotals({ since: new Date(Date.now() - 60_000) })).find((r) => r.dancer === '3');
		expect(windowed.agent_tip_count).toBeGreaterThanOrEqual(1);
		expect(windowed.agent_tip_count).toBeLessThanOrEqual(windowed.tip_count);
	});

	it('reserves a payment exactly once and moves it through its states', async () => {
		const signature = `res-${Math.random()}`;
		const [r1, r2] = await Promise.all([
			store.reservePayment({ signature, route: 'tip', payer: 'p', amount_atomics: '1000', network: 'n' }),
			store.reservePayment({ signature, route: 'tip', payer: 'p', amount_atomics: '1000', network: 'n' }),
		]);
		expect([r1.reserved, r2.reserved].filter(Boolean)).toHaveLength(1);
		expect((await store.getPayment(signature)).status).toBe('pending');
		expect(await store.updatePaymentStatus(signature, 'settled', 'failed')).toBe(false);
		expect(await store.updatePaymentStatus(signature, 'pending', 'timeout')).toBe(true);
		expect(await store.updatePaymentStatus(signature, ['pending', 'timeout'], 'settled')).toBe(true);
		expect(await store.releasePayment(signature)).toBe(false);
		const other = `rel-${Math.random()}`;
		await store.reservePayment({ signature: other, route: 'cover' });
		expect(await store.releasePayment(other)).toBe(true);
		expect(await store.getPayment(other)).toBeNull();
	});

	it('exclusivePayer: one pending payment per payer, other payers and stale rows do not block', async () => {
		const payer = `payer-${Math.random()}`;
		const sig = (n) => `ex-${n}-${payer}`;
		const first = await store.reservePayment({ signature: sig(1), route: 'tip', payer, exclusivePayer: true });
		expect(first.reserved).toBe(true);
		const [a, b] = await Promise.all([
			store.reservePayment({ signature: sig(2), route: 'tip', payer, exclusivePayer: true }),
			store.reservePayment({ signature: sig(3), route: 'tip', payer, exclusivePayer: true }),
		]);
		expect(a).toEqual({ reserved: false, payment: null, busy: true });
		expect(b.busy).toBe(true);
		// a replay of the in-flight signature is still reported as that payment
		const again = await store.reservePayment({ signature: sig(1), route: 'tip', payer, exclusivePayer: true });
		expect(again.reserved).toBe(false);
		expect(again.payment.status).toBe('pending');
		// without the flag (self-paid) nothing blocks
		expect((await store.reservePayment({ signature: sig(4), route: 'tip', payer })).reserved).toBe(true);
		await store.releasePayment(sig(4));
		// a pending row older than staleBefore does not count
		const later = new Date(Date.now() + 60_000);
		expect((await store.reservePayment({ signature: sig(5), route: 'tip', payer, exclusivePayer: true, staleBefore: later })).reserved).toBe(true);
		await store.releasePayment(sig(5));
		// once it settles the payer is free again
		expect(await store.updatePaymentStatus(sig(1), 'pending', 'settled')).toBe(true);
		expect((await store.reservePayment({ signature: sig(6), route: 'tip', payer, exclusivePayer: true })).reserved).toBe(true);
		// a released reservation frees the payer too
		expect(await store.releasePayment(sig(6))).toBe(true);
		expect((await store.reservePayment({ signature: sig(7), route: 'tip', payer, exclusivePayer: true })).reserved).toBe(true);
	});

	it('lists, counts and prunes payments by status and age', async () => {
		const payer = `sweep-${Math.random()}`;
		const sig = (n) => `sw-${n}-${payer}`;
		for (const n of [1, 2, 3]) await store.reservePayment({ signature: sig(n), route: 'tip', payer });
		await store.updatePaymentStatus(sig(1), 'pending', 'timeout');
		await store.updatePaymentStatus(sig(2), 'pending', 'failed');
		await store.updatePaymentStatus(sig(3), 'pending', 'failed');
		const future = new Date(Date.now() + 60_000);
		const timeouts = await store.listPayments({ status: 'timeout', updatedBefore: future, limit: 1000 });
		expect(timeouts.map((p) => p.signature)).toContain(sig(1));
		expect((await store.listPayments({ status: 'timeout', updatedBefore: new Date(0) })).map((p) => p.signature)).not.toContain(sig(1));
		expect(await store.countPayments({ payer, status: 'failed', since: new Date(Date.now() - 60_000) })).toBe(2);
		expect(await store.countPayments({ payer, status: 'failed', since: future })).toBe(0);
		// pruning by status and age leaves everything else alone
		expect(await store.prunePayments({ before: new Date(0), statuses: ['failed'] })).toBe(0);
		const removed = await store.prunePayments({ before: future, statuses: ['failed'] });
		expect(removed).toBeGreaterThanOrEqual(2);
		expect(await store.getPayment(sig(2))).toBeNull();
		expect((await store.getPayment(sig(1))).status).toBe('timeout');
	});

	it('bans', async () => {
		const wallet = `W${Math.random()}`;
		await store.addBan({ wallet, reason: 'r1' });
		await store.addBan({ wallet, reason: 'r2' });
		expect((await store.findBan(wallet)).reason).toBe('r2');
		expect((await store.listBans()).filter((b) => b.wallet === wallet)).toHaveLength(1);
		expect(await store.removeBan(wallet)).toBe(true);
		expect(await store.findBan(wallet)).toBeNull();
	});
});
