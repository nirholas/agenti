// Runtime configuration and URL mapping for the browser client.
//
// The page never hard-codes a price, a network or a host. At boot src/main.js
// calls loadClubConfig(), which reads GET <base>/api/club/config (served by the
// Node server, the Vite dev middleware, or src/static-api/ in the static demo)
// and publishes the result as window.CLUB_CONFIG before any scene module runs.
//
// Two kinds of path appear in the scene code, and they resolve differently:
//
//   localUrl('/club/venue/x.glb')   files shipped with this client (public/):
//                                   resolved against the page's base, so the
//                                   build works at / and under a sub-path such
//                                   as /x402-strip-club/demo/.
//   assetUrl('/avatars/x.glb')      avatars, animation clips, HDRIs and the
//                                   avatar directory: CLUB_ASSET_ORIGIN
//                                   (https://three.ws by default, open CORS).
//
// API routes go through apiUrl('/api/...'), which is localUrl under another
// name so a reader can tell the two apart.

import { NETWORKS, networkByName, USDC_DECIMALS } from '../shared/networks.js';
import { STYLES, DANCER_IDS } from '../shared/styles.js';
import { fromAtomics } from '../shared/money.js';
import { formatDecimal, t } from './i18n/index.js';

export const DEFAULT_CLUB_NAME = 'x402 Strip Club';
export const DEFAULT_ASSET_ORIGIN = 'https://three.ws';
export const DEFAULT_DANCERS = Object.freeze([
	Object.freeze({ id: '1', name: 'Nyx' }),
	Object.freeze({ id: '2', name: 'Ari' }),
	Object.freeze({ id: '3', name: 'Sable' }),
]);
export const DEFAULT_PRICES = Object.freeze({ tip: '1000', cover: '10000' });

const CONFIG_TIMEOUT_MS = 8000;

function envBase() {
	try {
		return import.meta.env?.BASE_URL || '/';
	} catch {
		return '/';
	}
}

function documentBase() {
	if (typeof document !== 'undefined' && document.baseURI) return document.baseURI;
	if (typeof location !== 'undefined' && location.href) return location.href;
	return 'http://localhost/';
}

/**
 * Absolute URL of the directory the app is served from, always ending in '/'.
 * With Vite's `base: './'` that is the page's own directory.
 */
export function baseUrl() {
	const u = new URL(envBase(), documentBase());
	u.search = '';
	u.hash = '';
	if (!u.pathname.endsWith('/')) u.pathname = u.pathname.replace(/[^/]*$/, '');
	return u.href;
}

const ABSOLUTE = /^[a-z][a-z0-9+.-]*:/i;

/** A file shipped with the client (public/), e.g. '/club/audio/pole.mp3'. */
export function localUrl(path) {
	const p = String(path ?? '');
	if (ABSOLUTE.test(p) || p.startsWith('//')) return p;
	return new URL(p.replace(/^\/+/, ''), baseUrl()).href;
}

/** An API route of this club, e.g. '/api/club/tips?limit=20'. */
export function apiUrl(path) {
	return localUrl(path);
}

/** The configured asset origin, without a trailing slash. */
export function assetOrigin() {
	const raw = getConfig().assetOrigin || DEFAULT_ASSET_ORIGIN;
	return String(raw).replace(/\/+$/, '');
}

/**
 * An avatar, clip, HDRI or directory path on CLUB_ASSET_ORIGIN. Absolute URLs
 * (a gallery GLB already on a CDN) pass through untouched.
 */
export function assetUrl(path) {
	const p = String(path ?? '');
	if (!p || ABSOLUTE.test(p) || p.startsWith('//') || p.startsWith('blob:') || p.startsWith('data:')) return p;
	return assetOrigin() + '/' + p.replace(/^\/+/, '');
}

/** True when a URL points at another origin (credentials must not be sent). */
export function isCrossOrigin(url) {
	try {
		return new URL(url, documentBase()).origin !== new URL(documentBase()).origin;
	} catch {
		return false;
	}
}

/**
 * Rewrite the `url` of every entry of an animation manifest onto the asset
 * origin. The manifest lists clips as root paths ('/animations/clips/idle.json')
 * that only resolve on the host that serves them.
 * @template {{ url?: string }} T
 * @param {T[]} manifest
 * @returns {T[]}
 */
export function mapManifest(manifest) {
	if (!Array.isArray(manifest)) return [];
	return manifest.map((def) => (def && typeof def.url === 'string' ? { ...def, url: assetUrl(def.url) } : def));
}

/** Fetch the animation manifest from the asset origin, urls already mapped. */
export async function fetchManifest(init = { cache: 'force-cache' }) {
	const res = await fetch(assetUrl('/animations/manifest.json'), init);
	if (!res.ok) throw new Error(`HTTP ${res.status} loading animation manifest`);
	return mapManifest(await res.json());
}

