// window.X402.pay: the only way the club spends money (docs/payments-x402.md).
//
//   X402.pay({ endpoint, method = 'GET', merchant, action, autoConnect = true, autoClose = true })
//     → Promise<{ ok: true, result, payment }>
//     rejects with an Error whose .code === 'cancelled' when the visitor closes the checkout.
//
// Demo mode: the endpoint answers 200 straight away; a short toast says no
// money moved. x402 mode: the endpoint answers 402 with PAYMENT-REQUIRED; the
// checkout picks the Solana `exact` accept, connects a wallet, asks the server
// to prepare the USDC transfer, has the wallet sign it, asks the server to
// encode the PaymentPayload, and repeats the request with PAYMENT-SIGNATURE.
// A 402 that arrives while the config says demo still goes through the wallet
// flow, so a mismatched config never strands a paid route.

import { apiUrl, baseUrl, explorerTxUrl, getConfig } from '../config.js';
import {
	acceptPrice, base64ToBytes, bytesToBase64, classifyError, decodeHeader, isSelfPay,
	networkLabel, payError, pickAccept, readPaymentRequired, walletChain,
} from './core.js';
import { fromAtomics } from '../../shared/money.js';
import * as modal from './modal.js';
import { formatDecimal, t } from '../i18n/index.js';
import en from '../i18n/en.js';
import { detectWallets, onWalletsChanged, WALLET_INSTALL_LINKS } from './wallets.js';

export const CHECKOUT_VERSION = '1.0.0';
const WALLET_KEY = 'x402:wallet';
const PAID_REQUEST_TIMEOUT_MS = 120_000;

async function readBody(res) {
	const text = await res.text();
	if (!text) return null;
	try { return JSON.parse(text); } catch { return { message: text.slice(0, 240) }; }
}

function serverError(data, status) {
	const code = data?.error || (status ? `http_${status}` : 'server');
	const message = data?.message || data?.error_description || data?.error || `HTTP ${status}`;
	return Object.assign(new Error(message), {
		code, error: data?.error, serverMessage: data?.message || null, status,
		// Server says: outcome unknown, repeat with the SAME payment header.
		retrySamePayment: data?.retrySamePayment === true,
	});
}

function resolveEndpoint(endpoint) {
	const e = String(endpoint || '');
	if (!e) throw payError('server', 'X402.pay needs an endpoint');
	if (/^[a-z][a-z0-9+.-]*:/i.test(e)) return e;
	if (e.startsWith('/api/')) return apiUrl(e);
	return new URL(e, baseUrl()).href;
}

/** Pending, not failed: the signed payment went out and may still settle. */
export function isPendingAfterSend(err) {
	if (err?.retrySamePayment === true) return true;
	if (err?.code === 'payment_in_progress') return true;
	if (err?.name === 'TimeoutError' || err?.name === 'AbortError' || err instanceof TypeError) return true;
	// Older clubs (and three.ws) send no flag: fall back to their wording.
	const msg = String(err?.serverMessage || err?.message || '');
	if (err?.code === 'settlement_timeout') return /may still land|same payment/i.test(msg);
	if (err?.code === 'replayed') return /being settled/i.test(msg);
	if (err?.code === 'rpc_unavailable') return true;
	return false;
}

const IN_PROGRESS_RETRIES = 5;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Retry-After in ms, clamped to 1..10 s (default 2 s). */
export function retryAfterMs(res) {
	const s = Number(res?.headers?.get?.('retry-after'));
	return Math.min(10_000, Math.max(1000, Number.isFinite(s) && s > 0 ? s * 1000 : 2000));
}

/** The English text; the checkout shows t('pay.pending'), in the page's language. */
export const PENDING_MESSAGE = en['pay.pending'];

function readRemembered() {
	try { return sessionStorage.getItem(WALLET_KEY); } catch { return null; }
}
function forget() {
	try { sessionStorage.removeItem(WALLET_KEY); } catch {}
}

