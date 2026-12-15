#!/usr/bin/env node
// End-to-end check of the static demo build in a real browser (Playwright).
//
//   npm run build:static && npm run test:e2e
//
// Serves dist-static/ from a tiny static server under a sub-path, the way
// GitHub Pages serves the demo (/x402-strip-club/demo/), then:
//
//   1. no JavaScript   the <noscript> guide is shown
//   2. no WebGL        the 2D club boots; tipping a dancer in demo mode puts the
//                      tip in the feed and on the leaderboard; a second tab sees
//                      it live (BroadcastChannel); a reload keeps it (localStorage)
//   3. WebGL           (when this machine's Chromium can create a context) the
//                      3D club boots with ?demo express entry and a tip lands
//                      in the feed
//
// Every request to the local server must succeed, and the console must be free
// of errors other than the known WebGL-less ones. The full network log is
// written to $E2E_OUT (default: <os tmpdir>/x402-strip-club-e2e/network.json).
//
// Against a running server instead (demo mode), e.g. `npm start` after `npm run build`:
//
//   E2E_URL=http://localhost:8787/ npm run test:e2e
//
// Env: E2E_DIST (default dist-static), E2E_BASE (default /x402-strip-club/demo/),
//      E2E_URL, E2E_SKIP_3D=1, E2E_HEADED=1, E2E_SLOW=<factor for every wait>,
//      PLAYWRIGHT_BROWSERS_PATH as usual.

import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const DIST = resolve(ROOT, process.env.E2E_DIST || 'dist-static');
const TARGET = process.env.E2E_URL ? new URL(process.env.E2E_URL) : null;
const BASE = (TARGET ? TARGET.pathname : (process.env.E2E_BASE || '/x402-strip-club/demo/')).replace(/\/?$/, '/');
/** Responses from the club's own origin, seen by the pages (used with E2E_URL). */
const seenLocal = [];
const OUT = process.env.E2E_OUT || join(tmpdir(), 'x402-strip-club-e2e');
// Waits scale with E2E_SLOW (default 1; e.g. 4 on a loaded CI box or a
// SwiftShader run, where the 3D club can take ~60 s to start).
const SLOW = Math.max(1, Number(process.env.E2E_SLOW) || 1);
const t = (ms) => Math.round(ms * SLOW);

const TYPES = {
	'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
	'.json': 'application/json', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8',
	'.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.glb': 'model/gltf-binary',
	'.hdr': 'application/octet-stream', '.wasm': 'application/wasm', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
	'.md': 'text/markdown; charset=utf-8',
};

// Console noise a GPU-less headless browser produces on its own.
const EXPECTED_CONSOLE = [
	/WebGL/i, /GPU stall/i, /GL_[A-Z_]+/, /swiftshader/i, /Automatic fallback to software WebGL/i,
	/THREE\.WebGLRenderer/i,
];

function startServer() {
	const log = [];
	const server = createServer((req, res) => {
		const url = new URL(req.url, 'http://x');
		const record = (status) => log.push({ path: url.pathname, status });
		if (url.pathname === BASE.slice(0, -1)) {
			res.writeHead(301, { location: BASE });
			record(301);
			return res.end();
		}
		if (!url.pathname.startsWith(BASE)) {
			record(404);
			res.writeHead(404).end('outside the demo base');
			return;
		}
		let rel = decodeURIComponent(url.pathname.slice(BASE.length)) || 'index.html';
		if (rel.endsWith('/')) rel += 'index.html';
		const file = normalize(join(DIST, rel));
		if (!file.startsWith(DIST + sep) || !existsSync(file) || !statSync(file).isFile()) {
			record(404);
			res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
			return;
		}
		record(200);
		res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
		createReadStream(file).pipe(res);
	});
	return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ server, log, origin: `http://127.0.0.1:${server.address().port}` })));
}

const results = [];
function check(name, ok, detail = '') {
	results.push({ name, ok: !!ok, detail });
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
}

function watchConsole(page, bucket) {
	page.on('console', (msg) => {
		if (msg.type() !== 'error') return;
		const text = msg.text();
		if (EXPECTED_CONSOLE.some((re) => re.test(text))) return;
		bucket.push(text);
	});
	page.on('pageerror', (err) => {
		if (err?.name === 'WebGLUnavailableError') return;
		bucket.push(`pageerror: ${err?.message || err}`);
	});
}