function stylesList() {
	return Object.entries(STYLES).map(([key, s]) => {
		const out = { key, label: s.label, durationSec: s.durationSec, track: s.track };
		if (s.pole) out.pole = true;
		return out;
	});
}

const isAtomics = (v) => typeof v === 'string' && /^\d+$/.test(v);

/**
 * Fill gaps and drop junk in a ClubConfig. Pure: also used by the tests and by
 * src/static-api/ to build the config it serves.
 * @param {any} raw
 */
export function normalizeConfig(raw = {}) {
	const r = raw && typeof raw === 'object' ? raw : {};
	const net = networkByName(r.network) || networkByName(r.caip2) || NETWORKS.mainnet;
	const dancers = DANCER_IDS.map((id, i) => {
		const fromServer = Array.isArray(r.dancers) ? r.dancers.find((d) => String(d?.id) === id) : null;
		const name = typeof fromServer?.name === 'string' && fromServer.name.trim()
			? fromServer.name.trim().slice(0, 40)
			: DEFAULT_DANCERS[i].name;
		return { id, name };
	});
	const prices = {
		tip: isAtomics(r.prices?.tip) ? r.prices.tip : DEFAULT_PRICES.tip,
		cover: isAtomics(r.prices?.cover) ? r.prices.cover : DEFAULT_PRICES.cover,
	};
	return {
		name: typeof r.name === 'string' && r.name.trim() ? r.name.trim() : DEFAULT_CLUB_NAME,
		payments: r.payments === 'x402' ? 'x402' : 'demo',
		network: net.name,
		caip2: net.caip2,
		payTo: typeof r.payTo === 'string' && r.payTo ? r.payTo : null,
		asset: typeof r.asset === 'string' && r.asset ? r.asset : net.usdcMint,
		decimals: Number.isInteger(r.decimals) ? r.decimals : USDC_DECIMALS,
		prices,
		feeSponsored: r.feeSponsored === true,
		dancers,
		styles: Array.isArray(r.styles) && r.styles.length ? r.styles : stylesList(),
		assetOrigin: typeof r.assetOrigin === 'string' && /^https?:\/\//.test(r.assetOrigin)
			? r.assetOrigin.replace(/\/+$/, '')
			: DEFAULT_ASSET_ORIGIN,
		rpcProxy: typeof r.rpcProxy === 'string' && r.rpcProxy ? r.rpcProxy : null,
		static: r.static === true,
		// Set when /api/club/config could not be read: the page still renders
		// with defaults, and the checkout says the server is unreachable.
		unavailable: r.unavailable === true,
	};
}

let current = null;

/** The active config (defaults until loadClubConfig resolves). */
export function getConfig() {
	if (current) return current;
	if (typeof window !== 'undefined' && window.CLUB_CONFIG) return window.CLUB_CONFIG;
	return normalizeConfig({});
}

/** Install a config as the active one and publish it on window.CLUB_CONFIG. */
export function setConfig(raw) {
	current = Object.freeze(normalizeConfig(raw));
	if (typeof window !== 'undefined') window.CLUB_CONFIG = current;
	return current;
}

/**
 * Read /api/club/config and publish it. Never throws: when the API is down the
 * club still renders with defaults (config.unavailable === true).
 * @param {{ fetchImpl?: typeof fetch, timeoutMs?: number }} [opts]
 */
export async function loadClubConfig({ fetchImpl = globalThis.fetch, timeoutMs = CONFIG_TIMEOUT_MS } = {}) {
	try {
		const res = await fetchImpl(apiUrl('/api/club/config'), {
			headers: { accept: 'application/json' },
			cache: 'no-store',
			signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined,
		});
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		return setConfig(await res.json());
	} catch (err) {
		try { console.warn('[club] /api/club/config unavailable, using defaults:', err?.message || err); } catch {}
		return setConfig({ unavailable: true });
	}
}

/** '$0.001' for a price kind ('tip' | 'cover') of the active config. */
export function priceLabel(kind) {
	const cfg = getConfig();
	return '$' + formatDecimal(fromAtomics(cfg.prices[kind] ?? '0', cfg.decimals));
}

/** True when the configured cover is free. */
export function coverIsFree() {
	return BigInt(getConfig().prices.cover || '0') === 0n;
}

/** Display name of a dancer slot ('1'..'3'). */
export function dancerName(id) {
	const d = getConfig().dancers.find((x) => x.id === String(id));
	return d?.name || t('dancer.generic', { id });
}

/** Block-explorer link for a transaction on the active network. */
export function explorerTxUrl(signature, network = getConfig().network) {
	const net = networkByName(network) || NETWORKS.mainnet;
	return net.explorerTx(signature);
}
