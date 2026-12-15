// Docs must match the code. These checks read the source instead of
// duplicating lists, so adding an env var, a route or an MCP tool without
// documenting it fails here.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { buildLlmsFull } from '../../server/discovery.mjs';
import { TOOL_NAMES } from '../../server/mcp/tools.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => readFileSync(resolve(ROOT, rel), 'utf8');

/** Environment variables the server reads in server/config.mjs. */
function configEnvVars() {
	const src = read('server/config.mjs');
	const names = new Set();
	for (const m of src.matchAll(/env\.([A-Z][A-Z0-9_]+)/g)) names.add(m[1]);
	for (const m of src.matchAll(/price\('([A-Z][A-Z0-9_]+)'/g)) names.add(m[1]);
	return [...names].sort();
}

/** Route paths registered in server/app.mjs's ROUTES table. */
function appRoutes() {
	const src = read('server/app.mjs');
	const start = src.indexOf('const ROUTES = {');
	expect(start, 'ROUTES table not found in server/app.mjs').toBeGreaterThan(-1);
	const table = src.slice(start);
	return [...new Set([...table.matchAll(/^\t\t'(\/[^']+)': \{/gm)].map((m) => m[1]))].sort();
}

describe('docs match the code', () => {
	it('finds what it checks (guards against the parsers silently matching nothing)', () => {
		expect(configEnvVars()).toEqual(expect.arrayContaining(['CLUB_PAYMENTS', 'CLUB_PAY_TO', 'CLUB_TIP_PRICE', 'DATABASE_URL']));
		expect(appRoutes()).toEqual(expect.arrayContaining(['/api/health', '/api/club/config']));
		expect(TOOL_NAMES).toContain('tip_dancer');
	});

	it('every server env var is in docs/configuration.md and .env.example', () => {
		const docs = read('docs/configuration.md');
		const example = read('.env.example');
		const missingDocs = configEnvVars().filter((name) => !docs.includes(name));
		const missingExample = configEnvVars().filter((name) => !example.includes(name));
		expect(missingDocs, 'add these to docs/configuration.md').toEqual([]);
		expect(missingExample, 'add these to .env.example').toEqual([]);
	});

	it('every API route is in docs/api.md', () => {
		const docs = read('docs/api.md');
		const missing = appRoutes().filter((path) => !docs.includes(path));
		expect(missing, 'document these routes in docs/api.md').toEqual([]);
	});

	it('every MCP tool is in docs/mcp.md and the README', () => {
		const mcp = read('docs/mcp.md');
		const readme = read('README.md');
		expect(TOOL_NAMES.filter((t) => !mcp.includes(`\`${t}\``)), 'docs/mcp.md').toEqual([]);
		expect(TOOL_NAMES.filter((t) => !readme.includes(`\`${t}\``)), 'README.md').toEqual([]);
	});

	it('llms-full.txt is up to date (run `npm run build:llms`)', () => {
		expect(read('llms-full.txt') === buildLlmsFull(), 'llms-full.txt is stale: run npm run build:llms').toBe(true);
	});

	it('package.json, server.json and the plugin manifests agree on name and version', () => {
		const pkg = JSON.parse(read('package.json'));
		const server = JSON.parse(read('server.json'));
		const plugin = JSON.parse(read('.claude-plugin/plugin.json'));
		const gemini = JSON.parse(read('gemini-extension.json'));
		expect(server.name).toBe(pkg.mcpName);
		expect(server.version).toBe(pkg.version);
		expect(server.packages[0].identifier).toBe(pkg.name);
		expect(server.packages[0].version).toBe(pkg.version);
		expect(plugin.version).toBe(pkg.version);
		expect(gemini.version).toBe(pkg.version);
	});

	it('Cursor install deeplinks run the published npm package', () => {
		for (const rel of ['README.md', 'docs/mcp.md']) {
			const links = [...read(rel).matchAll(/cursor\.com\/en\/install-mcp\?[^)\s"]*config=([A-Za-z0-9+/=]+)/g)];
			expect(links.length, `${rel} has no Cursor deeplink`).toBeGreaterThan(0);
			for (const [, b64] of links) {
				const config = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
				expect(config.args, `${rel}: deeplink must install from npm`).toEqual(['-y', '-p', 'x402-strip-club', 'x402-strip-club-mcp']);
			}
		}
	});

	it('translated READMEs link to each other and back to English', () => {
		const langs = ['zh-CN', 'ja', 'ko', 'es', 'pt-BR'];
		for (const lang of langs) {
			const text = read(`README.${lang}.md`);
			expect(text, `README.${lang}.md`).toContain('(README.md)');
			for (const other of langs.filter((l) => l !== lang)) expect(text, `README.${lang}.md → ${other}`).toContain(`(README.${other}.md)`);
		}
		for (const lang of langs) expect(read('README.md')).toContain(`(README.${lang}.md)`);
	});
});

// The translations are condensed on purpose, so they are not compared line by
// line. What they do contain must still be true: commands, code, env var
// names, numbers, URLs and anchors come from README.md, and the five
// translations keep the same shape as each other.
describe('translated READMEs match README.md', () => {
	const LANGS = ['zh-CN', 'ja', 'ko', 'es', 'pt-BR'];
	const en = read('README.md');
	const tr = Object.fromEntries(LANGS.map((l) => [l, read(`README.${l}.md`)]));

	const fences = (t) => [...t.matchAll(/^```(\w*)\n([\s\S]*?)^```/gm)];
	/** Code lines of fenced blocks, without comments (those are translated). */
	const blockLines = (body) => body.split('\n')
		.map((l) => l.replace(/\s+#\s.*$/, '').trim())
		.filter((l) => l && !l.startsWith('#'));
	const codeLines = (t) => fences(t).flatMap((m) => blockLines(m[2]));
	const prose = (t) => t.replace(/^```[\s\S]*?^```/gm, '');
	const inlineCode = (t) => [...prose(t).matchAll(/`([^`\n]+)`/g)].map((m) => m[1]);
	const envNames = (t) => t.match(/\b(?:CLUB|SOLANA|X402_STRIP_CLUB|DATABASE|LOG)_[A-Z0-9_]+\b/g) ?? [];
	const numbers = (t) => prose(t).match(/\$\d+(?:\.\d+)?|\b\d+\.\d+(?:\.\d+)?\b|\bNode \d+\+?/g) ?? [];
	const links = (t) => [...t.matchAll(/\]\(([^)\s]+)\)|\b(?:src|href)="([^"]+)"/g)].map((m) => m[1] ?? m[2]);
	// ASCII only: CJK text runs straight into a URL (`http://localhost:5173（客户端`).
	const urls = (t) => t.match(/https?:\/\/[!#-&*-;=?-_a-~]+/g) ?? [];
	/** GitHub's heading anchors. */
	const slug = (h) => h.trim().toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s/g, '-');
	const enAnchors = new Set([...en.matchAll(/^#{1,6} (.+)$/gm)].map((m) => slug(m[1])));
	const notIn = (list, ref) => [...new Set(list)].filter((x) => !ref.includes(x));

	it('finds what it checks', () => {
		expect(codeLines(en).length).toBeGreaterThan(20);
		for (const l of LANGS) {
			expect(codeLines(tr[l]).length, l).toBeGreaterThan(10);
			expect(inlineCode(tr[l]).length, l).toBeGreaterThan(10);
		}
	});

	it('code blocks hold only commands that README.md has', () => {
		const ref = codeLines(en);
		for (const l of LANGS) expect(notIn(codeLines(tr[l]), ref), `README.${l}.md`).toEqual([]);
	});

	it('a code block copied from README.md is copied whole', () => {
		const enBlocks = fences(en).map((m) => blockLines(m[2]));
		for (const l of LANGS) {
			for (const m of fences(tr[l])) {
				const lines = blockLines(m[2]);
				const source = enBlocks.find((b) => lines.some((x) => b.includes(x)));
				expect(notIn(source ?? [], lines), `README.${l}.md block starting "${lines[0]}"`).toEqual([]);
			}
		}
	});

	it('inline code, env var names, numbers and URLs come from README.md', () => {
		for (const l of LANGS) {
			expect(notIn(inlineCode(tr[l]), en), `README.${l}.md inline code`).toEqual([]);
			expect(notIn(envNames(tr[l]), envNames(en)), `README.${l}.md env vars`).toEqual([]);
			expect(notIn(numbers(tr[l]), numbers(en)), `README.${l}.md numbers`).toEqual([]);
			expect(notIn(urls(tr[l]), urls(en)), `README.${l}.md URLs`).toEqual([]);
		}
	});

	it('links into README.md use anchors that exist', () => {
		for (const l of LANGS) {
			const bad = links(tr[l]).filter((h) => h.startsWith('README.md#') && !enAnchors.has(h.slice('README.md#'.length)));
			expect(bad, `README.${l}.md`).toEqual([]);
		}
	});

	it('list every MCP tool and every doc of the English table', () => {
		const docs = [...new Set(links(en).filter((h) => /^docs\/[\w/-]+\.md$/.test(h)))];
		for (const l of LANGS) {
			expect(TOOL_NAMES.filter((t) => !tr[l].includes(`\`${t}\``)), `README.${l}.md tools`).toEqual([]);
			expect(notIn(docs, links(tr[l])), `README.${l}.md docs links`).toEqual([]);
		}
	});

	it('have the same shape as each other', () => {
		const shape = (t) => ({
			sections: (t.match(/^## /gm) ?? []).length,
			fences: fences(t).map((m) => m[1] || '-').join(','),
			codeLines: codeLines(t),
			bullets: (prose(t).match(/^- /gm) ?? []).length,
			links: links(t).filter((h) => !/^README\./.test(h)),
		});
		const first = shape(tr[LANGS[0]]);
		for (const l of LANGS.slice(1)) expect(shape(tr[l]), `README.${l}.md vs README.${LANGS[0]}.md`).toEqual(first);
	});

	it('have one FAQ entry per English FAQ question', () => {
		const enFaq = en.slice(en.indexOf('## FAQ'));
		const questions = (enFaq.slice(0, enFaq.indexOf('\n## ')).match(/<summary>/g) ?? []).length;
		expect(questions).toBeGreaterThan(3);
		for (const l of LANGS) {
			const section = tr[l].split(/^## /m).find((s) => s.includes('faucet.circle.com'));
			expect(section, `README.${l}.md has no FAQ`).toBeTruthy();
			expect((section.match(/^- \*\*/gm) ?? []).length, `README.${l}.md FAQ entries`).toBe(questions);
		}
	});
});

