// Where a running server gets its catalog snapshot from, in order:
//   1. this isolate's / process's memo (fresh for CATALOG_TTL_SECONDS, default 60)
//   2. the CATALOG KV binding (key `catalog/v1`), written by the cron or `snapshot --kv`
//   3. CATALOG_URL: any https URL serving a snapshot (e.g. a sibling deployment's /api/catalog.json)
//   4. a live sweep of the facilitators, bounded by LIVE_MAX_ITEMS per source (default 300)
// The live sweep is the fallback that makes a fresh clone work with zero setup; the
// snapshot paths are what make it scale: a request never fans out to facilitators.

import { buildSnapshot, carryOver, facilitatorsFromEnv, isSnapshot } from './catalog.js';

export const KV_KEY = 'catalog/v1';

const memo = { snapshot: null, at: 0, inflight: null };

export function clearMemo() {
	memo.snapshot = null;
	memo.at = 0;
	memo.inflight = null;
}

/** Seed the memo directly (tests, or a process that loads a snapshot file at boot). */
export function primeSnapshot(snapshot) {
	if (!isSnapshot(snapshot)) throw new TypeError('not an x402-catalog/1 snapshot');
	memo.snapshot = snapshot;
	memo.at = Date.now();
}

const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);

async function load(env) {
	if (env.CATALOG && typeof env.CATALOG.get === 'function') {
		const s = await env.CATALOG.get(KV_KEY, 'json').catch(() => null);
		if (isSnapshot(s)) return { snapshot: s, via: 'kv' };
	}
	if (env.CATALOG_URL) {
		try {
			const r = await fetch(env.CATALOG_URL, { headers: { accept: 'application/json' } });
			if (r.ok) {
				const s = await r.json();
				if (isSnapshot(s)) return { snapshot: s, via: 'url' };
			}
		} catch {
			/* fall through to a live sweep */
		}
	}
	const snapshot = await buildSnapshot({
		facilitators: facilitatorsFromEnv(env),
		maxItems: num(env.LIVE_MAX_ITEMS, 300),
		timeoutMs: num(env.FACILITATOR_TIMEOUT_MS, 20000),
	});
	return { snapshot, via: 'live' };
}

/** The current snapshot. Concurrent callers share one in-flight load. */
export async function getSnapshot(env = {}) {
	const ttl = num(env.CATALOG_TTL_SECONDS, 60) * 1000;
	if (memo.snapshot && Date.now() - memo.at < ttl) return memo.snapshot;
	if (!memo.inflight) {
		memo.inflight = load(env)
			.then(({ snapshot, via }) => {
				snapshot.servedVia = via;
				memo.snapshot = snapshot;
				memo.at = Date.now();
				return snapshot;
			})
			.finally(() => {
				memo.inflight = null;
			});
	}
	try {
		return await memo.inflight;
	} catch (e) {
		// Serve the last good snapshot through an outage rather than failing.
		if (memo.snapshot) return memo.snapshot;
		throw e;
	}
}

/** Sweep facilitators and write the snapshot to KV. Used by the Worker cron. */
export async function refreshKv(env) {
	if (!env.CATALOG) throw new Error('CATALOG KV binding is not configured');
	const fresh = await buildSnapshot({
		facilitators: facilitatorsFromEnv(env),
		maxItems: num(env.SNAPSHOT_MAX_ITEMS, 1000),
		timeoutMs: num(env.FACILITATOR_TIMEOUT_MS, 20000),
	});
	// Never overwrite a good snapshot with an outage.
	if (fresh.sources.every((s) => !s.ok)) throw new Error('every facilitator failed; keeping the previous snapshot');
	// A source that failed this time keeps its previous listings (up to a week old), so
	// one facilitator rate-limiting the sweeper does not drop its whole catalog.
	const prev = await env.CATALOG.get(KV_KEY, 'json').catch(() => null);
	const snapshot = carryOver(fresh, prev, { maxAgeMs: num(env.CARRY_OVER_HOURS, 168) * 3600 * 1000 });
	await env.CATALOG.put(KV_KEY, JSON.stringify(snapshot));
	primeSnapshot(snapshot);
	return { count: snapshot.count, generatedAt: snapshot.generatedAt, sources: snapshot.sources };
}
