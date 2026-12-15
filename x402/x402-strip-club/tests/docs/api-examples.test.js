// The JSON examples in docs/api.md must have the same fields as what a real
// server returns. Values differ (the docs show a devnet x402 club, the test
// runs a demo club), so only the shape is compared.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { call, startApp } from '../server/_helpers.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const API_MD = readFileSync(resolve(ROOT, 'docs/api.md'), 'utf8');

/** The first ```json block after the `### \`<heading>\`` line in docs/api.md. */
function documented(heading) {
	const at = API_MD.indexOf(`### \`${heading}\``);
	expect(at, `docs/api.md has no "### \`${heading}\`" section`).toBeGreaterThan(-1);
	const block = API_MD.slice(at).match(/```json\n([\s\S]*?)\n```/);
	expect(block, `no JSON example under ${heading}`).toBeTruthy();
	return JSON.parse(block[1]);
}

/** The health row of the "Discovery and operations" table. */
function documentedHealth() {
	const row = API_MD.split('\n').find((line) => line.startsWith('| `GET /api/health` |'));
	expect(row, 'health row missing from docs/api.md').toBeTruthy();
	return JSON.parse(row.split('`')[3]);
}

const keys = (obj) => Object.keys(obj).sort();

/** Fields only in the real response, and fields only in the docs. */
function diff(real, doc) {
	const r = keys(real);
	const d = keys(doc);
	return { undocumented: r.filter((k) => !d.includes(k)), notReturned: d.filter((k) => !r.includes(k)) };
}
const SAME = { undocumented: [], notReturned: [] };

describe('docs/api.md examples match real responses', () => {
	let t;
	beforeAll(async () => {
		t = await startApp();
		// One tip, so the tips list and the leaderboard have a row to compare.
		const r = await call(t.base, '/api/x402/dance-tip?dancer=2&dance=rumba');
		expect(r.status).toBe(200);
	});
	afterAll(() => t.close());

	it('GET /api/health', async () => {
		const r = await call(t.base, '/api/health');
		expect(keys(r.body)).toEqual(keys(documentedHealth()));
	});

	it('GET /api/club/config', async () => {
		const r = await call(t.base, '/api/club/config');
		const doc = documented('GET /api/club/config');
		expect(diff(r.body, doc)).toEqual(SAME);
		expect(keys(r.body.prices)).toEqual(keys(doc.prices));
		expect(keys(r.body.dancers[0])).toEqual(keys(doc.dancers[0]));
		for (const k of keys(doc.styles[0])) expect(r.body.styles.some((s) => k in s), `no style has "${k}"`).toBe(true);
	});

	it('GET /api/club/tips', async () => {
		const r = await call(t.base, '/api/club/tips');
		const doc = documented('GET /api/club/tips');
		expect(keys(r.body)).toEqual(keys(doc));
		expect(r.body.tips.length).toBeGreaterThan(0);
		expect(diff(r.body.tips[0], doc.tips[0])).toEqual(SAME);
	});

	it('agent / agent_tip_count mean what docs/api.md says', async () => {
		expect(API_MD).toMatch(/User-Agent[\s\S]{0,40}contains `x402-strip-club-mcp`/);
		expect(API_MD).not.toMatch(/always\s+`false`\s+and\s+`0`/);
		const before = (await call(t.base, '/api/club/leaderboard?window=day')).body.rows.find((r) => r.dancer === '1').agent_tip_count;
		await call(t.base, '/api/x402/dance-tip?dancer=1&dance=rumba', { headers: { 'user-agent': 'x402-strip-club-agent (examples/tip-agent.mjs)' } });
		expect((await call(t.base, '/api/club/tips?limit=1')).body.tips[0].agent).toBe(true);
		await call(t.base, '/api/x402/dance-tip?dancer=1&dance=rumba');
		expect((await call(t.base, '/api/club/tips?limit=1')).body.tips[0].agent).toBe(false);
		const after = (await call(t.base, '/api/club/leaderboard?window=day')).body.rows.find((r) => r.dancer === '1').agent_tip_count;
		expect(after).toBe(before + 1);
	});

	it('GET /api/club/leaderboard', async () => {
		const r = await call(t.base, '/api/club/leaderboard?window=day');
		const doc = documented('GET /api/club/leaderboard');
		expect(keys(r.body)).toEqual(keys(doc));
		expect(diff(r.body.rows[0], doc.rows[0])).toEqual(SAME);
	});
});
