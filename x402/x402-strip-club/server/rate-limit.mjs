// Per-key token buckets, in process memory.
//
// Each bucket holds `burst` tokens and refills continuously at `perSec`. A
// request spends one token; an empty bucket answers with how long until the
// next token, which becomes Retry-After. State is per instance on purpose: the
// limits stop a single noisy client, they are not a billing control, so a
// shared store would add a network hop per request for no real gain.

const MAX_KEYS = 50_000;

export class RateLimiter {
	/**
	 * @param {Record<string, { burst: number, perSec: number }>} limits by bucket name
	 * @param {{ now?: () => number }} [opts]
	 */
	constructor(limits, { now = () => Date.now() } = {}) {
		this.limits = limits;
		this.now = now;
		/** @type {Map<string, { tokens: number, ts: number }>} */
		this.buckets = new Map();
	}

	/**
	 * @param {string} name bucket name (api, paid, presence, rpc, ...)
	 * @param {string} key usually the client IP
	 * @param {number} [cost] tokens this request spends (a batch costs one per call)
	 * @returns {{ ok: boolean, retryAfterSec: number }}
	 */
	take(name, key, cost = 1) {
		const limit = this.limits[name];
		if (!limit) return { ok: true, retryAfterSec: 0 };
		const id = `${name}\u0000${key}`;
		const now = this.now();
		let b = this.buckets.get(id);
		if (!b) {
			if (this.buckets.size >= MAX_KEYS) this.sweep(now);
			b = { tokens: limit.burst, ts: now };
			this.buckets.set(id, b);
		} else {
			b.tokens = Math.min(limit.burst, b.tokens + ((now - b.ts) / 1000) * limit.perSec);
			b.ts = now;
		}
		if (b.tokens >= cost) {
			b.tokens -= cost;
			return { ok: true, retryAfterSec: 0 };
		}
		return { ok: false, retryAfterSec: Math.max(1, Math.ceil((Math.min(cost, limit.burst) - b.tokens) / limit.perSec)) };
	}

	// Drop buckets that have refilled to full: they carry no information. If an
	// address flood leaves none full, drop the oldest half so memory stays flat.
	sweep(now = this.now()) {
		for (const [id, b] of this.buckets) {
			const limit = this.limits[id.slice(0, id.indexOf('\u0000'))];
			if (!limit || b.tokens + ((now - b.ts) / 1000) * limit.perSec >= limit.burst) this.buckets.delete(id);
		}
		if (this.buckets.size >= MAX_KEYS) {
			let n = Math.floor(this.buckets.size / 2);
			for (const id of this.buckets.keys()) {
				if (n-- <= 0) break;
				this.buckets.delete(id);
			}
		}
	}
}
