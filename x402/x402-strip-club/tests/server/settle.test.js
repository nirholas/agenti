import { describe, expect, it } from 'vitest';

import { RpcError, redactUrl } from '../../server/solana.mjs';
import { classifyTxError, recheckPayment, settlePayment } from '../../server/x402/settle.mjs';
import { PaymentError } from '../../server/x402/verify.mjs';
import { BLOCKHASH, fakeRpc } from './_helpers.js';

const verified = { signature: '5ig', txBase64: 'dHg=', blockhash: BLOCKHASH };

/** A virtual clock: sleep advances time instantly. */
function clock() {
	let t = 0;
	return { now: () => t, sleep: async (ms) => { t += ms; } };
}

async function settleError(p) {
	try {
		await settlePayment({ ...clock(), ...p });
	} catch (err) {
		expect(err).toBeInstanceOf(PaymentError);
		return err;
	}
	throw new Error('expected settlement to fail');
}

describe('settlePayment', () => {
	it('simulates, sends and returns once confirmed', async () => {
		const rpc = fakeRpc();
		const out = await settlePayment({ rpc, verified, ...clock() });
		expect(out).toEqual({ signature: '5ig', slot: 42 });
		expect(rpc.calls.simulate).toEqual(['dHg=']);
		expect(rpc.calls.sendRaw).toEqual(['dHg=']);
	});

	it('re-sends every resendMs until the transaction confirms', async () => {
		const rpc = fakeRpc();
		rpc.state.confirmAfterSends = 4;
		const out = await settlePayment({ rpc, verified, resendMs: 2_000, pollMs: 500, ...clock() });
		expect(out.signature).toBe('5ig');
		expect(rpc.calls.sendRaw.length).toBe(4);
		expect(rpc.calls.blockhashChecks).toBe(3);
	});

	it('accepts finalized as confirmed', async () => {
		const rpc = fakeRpc();
		rpc.state.status = { slot: 7, err: null, confirmationStatus: 'finalized' };
		expect((await settlePayment({ rpc, verified, ...clock() })).slot).toBe(7);
	});

	it('keeps polling while only processed', async () => {
		const rpc = fakeRpc();
		rpc.state.status = { slot: 7, err: null, confirmationStatus: 'processed' };
		rpc.state.blockhashValid = false;
		const err = await settleError({ rpc, verified });
		expect(err.code).toBe('settlement_timeout');
		expect(err.sent).toBe(true);
	});

	it('maps simulation failures to reasons and never sends', async () => {
		const cases = [
			[{ InstructionError: [2, { Custom: 1 }] }, 'insufficient_funds'],
			['InsufficientFundsForFee', 'insufficient_sol'],
			['AccountNotFound', 'insufficient_sol'],
			['InvalidAccountForFee', 'insufficient_sol'],
			['BlockhashNotFound', 'blockhash_expired'],
			[{ InstructionError: [2, 'InvalidAccountData'] }, 'simulation_failed'],
			[{ InstructionError: [0, 'ComputationalBudgetExceeded'] }, 'simulation_failed'],
		];
		for (const [simErr, code] of cases) {
			const rpc = fakeRpc();
			rpc.state.simErr = simErr;
			const err = await settleError({ rpc, verified });
			expect(err.code, JSON.stringify(simErr)).toBe(code);
			expect(err.sent).toBe(false);
			expect(err.status).toBe(402);
			expect(rpc.calls.sendRaw).toEqual([]);
		}
	});

	it('blames the club, not the buyer, when a sponsored fee payer is out of SOL', async () => {
		const rpc = fakeRpc();
		rpc.state.simErr = 'InsufficientFundsForFee';
		const err = await settleError({ rpc, verified: { ...verified, sponsored: true } });
		expect(err.code).toBe('fee_sponsor_unavailable');
		expect(err.status).toBe(503);
		expect(err.sent).toBe(false);
	});

	it('reports an unreachable RPC as 503 rpc_unavailable without sending', async () => {
		const rpc = fakeRpc();
		rpc.state.simThrow = new RpcError('down', { transport: true });
		const err = await settleError({ rpc, verified });
		expect(err.code).toBe('rpc_unavailable');
		expect(err.status).toBe(503);
		expect(err.sent).toBe(false);
	});

	it('refuses a transaction simulation reports as already processed (a replay), without sending', async () => {
		const rpc = fakeRpc();
		rpc.state.simErr = 'AlreadyProcessed';
		const err = await settleError({ rpc, verified });
		expect(err.code).toBe('replayed');
		expect(err.sent).toBe(false);
		expect(err.final).toBe(true);
		expect(rpc.calls.sendRaw).toHaveLength(0);
	});

	it('fails final when the transaction lands with an error', async () => {
		const rpc = fakeRpc();
		rpc.state.status = { slot: 9, err: { InstructionError: [2, { Custom: 1 }] }, confirmationStatus: 'confirmed' };
		const err = await settleError({ rpc, verified });
		expect(err.code).toBe('settlement_failed');
		expect(err.sent).toBe(true);
		expect(err.final).toBe(true);
	});

	it('stops when the blockhash expires', async () => {
		const rpc = fakeRpc();
		rpc.state.confirmAfterSends = null; // never seen
		rpc.state.blockhashValid = false;
		const err = await settleError({ rpc, verified, resendMs: 2_000, pollMs: 500 });
		expect(err.code).toBe('settlement_timeout');
		expect(err.sent).toBe(true);
		expect(err.final).toBe(false);
		expect(rpc.calls.sendRaw.length).toBe(1);
	});

	it('gives up at the deadline', async () => {
		const rpc = fakeRpc();
		rpc.state.confirmAfterSends = null;
		const err = await settleError({ rpc, verified, timeoutMs: 10_000, resendMs: 2_000, pollMs: 500 });
		expect(err.code).toBe('settlement_timeout');
		expect(rpc.calls.sendRaw.length).toBeGreaterThanOrEqual(5);
	});

	it('survives send errors and status lookup errors', async () => {
		const rpc = fakeRpc();
		let sends = 0;
		rpc.sendRaw = async () => {
			sends++;
			rpc.calls.sendRaw.push('x');
			if (sends === 1) throw new RpcError('flaky', { transport: true });
			return 'ok';
		};
		let polls = 0;
		const statuses = rpc.getSignatureStatuses;
		rpc.getSignatureStatuses = async (...a) => {
			if (polls++ === 0) throw new RpcError('flaky', { transport: true });
			return statuses(...a);
		};
		expect((await settlePayment({ rpc, verified, ...clock() })).signature).toBe('5ig');
	});

	it('can skip simulation (resuming a payment that was already sent)', async () => {
		const rpc = fakeRpc();
		await settlePayment({ rpc, verified, simulate: false, ...clock() });
		expect(rpc.calls.simulate).toEqual([]);
	});
});

