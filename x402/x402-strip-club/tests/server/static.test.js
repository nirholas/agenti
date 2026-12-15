// Serving the built client: content types, caching, compression, SPA fallback.

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { call, startApp } from './_helpers.js';

/** Raw GET without fetch's transparent decompression. */
function raw(url, headers = {}) {
	return new Promise((resolve, reject) => {
		request(url, { headers }, (res) => {
			const chunks = [];
			res.on('data', (c) => chunks.push(c));
			res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
		}).on('error', reject).end();
	});
}

describe('static client', () => {
	let dir;
	let t;
	const js = `console.log(${JSON.stringify('x'.repeat(4000))});\n`;
	beforeAll(async () => {
		dir = mkdtempSync(join(tmpdir(), 'club-static-'));
		mkdirSync(join(dir, 'assets'));
		mkdirSync(join(dir, 'club', 'audio'), { recursive: true });
		writeFileSync(join(dir, 'index.html'), '<!doctype html><title>club</title>');
		writeFileSync(join(dir, 'assets', 'main-abc123.js'), js);
		writeFileSync(join(dir, 'club', 'audio', 'rumba.ogg'), Buffer.alloc(5000, 1));
		writeFileSync(join(dir, '.env'), 'SECRET=1');
		t = await startApp({ configOverrides: { staticDir: dir }, serveStatic: true });
	});
	afterAll(async () => {
		await t.close();
		rmSync(dir, { recursive: true, force: true });
	});

	it('serves index.html uncached', async () => {
		const r = await raw(`${t.base}/`);
		expect(r.status).toBe(200);
		expect(r.headers['content-type']).toBe('text/html; charset=utf-8');
		expect(r.headers['cache-control']).toBe('no-cache');
		expect(r.body.toString()).toContain('<title>club</title>');
	});

	it('caches hashed assets forever and compresses them', async () => {
		const plain = await raw(`${t.base}/assets/main-abc123.js`);
		expect(plain.headers['content-type']).toBe('text/javascript; charset=utf-8');
		expect(plain.headers['cache-control']).toBe('public, max-age=31536000, immutable');
		expect(plain.headers['content-encoding']).toBeUndefined();
		expect(plain.body.toString()).toBe(js);

		const br = await raw(`${t.base}/assets/main-abc123.js`, { 'accept-encoding': 'gzip, deflate, br' });
		expect(br.headers['content-encoding']).toBe('br');
		expect(brotliDecompressSync(br.body).toString()).toBe(js);
		expect(br.body.length).toBeLessThan(js.length);

		const gz = await raw(`${t.base}/assets/main-abc123.js`, { 'accept-encoding': 'gzip' });
		expect(gz.headers['content-encoding']).toBe('gzip');
		expect(gunzipSync(gz.body).toString()).toBe(js);
	});

	it('answers conditional requests with 304', async () => {
		const first = await raw(`${t.base}/assets/main-abc123.js`);
		const again = await raw(`${t.base}/assets/main-abc123.js`, { 'if-none-match': first.headers.etag });
		expect(again.status).toBe(304);
		expect(again.body.length).toBe(0);
	});

	it('serves byte ranges for media', async () => {
		const r = await raw(`${t.base}/club/audio/rumba.ogg`, { range: 'bytes=100-199' });
		expect(r.status).toBe(206);
		expect(r.headers['content-type']).toBe('audio/ogg');
		expect(r.headers['content-range']).toBe('bytes 100-199/5000');
		expect(r.body.length).toBe(100);
		expect((await raw(`${t.base}/club/audio/rumba.ogg`, { range: 'bytes=9000-' })).status).toBe(416);
	});

	it('falls back to index.html for client routes, not for missing files', async () => {
		const spa = await raw(`${t.base}/club/backstage`, { accept: 'text/html' });
		expect(spa.status).toBe(200);
		expect(spa.headers['content-type']).toMatch(/text\/html/);
		const missing = await call(t.base, '/assets/gone-123.js');
		expect(missing.status).toBe(404);
	});

	it('never serves dotfiles or escapes the root', async () => {
		expect((await raw(`${t.base}/.env`)).status).toBe(404);
		expect((await raw(`${t.base}/..%2fpackage.json`)).status).toBe(404);
		// URL parsing resolves the dots first; what is left is a client route.
		const dots = await raw(`${t.base}/%2e%2e/%2e%2e/etc/passwd`);
		expect(dots.body.toString()).toContain('<title>club</title>');
		expect((await raw(`${t.base}/%2e%2e/%2e%2e/etc/hosts.txt`)).status).toBe(404);
	});

	it('keeps the API JSON even with static files on', async () => {
		const r = await call(t.base, '/api/nope');
		expect(r.status).toBe(404);
		expect(r.body.error).toBe('not_found');
	});
});

describe('as connect middleware', () => {
	it('passes non-API requests to next()', async () => {
		const t = await startApp();
		try {
			let nexted = 0;
			const res = { once() {}, writeHead() {}, end() {}, setHeader() {} };
			await t.app.handle({ url: '/index.html', method: 'GET', headers: {}, socket: {} }, res, () => nexted++);
			expect(nexted).toBe(1);
		} finally {
			await t.close();
		}
	});
});
