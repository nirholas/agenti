// Content-Security-Policy: the policy itself, the headers per CLUB_CSP mode,
// the violation report endpoint and the config switches.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { buildPolicy, CspReportLog, parseCspReports, parseFrameAncestors } from '../../server/csp.mjs';
import { loadConfig } from '../../server/config.mjs';
import { call, startApp } from './_helpers.js';

const directives = (policy) => Object.fromEntries(policy.split(';').map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));

describe('buildPolicy', () => {
	const p = directives(buildPolicy({ assetOrigin: 'https://assets.example.com/some/path' }));

	it('keeps scripts strict: no inline, no eval, wasm allowed', () => {
		expect(p['script-src']).toContain("'self'");
		expect(p['script-src']).toContain("'wasm-unsafe-eval'");
		expect(p['script-src']).not.toContain("'unsafe-inline'");
		expect(p['script-src']).not.toContain("'unsafe-eval'");
		expect(p['object-src']).toEqual(["'none'"]);
		expect(p['base-uri']).toEqual(["'self'"]);
	});

	it('allows the asset origin (origin only) for scripts, media, images and fetches', () => {
		for (const d of ['script-src', 'img-src', 'media-src', 'connect-src']) expect(p[d]).toContain('https://assets.example.com');
		expect(buildPolicy({ assetOrigin: 'https://assets.example.com/some/path' })).not.toContain('/some/path');
	});

	it('allows the model-viewer CDNs and blob workers', () => {
		expect(p['script-src']).toEqual(expect.arrayContaining(['https://cdn.jsdelivr.net', 'https://cdnjs.cloudflare.com', 'https://unpkg.com']));
		expect(p['worker-src']).toEqual(["'self'", 'blob:']);
	});

	it('frames only from self by default', () => {
		expect(p['frame-ancestors']).toEqual(["'self'"]);
	});
});

describe('parseFrameAncestors', () => {
	it('defaults to self and accepts *, none and origins', () => {
		expect(parseFrameAncestors('')).toEqual(["'self'"]);
		expect(parseFrameAncestors('*')).toEqual(['*']);
		expect(parseFrameAncestors('none')).toEqual(["'none'"]);
		expect(parseFrameAncestors('https://a.example https://b.example:8443/')).toEqual(["'self'", 'https://a.example', 'https://b.example:8443']);
	});

	it('rejects paths, other schemes and junk (no directive injection)', () => {
		expect(parseFrameAncestors('https://a.example/embed')).toBeNull();
		expect(parseFrameAncestors('javascript:alert(1)')).toBeNull();
		expect(parseFrameAncestors("https://a.example; script-src 'unsafe-inline'")).toBeNull();
	});
});

describe('config', () => {
	it('CLUB_CSP defaults to report-only and is validated', () => {
		expect(loadConfig({ LOG_LEVEL: 'silent' }).csp).toBe('report-only');
		expect(loadConfig({ LOG_LEVEL: 'silent', CLUB_CSP: 'Enforce' }).csp).toBe('enforce');
		expect(() => loadConfig({ LOG_LEVEL: 'silent', CLUB_CSP: 'strict' })).toThrow(/CLUB_CSP/);
		expect(() => loadConfig({ LOG_LEVEL: 'silent', CLUB_FRAME_ANCESTORS: 'ftp://x' })).toThrow(/CLUB_FRAME_ANCESTORS/);
	});
});

describe('parseCspReports', () => {
	it('reads report-uri bodies and strips query strings', () => {
		const [v] = parseCspReports({
			'csp-report': {
				'document-uri': 'https://club.example/?wallet=abc#x',
				'violated-directive': 'script-src-elem',
				'effective-directive': 'script-src-elem',
				'blocked-uri': 'https://evil.example/x.js?token=secret',
				'source-file': 'https://club.example/assets/main.js',
				'line-number': 12,
				disposition: 'report',
			},
		});
		expect(v).toMatchObject({ directive: 'script-src-elem', blocked: 'https://evil.example/x.js', document: 'https://club.example/', line: 12, disposition: 'report' });
		expect(JSON.stringify(v)).not.toContain('secret');
	});

	it('reads Reporting API batches and skips other report types', () => {
		const out = parseCspReports([
			{ type: 'csp-violation', url: 'https://club.example/', body: { effectiveDirective: 'connect-src', blockedURL: 'https://rpc.example/', disposition: 'enforce' } },
			{ type: 'deprecation', body: {} },
			{ type: 'csp-violation', body: { effectiveDirective: 'script-src-elem', blockedURL: 'inline' } },
		]);
		expect(out).toHaveLength(2);
		expect(out[0]).toMatchObject({ directive: 'connect-src', blocked: 'https://rpc.example/', disposition: 'enforce' });
		expect(out[1].blocked).toBe('inline');
	});

	it('bounds junk', () => {
		expect(parseCspReports(null)).toEqual([]);
		expect(parseCspReports({ 'csp-report': { 'effective-directive': 'x'.repeat(500) } })[0].directive).toBe('other');
		expect(parseCspReports(Array.from({ length: 100 }, () => ({ type: 'csp-violation', body: {} })))).toHaveLength(20);
	});
});

