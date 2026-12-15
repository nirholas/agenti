// Settlement: put a verified payment on chain and wait until it is confirmed.
//
//   simulate   simulateTransaction (sigVerify on, the tx's own blockhash): a
//              transaction that would fail is rejected before it costs anyone
//              a fee, with a reason the buyer can act on
//   send       sendTransaction (skipPreflight, maxRetries 0), re-sent every
//              `resendMs` while the blockhash is still valid
//   confirm    getSignatureStatuses until `confirmed`, the blockhash expires
//              or `timeoutMs` passes
//
// The RPC is injected (server/solana.mjs in production, a fake in tests).
// Failures throw PaymentError carrying `sent`: false means the transaction
// never left this process, so its reservation can be released and the buyer
// may retry the same transaction; true means it may still land.

import { PaymentError } from './verify.mjs';

export const SETTLE_DEFAULTS = Object.freeze({ timeoutMs: 60_000, resendMs: 2_000, pollMs: 400 });

/**
 * @param {PaymentError} err
 * @param {{ sent: boolean, final?: boolean }} info final: the outcome is known (landed with an error, or can never land)
 */
function tag(err, { sent, final = false }) {
	err.sent = sent;
	err.final = final;
	// Sent but unresolved: retrying with the same payment rechecks the chain.
	if (sent && !final) err.retrySamePayment = true;
	return err;
}

const errText = (err) => (typeof err === 'string' ? err : JSON.stringify(err));

/**
 * Map a simulation/landing error to a reason code a buyer can act on.
 * @param {unknown} err the RPC's TransactionError (string or object)
 * @param {string[]} [logs]
 * @returns {{ code: string, message: string }}
 */
export function classifyTxError(err, logs = [], { sponsored = false } = {}) {
	const text = errText(err);
	const tail = logs.slice(-3).join(' | ');
	if (/BlockhashNotFound/.test(text)) {
		return { code: 'blockhash_expired', message: 'The transaction\'s blockhash expired. Request a fresh 402 and sign again.' };
	}
	if (/InsufficientFundsForFee|InsufficientFundsForRent|AccountNotFound|InvalidAccountForFee/.test(text)) {
		// The fee payer is short of SOL. Sponsored, that is the club's wallet
		// (an operator problem, retry later); self-paid, it is the buyer's.
		return sponsored
			? { code: 'fee_sponsor_unavailable', message: 'The club\'s fee sponsor is out of SOL. Nothing was charged; the operator has to top it up.', status: 503 }
			: { code: 'insufficient_sol', message: 'The paying wallet needs a little SOL for the network fee (about 0.00001 SOL).' };
	}
	// SPL Token error 1 is InsufficientFunds.
	if (/"Custom":1\}/.test(text) || /insufficient funds/i.test(tail)) {
		return { code: 'insufficient_funds', message: 'Not enough USDC in the paying token account.' };
	}
	if (/InvalidAccountData|UninitializedAccount|IncorrectProgramId/.test(text)) {
		return {
			code: 'simulation_failed',
			message: `The network rejected the transfer (${text}). Usually the buyer has no USDC token account yet, or the club wallet's USDC account does not exist.`,
		};
	}
	return { code: 'simulation_failed', message: `The network rejected the transaction: ${text}${tail ? ` (${tail})` : ''}` };
}

const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {{
 *   rpc: { simulate: Function, sendRaw: Function, getSignatureStatuses: Function, isBlockhashValid: Function },
 *   verified: { signature: string, txBase64: string, blockhash: string, sponsored?: boolean },
 *   simulate?: boolean,
 *   timeoutMs?: number, resendMs?: number, pollMs?: number,
 *   now?: () => number, sleep?: (ms: number) => Promise<void>, logger?: any,
 * }} p
 * @returns {Promise<{ signature: string, slot: number|null }>}
 * @throws {PaymentError & { sent: boolean, final: boolean }}
 */
export async function settlePayment({
	rpc,
	verified,
	simulate = true,
	timeoutMs = SETTLE_DEFAULTS.timeoutMs,
	resendMs = SETTLE_DEFAULTS.resendMs,
	pollMs = SETTLE_DEFAULTS.pollMs,
	now = Date.now,
	sleep = realSleep,
	logger = null,
}) {
	const { signature, txBase64, blockhash } = verified;
	const deadline = now() + timeoutMs;

	if (simulate) {
		let sim;
		try {
			sim = await rpc.simulate(txBase64);
		} catch (err) {
			throw tag(new PaymentError('rpc_unavailable', `Could not simulate the payment: ${err.message}. Nothing was sent; try again.`, 503), { sent: false });
		}
		if (sim.err) {
			// Already on chain, yet this club holds no record of settling it (a
			// payment this club sent and lost track of is resumed without
			// simulating). It landed through someone else: another instance
			// with its own store, a restart of the memory store, or the buyer.
			// Settling it here would deliver a second resource for one payment.
			if (/AlreadyProcessed/.test(errText(sim.err))) {
				throw tag(new PaymentError('replayed', 'This transaction is already on chain and was used before. Sign a new payment.'), { sent: false, final: true });
			}
			const { code, message, status } = classifyTxError(sim.err, sim.logs, { sponsored: verified.sponsored });
			throw tag(new PaymentError(code, message, status), { sent: false });
		}
	}

	const send = async () => {
		try {
			await rpc.sendRaw(txBase64);
		} catch (err) {
			// The packet may still have reached a leader; keep polling either way.
			logger?.warn?.('x402 send failed, will retry', { signature, err: err.message });
		}
	};

	const check = async (searchTransactionHistory = false) => {
		let st = null;
		try {
			[st] = await rpc.getSignatureStatuses([signature], { searchTransactionHistory });
		} catch (err) {
			logger?.warn?.('x402 status check failed', { signature, err: err.message });
			return null;
		}
		if (!st) return null;
		if (st.err) {
			const { message } = classifyTxError(st.err);
			throw tag(new PaymentError('settlement_failed', `The transaction landed but failed: ${message}`), { sent: true, final: true });
		}
		if (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized') return { signature, slot: st.slot ?? null };
		return null;
	};

	await send();
	let lastSend = now();
	for (;;) {
		await sleep(pollMs);
		const done = await check();
		if (done) return done;
		if (now() >= deadline) break;
		if (now() - lastSend >= resendMs) {
			let valid = true;
			try {
				valid = await rpc.isBlockhashValid(blockhash);
			} catch {
				/* unknown: keep trying until the deadline */
			}
			if (!valid) {
				const late = await check(true);
				if (late) return late;
				throw tag(new PaymentError('settlement_timeout', 'The transaction\'s blockhash expired before it was seen confirmed, so it can no longer land. Retry the same request once to have the club check again, or request a fresh 402 and pay again.'), { sent: true });
			}
			await send();
			lastSend = now();
		}
	}
	const late = await check(true);
	if (late) return late;
	throw tag(new PaymentError('settlement_timeout', 'The transaction did not confirm in time. It may still land; retry the same request with the same payment to check.'), { sent: true });
}

/**
 * Look up a previously sent payment (store status `timeout`) without sending.
 * @returns {Promise<'confirmed'|'failed'|'unknown'>}
 */
export async function recheckPayment(rpc, signature) {
	let st;
	try {
		[st] = await rpc.getSignatureStatuses([signature], { searchTransactionHistory: true });
	} catch {
		return 'unknown';
	}
	if (!st) return 'unknown';
	if (st.err) return 'failed';
	return st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized' ? 'confirmed' : 'unknown';
}
