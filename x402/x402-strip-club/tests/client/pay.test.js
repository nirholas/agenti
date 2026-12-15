// src/pay/: window.X402.pay. The header codec and error mapping are pure; the
// flow runs end to end against a fake club server, a fake wallet and a fake
// dialog, so every step of the x402 exchange is checked without a browser.

import { describe, it, expect, vi, afterEach } from 'vitest';
import {
	classifyError, decodeHeader, encodeHeader, pickAccept, acceptPrice, isSelfPay, walletChain,
} from '../../src/pay/core.js';
import { createCheckout, isPendingAfterSend } from '../../src/pay/index.js';
import { normalizeConfig } from '../../src/config.js';

const BASE = 'http://club.test/';
const MAINNET = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
const DEVNET = 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1';

const accept = (network = MAINNET, extra = {}) => ({
	scheme: 'exact', network, amount: '1000', asset: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
	payTo: 'Club1111111111111111111111111111111111111', maxTimeoutSeconds: 60, extra: { name: 'USDC', decimals: 6, ...extra },
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
	// The checkout remembers the last wallet for the session.
	try { globalThis.sessionStorage?.clear(); } catch {}
});

describe('x402 header codec', () => {
	it('round-trips base64 JSON, including non-ASCII text', () => {
		const obj = { x402Version: 2, note: 'Nyx · 💸' };
		expect(decodeHeader(encodeHeader(obj))).toEqual(obj);
		expect(decodeHeader('not base64 json')).toBeNull();
		expect(decodeHeader(null)).toBeNull();
	});
});

describe('accept selection', () => {
	it('picks the Solana exact accept of the configured network', () => {
		const pr = { accepts: [{ scheme: 'exact', network: 'eip155:8453' }, accept(DEVNET), accept(MAINNET)] };
		expect(pickAccept(pr, MAINNET).network).toBe(MAINNET);
		expect(pickAccept(pr, DEVNET).network).toBe(DEVNET);
		expect(pickAccept({ accepts: [{ scheme: 'exact', network: 'eip155:8453' }] }, MAINNET)).toBeNull();
		// No cross-network fallback: a devnet-only 402 is unusable for a mainnet club.
		expect(pickAccept({ accepts: [accept(DEVNET)] }, MAINNET)).toBeNull();
		expect(pickAccept({ accepts: [accept(DEVNET)] }, '').network).toBe(DEVNET);
		expect(acceptPrice(accept())).toBe('0.001 USDC');
		expect(walletChain(DEVNET)).toBe('solana:devnet');
		expect(isSelfPay(accept())).toBe(true);
		expect(isSelfPay(accept(MAINNET, { feePayer: 'Fee111' }))).toBe(false);
	});
});

describe('classifyError', () => {
	it.each([
		[{ code: 4001, message: 'User rejected the request.' }, 'rejected'],
		[new Error('WalletSignTransactionError: User rejected the request'), 'rejected'],
		[{ code: 'blockhash_expired', message: 'Blockhash not found' }, 'expired'],
		[{ code: 'insufficient_funds', message: 'x' }, 'insufficient_funds'],
		[{ code: 'simulation_failed', message: 'Transaction simulation failed: insufficient lamports' }, 'insufficient_sol'],
		[{ code: 'replayed', message: 'signature already used' }, 'replayed'],
		[{ code: 'settle_failed', message: 'send failed' }, 'settlement_failed'],
		[new TypeError('Failed to fetch'), 'network'],
		[{ code: 'cancelled' }, 'cancelled'],
	])('%o → %s', (err, code) => {
		expect(classifyError(err).code).toBe(code);
		expect(classifyError(err).message).toBeTruthy();
	});
});

