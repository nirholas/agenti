// A thin Solana JSON-RPC client over fetch. Only the handful of calls the club
// makes: blockhash, simulate, send, signature status, blockhash validity, and
// the read methods the browser checkout proxies through /api/solana-rpc.
//
// Kept separate from @solana/web3.js's Connection so every call has a hard
// timeout, errors carry the RPC's code, and tests can swap in a plain object
// with the same methods (see tests/server/settle.test.js).

/**
 * An RPC URL fit for logs: hosted RPCs put the API key in the query string
 * (?api-key=...), the path (/v2/<key>) or userinfo, so keep only the origin.
 */
export function redactUrl(url) {
	try {
		const u = new URL(url);
		const hidden = u.username || u.password || u.search || (u.pathname && u.pathname !== '/');
		return hidden ? `${u.protocol}//${u.host}/[redacted]` : `${u.protocol}//${u.host}`;
	} catch {
		return '[unparseable url]';
	}
}

export class RpcError extends Error {
	/**
	 * @param {string} message
	 * @param {{ code?: number|string, data?: unknown, transport?: boolean }} [info]
	 *   transport: the RPC could not be reached or answered garbage (not an RPC-level error)
	 */
	constructor(message, { code = null, data = null, transport = false } = {}) {
		super(message);
		this.name = 'RpcError';
		this.code = code;
		this.data = data;
		this.transport = transport;
	}
}

/**
 * @param {{ url: string, timeoutMs?: number, fetch?: typeof fetch, commitment?: string }} opts
 */
export function createSolanaRpc({ url, timeoutMs = 10_000, fetch: fetchImpl = globalThis.fetch, commitment = 'confirmed' }) {
	let nextId = 1;

	/**
	 * One JSON-RPC call. Resolves to `result`; rejects with RpcError.
	 * @param {string} method
	 * @param {unknown[]} [params]
	 * @param {{ timeoutMs?: number }} [opts]
	 */
	async function call(method, params = [], { timeoutMs: t = timeoutMs } = {}) {
		const id = nextId++;
		let res;
		try {
			res = await fetchImpl(url, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
				signal: AbortSignal.timeout(t),
			});
		} catch (err) {
			const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
			throw new RpcError(timedOut ? `RPC ${method} timed out after ${t}ms` : `RPC ${method} unreachable: ${err?.message ?? err}`, { transport: true });
		}
		let body;
		try {
			body = await res.json();
		} catch {
			throw new RpcError(`RPC ${method} answered HTTP ${res.status} with a non-JSON body`, { code: res.status, transport: true });
		}
		if (body?.error) {
			throw new RpcError(String(body.error.message ?? 'RPC error'), { code: body.error.code ?? null, data: body.error.data ?? null });
		}
		if (!res.ok) throw new RpcError(`RPC ${method} answered HTTP ${res.status}`, { code: res.status, transport: true });
		if (!body || !('result' in body)) throw new RpcError(`RPC ${method} answered without a result`, { transport: true });
		return body.result;
	}

	return {
		url,
		call,

		/** @returns {Promise<{ blockhash: string, lastValidBlockHeight: number }>} */
		async getLatestBlockhash() {
			const r = await call('getLatestBlockhash', [{ commitment }]);
			return { blockhash: r.value.blockhash, lastValidBlockHeight: Number(r.value.lastValidBlockHeight) };
		},

		/** @returns {Promise<number>} */
		async getBlockHeight() {
			return Number(await call('getBlockHeight', [{ commitment }]));
		},

		/** @returns {Promise<boolean>} */
		async isBlockhashValid(blockhash) {
			const r = await call('isBlockhashValid', [blockhash, { commitment: 'processed' }]);
			return r?.value === true;
		},

		/**
		 * simulateTransaction with signature checks on and the transaction's own
		 * blockhash, so a pass means "this exact transaction would land now".
		 * @param {string} txBase64
		 * @returns {Promise<{ err: unknown, logs: string[], unitsConsumed: number|null }>}
		 */
		async simulate(txBase64) {
			const r = await call('simulateTransaction', [txBase64, {
				encoding: 'base64',
				sigVerify: true,
				replaceRecentBlockhash: false,
				commitment,
			}]);
			return { err: r.value?.err ?? null, logs: r.value?.logs ?? [], unitsConsumed: r.value?.unitsConsumed ?? null };
		},

		/**
		 * sendTransaction with preflight off and no RPC-side retries: the settle
		 * loop re-sends on its own schedule and owns the deadline.
		 * @returns {Promise<string>} the signature
		 */
		async sendRaw(txBase64) {
			return call('sendTransaction', [txBase64, { encoding: 'base64', skipPreflight: true, maxRetries: 0 }]);
		},

		/**
		 * @param {string[]} signatures
		 * @param {{ searchTransactionHistory?: boolean }} [opts]
		 * @returns {Promise<Array<{ slot: number, confirmations: number|null, err: unknown, confirmationStatus: string|null }|null>>}
		 */
		async getSignatureStatuses(signatures, { searchTransactionHistory = false } = {}) {
			const r = await call('getSignatureStatuses', [signatures, { searchTransactionHistory }]);
			return r?.value ?? signatures.map(() => null);
		},

		/** @returns {Promise<{ data: unknown, owner: string, lamports: number }|null>} */
		async getAccountInfo(address) {
			const r = await call('getAccountInfo', [address, { encoding: 'base64', commitment }]);
			return r?.value ?? null;
		},

		/** @returns {Promise<number>} lamports */
		async getBalance(address) {
			const r = await call('getBalance', [address, { commitment }]);
			return Number(r?.value ?? 0);
		},
	};
}
