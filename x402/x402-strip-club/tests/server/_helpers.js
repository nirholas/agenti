// Shared fixtures for the server tests: configs, real signed Solana payment
// transactions (built with @solana/web3.js + @solana/spl-token, independent
// of the server's own transaction code), a fake RPC and an app on a real port.

import { createServer, request } from 'node:http';

import {
	ComputeBudgetProgram,
	Keypair,
	PublicKey,
	TransactionMessage,
	VersionedTransaction,
} from '@solana/web3.js';
import {
	TOKEN_PROGRAM_ID,
	createTransferCheckedInstruction,
	getAssociatedTokenAddressSync,
} from '@solana/spl-token';

import { createApp } from '../../server/app.mjs';
import { loadConfig } from '../../server/config.mjs';
import { createMemoryStore } from '../../server/store/memory.mjs';
import { acceptFor, encodeHeader } from '../../server/x402/requirements.mjs';

export const BLOCKHASH = new PublicKey(new Uint8Array(32).fill(7)).toBase58();
export const PAY_TO = Keypair.fromSeed(new Uint8Array(32).fill(1));
export const FEE_PAYER = Keypair.fromSeed(new Uint8Array(32).fill(2));

/** Frozen config from env, with rate limits overridable. */
export function makeConfig(env = {}, overrides = {}) {
	return { ...loadConfig({ LOG_LEVEL: 'silent', ...env }), ...overrides };
}

export function x402Env({ sponsored = false, ...extra } = {}) {
	const env = {
		CLUB_PAYMENTS: 'x402',
		SOLANA_NETWORK: 'devnet',
		CLUB_PAY_TO: PAY_TO.publicKey.toBase58(),
		...extra,
	};
	if (sponsored) env.CLUB_FEE_PAYER_KEY = JSON.stringify([...FEE_PAYER.secretKey]);
	return env;
}

/**
 * A payment transaction. Defaults to a valid one for `accept`; every knob
 * exists so a test can break exactly one rule.
 */