/** A fake club: demo or x402 tip route plus the checkout helpers. */
function fakeClub({ mode = 'x402', settle = 'ok', balance = '5000000' } = {}) {
	const calls = [];
	let paidAttempts = 0;
	const fetchImpl = async (url, init = {}) => {
		const u = new URL(url);
		const headers = new Headers(init.headers);
		calls.push({ path: u.pathname + u.search, method: init.method || 'GET', headers });
		if (u.pathname === '/api/x402/dance-tip') {
			const ticket = { ok: true, ticketId: 't1', dancer: '1', dance: 'hiphop', label: 'Hip Hop' };
			if (mode === 'demo') return Response.json({ ...ticket, demo: true });
			const sig = headers.get('payment-signature');
			if (!sig) {
				const pr = { x402Version: 2, error: 'payment_required', resource: { url }, accepts: [accept()] };
				return Response.json(pr, { status: 402, headers: { 'PAYMENT-REQUIRED': encodeHeader(pr) } });
			}
			expect(decodeHeader(sig)).toMatchObject({ x402Version: 2, scheme: 'exact', payload: { transaction: 'c2lnbmVk' } });
			paidAttempts += 1;
			// Pending-then-lands: the first paid request does not come back with a
			// result, a later one with the SAME payment does.
			if (settle === 'drop-once' && paidAttempts === 1) throw new DOMException('The operation timed out.', 'TimeoutError');
			if (settle === 'pending-once' && paidAttempts === 1) return Response.json({ ok: false, x402Version: 2, error: 'settlement_timeout', message: 'The transaction did not confirm in time. It may still land; retry the same request with the same payment to check.', accepts: [accept()] }, { status: 402 });
			if (settle === 'settling-once' && paidAttempts === 1) return Response.json({ ok: false, x402Version: 2, error: 'replayed', message: 'This payment is already being settled.', accepts: [accept()] }, { status: 402 });
			if (settle === 'flagged-once' && paidAttempts === 1) return Response.json({ ok: false, x402Version: 2, error: 'settlement_timeout', message: 'Something new.', retrySamePayment: true, accepts: [accept()] }, { status: 402 });
			if (settle === 'busy-once' && paidAttempts === 1) return Response.json({ ok: false, x402Version: 2, error: 'payment_in_progress', message: 'Another payment from this wallet is still settling.', accepts: [accept()] }, { status: 429, headers: { 'Retry-After': '1' } });
			if (settle === 'no-receipt') return Response.json({ ok: true, admitted: false, banned: true, transaction: null });
			if (settle === 'expired') return Response.json({ ok: false, x402Version: 2, error: 'blockhash_expired', message: 'Blockhash expired before the payment confirmed', accepts: [accept()] }, { status: 402 });
			const receipt = { success: true, transaction: '5igSig', network: MAINNET, payer: 'Buyer111' };
			return Response.json({ ...ticket, payer: 'Buyer111' }, { headers: { 'PAYMENT-RESPONSE': encodeHeader(receipt) } });
		}
		if (u.pathname === '/api/x402-checkout' && u.searchParams.get('action') === 'prepare') {
			const body = JSON.parse(init.body);
			expect(body.buyer).toBe('Buyer111');
			expect(body.accept.network).toBe(MAINNET);
			return Response.json({ tx_base64: 'dW5zaWduZWQ=', self_pay: true, blockhash: 'bh', lastValidBlockHeight: 1 });
		}
		if (u.pathname === '/api/x402-checkout' && u.searchParams.get('action') === 'encode') {
			const body = JSON.parse(init.body);
			expect(body.signed_tx_base64).toBe('c2lnbmVk');
			expect(body.resource_url).toBe(`${BASE}api/x402/dance-tip?dancer=1&dance=hiphop`);
			return Response.json({ x_payment: encodeHeader({ x402Version: 2, scheme: 'exact', network: MAINNET, accepted: body.accept, payload: { transaction: body.signed_tx_base64 } }) });
		}
		if (u.pathname === '/api/solana-rpc') {
			return Response.json({ jsonrpc: '2.0', id: 1, result: { value: [{ account: { data: { parsed: { info: { tokenAmount: { amount: balance } } } } } }] } });
		}
		return Response.json({ ok: false, error: 'not_found' }, { status: 404 });
	};
	return { calls, fetchImpl };
}

function fakeWallet() {
	return {
		id: 'std:Test', name: 'Test Wallet', icon: '',
		connect: vi.fn(async () => 'Buyer111'),
		signTransaction: vi.fn(async (bytes, chain) => {
			expect(new TextDecoder().decode(bytes)).toBe('unsigned');
			expect(chain).toBe('solana:mainnet');
			return new TextEncoder().encode('signed');
		}),
	};
}

/** Records what the dialog was asked to show; `act` lets a test click. */
function fakeUi() {
	const log = [];
	let onClose = null;
	const ui = {
		log,
		toasts: [],
		close: () => onClose?.(),
		openCheckout(opts) {
			onClose = opts.onClose;
			log.push(['open', opts.price, opts.network, opts.merchant]);
			return {
				setClosable: (v) => log.push(['closable', v]),
				showWallets: (ws, pick) => { log.push(['wallets', ws.length]); pick(ws[0]); },
				showNoWallet: () => log.push(['no-wallet']),
				progress: (step) => log.push(['step', step]),
				success: () => log.push(['success']),
				error: (opts) => { log.push(['error', opts.message]); ui.lastError = opts; },
				close: () => log.push(['closed']),
			};
		},
		showToast: (text) => ui.toasts.push(text),
	};
	return ui;
}

