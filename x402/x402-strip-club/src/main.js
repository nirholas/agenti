// Entry point of the club page.
//
//   0. pick the UI language and translate the static markup (src/i18n/)
//   1. static demo build only: install the in-browser API (src/static-api/)
//   2. load the runtime config (GET /api/club/config → window.CLUB_CONFIG)
//   3. install the checkout (window.X402.pay, src/pay/)
//   4. start presence + reactions, then the scene modules in the order the
//      page needs them: the walk-in, the door, the club floor. A browser that
//      cannot run WebGL (or a visitor who opens the page with ?lite) gets the
//      2D club (src/club-lite.js) instead.

import './club.css';
// Platform quirks (iOS Safari, coarse pointers); after club.css so it wins ties.
import './mobile.css';
import { getConfig, loadClubConfig, priceLabel } from './config.js';
import { installCheckout } from './pay/index.js';
import { showViewerCount, startPresence, startReactions } from './club-presence.js';
import { initI18n, t } from './i18n/index.js';

// Replaced at build time by vite.config.js (`define`).
const STATIC_BUILD = typeof __CLUB_STATIC__ !== 'undefined' && __CLUB_STATIC__;
const VERSION = typeof __CLUB_VERSION__ !== 'undefined' ? __CLUB_VERSION__ : '0.0.0';

/**
 * Can this browser start WebGL? Same probe as src/webgl-support.js, kept here
 * so the entry chunk does not pull in three.js before it knows it needs it.
 */
function webglAvailable() {
	try {
		const canvas = document.createElement('canvas');
		const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
		const ok = !!(gl && typeof gl.getParameter === 'function');
		gl?.getExtension?.('WEBGL_lose_context')?.loseContext();
		return ok;
	} catch {
		return false;
	}
}

/** Fill price and name placeholders in the static markup from the config. */
function applyConfigToPage(cfg) {
	for (const el of document.querySelectorAll('[data-price]')) {
		el.textContent = priceLabel(el.dataset.price);
	}
	for (const el of document.querySelectorAll('[data-club-name]')) {
		el.textContent = cfg.name;
	}
	const mode = document.getElementById('club-mode-pill');
	if (mode) {
		mode.textContent = cfg.payments === 'x402' ? `x402 · Solana${cfg.network === 'devnet' ? ' devnet' : ''}` : t('mode.demo');
		mode.title = cfg.payments === 'x402' ? t('mode.x402_title') : t('mode.demo_title');
	}
	document.documentElement.dataset.payments = cfg.payments;
}

/** @returns {Promise<boolean>} false when the module could not get a WebGL context */
async function importScene(path, loader) {
	try {
		await loader();
		return true;
	} catch (err) {
		if (err?.name === 'WebGLUnavailableError') return false;
		console.error(`[club] ${path} failed to start`, err);
		return true;
	}
}

async function startLite(reason) {
	const { startLiteClub } = await import('./club-lite.js');
	startLiteClub({ reason });
	document.documentElement.dataset.clubMode = 'lite';
}

async function boot() {
	// Before anything renders: the scene modules build their UI with t().
	await initI18n();
	if (STATIC_BUILD) {
		const { installStaticApi } = await import('./static-api/index.js');
		installStaticApi({ version: VERSION });
	}
	const cfg = await loadClubConfig();
	installCheckout();
	applyConfigToPage(cfg);
	showViewerCount(1);
	startPresence();
	startReactions();

	const forced = new URLSearchParams(location.search).has('lite');
	if (forced || !webglAvailable()) {
		await startLite(forced ? 'forced' : 'no-webgl');
		return;
	}
	document.documentElement.dataset.clubMode = '3d';
	// Each module wires its listeners when it evaluates. The door (club-gate)
	// goes last because it may dispatch `club:admitted` straight away (a pass
	// cached from earlier tonight, or ?demo express entry), and the walk-in and
	// the club floor must already be listening for it.
	await importScene('club-entrance', () => import('./club-entrance.js'));
	// The probe passed but the real context can still be refused (a mobile
	// browser out of live contexts, a GPU reset): fall back to the 2D club.
	if (!(await importScene('club', () => import('./club.js')))) {
		document.querySelectorAll('.webgl-fallback').forEach((el) => el.remove());
		await startLite('no-webgl');
		return;
	}
	await importScene('club-gate', () => import('./club-gate.js'));
}

boot().catch((err) => {
	console.error('[club] boot failed', err);
	const status = document.getElementById('club-status');
	if (status) {
		status.hidden = false;
		status.dataset.kind = 'error';
		status.textContent = t('boot.failed');
	}
});

export { getConfig };
