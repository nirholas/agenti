// Postgres store (DATABASE_URL). Same interface as ./memory.mjs.
//
// The live tip stream rides LISTEN/NOTIFY: an insert and its notification are
// one statement (CTE + pg_notify), so every instance attached to the database
// (including this one) hears exactly the tips that committed. Nobody emits
// locally, which keeps single- and multi-instance behaviour identical.

import { runMigrations } from '../migrate.mjs';

const CHANNEL = 'club_tips';

const TIP_COLUMNS = 'ticket_id, dancer, dance, clip, label, payer, network, amount_atomics, asset, transaction, started_at, ends_at, demo, agent, created_at';

const iso = (v) => (v == null ? null : new Date(v).toISOString());

/** Normalize a DB row (or its row_to_json form from a NOTIFY) to a TipRecord. */
function shapeTip(r) {
	return {
		ticket_id: r.ticket_id,
		dancer: r.dancer,
		dance: r.dance,
		clip: r.clip ?? null,
		label: r.label ?? null,
		payer: r.payer ?? null,
		network: r.network ?? null,
		amount_atomics: r.amount_atomics == null ? null : String(r.amount_atomics),
		asset: r.asset ?? null,
		transaction: r.transaction ?? null,
		started_at: iso(r.started_at),
		ends_at: iso(r.ends_at),
		created_at: iso(r.created_at),
		demo: r.demo === true,
		agent: r.agent === true,
	};
}

function shapePayment(r) {
	return {
		signature: r.signature,
		route: r.route,
		payer: r.payer ?? null,
		amount_atomics: r.amount_atomics == null ? null : String(r.amount_atomics),
		network: r.network ?? null,
		status: r.status,
		created_at: iso(r.created_at),
		updated_at: iso(r.updated_at),
	};
}

const shapeBan = (r) => ({ wallet: r.wallet, reason: r.reason ?? null, banned_by: r.banned_by ?? null, created_at: iso(r.created_at) });

/**
 * @param {{ url: string, logger?: any, migrate?: boolean, max?: number }} opts
 * @returns {Promise<import('./index.mjs').ClubStore>}
 */