async function checkout({ club, wallets = [fakeWallet()], payments = 'x402' } = {}) {
	vi.stubEnv('BASE_URL', '/');
	vi.stubGlobal('document', { baseURI: BASE });
	const ui = fakeUi();
	const cfg = normalizeConfig({ payments, rpcProxy: '/api/solana-rpc' });
	const { pay } = createCheckout({ fetchImpl: club.fetchImpl, detect: () => wallets, config: () => cfg, ui, win: {} });
	return { pay, ui };
}

describe('X402.pay', () => {
	it('demo mode: one request, a toast, no wallet', async () => {
		const club = fakeClub({ mode: 'demo' });
		const wallet = fakeWallet();
		const { pay, ui } = await checkout({ club, wallets: [wallet], payments: 'demo' });
		const out = await pay({ endpoint: '/api/x402/dance-tip?dancer=1&dance=hiphop', action: 'Tip Nyx' });
		expect(out.ok).toBe(true);
		expect(out.result.demo).toBe(true);
		expect(out.payment.demo).toBe(true);
		expect(club.calls).toHaveLength(1);
		expect(ui.toasts[0]).toMatch(/Demo mode.*No real money moved/);
		expect(wallet.connect).not.toHaveBeenCalled();
	});

	it('x402 mode: 402 → connect → prepare → sign → encode → paid retry', async () => {
		const club = fakeClub();
		const { pay, ui } = await checkout({ club });
		const out = await pay({ endpoint: '/api/x402/dance-tip?dancer=1&dance=hiphop', action: 'Tip Nyx: Hip Hop' });
		expect(out).toMatchObject({ ok: true, result: { ok: true, ticketId: 't1' }, payment: { success: true, transaction: '5igSig' } });
		expect(club.calls.map((c) => `${c.method} ${c.path.split('?')[0]}`)).toEqual([
			'GET /api/x402/dance-tip',
			'POST /api/solana-rpc',
			'POST /api/x402-checkout',
			'POST /api/x402-checkout',
			'GET /api/x402/dance-tip',
		]);
		expect(ui.log[0]).toEqual(['open', '0.001 USDC', 'Solana', 'x402 Strip Club']);
		expect(ui.log.filter(([k]) => k === 'step').map(([, s]) => s)).toEqual(['connect', 'prepare', 'sign', 'settle']);
		expect(ui.log).toContainEqual(['closable', false]);
		expect(ui.toasts[0]).toMatch(/Paid 0\.001 USDC/);
	});

	it('stops before signing when the wallet lacks USDC', async () => {
		const club = fakeClub({ balance: '10' });
		const wallet = fakeWallet();
		const { pay, ui } = await checkout({ club, wallets: [wallet] });
		const p = pay({ endpoint: '/api/x402/dance-tip?dancer=1&dance=hiphop' });
		await vi.waitFor(() => expect(ui.log.some(([k]) => k === 'error')).toBe(true));
		expect(ui.log.find(([k]) => k === 'error')[1]).toMatch(/Not enough USDC/);
		expect(wallet.signTransaction).not.toHaveBeenCalled();
		ui.close();
		await expect(p).rejects.toMatchObject({ code: 'cancelled' });
	});

	it('shows an expired blockhash as a retryable error', async () => {
		const club = fakeClub({ settle: 'expired' });
		const { pay, ui } = await checkout({ club });
		const p = pay({ endpoint: '/api/x402/dance-tip?dancer=1&dance=hiphop' });
		await vi.waitFor(() => expect(ui.log.some(([k]) => k === 'error')).toBe(true));
		expect(ui.log.find(([k]) => k === 'error')[1]).toMatch(/expired/i);
		ui.close();
		await expect(p).rejects.toMatchObject({ code: 'cancelled' });
	});

	it('offers install links when no wallet is present', async () => {
		const club = fakeClub();
		const { pay, ui } = await checkout({ club, wallets: [] });
		const p = pay({ endpoint: '/api/x402/dance-tip?dancer=1&dance=hiphop' });
		await vi.waitFor(() => expect(ui.log).toContainEqual(['no-wallet']));
		ui.close();
		await expect(p).rejects.toMatchObject({ code: 'cancelled' });
	});

	it('reuses the wallet picked earlier in the session', async () => {
		const club = fakeClub();
		const second = { ...fakeWallet(), id: 'std:Other', name: 'Other' };
		const { pay } = await checkout({ club, wallets: [fakeWallet(), second] });
		globalThis.sessionStorage?.setItem('x402:wallet', 'std:Other');
		if (!globalThis.sessionStorage) return;
		await pay({ endpoint: '/api/x402/dance-tip?dancer=1&dance=hiphop', autoConnect: false });
		expect(second.connect).toHaveBeenCalled();
	});

	it('asks which wallet when several are installed and autoConnect is off', async () => {
		const club = fakeClub();
		const { pay, ui } = await checkout({ club, wallets: [fakeWallet(), { ...fakeWallet(), id: 'std:Other', name: 'Other' }] });
		const out = await pay({ endpoint: '/api/x402/dance-tip?dancer=1&dance=hiphop', autoConnect: false });
		expect(out.ok).toBe(true);
		expect(ui.log).toContainEqual(['wallets', 2]);
	});

	it('reports server errors on the first request without opening the dialog', async () => {
		const { pay, ui } = await checkout({ club: { fetchImpl: async () => Response.json({ ok: false, error: 'unknown_dancer', message: 'dancer must be one of 1, 2, 3' }, { status: 400 }) } });
		await expect(pay({ endpoint: '/api/x402/dance-tip?dancer=9&dance=hiphop' })).rejects.toMatchObject({ code: 'unknown_dancer', message: 'dancer must be one of 1, 2, 3' });
		expect(ui.log).toEqual([]);
	});

	it('429 payment_in_progress: waits and repeats the same payment without asking', async () => {
		const club = fakeClub({ settle: 'busy-once' });
		const wallet = fakeWallet();
		const { pay } = await checkout({ club, wallets: [wallet] });
		const out = await pay({ endpoint: '/api/x402/dance-tip?dancer=1&dance=hiphop' });
		expect(out.payment.transaction).toBe('5igSig');
		expect(wallet.signTransaction).toHaveBeenCalledTimes(1);
		const paid = club.calls.filter((c) => c.headers.get('payment-signature'));
		expect(paid).toHaveLength(2);
		expect(paid[1].headers.get('payment-signature')).toBe(paid[0].headers.get('payment-signature'));
	});

	it.each(['drop-once', 'pending-once', 'settling-once', 'flagged-once'])('%s: offers Check again with the SAME payment, never a second signature', async (settle) => {
		const club = fakeClub({ settle });
		const wallet = fakeWallet();
		const { pay, ui } = await checkout({ club, wallets: [wallet] });
		const done = pay({ endpoint: '/api/x402/dance-tip?dancer=1&dance=hiphop' });
		await vi.waitFor(() => expect(ui.lastError).toBeTruthy());
		expect(ui.lastError.retryLabel).toBe('Check again');
		expect(ui.lastError.message).toMatch(/never charged twice/);
		ui.lastError.onRetry();
		const out = await done;
		expect(out.ok).toBe(true);
		expect(out.payment.transaction).toBe('5igSig');
		expect(wallet.signTransaction).toHaveBeenCalledTimes(1);
		const paid = club.calls.filter((c) => c.headers.get('payment-signature'));
		expect(paid).toHaveLength(2);
		expect(paid[1].headers.get('payment-signature')).toBe(paid[0].headers.get('payment-signature'));
	});

	it('never says "Paid" when the server sent no payment receipt', async () => {
		const club = fakeClub({ settle: 'no-receipt' });
		const { pay, ui } = await checkout({ club });
		const out = await pay({ endpoint: '/api/x402/dance-tip?dancer=1&dance=hiphop' });
		expect(out.payment.transaction).toBeNull();
		expect(ui.toasts[0]).toMatch(/Nothing was charged/);
		expect(ui.toasts.join(' ')).not.toMatch(/Paid/);
	});

	it('refuses a second payment while one dialog is open (double tap)', async () => {
		const club = fakeClub({ settle: 'expired' });
		const { pay, ui } = await checkout({ club });
		const first = pay({ endpoint: '/api/x402/dance-tip?dancer=1&dance=hiphop' });
		await expect(pay({ endpoint: '/api/x402/dance-tip?dancer=2&dance=hiphop' })).rejects.toMatchObject({ code: 'busy' });
		await vi.waitFor(() => expect(ui.lastError).toBeTruthy());
		ui.close();
		await expect(first).rejects.toMatchObject({ code: 'cancelled' });
		// Closed: the next payment may start.
		const club2Pay = pay({ endpoint: '/api/x402/dance-tip?dancer=2&dance=hiphop' });
		await vi.waitFor(() => expect(ui.log.filter(([k]) => k === 'open')).toHaveLength(2));
		ui.close();
		await expect(club2Pay).rejects.toMatchObject({ code: 'cancelled' });
	});

	it('offers "Use another wallet" on errors when several wallets exist', async () => {
		const club = fakeClub({ settle: 'expired' });
		const { pay, ui } = await checkout({ club, wallets: [fakeWallet(), { ...fakeWallet(), id: 'std:Other', name: 'Other' }] });
		const p = pay({ endpoint: '/api/x402/dance-tip?dancer=1&dance=hiphop' });
		await vi.waitFor(() => expect(ui.lastError).toBeTruthy());
		expect(ui.lastError.altLabel).toBe('Use another wallet');
		expect(ui.lastError.retryLabel ?? 'Try again').toBe('Try again');
		ui.close();
		await expect(p).rejects.toMatchObject({ code: 'cancelled' });
	});

	it('continues by itself when a wallet registers while "no wallet" is shown', async () => {
		const club = fakeClub();
		const wallets = [];
		let notify = null;
		vi.stubEnv('BASE_URL', '/');
		vi.stubGlobal('document', { baseURI: BASE });
		const ui = fakeUi();
		const cfg = normalizeConfig({ payments: 'x402', rpcProxy: '/api/solana-rpc' });
		const { pay } = createCheckout({
			fetchImpl: club.fetchImpl, detect: () => wallets, config: () => cfg, ui, win: {},
			watchWallets: (cb) => { notify = cb; return () => { notify = null; }; },
		});
		const done = pay({ endpoint: '/api/x402/dance-tip?dancer=1&dance=hiphop' });
		await vi.waitFor(() => expect(ui.log).toContainEqual(['no-wallet']));
		wallets.push(fakeWallet());
		notify();
		const out = await done;
		expect(out.ok).toBe(true);
		expect(notify).toBeNull();
	});

	it('announces the paying wallet once (wallet:changed) so the door can drop a pass bound to another wallet', async () => {
		const club = fakeClub();
		vi.stubEnv('BASE_URL', '/');
		vi.stubGlobal('document', { baseURI: BASE });
		const events = [];
		const win = { dispatchEvent: (e) => events.push([e.type, e.detail]) };
		const ui = fakeUi();
		const cfg = normalizeConfig({ payments: 'x402', rpcProxy: '/api/solana-rpc' });
		const { pay } = createCheckout({ fetchImpl: club.fetchImpl, detect: () => [fakeWallet()], config: () => cfg, ui, win });
		await pay({ endpoint: '/api/x402/dance-tip?dancer=1&dance=hiphop' });
		await pay({ endpoint: '/api/x402/dance-tip?dancer=1&dance=hiphop' });
		expect(events).toEqual([['wallet:changed', { address: 'Buyer111' }]]);
	});

	it('reports a network failure', async () => {
		const { pay } = await checkout({ club: { fetchImpl: async () => { throw new TypeError('Failed to fetch'); } } });
		await expect(pay({ endpoint: '/api/x402/dance-tip?dancer=1&dance=hiphop' })).rejects.toMatchObject({ code: 'network' });
	});
});