describe('redactUrl', () => {
	it('keeps only the origin of a URL that may carry an API key', () => {
		expect(redactUrl('https://mainnet.helius-rpc.com/?api-key=SECRET')).toBe('https://mainnet.helius-rpc.com/[redacted]');
		expect(redactUrl('https://solana-mainnet.g.alchemy.com/v2/SECRET')).toBe('https://solana-mainnet.g.alchemy.com/[redacted]');
		expect(redactUrl('https://user:SECRET@rpc.example.com')).toBe('https://rpc.example.com/[redacted]');
		expect(redactUrl('https://api.devnet.solana.com')).toBe('https://api.devnet.solana.com');
		expect(redactUrl('not a url')).not.toMatch(/not a url/);
	});
});

describe('recheckPayment', () => {
	it('reports confirmed, failed or unknown', async () => {
		const rpc = fakeRpc();
		rpc.state.confirmAfterSends = 0;
		expect(await recheckPayment(rpc, 'sig')).toBe('confirmed');
		rpc.state.status = { err: 'x', confirmationStatus: 'confirmed' };
		expect(await recheckPayment(rpc, 'sig')).toBe('failed');
		rpc.state.confirmAfterSends = null;
		expect(await recheckPayment(rpc, 'sig')).toBe('unknown');
		rpc.getSignatureStatuses = async () => {
			throw new Error('down');
		};
		expect(await recheckPayment(rpc, 'sig')).toBe('unknown');
	});
});

describe('classifyTxError', () => {
	it('recognises insufficient funds from logs', () => {
		expect(classifyTxError({ InstructionError: [1, { Custom: 99 }] }, ['Program log: Error: insufficient funds']).code).toBe('insufficient_funds');
	});
});
