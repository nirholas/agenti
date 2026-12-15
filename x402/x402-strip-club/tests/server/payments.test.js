// The x402 flow end to end over HTTP: 402 shape, paying with real signed
// transactions, replay, sponsored fees, failures, the door, the checkout
// helpers. Solana is a fake RPC; everything else is the real server.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Keypair, VersionedTransaction } from '@solana/web3.js';

import { encodeBase58 } from '../../server/base58.mjs';
import { decodeHeader } from '../../server/x402/requirements.mjs';
import { verifyEd25519 } from '../../server/x402/ed25519.mjs';
import { NETWORKS } from '../../shared/networks.js';
import { createMemoryStore } from '../../server/store/memory.mjs';
import { FEE_PAYER, PAY_TO, buildPaymentTx, call, openStream, paymentHeader, startApp, x402Env } from './_helpers.js';

const TIP = '/api/x402/dance-tip?dancer=1&dance=rumba';

function pay(t, path, header, name = 'PAYMENT-SIGNATURE') {
	return call(t.base, path, { headers: { [name]: header } });
}

describe('x402, self-paid fees', () => {
	let t;
	const buyer = Keypair.generate();
	beforeEach(async () => {
		t = await startApp({ env: x402Env() });
	});
	afterEach(() => t.close());

	it('answers 402 with PAYMENT-REQUIRED equal to the body', async () => {
		const r = await call(t.base, TIP);
		expect(r.status).toBe(402);
		const header = decodeHeader(r.headers.get('payment-required'));
		expect(header).toEqual({
			x402Version: 2,
			error: 'payment_required',
			resource: { url: `${t.base}${TIP}`, description: expect.stringContaining('x402 Strip Club'), mimeType: 'application/json' },
			accepts: [{
				scheme: 'exact',
				network: NETWORKS.devnet.caip2,
				amount: '1000',
				asset: NETWORKS.devnet.usdcMint,
				payTo: PAY_TO.publicKey.toBase58(),
				maxTimeoutSeconds: 60,
				extra: { name: 'USDC', decimals: 6, selfPay: true },
			}],
		});
		const { ok, ...body } = r.body;
		expect(ok).toBe(false);
		expect(body).toEqual(header);
		const cover = await call(t.base, '/api/x402/club-cover');
		expect(cover.status).toBe(402);
		expect(decodeHeader(cover.headers.get('payment-required')).accepts[0].amount).toBe('10000');
		expect(t.app.metrics.get('payments_failed_total', { reason: 'payment_required' })).toBe(0);
	});

	it('settles a valid payment, returns the ticket with a receipt and records the tip', async () => {
		const tx = buildPaymentTx({ buyer, accept: t.accept('tip') });
		const r = await pay(t, TIP, paymentHeader(tx, t.accept('tip')));
		expect(r.status).toBe(200);
		const sig = r.body.transaction;
		expect(r.body).toMatchObject({ ok: true, dancer: '1', dance: 'rumba', payer: buyer.publicKey.toBase58(), network: NETWORKS.devnet.caip2, amountAtomics: '1000', asset: NETWORKS.devnet.usdcMint });
		expect(r.body.demo).toBeUndefined();
		const receipt = decodeHeader(r.headers.get('payment-response'));
		expect(receipt).toEqual({ success: true, transaction: sig, network: NETWORKS.devnet.caip2, payer: buyer.publicKey.toBase58() });
		expect(r.headers.get('x-payment-response')).toBe(r.headers.get('payment-response'));
		expect(t.rpc.calls.simulate).toHaveLength(1);
		expect(t.rpc.calls.sendRaw[0]).toBe(Buffer.from(tx.serialize()).toString('base64'));
		expect((await t.store.getPayment(sig)).status).toBe('settled');
		const tips = await call(t.base, '/api/club/tips');
		expect(tips.body.tips[0]).toMatchObject({ transaction: sig, payer: buyer.publicKey.toBase58(), demo: false, amount_atomics: '1000' });
		expect(t.app.metrics.get('payments_settled_total')).toBe(1);

		// The same payment again is a replay, and is not sent twice.
		const again = await pay(t, TIP, paymentHeader(tx, t.accept('tip')));
		expect(again.status).toBe(402);
		expect(again.body.error).toBe('replayed');
		expect(again.body.retrySamePayment).toBeUndefined();
		expect(decodeHeader(again.headers.get('payment-required')).error).toBe('replayed');
		expect(t.rpc.calls.sendRaw).toHaveLength(1);
		expect(t.app.metrics.get('payments_failed_total', { reason: 'replayed' })).toBe(1);
	});

	it('accepts the legacy X-PAYMENT header', async () => {
		const tx = buildPaymentTx({ buyer, accept: t.accept('tip') });
		const r = await pay(t, TIP, paymentHeader(tx, t.accept('tip')), 'X-PAYMENT');
		expect(r.status).toBe(200);
	});

	it('rejects a tampered payment before touching the network', async () => {
		const tx = buildPaymentTx({ buyer, accept: t.accept('tip'), amount: '1' });
		const r = await pay(t, TIP, paymentHeader(tx, t.accept('tip')));
		expect(r.status).toBe(402);
		expect(r.body.error).toBe('wrong_amount');
		expect(r.body.message).toMatch(/1000/);
		expect(t.rpc.calls.simulate).toHaveLength(0);
		const junk = await pay(t, TIP, 'not base64!!');
		expect(junk.body.error).toBe('invalid_payload');
	});

	it('pays for one route only: a tip payment does not open the door', async () => {
		const tx = buildPaymentTx({ buyer, accept: t.accept('tip') });
		const r = await pay(t, '/api/x402/club-cover', paymentHeader(tx, t.accept('tip')));
		expect(r.status).toBe(402);
		expect(r.body.error).toBe('wrong_amount');
	});

	it('releases the reservation when simulation fails, so the same payment can be retried', async () => {
		t.rpc.state.simErr = { InstructionError: [2, { Custom: 1 }] };
		const tx = buildPaymentTx({ buyer, accept: t.accept('tip') });
		const header = paymentHeader(tx, t.accept('tip'));
		const r = await pay(t, TIP, header);
		expect(r.status).toBe(402);
		expect(r.body.error).toBe('insufficient_funds');
		expect(t.rpc.calls.sendRaw).toHaveLength(0);
		expect((await call(t.base, '/api/club/tips')).body.tips).toHaveLength(0);
		t.rpc.state.simErr = null; // the buyer topped up
		expect((await pay(t, TIP, header)).status).toBe(200);
	});

	it('answers 503 with a fresh 402 body when the RPC is down', async () => {
		t.rpc.state.simThrow = new Error('ECONNREFUSED');
		const tx = buildPaymentTx({ buyer, accept: t.accept('tip') });
		const r = await pay(t, TIP, paymentHeader(tx, t.accept('tip')));
		expect(r.status).toBe(503);
		expect(r.body.error).toBe('rpc_unavailable');
		expect(r.headers.get('retry-after')).toBe('2');
		expect(r.headers.get('payment-required')).toBeTruthy();
	});

	it('marks a failed landing as failed; it can never be reused', async () => {
		t.rpc.state.status = { slot: 3, err: { InstructionError: [2, { Custom: 1 }] }, confirmationStatus: 'confirmed' };
		const tx = buildPaymentTx({ buyer, accept: t.accept('tip') });
		const r = await pay(t, TIP, paymentHeader(tx, t.accept('tip')));
		expect(r.body.error).toBe('settlement_failed');
		expect((await t.store.getPayment(encodeBase58(tx.signatures[0]))).status).toBe('failed');
		const again = await pay(t, TIP, paymentHeader(tx, t.accept('tip')));
		expect(again.body.error).toBe('replayed');
	});

	it('a timed-out payment is rechecked on retry and delivered if it landed', async () => {
		t.rpc.state.confirmAfterSends = null; // never seen within the window
		const tx = buildPaymentTx({ buyer, accept: t.accept('tip') });
		const header = paymentHeader(tx, t.accept('tip'));
		const r = await pay(t, TIP, header);
		expect(r.status).toBe(402);
		expect(r.body.error).toBe('settlement_timeout');
		expect(r.body.retrySamePayment).toBe(true);
		expect((await call(t.base, '/api/club/tips')).body.tips).toHaveLength(0);

		t.rpc.state.confirmAfterSends = 0; // it landed after all
		const retry = await pay(t, TIP, header);
		expect(retry.status).toBe(200);
		expect(retry.body.payer).toBe(buyer.publicKey.toBase58());
		expect((await call(t.base, '/api/club/tips')).body.tips).toHaveLength(1);
		expect((await pay(t, TIP, header)).body.error).toBe('replayed');
	});

	it('a timed-out payment whose blockhash expired is closed as settlement_timeout', async () => {
		t.rpc.state.confirmAfterSends = null;
		const tx = buildPaymentTx({ buyer, accept: t.accept('tip') });
		const header = paymentHeader(tx, t.accept('tip'));
		await pay(t, TIP, header);
		t.rpc.state.blockhashValid = false;
		const retry = await pay(t, TIP, header);
		expect(retry.body.error).toBe('settlement_timeout');
		expect((await pay(t, TIP, header)).body.error).toBe('replayed');
	});

	it('a transaction already on chain but unknown to this store is a replay, not a second dance', async () => {
		// e.g. a second instance with its own memory store, or this one after a restart
		t.rpc.state.simErr = 'AlreadyProcessed';
		const tx = buildPaymentTx({ buyer, accept: t.accept('tip') });
		const header = paymentHeader(tx, t.accept('tip'));
		const r = await pay(t, TIP, header);
		expect(r.status).toBe(402);
		expect(r.body.error).toBe('replayed');
		expect(t.rpc.calls.sendRaw).toHaveLength(0);
		expect((await t.store.getPayment(encodeBase58(tx.signatures[0]))).status).toBe('failed');
		expect((await call(t.base, '/api/club/tips')).body.tips).toHaveLength(0);
		// answered from the store next time, without asking the chain again
		expect((await pay(t, TIP, header)).body.error).toBe('replayed');
		expect(t.rpc.calls.simulate).toHaveLength(1);
	});

	it('self-paid payments from one wallet may settle side by side', async () => {
		await t.store.reservePayment({ signature: 'other-in-flight', route: 'tip', payer: buyer.publicKey.toBase58() });
		const tx = buildPaymentTx({ buyer, accept: t.accept('tip') });
		expect((await pay(t, TIP, paymentHeader(tx, t.accept('tip')))).status).toBe(200);
	});

	it('concurrent submissions of one payment settle once', async () => {
		const tx = buildPaymentTx({ buyer, accept: t.accept('tip') });
		const header = paymentHeader(tx, t.accept('tip'));
		const results = await Promise.all([pay(t, TIP, header), pay(t, TIP, header), pay(t, TIP, header)]);
		expect(results.filter((r) => r.status === 200)).toHaveLength(1);
		expect(results.filter((r) => r.body.error === 'replayed')).toHaveLength(2);
		expect((await call(t.base, '/api/club/tips')).body.tips).toHaveLength(1);
	});

	it('the door: tiers from prior tips; banned wallets are turned away without being charged', async () => {
		for (const dance of ['rumba', 'silly']) {
			const tx = buildPaymentTx({ buyer, accept: t.accept('tip'), cuPrice: dance === 'rumba' ? 1 : 2 });
			expect((await pay(t, `/api/x402/dance-tip?dancer=2&dance=${dance}`, paymentHeader(tx, t.accept('tip')))).status).toBe(200);
		}
		const coverTx = buildPaymentTx({ buyer, accept: t.accept('cover') });
		const pass = await pay(t, '/api/x402/club-cover', paymentHeader(coverTx, t.accept('cover')));
		expect(pass.status).toBe(200);
		expect(pass.body).toMatchObject({ ok: true, admitted: true, banned: false, tier: 'regular', visits: 2, payer: buyer.publicKey.toBase58(), amountAtomics: '10000' });
		expect(pass.body.transaction).toBe(decodeHeader(pass.headers.get('payment-response')).transaction);

		const banned = Keypair.generate();
		await t.store.addBan({ wallet: banned.publicKey.toBase58(), reason: 'too handsy' });
		const sends = t.rpc.calls.sendRaw.length;
		const tx = buildPaymentTx({ buyer: banned, accept: t.accept('cover') });
		const r = await pay(t, '/api/x402/club-cover', paymentHeader(tx, t.accept('cover')));
		expect(r.status).toBe(200);
		expect(r.body).toMatchObject({ ok: true, admitted: false, banned: true, tier: 'banned', reason: 'too handsy', transaction: null });
		expect(r.headers.get('payment-response')).toBeNull();
		expect(t.rpc.calls.sendRaw.length).toBe(sends);
	});
});