function watchNetwork(page, origin, external) {
	page.on('requestfailed', (req) => {
		const failure = req.failure()?.errorText;
		if (!req.url().startsWith(origin)) external.push({ url: req.url(), status: 'failed', error: failure });
		// A stream or fetch cut off by navigation is not a failed asset.
		else if (failure !== 'net::ERR_ABORTED') seenLocal.push({ path: new URL(req.url()).pathname, status: 'failed' });
	});
	page.on('response', (res) => {
		if (!res.url().startsWith(origin)) external.push({ url: res.url(), status: res.status() });
		else seenLocal.push({ path: new URL(res.url()).pathname, status: res.status() });
	});
}

async function tipNyx(page) {
	const card = page.locator('.club-pole-card[data-pole-id="1"]');
	await card.locator('.club-pole-select').selectOption('thriller');
	await card.locator('.club-tip-btn:not([disabled])').click();
}

async function liteScenario(chromium, origin) {
	const errors = [];
	const external = [];
	const browser = await chromium.launch({ headless: !process.env.E2E_HEADED, args: ['--disable-3d-apis', '--disable-webgl', '--disable-gpu'] });
	const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
	context.setDefaultTimeout(t(30_000));
	const page = await context.newPage();
	watchConsole(page, errors);
	watchNetwork(page, origin, external);
	const url = origin + BASE;
	await page.goto(url, { waitUntil: 'domcontentloaded' });

	await page.waitForSelector('html[data-club-mode]', { timeout: t(20_000) });
	const mode = await page.getAttribute('html', 'data-club-mode');
	check('no WebGL: the 2D club starts', mode === 'lite', `mode=${mode}`);
	check('no WebGL: the notice explains it', await page.locator('.club-lite-notice h2').isVisible());
	const names = await page.locator('.club-pole-card .club-dancer-name').allTextContents();
	check('no WebGL: three pole cards, Nyx Ari Sable', names.join(',') === 'Nyx,Ari,Sable', names.join(','));
	check('page title', /x402 Strip Club/.test(await page.title()));
	const modePill = await page.locator('#club-mode-pill').textContent();
	check('mode pill says demo', /Demo/.test(modePill || ''), modePill);

	const second = await context.newPage();
	watchConsole(second, errors);
	watchNetwork(second, origin, external);
	await second.goto(url, { waitUntil: 'domcontentloaded' });
	await second.waitForSelector('.club-pole-card');

	await tipNyx(page);
	const toast = page.locator('x402-checkout .toast');
	await toast.waitFor({ timeout: t(10_000) });
	check('demo tip: toast says no money moved', /No real money moved/.test(await toast.textContent()));
	const row = page.locator('#club-tip-feed .club-tip-row', { hasText: 'tipped Nyx' });
	await row.first().waitFor({ timeout: t(10_000) });
	check('demo tip: the tip is in the feed', /Thriller/.test(await row.first().textContent()));
	await page.locator('#club-lb-rows .club-lb-row').first().waitFor({ timeout: t(10_000) });
	check('demo tip: Nyx leads the leaderboard', /Nyx/.test(await page.locator('#club-lb-rows .club-lb-row').first().textContent()));

	const remote = second.locator('#club-tip-feed .club-tip-row', { hasText: 'tipped Nyx' });
	await remote.first().waitFor({ timeout: t(10_000) }).catch(() => {});
	check('second tab sees the tip live', await remote.count() > 0);

	await page.reload({ waitUntil: 'domcontentloaded' });
	const kept = page.locator('#club-tip-feed .club-tip-row', { hasText: 'tipped Nyx' });
	await kept.first().waitFor({ timeout: t(10_000) }).catch(() => {});
	check('the tip survives a reload', await kept.count() > 0);

	const viewers = await second.locator('#club-viewer-count').textContent();
	check('presence counts both tabs', Number(viewers) >= 2, `viewers=${viewers}`);

	await page.keyboard.press('Tab');
	const focused = await page.evaluate(() => document.activeElement?.id || document.activeElement?.className);
	check('first Tab reaches the skip link', focused === 'club-skip-link', String(focused));

	check('no WebGL: no unexpected console errors', errors.length === 0, errors.slice(0, 5).join(' | '));
	await browser.close();
	return { errors, external };
}

