// In-process store: the default when DATABASE_URL is unset. Fine for one
// instance (a laptop, a single VPS); everything is lost on restart, which is
// acceptable for a demo room. The Postgres store implements the same
// interface (see ./index.mjs for the contract both honour).

import { EventEmitter } from 'node:events';

// Retention bounds so a long-lived instance stays flat in memory. All-time
// leaderboard totals and per-wallet visit counts are kept as running
// aggregates, so evicting old rows never changes those answers.
const MAX_TIPS = 100_000;
// A Solana transaction can only land within ~150 blocks (~1-2 minutes) of its
// blockhash, so after a day the chain itself rejects any replay; the record
// is no longer needed for replay protection.
const PAYMENT_RETENTION_MS = 24 * 60 * 60 * 1000;

/** @returns {import('./index.mjs').ClubStore} */
export function createMemoryStore({ now = () => Date.now() } = {}) {
	/** @type {import('./index.mjs').TipRecord[]} oldest first */
	let tips = [];
	const ticketIds = new Set();
	/** @type {Map<string, { total: bigint, count: number, agents: number }>} */
	const allTime = new Map();
	/** @type {Map<string, number>} */
	const visits = new Map();
	/** @type {Map<string, import('./index.mjs').PaymentRecord>} */
	const payments = new Map();
	/** @type {Map<string, Set<string>>} payer → signatures in `pending`, kept in step with `payments` */
	const pendingByPayer = new Map();
	const trackPending = (p, on) => {
		if (!p.payer) return;
		let set = pendingByPayer.get(p.payer);
		if (on) {
			if (!set) pendingByPayer.set(p.payer, (set = new Set()));
			set.add(p.signature);
		} else if (set) {
			set.delete(p.signature);
			if (!set.size) pendingByPayer.delete(p.payer);
		}
	};
	/** @type {Map<string, import('./index.mjs').BanRecord>} */
	const bans = new Map();
	const events = new EventEmitter();
	events.setMaxListeners(0);

	const iso = (t) => new Date(t).toISOString();

	function prunePayments() {
		const cutoff = now() - PAYMENT_RETENTION_MS;
		for (const [sig, p] of payments) {
			if (Date.parse(p.created_at) >= cutoff) break; // insertion order = age order
			payments.delete(sig);
			trackPending(p, false);
		}
	}

	return {
		kind: 'memory',

		async init() {},

		async insertTip(tip) {
			if (ticketIds.has(tip.ticket_id)) return tips.find((t) => t.ticket_id === tip.ticket_id) ?? null;
			const record = {
				ticket_id: tip.ticket_id,
				dancer: tip.dancer,
				dance: tip.dance,
				clip: tip.clip ?? null,
				label: tip.label ?? null,
				payer: tip.payer ?? null,
				network: tip.network ?? null,
				amount_atomics: tip.amount_atomics == null ? null : String(tip.amount_atomics),
				asset: tip.asset ?? null,
				transaction: tip.transaction ?? null,
				started_at: iso(tip.started_at),
				ends_at: iso(tip.ends_at),
				created_at: iso(now()),
				demo: tip.demo === true,
				agent: tip.agent === true,
			};
			tips.push(record);
			ticketIds.add(record.ticket_id);
			const agg = allTime.get(record.dancer) ?? { total: 0n, count: 0, agents: 0 };
			agg.total += BigInt(record.amount_atomics ?? 0);
			agg.count += 1;
			if (record.agent) agg.agents += 1;
			allTime.set(record.dancer, agg);
			if (record.payer) visits.set(record.payer, (visits.get(record.payer) ?? 0) + 1);
			if (tips.length > MAX_TIPS) {
				const dropped = tips.slice(0, tips.length - MAX_TIPS);
				tips = tips.slice(-MAX_TIPS);
				for (const d of dropped) ticketIds.delete(d.ticket_id);
			}
			events.emit('tip', record);
			return record;
		},

		async listTips({ limit = 20, dancer = null } = {}) {
			const out = [];
			for (let i = tips.length - 1; i >= 0 && out.length < limit; i--) {
				if (!dancer || tips[i].dancer === dancer) out.push(tips[i]);
			}
			return out;
		},

		async tipTotals({ since = null } = {}) {
			if (!since) {
				return [...allTime].map(([dancer, a]) => ({ dancer, total_atomics: a.total.toString(), tip_count: a.count, agent_tip_count: a.agents }));
			}
			const cutoff = since.getTime();
			const by = new Map();
			for (let i = tips.length - 1; i >= 0; i--) {
				const t = tips[i];
				if (Date.parse(t.created_at) < cutoff) break;
				const a = by.get(t.dancer) ?? { total: 0n, count: 0, agents: 0 };
				a.total += BigInt(t.amount_atomics ?? 0);
				a.count += 1;
				if (t.agent) a.agents += 1;
				by.set(t.dancer, a);
			}
			return [...by].map(([dancer, a]) => ({ dancer, total_atomics: a.total.toString(), tip_count: a.count, agent_tip_count: a.agents }));
		},

		async countTipsByPayer(payer) {
			return payer ? visits.get(payer) ?? 0 : 0;
		},

		async reservePayment({ signature, route, payer = null, amount_atomics = null, network = null, exclusivePayer = false, staleBefore = null }) {
			prunePayments();
			const existing = payments.get(signature);
			if (existing) return { reserved: false, payment: { ...existing } };
			if (exclusivePayer && payer) {
				const cutoff = staleBefore ? staleBefore.getTime() : -Infinity;
				for (const sig of pendingByPayer.get(payer) ?? []) {
					if (Date.parse(payments.get(sig).updated_at) >= cutoff) return { reserved: false, payment: null, busy: true };
				}
			}
			const ts = iso(now());
			const record = {
				signature, route, payer, amount_atomics: amount_atomics == null ? null : String(amount_atomics),
				network, status: 'pending', created_at: ts, updated_at: ts,
			};
			payments.set(signature, record);
			trackPending(record, true);
			return { reserved: true, payment: { ...record } };
		},

		async listPayments({ status, updatedBefore = null, limit = 100 }) {
			const cutoff = updatedBefore ? updatedBefore.getTime() : Infinity;
			return [...payments.values()]
				.filter((p) => p.status === status && Date.parse(p.updated_at) < cutoff)
				.sort((a, b) => (a.updated_at < b.updated_at ? -1 : a.updated_at > b.updated_at ? 1 : 0))
				.slice(0, limit)
				.map((p) => ({ ...p }));
		},

		async countPayments({ payer, status, since }) {
			const cutoff = since.getTime();
			let n = 0;
			for (const p of payments.values()) if (p.payer === payer && p.status === status && Date.parse(p.updated_at) >= cutoff) n++;
			return n;
		},

		async prunePayments({ before, statuses }) {
			const cutoff = before.getTime();
			let n = 0;
			for (const [sig, p] of payments) {
				if (statuses.includes(p.status) && Date.parse(p.updated_at) < cutoff) {
					payments.delete(sig);
					trackPending(p, false);
					n++;
				}
			}
			return n;
		},

		async getPayment(signature) {
			const p = payments.get(signature);
			return p ? { ...p } : null;
		},

		async updatePaymentStatus(signature, from, to) {
			const p = payments.get(signature);
			const allowed = Array.isArray(from) ? from : [from];
			if (!p || !allowed.includes(p.status)) return false;
			p.status = to;
			p.updated_at = iso(now());
			trackPending(p, to === 'pending');
			return true;
		},

		async releasePayment(signature, status = 'pending') {
			const p = payments.get(signature);
			if (!p || p.status !== status) return false;
			payments.delete(signature);
			trackPending(p, false);
			return true;
		},

		async addBan({ wallet, reason = null, banned_by = null }) {
			const record = { wallet, reason, banned_by, created_at: iso(now()) };
			bans.set(wallet, record);
			return { ...record };
		},

		async removeBan(wallet) {
			return bans.delete(wallet);
		},

		async findBan(wallet) {
			const b = wallet ? bans.get(wallet) : null;
			return b ? { ...b } : null;
		},

		async listBans() {
			return [...bans.values()].sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).map((b) => ({ ...b }));
		},

		onTip(listener) {
			events.on('tip', listener);
			return () => events.off('tip', listener);
		},

		async close() {
			events.removeAllListeners();
		},
	};
}
