// Offline verification of an x402 v2 `exact` Solana payment.
//
// Nothing here touches the network: the PAYMENT-SIGNATURE header is decoded,
// the transaction parsed, and every rule checked against the requirements the
// route charges right now. Only a payment that passes is reserved and sent
// (./settle.mjs). The rules, in order:
//
//   payload    x402Version 2, scheme exact, network and `accepted` equal to the
//              current accept (amount, asset, payTo, fee payer)
//   shape      no address lookup tables; the message re-serializes to exactly
//              the bytes that were signed
//   program    instructions are only: ComputeBudget setComputeUnitLimit and
//              setComputeUnitPrice (each at most once, under the caps; the
//              limit is required when the club sponsors fees), at most
//              one Associated Token Account createIdempotent for the payTo
//              ATA, and exactly one TransferChecked (Token or Token-2022)
//   transfer   mint = asset, destination = ATA(payTo, mint, program),
//              amount = price exactly, decimals = 6, authority signs
//   fee payer  sponsored: the server's key, referenced by no instruction,
//              co-signed here; self-pay: the transfer authority
//
// A buyer can run the same checks on a transaction someone else built (the
// checkout's prepare step) before handing it over: pass the sponsor as
// `{ publicKey }` with no secretKey and nothing is co-signed.
//   signatures every signer other than the server has a valid Ed25519
//              signature over the message bytes
//
// The replay key is the transaction id (first signature, after the server's
// co-signature in sponsored mode; Ed25519 is deterministic so a resubmitted
// message always maps to the same id).

import { PublicKey, VersionedTransaction } from '@solana/web3.js';

import { decodeBase58, encodeBase58 } from '../base58.mjs';
import { signEd25519, verifyEd25519 } from './ed25519.mjs';
import { decodeHeader, X402_VERSION } from './requirements.mjs';

export const COMPUTE_BUDGET_PROGRAM = 'ComputeBudget111111111111111111111111111111';
export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const ASSOCIATED_TOKEN_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';

/** Caps that stop a buyer burning a sponsor's SOL on priority fees. */
export const MAX_COMPUTE_UNIT_LIMIT = 200_000;
export const MAX_COMPUTE_UNIT_PRICE_MICROLAMPORTS = 50_000n;

/** Largest packet a Solana transaction can be. */
const MAX_TX_BYTES = 1232;

export class PaymentError extends Error {
	/**
	 * @param {string} code reason code (docs/payments-x402.md "Error codes")
	 * @param {string} message
	 * @param {number} [status] HTTP status, 402 unless the failure is ours
	 */
	constructor(code, message, status = 402) {
		super(message);
		this.name = 'PaymentError';
		this.code = code;
		this.status = status;
	}
}

const fail = (code, message) => {
	throw new PaymentError(code, message);
};

/**
 * PAYMENT-SIGNATURE (or legacy X-PAYMENT) header → PaymentPayload object.
 * @throws {PaymentError} invalid_payload
 */
export function decodePaymentPayload(header) {
	let payload;
	try {
		payload = decodeHeader(header);
	} catch {
		fail('invalid_payload', 'The payment header is not base64-encoded JSON.');
	}
	if (!payload || typeof payload !== 'object' || Array.isArray(payload)) fail('invalid_payload', 'The payment payload must be a JSON object.');
	return payload;
}

/**
 * @typedef {object} VerifiedPayment
 * @property {string} signature   transaction id (base58), the replay key
 * @property {string} payer       transfer authority (the buyer's wallet)
 * @property {string} amount      atomics, equal to the required amount
 * @property {string} feePayer    who pays the network fee
 * @property {boolean} sponsored  server fee payer co-signed
 * @property {string} txBase64    the fully signed transaction to send
 * @property {string} blockhash   the transaction's recent blockhash
 * @property {string} tokenProgram
 */

/**
 * Check a decoded PaymentPayload against the accept the route charges.
 * @param {{ payload: any, accept: ReturnType<import('./requirements.mjs').buildAccept>,
 *   feePayer?: { publicKey: string, secretKey: Uint8Array } | null }} p
 * @returns {VerifiedPayment}
 * @throws {PaymentError}
 */