export async function createPostgresStore({ url, logger, migrate = true, max = 10 }) {
	const { default: postgres } = await import('postgres');
	const sql = postgres(url, {
		max,
		idle_timeout: 30,
		connect_timeout: 10,
		onnotice: () => {},
	});
	const listeners = new Set();

	return {
		kind: 'postgres',
		sql,

		async init() {
			if (migrate) await runMigrations(sql, { logger });
			await sql.listen(CHANNEL, (payload) => {
				let tip;
				try {
					tip = shapeTip(JSON.parse(payload));
				} catch (err) {
					logger?.warn('bad tip notification', { err });
					return;
				}
				for (const fn of listeners) {
					try {
						fn(tip);
					} catch (err) {
						logger?.error('tip listener failed', { err });
					}
				}
			});
		},

		async insertTip(tip) {
			const rows = await sql`
				with ins as (
					insert into club_tips (ticket_id, dancer, dance, clip, label, payer, network,
						amount_atomics, asset, transaction, started_at, ends_at, demo, agent)
					values (${tip.ticket_id}, ${tip.dancer}, ${tip.dance}, ${tip.clip ?? null}, ${tip.label ?? null},
						${tip.payer ?? null}, ${tip.network ?? null}, ${tip.amount_atomics ?? null}, ${tip.asset ?? null},
						${tip.transaction ?? null}, ${iso(tip.started_at)}, ${iso(tip.ends_at)}, ${tip.demo === true}, ${tip.agent === true})
					on conflict (ticket_id) do nothing
					returning ${sql.unsafe(TIP_COLUMNS)}
				)
				select ins.*, pg_notify(${CHANNEL}, row_to_json(ins)::text) from ins
			`;
			return rows[0] ? shapeTip(rows[0]) : null;
		},

		async listTips({ limit = 20, dancer = null } = {}) {
			const rows = dancer
				? await sql`select ${sql.unsafe(TIP_COLUMNS)} from club_tips where dancer = ${dancer} order by created_at desc, ticket_id desc limit ${limit}`
				: await sql`select ${sql.unsafe(TIP_COLUMNS)} from club_tips order by created_at desc, ticket_id desc limit ${limit}`;
			return rows.map(shapeTip);
		},

		async tipTotals({ since = null } = {}) {
			const rows = since
				? await sql`select dancer, coalesce(sum(amount_atomics), 0)::text as total_atomics, count(*)::int as tip_count,
					count(*) filter (where agent)::int as agent_tip_count
					from club_tips where created_at >= ${since} group by dancer`
				: await sql`select dancer, coalesce(sum(amount_atomics), 0)::text as total_atomics, count(*)::int as tip_count,
					count(*) filter (where agent)::int as agent_tip_count
					from club_tips group by dancer`;
			return rows.map((r) => ({ dancer: r.dancer, total_atomics: r.total_atomics, tip_count: r.tip_count, agent_tip_count: r.agent_tip_count }));
		},

		async countTipsByPayer(payer) {
			if (!payer) return 0;
			const [r] = await sql`select count(*)::int as n from club_tips where payer = ${payer}`;
			return r?.n ?? 0;
		},

		async reservePayment({ signature, route, payer = null, amount_atomics = null, network = null, exclusivePayer = false, staleBefore = null }) {
			const insert = (q) => q`
				insert into club_payments (signature, route, payer, amount_atomics, network, status)
				values (${signature}, ${route}, ${payer}, ${amount_atomics}, ${network}, 'pending')
				on conflict (signature) do nothing
				returning *
			`;
			const existingRow = async (q) => (await q`select * from club_payments where signature = ${signature}`)[0];
			if (!exclusivePayer || !payer) {
				const [row] = await insert(sql);
				if (row) return { reserved: true, payment: shapePayment(row) };
				return { reserved: false, payment: shapePayment(await existingRow(sql)) };
			}
			// One pending settlement per payer across every instance: a
			// transaction-scoped advisory lock on the payer serialises the
			// check-then-insert (namespace 4021 keeps it apart from other locks).
			return sql.begin(async (tx) => {
				await tx`select pg_advisory_xact_lock(4021, hashtext(${payer}))`;
				const known = await existingRow(tx);
				if (known) return { reserved: false, payment: shapePayment(known) };
				const [busy] = await tx`
					select 1 from club_payments
					where payer = ${payer} and status = 'pending' and updated_at >= ${staleBefore ?? new Date(0)}
					limit 1
				`;
				if (busy) return { reserved: false, payment: null, busy: true };
				const [row] = await insert(tx);
				return row ? { reserved: true, payment: shapePayment(row) } : { reserved: false, payment: shapePayment(await existingRow(tx)) };
			});
		},

		async listPayments({ status, updatedBefore = null, limit = 100 }) {
			const rows = await sql`
				select * from club_payments
				where status = ${status} and updated_at < ${updatedBefore ?? new Date('9999-01-01')}
				order by updated_at asc limit ${limit}
			`;
			return rows.map(shapePayment);
		},

		async countPayments({ payer, status, since }) {
			const [r] = await sql`select count(*)::int as n from club_payments where payer = ${payer} and status = ${status} and updated_at >= ${since}`;
			return r?.n ?? 0;
		},

		async prunePayments({ before, statuses }) {
			const rows = await sql`delete from club_payments where status = any(${statuses}) and updated_at < ${before} returning signature`;
			return rows.length;
		},

		async getPayment(signature) {
			const [r] = await sql`select * from club_payments where signature = ${signature}`;
			return r ? shapePayment(r) : null;
		},

		async updatePaymentStatus(signature, from, to) {
			const allowed = Array.isArray(from) ? from : [from];
			const rows = await sql`
				update club_payments set status = ${to}, updated_at = now()
				where signature = ${signature} and status = any(${allowed})
				returning signature
			`;
			return rows.length === 1;
		},

		async releasePayment(signature, status = 'pending') {
			const rows = await sql`delete from club_payments where signature = ${signature} and status = ${status} returning signature`;
			return rows.length === 1;
		},

		async addBan({ wallet, reason = null, banned_by = null }) {
			const [r] = await sql`
				insert into club_bans (wallet, reason, banned_by) values (${wallet}, ${reason}, ${banned_by})
				on conflict (wallet) do update set reason = excluded.reason, banned_by = excluded.banned_by
				returning *
			`;
			return shapeBan(r);
		},

		async removeBan(wallet) {
			const rows = await sql`delete from club_bans where wallet = ${wallet} returning wallet`;
			return rows.length === 1;
		},

		async findBan(wallet) {
			if (!wallet) return null;
			const [r] = await sql`select * from club_bans where wallet = ${wallet}`;
			return r ? shapeBan(r) : null;
		},

		async listBans() {
			const rows = await sql`select * from club_bans order by created_at desc, wallet asc`;
			return rows.map(shapeBan);
		},

		onTip(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},

		async close() {
			listeners.clear();
			await sql.end({ timeout: 5 });
		},
	};
}
