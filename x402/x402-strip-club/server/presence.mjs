// Live viewer count for the room.
//
// Every open tab heartbeats a random session id; a session quiet for TTL drops
// out. In memory and per instance on purpose: the number is a liveliness
// signal, not an accounting record, so behind a load balancer each instance
// reports the viewers it serves (reads low, never wrong).
//
// Session ids are client-chosen, so two bounds keep a script from inflating
// the number or the heap: at most `perIp` slots per address and `max` total.
// The per-IP cap sits above a plausible household's tab count so a shared NAT
// still contributes several real viewers.

export class Presence {
	/**
	 * @param {{ ttlMs?: number, perIp?: number, max?: number, now?: () => number }} [opts]
	 */
	constructor({ ttlMs = 30_000, perIp = 12, max = 5_000, now = () => Date.now() } = {}) {
		this.ttlMs = ttlMs;
		this.perIp = perIp;
		this.max = max;
		this.now = now;
		/** @type {Map<string, { ts: number, ip: string }>} */
		this.sessions = new Map();
		/** @type {Map<string, number>} live slots per IP, kept in step with `sessions` */
		this.byIp = new Map();
	}

	get count() {
		return this.sessions.size;
	}

	/** @returns {boolean} true when the count changed */
	prune() {
		const now = this.now();
		let changed = false;
		for (const [id, s] of this.sessions) {
			if (now - s.ts > this.ttlMs) {
				this.sessions.delete(id);
				this.#release(s.ip);
				changed = true;
			}
		}
		return changed;
	}

	/**
	 * @param {string} session
	 * @param {string} ip
	 * @returns {{ count: number, counted: boolean, changed: boolean }}
	 */
	heartbeat(session, ip) {
		const changed = this.prune();
		const existing = this.sessions.get(session);
		if (existing) {
			// A renewal keeps the address it registered with, so a roaming client
			// cannot walk itself around the per-IP cap.
			existing.ts = this.now();
			return { count: this.count, counted: true, changed };
		}
		if (this.sessions.size >= this.max || (this.byIp.get(ip) ?? 0) >= this.perIp) {
			return { count: this.count, counted: false, changed };
		}
		this.sessions.set(session, { ts: this.now(), ip });
		this.byIp.set(ip, (this.byIp.get(ip) ?? 0) + 1);
		return { count: this.count, counted: true, changed: true };
	}

	#release(ip) {
		const n = (this.byIp.get(ip) ?? 1) - 1;
		if (n <= 0) this.byIp.delete(ip);
		else this.byIp.set(ip, n);
	}
}