describe('x402, sponsored fees', () => {
	let t;
	const buyer = Keypair.generate();
	beforeEach(async () => {
		t = await startApp({ env: x402Env({ sponsored: true }) });
	});
	afterEach(() => t.close());

	it('advertises the fee payer and co-signs before sending', async () => {
		const r = await call(t.base, TIP);
		const accept = decodeHeader(r.headers.get('payment-required')).accepts[0];
		expect(accept.extra).toEqual({ name: 'USDC', decimals: 6, feePayer: FEE_PAYER.publicKey.toBase58() });
		expect((await call(t.base, '/api/club/config')).body.feeSponsored).toBe(true);

		const tx = buildPaymentTx({ buyer, accept });
		const paid = await pay(t, TIP, paymentHeader(tx, accept));
		expect(paid.status).toBe(200);
		const sent = VersionedTransaction.deserialize(Buffer.from(t.rpc.calls.sendRaw[0], 'base64'));
		const msg = sent.message.serialize();
		expect(verifyEd25519(msg, sent.signatures[0], FEE_PAYER.publicKey.toBytes())).toBe(true);
		expect(verifyEd25519(msg, sent.signatures[1], buyer.publicKey.toBytes())).toBe(true);
	});

	it('settles one payment per wallet at a time, so the sponsor never pays for a pile of doomed transactions', async () => {
		await t.store.reservePayment({ signature: 'other-in-flight', route: 'tip', payer: buyer.publicKey.toBase58(), exclusivePayer: true });
		const accept = t.accept('tip');
		const header = paymentHeader(buildPaymentTx({ buyer, accept }), accept);
		const r = await pay(t, TIP, header);
		expect(r.status).toBe(429);
		expect(r.body.error).toBe('payment_in_progress');
		expect(r.body.retrySamePayment).toBe(true);
		expect(r.headers.get('retry-after')).toBe('2');
		expect(t.rpc.calls.simulate).toHaveLength(0);
		expect(t.rpc.calls.sendRaw).toHaveLength(0);
		// once the other one settles the same payment goes through
		await t.store.updatePaymentStatus('other-in-flight', 'pending', 'settled');
		expect((await pay(t, TIP, header)).status).toBe(200);
		// another wallet was never blocked
		const other = Keypair.generate();
		await t.store.reservePayment({ signature: 'other-2', route: 'tip', payer: buyer.publicKey.toBase58() });
		expect((await pay(t, TIP, paymentHeader(buildPaymentTx({ buyer: other, accept }), accept))).status).toBe(200);
	});

	it('refuses a payment that names the sponsor in an instruction', async () => {
		const accept = t.accept('tip');
		const tx = buildPaymentTx({ buyer: FEE_PAYER, accept, signers: [FEE_PAYER] });
		const r = await pay(t, TIP, paymentHeader(tx, accept));
		expect(r.body.error).toBe('fee_payer_misuse');
		expect(t.rpc.calls.simulate).toHaveLength(0);
	});

	it('checkout prepare → wallet signs → encode → pay', async () => {
		const accept = t.accept('tip');
		const prep = await call(t.base, '/api/x402-checkout?action=prepare', { method: 'POST', body: JSON.stringify({ accept, buyer: buyer.publicKey.toBase58() }) });
		expect(prep.status).toBe(200);
		expect(prep.body).toMatchObject({ self_pay: false, fee_payer: FEE_PAYER.publicKey.toBase58(), blockhash: expect.any(String), lastValidBlockHeight: 1000 });
		const tx = VersionedTransaction.deserialize(Buffer.from(prep.body.tx_base64, 'base64'));
		expect(tx.message.staticAccountKeys[0].toBase58()).toBe(FEE_PAYER.publicKey.toBase58());
		tx.sign([buyer]);
		const signed = Buffer.from(tx.serialize()).toString('base64');
		const enc = await call(t.base, '/api/x402-checkout?action=encode', {
			method: 'POST',
			body: JSON.stringify({ accept, signed_tx_base64: signed, resource_url: `${t.base}${TIP}` }),
		});
		expect(enc.status).toBe(200);
		const payload = decodeHeader(enc.body.x_payment);
		expect(payload).toMatchObject({ x402Version: 2, scheme: 'exact', network: accept.network, accepted: accept, payload: { transaction: signed } });
		const paid = await pay(t, TIP, enc.body.x_payment);
		expect(paid.status).toBe(200);
		expect(paid.body.payer).toBe(buyer.publicKey.toBase58());
	});

	it('checkout prepare never returns the same transaction twice', async () => {
		const body = JSON.stringify({ accept: t.accept('tip'), buyer: buyer.publicKey.toBase58() });
		const a = await call(t.base, '/api/x402-checkout?action=prepare', { method: 'POST', body });
		const b = await call(t.base, '/api/x402-checkout?action=prepare', { method: 'POST', body });
		expect(a.body.blockhash).toBe(b.body.blockhash);
		expect(a.body.tx_base64).not.toBe(b.body.tx_base64);
	});

	it('checkout rejects foreign accepts and unsigned transactions', async () => {
		const accept = t.accept('tip');
		const foreign = await call(t.base, '/api/x402-checkout?action=prepare', {
			method: 'POST', body: JSON.stringify({ accept: { ...accept, payTo: Keypair.generate().publicKey.toBase58() }, buyer: buyer.publicKey.toBase58() }),
		});
		expect(foreign.status).toBe(400);
		expect(foreign.body.error).toBe('invalid_accept');
		const badBuyer = await call(t.base, '/api/x402-checkout?action=prepare', { method: 'POST', body: JSON.stringify({ accept, buyer: 'me' }) });
		expect(badBuyer.body.error).toBe('invalid_buyer');
		const prep = await call(t.base, '/api/x402-checkout?action=prepare', { method: 'POST', body: JSON.stringify({ accept, buyer: buyer.publicKey.toBase58() }) });
		const unsigned = await call(t.base, '/api/x402-checkout?action=encode', {
			method: 'POST', body: JSON.stringify({ accept, signed_tx_base64: prep.body.tx_base64, resource_url: `${t.base}${TIP}` }),
		});
		expect(unsigned.status).toBe(400);
		expect(unsigned.body.error).toBe('bad_signature');
		const noUrl = await call(t.base, '/api/x402-checkout?action=encode', { method: 'POST', body: JSON.stringify({ accept, signed_tx_base64: prep.body.tx_base64, resource_url: 'nope' }) });
		expect(noUrl.body.error).toBe('invalid_resource_url');
	});
});