export function verifyPayment({ payload, accept, feePayer = null }) {
	if (payload.x402Version !== X402_VERSION) fail('invalid_payload', `x402Version must be ${X402_VERSION}.`);
	const accepted = payload.accepted;
	if (!accepted || typeof accepted !== 'object') fail('invalid_payload', 'The payment payload has no `accepted` requirements.');
	const scheme = accepted.scheme ?? payload.scheme;
	if (scheme !== 'exact') fail('invalid_payload', `Unsupported scheme "${String(scheme).slice(0, 20)}"; this club takes "exact".`);
	const network = accepted.network ?? payload.network;
	if (network !== accept.network || (payload.network != null && payload.network !== accept.network)) {
		fail('wrong_network', `This club settles on ${accept.network}; the payment is for ${String(network).slice(0, 60)}.`);
	}
	if (accepted.asset !== accept.asset) fail('wrong_asset', 'The accepted asset is not the USDC mint this club charges in.');
	if (accepted.payTo !== accept.payTo) fail('wrong_recipient', 'The accepted payTo is not this club\'s wallet.');
	if (String(accepted.amount) !== accept.amount) fail('wrong_amount', `The price is ${accept.amount} atomics; the payment accepted ${String(accepted.amount).slice(0, 30)}.`);
	if ((accepted.extra?.feePayer ?? null) !== (accept.extra.feePayer ?? null)) {
		fail('fee_payer_misuse', accept.extra.feePayer
			? 'The club sponsors the network fee now; request a fresh 402 and use its extra.feePayer.'
			: 'The club does not sponsor network fees; request a fresh 402 and pay your own fee.');
	}
	const txB64 = payload.payload?.transaction;
	if (typeof txB64 !== 'string' || !txB64) fail('invalid_payload', 'payload.transaction (a base64 Solana transaction) is missing.');
	const raw = Buffer.from(txB64, 'base64');
	if (!raw.length || raw.length > MAX_TX_BYTES || raw.toString('base64').replace(/=+$/, '') !== txB64.trim().replace(/=+$/, '')) {
		fail('invalid_payload', 'payload.transaction is not a base64 Solana transaction.');
	}
	return verifyTransaction(new Uint8Array(raw), { accept, feePayer });
}

/** Solana compact-u16 ("shortvec"): returns [value, bytesRead]. */
function readShortVec(bytes, offset) {
	let value = 0;
	for (let i = 0; i < 3; i++) {
		const b = bytes[offset + i];
		if (b === undefined) throw new Error('truncated');
		value |= (b & 0x7f) << (7 * i);
		if (!(b & 0x80)) return [value, i + 1];
	}
	throw new Error('shortvec too long');
}

/**
 * The transaction-level rules. Exported for tests and for the checkout's
 * encode step, which checks a wallet-signed transaction before wrapping it.
 * @param {Uint8Array} raw serialized transaction
 * @param {{ accept: any, feePayer?: { publicKey: string, secretKey?: Uint8Array } | null }} p
 *   feePayer without secretKey: check only, leave the sponsor's slot unsigned
 * @returns {VerifiedPayment}
 */
