// Store selection and the interface both stores implement.
//
// memory   (default)            single instance, nothing survives a restart
// postgres (DATABASE_URL set)   durable; LISTEN/NOTIFY shares the live tip
//                               stream across every instance on the database
//
// tests/server/store-suite.js runs the same assertions against both, so an
// app written against this interface cannot tell them apart.

/**
 * @typedef {object} TipInput
 * @property {string} ticket_id
 * @property {string} dancer
 * @property {string} dance
 * @property {string|null} [clip]
 * @property {string|null} [label]
 * @property {string|null} [payer]
 * @property {string|null} [network]   CAIP-2 id
 * @property {string|null} [amount_atomics]
 * @property {string|null} [asset]
 * @property {string|null} [transaction]
 * @property {string|Date} started_at
 * @property {string|Date} ends_at
 * @property {boolean} [demo]
 * @property {boolean} [agent]   came through the MCP endpoint or a self-declared agent client (see app.mjs isAgentRequest)
 *
 * @typedef {Required<TipInput> & { started_at: string, ends_at: string, created_at: string }} TipRecord
 *   timestamps are ISO-8601 strings
 *
 * @typedef {'pending'|'settled'|'failed'|'timeout'} PaymentStatus
 *   pending  reserved, settlement in flight
 *   settled  confirmed on chain, resource delivered
 *   failed   sent and rejected on chain (the signature can never land again)
 *   timeout  sent, not seen confirmed in time; may still land, rechecked on retry
 *
 * @typedef {object} PaymentRecord
 * @property {string} signature  base58 transaction id (primary key)
 * @property {string} route
 * @property {string|null} payer
 * @property {string|null} amount_atomics
 * @property {string|null} network
 * @property {PaymentStatus} status
 * @property {string} created_at
 * @property {string} updated_at
 *
 * @typedef {{ wallet: string, reason: string|null, banned_by: string|null, created_at: string }} BanRecord
 *
 * @typedef {object} ClubStore
 * @property {'memory'|'postgres'} kind
 * @property {() => Promise<void>} init  connect, migrate, start listening
 * @property {(tip: TipInput) => Promise<TipRecord|null>} insertTip  emits to onTip listeners (every instance, for postgres)
 * @property {(q?: { limit?: number, dancer?: string|null }) => Promise<TipRecord[]>} listTips  newest first
 * @property {(q?: { since?: Date|null }) => Promise<Array<{ dancer: string, total_atomics: string, tip_count: number, agent_tip_count: number }>>} tipTotals  only dancers with tips
 * @property {(payer: string) => Promise<number>} countTipsByPayer
 * @property {(p: { signature: string, route: string, payer?: string|null, amount_atomics?: string|null, network?: string|null,
 *   exclusivePayer?: boolean, staleBefore?: Date|null }) => Promise<{ reserved: boolean, payment: PaymentRecord|null, busy?: boolean }>} reservePayment
 *   atomic insert-if-absent: exactly one concurrent caller gets reserved:true.
 *   A signature already on file answers { reserved: false, payment }. With
 *   exclusivePayer, a payer that already has another `pending` payment
 *   (updated at or after staleBefore, when given) answers { reserved: false,
 *   payment: null, busy: true }: sponsored settlements run one at a time per
 *   wallet so a wallet cannot have many transactions in flight that each
 *   pass simulation alone and fail on chain at the sponsor's expense.
 * @property {(q: { status: PaymentStatus, updatedBefore?: Date|null, limit?: number }) => Promise<PaymentRecord[]>} listPayments
 *   oldest update first; for the background sweeper
 * @property {(q: { payer: string, status: PaymentStatus, since: Date }) => Promise<number>} countPayments
 *   payments of one payer in a status, updated at or after `since`
 * @property {(q: { before: Date, statuses: PaymentStatus[] }) => Promise<number>} prunePayments
 *   delete payments in `statuses` last updated before `before`; returns how many
 * @property {(signature: string) => Promise<PaymentRecord|null>} getPayment
 * @property {(signature: string, from: PaymentStatus|PaymentStatus[], to: PaymentStatus) => Promise<boolean>} updatePaymentStatus  compare-and-set
 * @property {(signature: string, status?: PaymentStatus) => Promise<boolean>} releasePayment  delete a reservation still in `status` (never sent, so safe to retry)
 * @property {(b: { wallet: string, reason?: string|null, banned_by?: string|null }) => Promise<BanRecord>} addBan  upsert
 * @property {(wallet: string) => Promise<boolean>} removeBan
 * @property {(wallet: string) => Promise<BanRecord|null>} findBan
 * @property {() => Promise<BanRecord[]>} listBans  newest first
 * @property {(listener: (tip: TipRecord) => void) => () => void} onTip  returns unsubscribe
 * @property {() => Promise<void>} close
 */

import { createMemoryStore } from './memory.mjs';

/**
 * @param {{ databaseUrl?: string|null }} config
 * @param {{ logger?: any }} [opts]
 * @returns {Promise<ClubStore>} not yet initialised; call init()
 */
export async function createStore(config, { logger } = {}) {
	if (config.databaseUrl) {
		// Loaded lazily: `postgres` is an optional dependency and memory-store
		// deployments never need it installed.
		const { createPostgresStore } = await import('./postgres.mjs');
		return createPostgresStore({ url: config.databaseUrl, logger });
	}
	return createMemoryStore();
}

export { createMemoryStore };