describe('x402 checkout, self-paid', () => {
	it('prepare makes the buyer the fee payer', async () => {
		const t = await startApp({ env: x402Env() });
		try {
			const buyer = Keypair.generate();
			const accept = t.accept('cover');
			const prep = await call(t.base, '/api/x402-checkout?action=prepare', { method: 'POST', body: JSON.stringify({ accept, buyer: buyer.publicKey.toBase58() }) });
			expect(prep.body.self_pay).toBe(true);
			const tx = VersionedTransaction.deserialize(Buffer.from(prep.body.tx_base64, 'base64'));
			expect(tx.message.staticAccountKeys[0].toBase58()).toBe(buyer.publicKey.toBase58());
			tx.sign([buyer]);
			const enc = await call(t.base, '/api/x402-checkout?action=encode', {
				method: 'POST', body: JSON.stringify({ accept, signed_tx_base64: Buffer.from(tx.serialize()).toString('base64'), resource_url: `${t.base}/api/x402/club-cover` }),
			});
			const pass = await call(t.base, '/api/x402/club-cover', { headers: { 'payment-signature': enc.body.x_payment } });
			expect(pass.status).toBe(200);
			expect(pass.body).toMatchObject({ admitted: true, tier: 'newcomer', visits: 0 });
		} finally {
			await t.close();
		}
	});
});