describe('isPendingAfterSend', () => {
	it.each([
		[new DOMException('t', 'TimeoutError'), true],
		[new TypeError('Failed to fetch'), true],
		[{ code: 'settlement_timeout', serverMessage: 'It may still land; retry the same request with the same payment to check.' }, true],
		[{ code: 'settlement_timeout', serverMessage: 'The transaction expired before it confirmed. Nothing was charged.' }, false],
		[{ code: 'replayed', serverMessage: 'This payment is already being settled.' }, true],
		[{ code: 'replayed', serverMessage: 'This payment was already used. Sign a new transaction.' }, false],
		[{ code: 'simulation_failed', serverMessage: 'x' }, false],
		[{ code: 'settlement_timeout', serverMessage: 'anything', retrySamePayment: true }, true],
		[{ code: 'payment_in_progress' }, true],
	])('%o → %s', (err, pending) => expect(isPendingAfterSend(err)).toBe(pending));

	it('shows the server sentence for replayed and expired payments', () => {
		expect(classifyError({ code: 'replayed', serverMessage: 'This payment was already used. Sign a new transaction.' }).message).toMatch(/Sign a new transaction/);
		expect(classifyError({ code: 'blockhash_expired', serverMessage: 'Request a fresh 402 and sign again.' }).message).toMatch(/fresh 402/);
	});
});
