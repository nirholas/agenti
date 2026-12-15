// Buyer-side helpers for the browser checkout (POST /api/x402-checkout).
//
// Browser wallets sign transactions; they do not build SPL transfers. So the
// checkout posts the accept it got in the 402 plus the buyer's address and
// gets back an unsigned v0 transaction (prepare), has the wallet sign it, and
// asks the server to wrap the result in a PaymentPayload (encode). Agents that
// can build transactions themselves (examples/tip-agent.mjs) skip both.
//
// prepare only builds transactions for the club's own current requirements,
// so it cannot be used as a general transaction factory.

import {
	ComputeBudgetProgram,
	PublicKey,
	TransactionInstruction,
	TransactionMessage,
	VersionedTransaction,
} from '@solana/web3.js';

import { isBase58OfLength } from '../base58.mjs';
import { HttpError } from '../http.mjs';
import { acceptFor, encodeHeader, X402_VERSION } from './requirements.mjs';
import { ataOf, PaymentError, TOKEN_PROGRAM, verifyTransaction } from './verify.mjs';

/** A plain USDC TransferChecked uses ~6k CU; the rest is headroom. */
export const PREPARE_COMPUTE_UNIT_LIMIT = 20_000;
export const PREPARE_COMPUTE_UNIT_PRICE = 1_000; // micro-lamports per CU: ~20-60 lamports of priority fee

/**
 * Two tips of the same price from the same wallet within one blockhash would
 * otherwise be byte-identical transactions: the chain treats them as one
 * payment and the second is (correctly) a replay. A random compute budget
 * jitter makes every prepared transaction unique without adding an
 * instruction the verifier would reject, and costs at most a few lamports.
 */
export function computeBudgetJitter(random = Math.random) {
	return {
		units: PREPARE_COMPUTE_UNIT_LIMIT + Math.floor(random() * 10_000),
		microLamports: PREPARE_COMPUTE_UNIT_PRICE + Math.floor(random() * 1_000),
	};
}

/**
 * SPL Token TransferChecked (instruction 12): source, mint, destination,
 * authority (signer); data = [12, amount u64 LE, decimals u8]. Built by hand
 * so the server never loads @solana/spl-token.
 */
export function transferCheckedInstruction({ source, mint, destination, authority, amount, decimals, programId = new PublicKey(TOKEN_PROGRAM) }) {
	const data = Buffer.alloc(10);
	data[0] = 12;
	data.writeBigUInt64LE(BigInt(amount), 1);
	data[9] = decimals;
	return new TransactionInstruction({
		programId,
		keys: [
			{ pubkey: source, isSigner: false, isWritable: true },
			{ pubkey: mint, isSigner: false, isWritable: false },
			{ pubkey: destination, isSigner: false, isWritable: true },
			{ pubkey: authority, isSigner: true, isWritable: false },
		],
		data,
	});
}

/**
 * Match a posted accept to one of the club's current accepts.
 * @returns {ReturnType<typeof acceptFor>}
 */
export function matchAccept(config, accept) {
	if (config.payments !== 'x402') throw new HttpError(409, 'payments_disabled', 'This club runs in demo mode: paid routes are free, there is nothing to sign.');
	if (!accept || typeof accept !== 'object') throw new HttpError(400, 'invalid_accept', '`accept` must be one entry of the 402 `accepts` list.');
	for (const kind of ['tip', 'cover']) {
		const current = acceptFor(config, kind);
		if (
			accept.scheme === current.scheme &&
			accept.network === current.network &&
			String(accept.amount) === current.amount &&
			accept.asset === current.asset &&
			accept.payTo === current.payTo &&
			(accept.extra?.feePayer ?? null) === (current.extra.feePayer ?? null)
		) {
			return current;
		}
	}
	throw new HttpError(400, 'invalid_accept', '`accept` does not match what this club charges now. Request the resource again for a fresh 402.');
}