describe('x402, recovery', () => {
	const buyer = Keypair.generate();

	it('resumes a payment left pending by a process that died mid-settlement', async () => {
		let clock = Date.now() - 10 * 60_000;
		const store = createMemoryStore({ now: () => clock });
		const t = await startApp({ env: x402Env(), store });
		try {
			const tx = buildPaymentTx({ buyer, accept: t.accept('tip') });
			const header = paymentHeader(tx, t.accept('tip'));
			const sig = encodeBase58(tx.signatures[0]);
			// ten minutes ago a process reserved and sent it, then crashed
			await store.reservePayment({ signature: sig, route: 'tip', payer: buyer.publicKey.toBase58(), amount_atomics: '1000' });
			clock = Date.now();
			t.rpc.state.confirmAfterSends = 0; // it landed
			const r = await pay(t, TIP, header);
			expect(r.status).toBe(200);
			expect(r.body.transaction).toBe(sig);
			expect((await store.getPayment(sig)).status).toBe('settled');
			expect(t.rpc.calls.simulate).toHaveLength(0);
			expect((await pay(t, TIP, header)).body.error).toBe('replayed');
		} finally {
			await t.close();
		}
	});

	it('a fresh pending payment is still "already being settled"', async () => {
		const t = await startApp({ env: x402Env() });
		try {
			const tx = buildPaymentTx({ buyer, accept: t.accept('tip') });
			await t.store.reservePayment({ signature: encodeBase58(tx.signatures[0]), route: 'tip', payer: buyer.publicKey.toBase58() });
			const r = await pay(t, TIP, paymentHeader(tx, t.accept('tip')));
			expect(r.body.error).toBe('replayed');
			expect(r.body.message).toMatch(/already being settled/);
			expect(r.body.retrySamePayment).toBe(true);
		} finally {
			await t.close();
		}
	});

	it('a paid tip still reaches the live stream when the ledger write fails', async () => {
		const store = createMemoryStore();
		store.insertTip = async () => {
			throw new Error('database unavailable');
		};
		const t = await startApp({ env: x402Env(), store });
		const stream = openStream(`${t.base}/api/club/tips/stream`);
		try {
			await stream.ready;
			const tx = buildPaymentTx({ buyer, accept: t.accept('tip') });
			const r = await pay(t, TIP, paymentHeader(tx, t.accept('tip')));
			expect(r.status).toBe(200);
			const ev = await stream.next('tip');
			expect(ev.data).toMatchObject({ ticket_id: r.body.ticketId, dancer: '1', dance: 'rumba', payer: buyer.publicKey.toBase58() });
		} finally {
			stream.close();
			await t.close();
		}
	});
});