export function buildPaymentTx({
	buyer,
	accept,
	amount = accept.amount,
	mint = accept.asset,
	payTo = accept.payTo,
	decimals = 6,
	program = TOKEN_PROGRAM_ID,
	destination = null,
	feePayer = accept.extra.feePayer ? new PublicKey(accept.extra.feePayer) : buyer.publicKey,
	cuLimit = 20_000,
	cuPrice = 1_000,
	preIxs = [],
	extraIxs = [],
	signers = [buyer],
	blockhash = BLOCKHASH,
	lookupTables = undefined,
}) {
	const mintKey = new PublicKey(mint);
	const source = getAssociatedTokenAddressSync(mintKey, buyer.publicKey, false, program);
	const dest = destination ?? getAssociatedTokenAddressSync(mintKey, new PublicKey(payTo), true, program);
	const ixs = [...preIxs];
	if (cuLimit != null) ixs.push(ComputeBudgetProgram.setComputeUnitLimit({ units: cuLimit }));
	if (cuPrice != null) ixs.push(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: cuPrice }));
	ixs.push(createTransferCheckedInstruction(source, mintKey, dest, buyer.publicKey, BigInt(amount), decimals, [], program));
	ixs.push(...extraIxs);
	const message = new TransactionMessage({ payerKey: feePayer, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message(lookupTables);
	const tx = new VersionedTransaction(message);
	if (signers.length) tx.sign(signers);
	return tx;
}

export function txBase64(tx) {
	return Buffer.from(tx.serialize()).toString('base64');
}

export function paymentPayload(tx, accept, url = 'http://club.test/api/x402/dance-tip?dancer=1&dance=rumba', overrides = {}) {
	return {
		x402Version: 2,
		scheme: 'exact',
		network: accept.network,
		resource: { url },
		accepted: accept,
		payload: { transaction: typeof tx === 'string' ? tx : txBase64(tx) },
		...overrides,
	};
}

export function paymentHeader(tx, accept, url) {
	return encodeHeader(paymentPayload(tx, accept, url));
}

/** A scriptable stand-in for server/solana.mjs. */
export function fakeRpc() {
	const calls = { simulate: [], sendRaw: [], statuses: [], call: [], blockhashChecks: 0 };
	const state = {
		simErr: null,
		simLogs: [],
		simThrow: null,
		// statuses: null until this many sends happened, then `status`
		confirmAfterSends: 1,
		status: { slot: 42, confirmations: 1, err: null, confirmationStatus: 'confirmed' },
		blockhashValid: true,
		callThrow: null,
	};
	return {
		calls,
		state,
		async getLatestBlockhash() {
			return { blockhash: BLOCKHASH, lastValidBlockHeight: 1_000 };
		},
		async simulate(b64) {
			calls.simulate.push(b64);
			if (state.simThrow) throw state.simThrow;
			return { err: state.simErr, logs: state.simLogs, unitsConsumed: 6_000 };
		},
		async sendRaw(b64) {
			calls.sendRaw.push(b64);
			return 'ignored';
		},
		async getSignatureStatuses(sigs) {
			calls.statuses.push(sigs);
			if (state.confirmAfterSends == null || calls.sendRaw.length < state.confirmAfterSends) return sigs.map(() => null);
			return sigs.map(() => state.status);
		},
		async isBlockhashValid() {
			calls.blockhashChecks++;
			return state.blockhashValid;
		},
		async call(method, params) {
			calls.call.push([method, params]);
			if (state.callThrow) throw state.callThrow;
			return { echoed: method, params };
		},
		async getAccountInfo() {
			return null;
		},
		async getBalance() {
			return 0;
		},
	};
}

export const FAST_SETTLE = { pollMs: 1, resendMs: 5, timeoutMs: 300 };

/**
 * createApp on 127.0.0.1:0 with an in-memory store.
 * @returns {Promise<{ base: string, app: any, store: any, rpc: any, config: any, close: () => Promise<void> }>}
 */
export async function startApp({ env = {}, configOverrides = {}, rpc = fakeRpc(), settle = FAST_SETTLE, serveStatic = false, store = createMemoryStore() } = {}) {
	const config = makeConfig(env, configOverrides);
	await store.init();
	const app = createApp({ config, store, solana: rpc, settle, serveStatic });
	const server = createServer((req, res) => app.handle(req, res));
	await new Promise((r) => server.listen(0, '127.0.0.1', r));
	const base = `http://127.0.0.1:${server.address().port}`;
	return {
		base, app, store, rpc, config, server,
		accept: (kind = 'tip') => acceptFor(config, kind),
		async close() {
			app.close();
			server.closeAllConnections?.();
			await new Promise((r) => server.close(r));
			await store.close();
		},
	};
}

/** fetch → { status, headers, body (parsed JSON when possible), text } */
export async function call(base, path, init = {}) {
	const res = await fetch(base + path, init);
	const text = await res.text();
	let body = null;
	try {
		body = JSON.parse(text);
	} catch {
		/* not JSON */
	}
	return { status: res.status, headers: res.headers, body, text };
}

/**
 * Open an SSE stream with node:http (no EventSource in Node) and collect
 * parsed events.
 */
export function openStream(url) {
	const events = [];
	const waiters = [];
	let buffer = '';
	let req;
	const ready = new Promise((resolve, reject) => {
		req = request(url, (res) => {
			res.setEncoding('utf8');
			res.on('data', (chunk) => {
				buffer += chunk;
				let i;
				while ((i = buffer.indexOf('\n\n')) >= 0) {
					const frame = buffer.slice(0, i);
					buffer = buffer.slice(i + 2);
					const ev = /^event: (.+)$/m.exec(frame)?.[1];
					const data = /^data: (.+)$/m.exec(frame)?.[1];
					if (ev) {
						events.push({ event: ev, data: data ? JSON.parse(data) : null });
						for (const w of [...waiters]) w();
					}
				}
			});
			resolve(res);
		});
		req.on('error', reject);
		req.end();
	});
	return {
		events,
		ready,
		/** Resolves with the first event named `name` (already seen or future). */
		next(name, timeoutMs = 2_000) {
			return new Promise((resolve, reject) => {
				const t = setTimeout(() => reject(new Error(`no ${name} event within ${timeoutMs}ms`)), timeoutMs);
				const check = () => {
					const hit = events.find((e) => e.event === name && !e.taken);
					if (hit) {
						hit.taken = true;
						clearTimeout(t);
						waiters.splice(waiters.indexOf(check), 1);
						resolve(hit);
					}
				};
				waiters.push(check);
				check();
			});
		},
		close() {
			req.destroy();
		},
	};
}