async function noScriptScenario(chromium, origin) {
	const browser = await chromium.launch();
	const context = await browser.newContext({ javaScriptEnabled: false });
	context.setDefaultTimeout(t(30_000));
	const page = await context.newPage();
	await page.goto(origin + BASE, { timeout: t(30_000) });
	const text = await page.locator('.club-noscript').innerText().catch(() => '');
	check('no JavaScript: the noscript guide is shown', /JavaScript is turned off/.test(text) && /Nyx, Ari and Sable/.test(text));
	await browser.close();
}

async function threeDScenario(chromium, origin) {
	const errors = [];
	const external = [];
	const browser = await chromium.launch({ headless: !process.env.E2E_HEADED, args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] });
	const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
	page.setDefaultTimeout(t(30_000));
	watchConsole(page, errors);
	watchNetwork(page, origin, external);
	await page.goto(origin + BASE + '?demo', { waitUntil: 'domcontentloaded' });
	await page.waitForSelector('html[data-club-mode]', { timeout: t(20_000) });
	const mode = await page.getAttribute('html', 'data-club-mode');
	if (mode !== '3d') {
		check('WebGL: skipped, this Chromium has no WebGL', true, `mode=${mode}`);
		await browser.close();
		return { errors, external, skipped: true };
	}
	check('WebGL: the 3D club starts', true);
	try {
		await page.locator('.club-pole-card[data-pole-id="1"] .club-tip-btn:not([disabled])').waitFor({ timeout: t(90_000) });
		const names = await page.locator('.club-pole-card .club-dancer-name').allTextContents();
		check('WebGL: pole cards name Nyx Ari Sable', names.join(',') === 'Nyx,Ari,Sable', names.join(','));
		await tipNyx(page);
		const row = page.locator('#club-tip-feed .club-tip-row', { hasText: 'tipped Nyx' });
		await row.first().waitFor({ timeout: t(20_000) });
		check('WebGL: a demo tip lands in the feed', true);
	} catch (err) {
		check('WebGL: tip a dancer', false, err.message.split('\n')[0]);
	}
	check('WebGL: no unexpected console errors', errors.length === 0, errors.slice(0, 5).join(' | '));
	await browser.close();
	return { errors, external };
}

async function main() {
	if (!TARGET && !existsSync(join(DIST, 'index.html'))) {
		console.error(`${DIST}/index.html not found. Run \`npm run build:static\` first.`);
		process.exit(2);
	}
	let chromium;
	try {
		({ chromium } = await import('playwright'));
	} catch {
		console.error('playwright is not installed (npm i -D playwright && npx playwright install chromium)');
		process.exit(2);
	}
	let server = null;
	let log = seenLocal;
	let origin;
	if (TARGET) {
		origin = TARGET.origin;
		console.log(`testing the running club at ${origin}${BASE}`);
	} else {
		({ server, log, origin } = await startServer());
		console.log(`serving ${DIST} at ${origin}${BASE}`);
	}
	const external = [];
	try {
		await noScriptScenario(chromium, origin);
		external.push(...(await liteScenario(chromium, origin)).external);
		if (!process.env.E2E_SKIP_3D) external.push(...(await threeDScenario(chromium, origin)).external);
	} catch (err) {
		check('e2e run', false, err.stack || err.message);
	} finally {
		server?.close();
	}

	const bad = log.filter((r) => r.status === 'failed' || r.status >= 400);
	check(`every local request succeeded (${log.length} requests)`, bad.length === 0, bad.slice(0, 8).map((r) => `${r.status} ${r.path}`).join(', '));
	const extBad = external.filter((r) => r.status === 'failed' || r.status >= 400);
	if (extBad.length) console.log(`note: ${extBad.length} asset-origin requests did not succeed:`, extBad.slice(0, 5));

	mkdirSync(OUT, { recursive: true });
	writeFileSync(join(OUT, 'network.json'), JSON.stringify({ base: BASE, local: log, external }, null, '\t'));
	const failed = results.filter((r) => !r.ok);
	console.log(`\n${results.length - failed.length}/${results.length} checks passed; network log: ${join(OUT, 'network.json')}`);
	process.exit(failed.length ? 1 : 0);
}

main();