function remember(id) {
	try { sessionStorage.setItem(WALLET_KEY, id); } catch {}
}

/**
 * Fail-open USDC balance check through the club's RPC proxy: it spares the
 * visitor a signature that can only fail at settlement. Any read failure
 * lets the payment proceed.
 */
async function assertUsdcBalance({ fetchImpl, rpcProxy, owner, accept }) {
	if (!rpcProxy) return;
	let total = null;
	try {
		const res = await fetchImpl(apiUrl(rpcProxy), {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				jsonrpc: '2.0', id: 1, method: 'getTokenAccountsByOwner',
				params: [owner, { mint: accept.asset }, { encoding: 'jsonParsed', commitment: 'confirmed' }],
			}),
			signal: AbortSignal.timeout?.(8000),
		});
		if (!res.ok) return;
		const data = await res.json();
		const accounts = data?.result?.value;
		if (!Array.isArray(accounts)) return;
		total = 0n;
		for (const acc of accounts) {
			const amt = acc?.account?.data?.parsed?.info?.tokenAmount?.amount;
			if (amt != null) total += BigInt(amt);
		}
	} catch {
		return;
	}
	const need = BigInt(accept.amount);
	if (total < need) {
		const decimals = Number(accept?.extra?.decimals ?? 6);
		throw payError('insufficient_funds',
			t('pay.not_enough_usdc', { need: formatDecimal(fromAtomics(need, decimals)), have: formatDecimal(fromAtomics(total, decimals)), network: networkLabel(accept.network) }),
			{ custom: true });
	}
}

/**
 * Everything the checkout touches is injectable, so tests/client/pay.test.js
 * runs the whole flow in Node with a fake server, wallet and dialog.
 * @param {{ fetchImpl?: typeof fetch, doc?: Document, win?: any, detect?: typeof detectWallets,
 *   config?: () => ReturnType<typeof getConfig>, ui?: { openCheckout: typeof modal.openCheckout, showToast: typeof modal.showToast } }} [deps]
 */