describe('CspReportLog', () => {
	it('logs each violation once per window', () => {
		let now = 0;
		const log = new CspReportLog({ windowMs: 1000, maxKeys: 2, now: () => now });
		const v = { directive: 'script-src', blocked: 'inline' };
		expect(log.fresh(v)).toBe(true);
		expect(log.fresh(v)).toBe(false);
		now = 1000;
		expect(log.fresh(v)).toBe(true);
		log.fresh({ directive: 'a', blocked: 'b' });
		log.fresh({ directive: 'c', blocked: 'd' });
		expect(log.seen.size).toBe(2);
	});
});

describe('headers on served HTML', () => {
	let dir;
	const apps = [];
	const start = async (env) => {
		const t = await startApp({ env, configOverrides: { staticDir: dir }, serveStatic: true });
		apps.push(t);
		return t;
	};
	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), 'club-csp-'));
		writeFileSync(join(dir, 'index.html'), '<!doctype html><title>club</title>');
		writeFileSync(join(dir, 'app.js'), 'console.log(1)');
	});
	afterAll(async () => {
		for (const t of apps) await t.close();
		rmSync(dir, { recursive: true, force: true });
	});

	it('report-only by default, with frame-ancestors enforced', async () => {
		const t = await start({});
		const r = await call(t.base, '/');
		expect(r.status).toBe(200);
		expect(r.headers.get('content-security-policy-report-only')).toMatch(/script-src 'self' 'wasm-unsafe-eval'.*report-uri \/api\/csp-report; report-to csp$/);
		expect(r.headers.get('content-security-policy')).toBe("frame-ancestors 'self'");
		expect(r.headers.get('reporting-endpoints')).toBe(`csp="${t.base}/api/csp-report"`);
		// SPA fallback is HTML too.
		expect((await call(t.base, '/club')).headers.get('content-security-policy-report-only')).toBeTruthy();
		// Non-HTML files carry no policy.
		const js = await call(t.base, '/app.js');
		expect(js.headers.get('content-security-policy')).toBeNull();
		expect(js.headers.get('content-security-policy-report-only')).toBeNull();
	});

	it('enforce sends the full policy as Content-Security-Policy', async () => {
		const t = await start({ CLUB_CSP: 'enforce', CLUB_FRAME_ANCESTORS: 'https://embed.example' });
		const r = await call(t.base, '/');
		expect(r.headers.get('content-security-policy')).toMatch(/default-src 'self';.*frame-ancestors 'self' https:\/\/embed\.example; report-uri/);
		expect(r.headers.get('content-security-policy-report-only')).toBeNull();
	});

	it('off sends no policy headers', async () => {
		const t = await start({ CLUB_CSP: 'off' });
		const r = await call(t.base, '/');
		expect(r.headers.get('content-security-policy')).toBeNull();
		expect(r.headers.get('content-security-policy-report-only')).toBeNull();
		expect(r.headers.get('reporting-endpoints')).toBeNull();
	});

	it('the API landing page (no built client) carries the policy too', async () => {
		const t = await startApp({});
		apps.push(t);
		const r = await call(t.base, '/');
		expect(r.headers.get('content-type')).toMatch(/text\/html/);
		expect(r.headers.get('content-security-policy-report-only')).toMatch(/default-src 'self'/);
	});
});

describe('POST /api/csp-report', () => {
	let t;
	beforeAll(async () => {
		t = await startApp({});
	});
	afterAll(async () => t.close());

	it('accepts both report formats and counts them by directive', async () => {
		const a = await call(t.base, '/api/csp-report', {
			method: 'POST',
			headers: { 'Content-Type': 'application/csp-report' },
			body: JSON.stringify({ 'csp-report': { 'effective-directive': 'img-src', 'blocked-uri': 'https://x.example/a.png' } }),
		});
		expect(a.status).toBe(204);
		const b = await call(t.base, '/api/csp-report', {
			method: 'POST',
			headers: { 'Content-Type': 'application/reports+json' },
			body: JSON.stringify([{ type: 'csp-violation', body: { effectiveDirective: 'img-src', blockedURL: 'https://y.example/b.png' } }]),
		});
		expect(b.status).toBe(204);
		const m = await call(t.base, '/metrics');
		expect(m.text).toContain('csp_reports_total{directive="img-src"} 2');
	});

	it('rejects non-JSON, oversized bodies and GET', async () => {
		expect((await call(t.base, '/api/csp-report', { method: 'POST', body: 'nope' })).status).toBe(400);
		expect((await call(t.base, '/api/csp-report', { method: 'POST', body: 'x'.repeat(17 * 1024) })).status).toBe(413);
		expect((await call(t.base, '/api/csp-report')).status).toBe(405);
	});
});