/**
 * @param {{ config: any, rpc: { getLatestBlockhash: () => Promise<{ blockhash: string, lastValidBlockHeight: number }> },
 *   body: { accept: any, buyer: string } }} p
 * @returns {Promise<{ tx_base64: string, self_pay: boolean, fee_payer: string, blockhash: string, lastValidBlockHeight: number, network: string }>}
 */
export async function prepareCheckout({ config, rpc, body }) {
	const accept = matchAccept(config, body.accept);
	const buyerRaw = typeof body.buyer === 'string' ? body.buyer.trim() : '';
	if (!isBase58OfLength(buyerRaw, 32)) throw new HttpError(400, 'invalid_buyer', '`buyer` must be a base58 Solana wallet address.');
	const buyer = new PublicKey(buyerRaw);
	const selfPay = !accept.extra.feePayer;
	if (!selfPay && buyerRaw === accept.extra.feePayer) throw new HttpError(400, 'invalid_buyer', 'The buyer cannot be the club fee payer.');
	const feePayer = selfPay ? buyer : new PublicKey(accept.extra.feePayer);
	const mint = new PublicKey(accept.asset);
	// USDC is a classic SPL Token mint on mainnet and devnet.
	const program = new PublicKey(TOKEN_PROGRAM);
	const source = new PublicKey(ataOf(buyerRaw, accept.asset, TOKEN_PROGRAM));
	const destination = new PublicKey(ataOf(accept.payTo, accept.asset, TOKEN_PROGRAM));

	let latest;
	try {
		latest = await rpc.getLatestBlockhash();
	} catch (err) {
		throw new HttpError(503, 'rpc_unavailable', `Could not fetch a recent blockhash: ${err.message}`, { 'Retry-After': '2' });
	}

	const budget = computeBudgetJitter();
	const message = new TransactionMessage({
		payerKey: feePayer,
		recentBlockhash: latest.blockhash,
		instructions: [
			ComputeBudgetProgram.setComputeUnitLimit({ units: budget.units }),
			ComputeBudgetProgram.setComputeUnitPrice({ microLamports: budget.microLamports }),
			transferCheckedInstruction({ source, mint, destination, authority: buyer, amount: accept.amount, decimals: accept.extra.decimals, programId: program }),
		],
	}).compileToV0Message();
	const tx = new VersionedTransaction(message);
	return {
		network: accept.network,
		tx_base64: Buffer.from(tx.serialize()).toString('base64'),
		self_pay: selfPay,
		fee_payer: feePayer.toBase58(),
		blockhash: latest.blockhash,
		lastValidBlockHeight: latest.lastValidBlockHeight,
	};
}

/**
 * Wrap a wallet-signed transaction in a PaymentPayload. The transaction is
 * verified offline first, so a wrong signature or a tampered transfer fails
 * here with a clear reason instead of after "Sending...".
 * @param {{ config: any, body: { accept: any, signed_tx_base64: string, resource_url: string } }} p
 * @returns {{ x_payment: string }}
 */
export function encodeCheckout({ config, body }) {
	const accept = matchAccept(config, body.accept);
	const b64 = typeof body.signed_tx_base64 === 'string' ? body.signed_tx_base64.trim() : '';
	if (!b64 || b64.length > 4096) throw new HttpError(400, 'invalid_payload', '`signed_tx_base64` must be a base64 Solana transaction.');
	let resourceUrl;
	try {
		resourceUrl = new URL(String(body.resource_url ?? '')).toString();
	} catch {
		throw new HttpError(400, 'invalid_resource_url', '`resource_url` must be the absolute URL of the paid resource.');
	}
	try {
		verifyTransaction(new Uint8Array(Buffer.from(b64, 'base64')), { accept, feePayer: config.feePayer });
	} catch (err) {
		if (err instanceof PaymentError) throw new HttpError(400, err.code, err.message);
		throw err;
	}
	const payload = {
		x402Version: X402_VERSION,
		scheme: 'exact',
		network: accept.network,
		resource: { url: resourceUrl, mimeType: 'application/json' },
		accepted: accept,
		payload: { transaction: b64 },
	};
	return { x_payment: encodeHeader(payload) };
}