export function createCheckout({
	fetchImpl = (...a) => globalThis.fetch(...a),
	doc = globalThis.document,
	win = globalThis.window,
	detect = detectWallets,
	watchWallets = onWalletsChanged,
	config = getConfig,
	ui: { openCheckout, showToast } = modal,
} = {}) {
	async function postJson(path, body) {
		const res = await fetchImpl(apiUrl(path), {
			method: 'POST',
			headers: { 'content-type': 'application/json', accept: 'application/json' },
			body: JSON.stringify(body),
		});
		const data = await readBody(res);
		if (!res.ok) throw serverError(data, res.status);
		return data;
	}

	// One checkout at a time: a second pay() while a dialog is open (a double tap
	// on a Tip button) must not replace the first dialog and strand its promise.
	let activeFlow = false;

	// The cover pass is bound to the wallet that paid it (src/club-gate.js
	// listens): tell the page when a different wallet connects.
	let lastBuyer = null;
	function announceWallet(address) {
		if (!address || address === lastBuyer) return;
		lastBuyer = address;
		try {
			win?.dispatchEvent?.(new CustomEvent('wallet:changed', { detail: { address } }));
		} catch { /* no CustomEvent in this environment */ }
	}

	function walletFlow({ url, init, accept, merchant, action, autoConnect, autoClose, cfg }) {
		return new Promise((resolve, reject) => {
			let attempt = 0;
			let closed = false;
			let success = null;
			activeFlow = true;

			const finish = () => {
				if (closed) return;
				closed = true;
				activeFlow = false;
				ui.close();
				if (success) resolve(success);
				else reject(payError('cancelled', t('pay.err.cancelled')));
			};

			const ui = openCheckout({
				doc,
				merchant,
				action,
				price: acceptPrice(accept),
				network: networkLabel(accept.network),
				feeNote: t(isSelfPay(accept) ? 'pay.fee_self' : 'pay.fee_sponsored'),
				onClose: finish,
			});

			// Send the paid request. Once a signed payment has gone out, a timeout or a
			// dropped connection is NOT proof that nothing was paid: the transaction
			// may still land. Those cases offer "Check again", which re-sends the SAME
			// payment (the server looks it up, never charges twice); only a final
			// answer from the server offers a fresh payment.
			const sendPaid = async (xPayment, run) => {
				const stale = () => closed || run !== attempt;
				try {
					let res;
					let data;
					// 429 payment_in_progress: another payment from this wallet is still
					// settling. Wait as told and repeat the same payment a few times.
					for (let tries = 0; ; tries++) {
						res = await fetchImpl(url, {
							...init,
							headers: { ...init.headers, 'PAYMENT-SIGNATURE': xPayment },
							signal: AbortSignal.timeout?.(PAID_REQUEST_TIMEOUT_MS),
						});
						data = await readBody(res);
						if (stale()) return;
						if (res.status !== 429 || data?.error !== 'payment_in_progress' || tries >= IN_PROGRESS_RETRIES) break;
						ui.progress('settle', t('pay.waiting_other'));
						await sleep(retryAfterMs(res));
						if (stale()) return;
					}
					if (res.status === 402) {
						const err = serverError(data, 402);
						if (err.code === 'payment_required') err.code = 'settlement_failed';
						throw err;
					}
					if (!res.ok) throw serverError(data, res.status);
					const receipt = decodeHeader(res.headers.get('payment-response'))
						|| decodeHeader(res.headers.get('x-payment-response'));
					// No receipt means the server took no payment (a banned wallet at the
					// door, a free route): never tell the visitor they paid.
					const payment = receipt || { success: true, charged: false, transaction: null };
					success = { ok: true, result: data, payment };
					ui.setClosable(true);
					const explorerUrl = payment.transaction ? explorerTxUrl(payment.transaction, accept.network) : null;
					const paidText = payment.transaction ? t('pay.paid', { price: acceptPrice(accept) }) : t('pay.nothing_charged');
					if (autoClose) {
						finish();
						showToast(paidText, { doc, ms: 6000, link: explorerUrl ? { href: explorerUrl, text: t('pay.view_solscan_short') } : null });
					} else {
						ui.success({ text: payment.transaction ? t('pay.settled_on', { paid: paidText, network: networkLabel(accept.network) }) : paidText, explorerUrl });
					}
				} catch (err) {
					if (stale()) return;
					ui.setClosable(true);
					if (isPendingAfterSend(err)) {
						ui.error({
							message: t('pay.pending'),
							retryLabel: t('pay.check_again'),
							onRetry: () => {
								const next = ++attempt;
								ui.setClosable(false);
								ui.progress('settle', t('pay.checking'));
								sendPaid(xPayment, next);
							},
						});
						return;
					}
					const { code, message } = classifyError(err);
					ui.error({ message, onRetry: code === 'unsupported' ? null : () => start(), ...switchWallet() });
				}
			};

			// "Use another wallet" on error views when there is a choice to make.
			const switchWallet = () => (detect(win).length > 1
				? { altLabel: t('pay.other_wallet'), onAlt: () => { forget(); start({ choose: true }); } }
				: {});

			const execute = async (wallet, run) => {
				const stale = () => closed || run !== attempt;
				try {
					ui.progress('connect', t('pay.connecting', { wallet: wallet.name }));
					const buyer = await wallet.connect();
					if (stale()) return;
					remember(wallet.id);
					announceWallet(buyer);

					ui.progress('prepare', t('pay.preparing'));
					await assertUsdcBalance({ fetchImpl, rpcProxy: cfg.rpcProxy, owner: buyer, accept });
					const prep = await postJson('/api/x402-checkout?action=prepare', { accept, buyer });
					if (stale()) return;

					ui.progress('sign', t('pay.approve', { wallet: wallet.name }));
					const signed = await wallet.signTransaction(base64ToBytes(prep.tx_base64), walletChain(accept.network));
					// Closed while the wallet was open: the signed transaction was never
					// sent anywhere, so nothing was paid.
					if (stale()) return;

					ui.setClosable(false);
					ui.progress('settle', t('pay.settling'));
					const enc = await postJson('/api/x402-checkout?action=encode', {
						accept,
						signed_tx_base64: bytesToBase64(signed),
						resource_url: url,
					});
					if (stale()) return;
					await sendPaid(enc.x_payment, run);
				} catch (err) {
					if (stale()) return;
					ui.setClosable(true);
					const { code, message } = classifyError(err);
					ui.error({ message, onRetry: code === 'unsupported' ? null : () => start(), ...switchWallet() });
				}
			};

			function start({ choose = false } = {}) {
				const run = ++attempt;
				const wallets = detect(win);
				if (!wallets.length) {
					ui.showNoWallet(WALLET_INSTALL_LINKS, () => start());
					// Extensions can register after the page loaded: move on as soon as one does.
					const stop = watchWallets(() => {
						stop?.();
						if (!closed && run === attempt && detect(win).length) start();
					});
					return;
				}
				const remembered = choose ? null : readRemembered();
				const pick = wallets.find((w) => w.id === remembered)
					|| (!choose && autoConnect && wallets.length === 1 ? wallets[0] : null);
				if (pick) {
					execute(pick, run);
					return;
				}
				ui.showWallets(wallets, (w) => execute(w, run));
			}

			start();
		});
	}

	/**
	 * @param {{ endpoint: string, method?: string, merchant?: string, action?: string,
	 *   autoConnect?: boolean, autoClose?: boolean, body?: BodyInit, headers?: Record<string,string> }} opts
	 */
	async function pay({ endpoint, method = 'GET', merchant, action, autoConnect = true, autoClose = true, body, headers = {} } = {}) {
		const cfg = config();
		const url = resolveEndpoint(endpoint);
		const init = { method, headers: { accept: 'application/json', ...headers } };
		if (body != null && method !== 'GET' && method !== 'HEAD') init.body = body;
		const label = action || t('pay.default_action');

		if (activeFlow) throw payError('busy', t('pay.err.busy'));
		activeFlow = true;
		let handedOff = false;
		try {
			const out = await firstRequest({ url, init, label, cfg, merchant, autoConnect, autoClose });
			if (out.flow) {
				handedOff = true;
				return await out.flow;
			}
			return out.result;
		} finally {
			if (!handedOff) activeFlow = false;
		}
	}

	async function firstRequest({ url, init, label, cfg, merchant, autoConnect, autoClose }) {
		let res;
		try {
			res = await fetchImpl(url, init);
		} catch (err) {
			throw Object.assign(payError('network', classifyError(err).message), { cause: err });
		}
		const data = await readBody(res);

		if (res.status !== 402) {
			if (!res.ok) throw serverError(data, res.status);
			const payment = decodeHeader(res.headers.get('payment-response')) || { success: true, demo: data?.demo === true, free: data?.free === true };
			if (data?.demo) {
				showToast(t('pay.demo_toast', { action: label }), { doc });
			}
			return { result: { ok: true, result: data, payment } };
		}

		const accept = pickAccept(readPaymentRequired(res, data), cfg.caip2);
		if (!accept) throw payError('unsupported', t('pay.unsupported_route'));
		return { flow: walletFlow({ url, init, accept, merchant: merchant || cfg.name, action: label, autoConnect, autoClose, cfg }) };
	}

	return { pay };
}

/** Publish window.X402 (idempotent). */
export function installCheckout(deps) {
	const { pay } = createCheckout(deps);
	const api = Object.freeze({ pay, version: CHECKOUT_VERSION });
	if (typeof window !== 'undefined') window.X402 = api;
	return api;
}