describe('x402, sponsor protection and the payment sweeper', () => {
	const buyer = Keypair.generate();

	it('stops sponsoring a wallet whose payments keep failing on chain', async () => {
		const t = await startApp({ env: x402Env({ sponsored: true }) });
		try {
			for (let i = 0; i < 5; i++) {
				await t.store.reservePayment({ signature: `dead-${i}`, route: 'tip', payer: buyer.publicKey.toBase58() });
				await t.store.updatePaymentStatus(`dead-${i}`, 'pending', 'failed');
			}
			const accept = t.accept('tip');
			const r = await pay(t, TIP, paymentHeader(buildPaymentTx({ buyer, accept }), accept));
			expect(r.status).toBe(429);
			expect(r.body.error).toBe('sponsor_refused');
			expect(r.headers.get('retry-after')).toBe('600');
			expect(t.rpc.calls.simulate).toHaveLength(0);
			// another wallet is unaffected
			const other = Keypair.generate();
			expect((await pay(t, TIP, paymentHeader(buildPaymentTx({ buyer: other, accept }), accept))).status).toBe(200);
		} finally {
			await t.close();
		}
	});

	it('self-paid wallets are never refused for past failures (they pay their own fees)', async () => {
		const t = await startApp({ env: x402Env() });
		try {
			for (let i = 0; i < 6; i++) {
				await t.store.reservePayment({ signature: `own-${i}`, route: 'tip', payer: buyer.publicKey.toBase58() });
				await t.store.updatePaymentStatus(`own-${i}`, 'pending', 'failed');
			}
			const accept = t.accept('tip');
			expect((await pay(t, TIP, paymentHeader(buildPaymentTx({ buyer, accept }), accept))).status).toBe(200);
		} finally {
			await t.close();
		}
	});

	it('sweeper: closes what failed or never landed, reports a landed-uncollected payment once and leaves it collectable', async () => {
		let clock = Date.now() - 20 * 60_000;
		const store = createMemoryStore({ now: () => clock });
		const t = await startApp({ env: x402Env(), store });
		try {
			const accept = t.accept('tip');
			const landedTx = buildPaymentTx({ buyer, accept });
			const landed = encodeBase58(landedTx.signatures[0]);
			for (const sig of ['never-landed', 'landed-failed', landed]) {
				await store.reservePayment({ signature: sig, route: 'tip', payer: buyer.publicKey.toBase58() });
				await store.updatePaymentStatus(sig, 'pending', 'timeout');
			}
			clock = Date.now();
			const statuses = { 'never-landed': null, 'landed-failed': { slot: 1, err: { InstructionError: [2, { Custom: 1 }] }, confirmationStatus: 'confirmed' }, [landed]: { slot: 2, err: null, confirmationStatus: 'confirmed' } };
			t.rpc.getSignatureStatuses = async (sigs) => sigs.map((s) => statuses[s] ?? null);
			await t.app.sweepPayments(Date.now());
			expect((await store.getPayment('never-landed')).status).toBe('failed');
			expect((await store.getPayment('landed-failed')).status).toBe('failed');
			expect((await store.getPayment(landed)).status).toBe('timeout');
			expect(t.app.metrics.get('payments_uncollected_total')).toBe(1);
			await t.app.sweepPayments(Date.now());
			expect(t.app.metrics.get('payments_uncollected_total')).toBe(1);
			// the buyer comes back with the same payment and gets the dance
			const r = await pay(t, TIP, paymentHeader(landedTx, accept));
			expect(r.status).toBe(200);
			expect(r.body.transaction).toBe(landed);
		} finally {
			await t.close();
		}
	});

	it('sweeper: a recent timeout the chain cannot find yet is left alone', async () => {
		const t = await startApp({ env: x402Env() });
		try {
			await t.store.reservePayment({ signature: 'young', route: 'tip', payer: buyer.publicKey.toBase58() });
			await t.store.updatePaymentStatus('young', 'pending', 'timeout');
			t.rpc.getSignatureStatuses = async (sigs) => sigs.map(() => null);
			await t.app.sweepPayments(Date.now() + 60_000);
			expect((await t.store.getPayment('young')).status).toBe('timeout');
		} finally {
			await t.close();
		}
	});

	it('sweeper: retention prunes settled and failed payments older than CLUB_PAYMENTS_RETENTION_DAYS, hourly, only when set', async () => {
		for (const [env, expected] of [[{ CLUB_PAYMENTS_RETENTION_DAYS: '30' }, 1], [{}, 0]]) {
			const store = createMemoryStore();
			const calls = [];
			store.prunePayments = async (q) => {
				calls.push(q);
				return 0;
			};
			const t = await startApp({ env: x402Env(env), store });
			try {
				const now = Date.now();
				await t.app.sweepPayments(now);
				await t.app.sweepPayments(now + 60_000); // within the hour: not again
				expect(calls).toHaveLength(expected);
				if (expected) {
					expect(calls[0].statuses).toEqual(['settled', 'failed']);
					expect(now - calls[0].before.getTime()).toBe(30 * 86_400_000);
				}
			} finally {
				await t.close();
			}
		}
	});
});
