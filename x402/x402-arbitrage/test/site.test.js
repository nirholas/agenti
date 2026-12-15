// The website: Global Privacy Control published and acknowledged, and no third-party
// tracker anywhere in public/ (the GPC promise holds for every visitor).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));
const files = [];
(function walk(d) {
	for (const n of readdirSync(d)) {
		const p = join(d, n);
		if (statSync(p).isDirectory()) walk(p);
		else files.push(p);
	}
})(PUBLIC);

test('GPC: /.well-known/gpc.json, footer notice and script are wired', async () => {
	const gpc = JSON.parse(readFileSync(join(PUBLIC, '.well-known/gpc.json'), 'utf8'));
	assert.equal(gpc.gpc, true);
	assert.match(gpc.lastUpdate, /^\d{4}-\d{2}-\d{2}$/);
	const html = readFileSync(join(PUBLIC, 'index.html'), 'utf8');
	assert.match(html, /id="gpc-status" hidden/);
	assert.match(html, /<script src="\/gpc\.js" defer><\/script>/);

	// Run gpc.js against a minimal DOM, with and without the signal.
	const src = readFileSync(join(PUBLIC, 'gpc.js'), 'utf8');
	for (const on of [true, false]) {
		const el = { textContent: '', hidden: true };
		new Function('navigator', 'document', src)({ globalPrivacyControl: on }, { getElementById: (id) => (id === 'gpc-status' ? el : null) });
		assert.equal(el.hidden, !on);
		assert.equal(el.textContent, on ? 'Opt-out preference signal honored' : '');
	}
});

test('no third-party analytics, ads or tracking scripts in the site', () => {
	const TRACKERS = /googletagmanager|google-analytics|gtag\(|doubleclick|adsbygoogle|connect\.facebook\.net|fbq\(|posthog|mixpanel|amplitude|segment\.(io|com)|hotjar|clarity\.ms|plausible\.io|umami|usefathom|matomo|static\.cloudflareinsights|vercel-insights|_vercel\/insights/i;
	for (const f of files.filter((p) => /\.(html|js)$/.test(p))) {
		assert.doesNotMatch(readFileSync(f, 'utf8'), TRACKERS, f.replace(PUBLIC, 'public/'));
	}
});
