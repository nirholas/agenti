// Discovery documents: builders, routes served by the app, and the static
// copies for the website.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { buildLlmsFull, discoveryRoutes, llmsTxt, LOCAL_ORIGIN, robotsTxt, staticDiscoveryFiles } from '../../server/discovery.mjs';
import { TOOL_NAMES } from '../../server/mcp/tools.mjs';
import { call, makeConfig, startApp, x402Env } from '../server/_helpers.js';

const BASE = 'https://club.example.com';

async function route(path, config = makeConfig()) {
	return discoveryRoutes[path]({ config, baseUrl: BASE, req: {} });
}

describe('builders', () => {
	it('/.well-known/x402 lists both paid resources with accepts in x402 mode', async () => {
		const { body } = await route('/.well-known/x402', makeConfig(x402Env()));
		expect(body.x402Version).toBe(2);
		expect(body.resources.map((r) => r.resource)).toEqual([`${BASE}/api/x402/dance-tip`, `${BASE}/api/x402/club-cover`]);
		expect(body.resources[0].accepts[0]).toMatchObject({ scheme: 'exact', amount: '1000', network: 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1' });
		expect(body.items[0].accepts[0].resource).toBe(`${BASE}/api/x402/dance-tip`);
		expect(body.items[0].metadata.input.queryParams.dance.enum).toContain('rumba');
		expect(body.links.mcp).toBe(`${BASE}/mcp`);
	});

	it('/.well-known/x402 marks demo resources free', async () => {
		const { body } = await route('/.well-known/x402');
		expect(body.payments).toBe('demo');
		expect(body.resources.every((r) => r.free && r.accepts.length === 0)).toBe(true);
	});

	it('/openapi.json is OpenAPI 3.1 with x-402 on paid routes', async () => {
		const { body } = await route('/openapi.json', makeConfig(x402Env()));
		expect(body.openapi).toBe('3.1.0');
		expect(body.servers[0].url).toBe(BASE);
		const tip = body.paths['/api/x402/dance-tip'].get;
		expect(tip['x-402']).toMatchObject({ scheme: 'exact', amount: '1000', charged: true });
		expect(tip.responses[402]).toBeTruthy();
		for (const p of ['/api/club/config', '/api/club/tips', '/api/club/leaderboard', '/mcp', '/api/health']) expect(body.paths[p]).toBeTruthy();
		const ids = Object.values(body.paths).flatMap((ops) => Object.values(ops).map((o) => o.operationId));
		expect(new Set(ids).size).toBe(ids.length);
	});

	it('/llms.txt substitutes the club origin', async () => {
		const r = await route('/llms.txt');
		expect(r.headers['Content-Type']).toMatch(/text\/plain/);
		expect(r.body).toMatch(/^# x402 Strip Club\n\n> /);
		expect(r.body).toContain(`${BASE}/mcp`);
		expect(r.body).not.toContain(LOCAL_ORIGIN);
		expect(llmsTxt(null)).toContain(LOCAL_ORIGIN);
	});

	it('/llms-full.txt contains every doc', async () => {
		const r = await route('/llms-full.txt');
		expect(r.body.length).toBeGreaterThan(20_000);
		expect(r.body).toContain('# Payments with x402');
		expect(r.body).toContain('# MCP server');
		expect(buildLlmsFull()).toContain('source: https://github.com/nirholas/x402-strip-club/blob/main/docs/api.md');
	});

	it('MCP server card and manifest point at /mcp and list the tools', async () => {
		const card = (await route('/.well-known/mcp/server-card.json')).body;
		expect(card.serverInfo.name).toBe('io.github.nirholas/x402-strip-club');
		expect(card.transport).toMatchObject({ type: 'streamable-http', url: `${BASE}/mcp` });
		expect(card.tools.map((t) => t.name)).toEqual(TOOL_NAMES);
		const manifest = (await route('/.well-known/mcp.json')).body;
		expect(manifest.mcpServers['x402-strip-club-remote']).toEqual({ type: 'http', url: `${BASE}/mcp` });
		expect(manifest.mcpServers['x402-strip-club'].args).toContain('x402-strip-club-mcp');
	});

	it('A2A agent card has skills', async () => {
		const card = (await route('/.well-known/agent-card.json')).body;
		expect(card.name).toBe('x402 Strip Club');
		expect(card.skills.map((s) => s.id)).toEqual(['tip-dancer', 'pay-cover', 'quote-price', 'club-stats']);
		expect(card.url).toBe(`${BASE}/mcp`);
	});

	it('legacy ai-plugin manifest points at the OpenAPI document', async () => {
		const m = (await route('/.well-known/ai-plugin.json')).body;
		expect(m.schema_version).toBe('v1');
		expect(m.api.url).toBe(`${BASE}/openapi.json`);
		expect(m.name_for_model).toMatch(/^[a-z0-9_]+$/);
	});

	it('security.txt has Contact, Expires and Canonical', async () => {
		const { body } = await route('/.well-known/security.txt');
		expect(body).toMatch(/^Contact: https:\/\/github\.com\/nirholas\/x402-strip-club\/security/m);
		const exp = /^Expires: (.+)$/m.exec(body)[1];
		expect(new Date(exp).getTime()).toBeGreaterThan(Date.now());
		expect(body).toContain(`Canonical: ${BASE}/.well-known/security.txt`);
	});

	it('robots.txt welcomes AI crawlers and links the sitemap', async () => {
		const txt = robotsTxt(BASE);
		for (const bot of ['GPTBot', 'ClaudeBot', 'PerplexityBot', 'Google-Extended', 'CCBot']) expect(txt).toContain(`User-agent: ${bot}\nAllow: /`);
		expect(txt).toContain(`Sitemap: ${BASE}/sitemap.xml`);
		expect(txt).not.toMatch(/Disallow: \/\s*$/m);
		const sm = (await route('/sitemap.xml')).body;
		expect(sm).toMatch(/^<\?xml/);
		expect(sm).toContain(`<loc>${BASE}/</loc>`);
	});
});

describe('served by the app', () => {
	let t;
	beforeAll(async () => {
		t = await startApp();
	});
	afterAll(() => t.close());

	it('serves every discovery route with CORS and the right type', async () => {
		for (const [path, type] of [
			['/.well-known/x402', /json/], ['/openapi.json', /json/], ['/llms.txt', /text\/plain/], ['/llms-full.txt', /text\/plain/],
			['/.well-known/ai-plugin.json', /json/], ['/.well-known/mcp.json', /json/], ['/.well-known/mcp/server-card.json', /json/],
			['/.well-known/agent-card.json', /json/], ['/.well-known/security.txt', /text\/plain/], ['/robots.txt', /text\/plain/], ['/sitemap.xml', /xml/],
		]) {
			const r = await call(t.base, path);
			expect(r.status, path).toBe(200);
			expect(r.headers.get('content-type'), path).toMatch(type);
			expect(r.headers.get('access-control-allow-origin'), path).toBe('*');
		}
		const llms = await call(t.base, '/llms.txt');
		expect(llms.text).toContain(`${t.base}/mcp`);
	});
});

describe('static copies for the website', () => {
	it('returns every file, with no paid resources', async () => {
		const files = await staticDiscoveryFiles({ pages: ['https://nirholas.github.io/x402-strip-club/docs/'] });
		expect(Object.keys(files).sort()).toEqual([
			'.well-known/agent-card.json', '.well-known/ai-plugin.json', '.well-known/mcp.json', '.well-known/mcp/server-card.json',
			'.well-known/security.txt', '.well-known/x402', 'llms-full.txt', 'llms.txt', 'openapi.json', 'robots.txt', 'sitemap.xml',
		]);
		const x402 = JSON.parse(files['.well-known/x402']);
		expect(x402.resources).toEqual([]);
		expect(x402.note).toMatch(/free/);
		const mcp = JSON.parse(files['.well-known/mcp.json']);
		expect(mcp.transport).toBeUndefined();
		expect(mcp.mcpServers['x402-strip-club'].command).toBe('npx');
		expect(files['sitemap.xml']).toContain('https://nirholas.github.io/x402-strip-club/docs/');
		expect(JSON.parse(files['openapi.json']).servers.map((s) => s.url)).toEqual([LOCAL_ORIGIN, 'https://three.ws']);
	});
});