export function verifyTransaction(raw, { accept, feePayer = null }) {
	let tx;
	let sigCount;
	let sigLen;
	try {
		[sigCount, sigLen] = readShortVec(raw, 0);
		tx = VersionedTransaction.deserialize(raw);
	} catch {
		fail('invalid_payload', 'payload.transaction does not decode as a Solana transaction.');
	}
	const messageOffset = sigLen + sigCount * 64;
	const messageBytes = raw.subarray(messageOffset);
	// Verify exactly the bytes that were signed, and refuse any encoding that
	// web3.js would normalise into something else: what we parse must be what
	// the validators execute.
	let reserialized;
	try {
		reserialized = tx.message.serialize();
	} catch {
		fail('invalid_payload', 'payload.transaction does not re-encode cleanly.');
	}
	if (sigCount !== tx.signatures.length || !Buffer.from(reserialized).equals(Buffer.from(messageBytes))) {
		fail('invalid_payload', 'payload.transaction is not canonically encoded.');
	}

	const msg = tx.message;
	if (msg.addressTableLookups?.length) fail('disallowed_instruction', 'Address lookup tables are not allowed in a payment transaction.');
	const keys = msg.staticAccountKeys.map((k) => k.toBase58());
	const numSigners = msg.header.numRequiredSignatures;
	if (numSigners !== sigCount) fail('invalid_payload', 'Signature count does not match the message header.');
	const feePayerKey = keys[0];

	let cuLimit = null;
	let cuPrice = null;
	let transfer = null;
	let ataCreate = null;
	for (const ix of msg.compiledInstructions) {
		const program = keys[ix.programIdIndex];
		const data = ix.data;
		const accounts = ix.accountKeyIndexes.map((i) => {
			if (i >= keys.length) fail('invalid_payload', 'An instruction references an account outside the message.');
			return keys[i];
		});
		if (program === COMPUTE_BUDGET_PROGRAM) {
			if (accounts.length) fail('disallowed_instruction', 'Compute budget instructions take no accounts.');
			if (data[0] === 2 && data.length === 5) {
				if (cuLimit !== null) fail('disallowed_instruction', 'setComputeUnitLimit appears twice.');
				cuLimit = new DataView(data.buffer, data.byteOffset, data.length).getUint32(1, true);
				if (cuLimit > MAX_COMPUTE_UNIT_LIMIT) fail('compute_budget_exceeded', `Compute unit limit ${cuLimit} is above the cap of ${MAX_COMPUTE_UNIT_LIMIT}.`);
			} else if (data[0] === 3 && data.length === 9) {
				if (cuPrice !== null) fail('disallowed_instruction', 'setComputeUnitPrice appears twice.');
				cuPrice = new DataView(data.buffer, data.byteOffset, data.length).getBigUint64(1, true);
				if (cuPrice > MAX_COMPUTE_UNIT_PRICE_MICROLAMPORTS) {
					fail('compute_budget_exceeded', `Compute unit price ${cuPrice} micro-lamports is above the cap of ${MAX_COMPUTE_UNIT_PRICE_MICROLAMPORTS}.`);
				}
			} else {
				fail('disallowed_instruction', 'Only setComputeUnitLimit and setComputeUnitPrice compute budget instructions are allowed.');
			}
		} else if (program === TOKEN_PROGRAM || program === TOKEN_2022_PROGRAM) {
			if (data[0] !== 12 || data.length !== 10) fail('disallowed_instruction', 'The only token instruction allowed is TransferChecked.');
			if (transfer) fail('disallowed_instruction', 'Exactly one TransferChecked is allowed.');
			// Multisig authorities append signer accounts; the club takes plain wallets only.
			if (accounts.length !== 4) fail('disallowed_instruction', 'TransferChecked must have exactly 4 accounts (no multisig authority).');
			const view = new DataView(data.buffer, data.byteOffset, data.length);
			transfer = {
				program,
				source: accounts[0],
				mint: accounts[1],
				destination: accounts[2],
				authority: accounts[3],
				authorityIndex: ix.accountKeyIndexes[3],
				amount: view.getBigUint64(1, true),
				decimals: data[9],
			};
		} else if (program === ASSOCIATED_TOKEN_PROGRAM) {
			// createIdempotent (1); plain create (empty or 0) fails when the account
			// exists, which would make a valid payment unsendable.
			if (data.length !== 1 || data[0] !== 1) fail('disallowed_instruction', 'Only the idempotent create of the recipient token account is allowed.');
			if (ataCreate) fail('disallowed_instruction', 'At most one token account creation is allowed.');
			if (accounts.length !== 6) fail('disallowed_instruction', 'Malformed token account creation.');
			ataCreate = { payer: accounts[0], ata: accounts[1], owner: accounts[2], mint: accounts[3], system: accounts[4], tokenProgram: accounts[5] };
		} else {
			fail('disallowed_instruction', `Program ${program} is not allowed in a payment transaction.`);
		}
	}

	if (!transfer) fail('disallowed_instruction', 'The transaction has no TransferChecked payment.');
	if (transfer.mint !== accept.asset) fail('wrong_asset', 'The transfer is not in the USDC mint this club charges in.');
	const expectedDest = ataOf(accept.payTo, accept.asset, transfer.program);
	if (transfer.destination !== expectedDest) fail('wrong_recipient', 'The transfer does not go to the club wallet\'s USDC token account.');
	if (transfer.amount !== BigInt(accept.amount)) fail('wrong_amount', `The transfer moves ${transfer.amount} atomics; the price is ${accept.amount}.`);
	const decimals = accept.extra?.decimals ?? 6;
	if (transfer.decimals !== decimals) fail('wrong_amount', `The transfer uses ${transfer.decimals} decimals; USDC has ${decimals}.`);
	if (ataCreate) {
		if (ataCreate.ata !== expectedDest || ataCreate.owner !== accept.payTo || ataCreate.mint !== accept.asset || ataCreate.tokenProgram !== transfer.program) {
			fail('disallowed_instruction', 'The token account creation is not for the club wallet\'s USDC account.');
		}
	}
	if (transfer.authorityIndex >= numSigners) fail('bad_signature', 'The transfer authority does not sign the transaction.');

	const sponsored = Boolean(feePayer);
	if (sponsored) {
		if (feePayerKey !== feePayer.publicKey) fail('fee_payer_misuse', `The fee payer must be the club's fee payer ${feePayer.publicKey}.`);
		// The sponsor signs as fee payer only. If any instruction touched its
		// account it could be made to pay for, or transfer, something else.
		for (const ix of msg.compiledInstructions) {
			if (ix.accountKeyIndexes.includes(0)) fail('fee_payer_misuse', 'The club fee payer may not appear in any instruction.');
		}
		if (numSigners !== 2) fail('bad_signature', 'A sponsored payment has exactly two signers: the club fee payer and the buyer.');
		// Without an explicit limit the runtime budgets 200k CU per instruction,
		// which multiplies the priority fee the sponsor pays past the cap above.
		if (cuLimit === null && cuPrice !== null) {
			fail('compute_budget_exceeded', `A sponsored payment that sets a compute unit price must also set a compute unit limit (at most ${MAX_COMPUTE_UNIT_LIMIT}).`);
		}
	} else {
		if (feePayerKey !== transfer.authority) fail('fee_payer_misuse', 'This club does not sponsor fees: the buyer (transfer authority) must be the fee payer.');
		if (numSigners !== 1) fail('bad_signature', 'A self-paid payment has exactly one signer: the buyer.');
	}

	// Signatures: everyone except the sponsor (who signs below) must have signed.
	const signatures = tx.signatures.map((s) => new Uint8Array(s));
	for (let i = 0; i < numSigners; i++) {
		if (sponsored && i === 0) continue;
		const sig = signatures[i];
		if (!sig || sig.every((b) => b === 0)) fail('bad_signature', `Missing signature for ${keys[i]}.`);
		if (!verifyEd25519(messageBytes, sig, decodeBase58(keys[i]))) fail('bad_signature', `Invalid signature for ${keys[i]}.`);
	}

	let signed = raw;
	if (sponsored && feePayer.secretKey) {
		signed = new Uint8Array(raw);
		signed.set(signEd25519(messageBytes, feePayer.secretKey.subarray(0, 32)), sigLen);
	}
	const signature = encodeBase58(signed.subarray(sigLen, sigLen + 64));

	return {
		signature,
		payer: transfer.authority,
		amount: transfer.amount.toString(),
		feePayer: feePayerKey,
		sponsored,
		txBase64: Buffer.from(signed).toString('base64'),
		blockhash: msg.recentBlockhash,
		tokenProgram: transfer.program,
	};
}

const ataCache = new Map();
/** Associated token account address (owner may be off-curve, e.g. a multisig vault). */
export function ataOf(owner, mint, program = TOKEN_PROGRAM) {
	const key = `${owner}:${mint}:${program}`;
	let ata = ataCache.get(key);
	if (!ata) {
		try {
			// Seeds per the Associated Token Account program: [owner, token program, mint].
			const [addr] = PublicKey.findProgramAddressSync(
				[new PublicKey(owner).toBuffer(), new PublicKey(program).toBuffer(), new PublicKey(mint).toBuffer()],
				new PublicKey(ASSOCIATED_TOKEN_PROGRAM),
			);
			ata = addr.toBase58();
		} catch {
			ata = '';
		}
		if (ataCache.size > 1000) ataCache.clear();
		ataCache.set(key, ata);
	}
	return ata;
}
