// The page and its dancers: the lineup is Nyx, Ari and Sable everywhere the
// client names a dancer, and index.html carries the SEO, sharing, discovery
// and accessibility hooks for both builds.

import { describe, it, expect, afterEach, vi } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderIndexHtml, discoveryLinks, DEV_API_ROUTE } from '../../vite.config.js';
import { DANCER_LOOKS } from '../../src/club-dancers.js';
import { DEFAULT_DANCERS } from '../../src/config.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const INDEX = readFileSync(resolve(ROOT, 'index.html'), 'utf8');

function walk(dir, out = []) {
	for (const name of readdirSync(dir)) {
		const p = join(dir, name);
		if (statSync(p).isDirectory()) walk(p, out);
		else if (/\.(js|mjs|css|html|json|webmanifest)$/.test(name)) out.push(p);
	}
	return out;
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});

describe('dancers', () => {
	it('are Nyx, Ari and Sable in slots 1-3', () => {
		expect(DANCER_LOOKS.map((d) => [d.id, d.name])).toEqual([['1', 'Nyx'], ['2', 'Ari'], ['3', 'Sable']]);
		expect(DEFAULT_DANCERS.map((d) => d.name)).toEqual(['Nyx', 'Ari', 'Sable']);
		for (const d of DANCER_LOOKS) {
			expect(d.bio.length).toBeGreaterThan(10);
			expect(d.avatar ?? d.avatarId).toBeTruthy();
		}
	});

	it('take their stage names from the config', async () => {
		vi.resetModules();
		vi.stubGlobal('window', { CLUB_CONFIG: { dancers: [{ id: '1', name: 'Vega' }, { id: '2', name: 'Ari' }, { id: '3', name: 'Sable' }] } });
		const { dancerMeta } = await import('../../src/club-dancers.js');
		expect(dancerMeta().map((d) => d.name)).toEqual(['Vega', 'Ari', 'Sable']);
		expect(dancerMeta()[0].palette).toBe('pink');
	});

	it('no client file names a previous lineup', () => {
		const files = [...walk(resolve(ROOT, 'src')), resolve(ROOT, 'index.html'), resolve(ROOT, 'public/manifest.webmanifest')];
		const old = /\b(Dylan|Nich|Vernington)\b/;
		const hits = files.filter((f) => old.test(readFileSync(f, 'utf8'))).map((f) => f.slice(ROOT.length + 1));
		expect(hits).toEqual([]);
	});
});

describe('index.html', () => {
	it('has the essentials for search, sharing and agents', () => {
		expect(INDEX).toMatch(/<html lang="en"/);
		expect(INDEX).toMatch(/<title>x402 Strip Club[^<]*<\/title>/);
		expect(INDEX).toMatch(/<meta name="description" content="[^"]{80,}"/);
		expect(INDEX).toMatch(/<meta name="theme-color"/);
		expect(INDEX).toMatch(/<link rel="manifest" href="\/manifest\.webmanifest"/);
		expect(INDEX).toContain('<!--club:discovery-->');
		expect(INDEX).toMatch(/<noscript>[\s\S]*x402[\s\S]*<\/noscript>/);
		expect(INDEX).toMatch(/<script type="module" src="\/src\/main\.js"><\/script>/);
	});

	it('is navigable: skip link, landmarks, labelled controls', () => {
		expect(INDEX).toMatch(/class="club-skip-link"/);
		expect(INDEX).toMatch(/<main id="club-stage"/);
		expect(INDEX).toMatch(/<aside id="club-right" aria-label=/);
		expect(INDEX).toMatch(/<header id="club-top">/);
		// Every icon-only button carries an accessible name.
		for (const m of INDEX.matchAll(/<button[^>]*>([^<]*)<\/button>/g)) {
			const hasText = m[1].replace(/[^\p{L}\p{N}]/gu, '').length > 0;
			if (!hasText) expect(m[0], m[0]).toMatch(/aria-label="[^"]+"/);
		}
	});

	it('server build: absolute share URLs, x402 discovery links, server-only copy', () => {
		const html = renderIndexHtml(INDEX, { url: 'https://club.example.com/', isStatic: false, version: '1.2.3' });
		expect(html).toContain('<link rel="canonical" href="https://club.example.com/" />');
		expect(html).toContain('<meta property="og:image" content="https://club.example.com/og.png" />');
		expect(html).toContain('<meta name="twitter:card" content="summary_large_image" />');
		expect(discoveryLinks({ isStatic: false })).toContain('<link rel="help" type="application/json" href=".well-known/x402"');
		expect(discoveryLinks({ isStatic: false })).toContain('<link rel="alternate" type="text/plain" href="llms.txt" title="LLM guide" />');
		expect(html).toContain('curl -i "https://club.example.com/api/x402/dance-tip');
		expect(html).not.toMatch(/static-only|server-only|club:seo|__CLUB_URL__/);
		const ld = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)[1]);
		const app = ld['@graph'].find((n) => n['@type'].includes('VideoGame'));
		expect(app.offers[0]).toMatchObject({ price: '0.001', priceCurrency: 'USDC' });
		expect(app.author.name).toBe('nirholas');
		expect(ld['@graph'].find((n) => n['@type'] === 'SoftwareSourceCode').codeRepository).toBe('https://github.com/nirholas/x402-strip-club');
	});

	it('static build: no server discovery links, demo copy instead', () => {
		const html = renderIndexHtml(INDEX, { url: 'https://nirholas.github.io/x402-strip-club/demo/', isStatic: true, version: '1.2.3' });
		expect(html).toContain('<link rel="canonical" href="https://nirholas.github.io/x402-strip-club/demo/" />');
		expect(html).not.toContain('href=".well-known/x402"');
		expect(discoveryLinks({ isStatic: true })).not.toContain('.well-known');
		expect(discoveryLinks({ isStatic: true })).toContain('href="llms.txt"');
		expect(html).toContain('This is the static demo');
		expect(html).not.toMatch(/static-only|server-only|club:seo/);
	});

	it('without a public URL keeps share tags relative rather than wrong', () => {
		const html = renderIndexHtml(INDEX, { url: '', isStatic: false, version: '1.0.0' });
		expect(html).not.toContain('rel="canonical"');
		expect(html).toContain('<meta property="og:image" content="./og.png" />');
	});
});

describe('dev API routing', () => {
	it.each([
		['/api/club/config', true], ['/.well-known/x402', true], ['/openapi.json', true], ['/llms.txt', true],
		['/mcp', true], ['/metrics', true], ['/src/main.js', false], ['/club/venue/club-venue.glb', false], ['/', false],
	])('%s → %s', (path, mounted) => {
		expect(DEV_API_ROUTE.test(path)).toBe(mounted);
	});
});
