// Every curl command in the docs that targets the club runs against a real
// server, once in demo mode and once in x402 mode (fake Solana RPC, real
// signed payments). The commands are parsed, never handed to a shell.
//
// Expected status, unless the line's comment says otherwise: paid routes
// answer 402 in x402 mode and 200 in demo mode, everything else 2xx. A comment
// can state it: `# x402 mode: 402 ...; demo mode: 200 ...`, or a bare leading
// `# 402 ...`, which means x402 mode on a paid route and both modes elsewhere.
// A command that sends `$PAYMENT` runs in x402 mode only, with a real signed
// payment for that URL. `$CLUB_ADMIN_TOKEN`, `$CLUB_METRICS_TOKEN` and
// `<address>` are filled in; `localhost:<port>`, `$BASE` and club.example.com
// point at the test server. Other hosts (OpenAI, xAI) are not called.

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Keypair } from '@solana/web3.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DEFAULT_RATE_LIMITS } from '../../server/config.mjs';
import { buildPaymentTx, paymentHeader, startApp, x402Env } from '../server/_helpers.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const ADMIN_TOKEN = 'docs-test-admin-token-0123456789';
const METRICS_TOKEN = 'docs-test-metrics-token-0123456789';
const WALLET = Keypair.generate().publicKey.toBase58();
const PAID = /^\/api\/x402\/(dance-tip|club-cover)\b/;

function markdownFiles() {
	const out = [];
	const walk = (dir) => {
		for (const e of readdirSync(resolve(ROOT, dir), { withFileTypes: true })) {
			const p = `${dir}/${e.name}`;
			if (e.isDirectory()) {
				// Launch drafts point at placeholder hosts and third-party registries.
				if (p !== 'docs/launch') walk(p);
			} else if (e.name.endsWith('.md')) out.push(p);
		}
	};
	walk('docs');
	walk('skills');
	for (const f of readdirSync(ROOT)) if (/^README(\.[\w-]+)?\.md$/.test(f)) out.push(f);
	return out;
}

/**
 * Commands of one shell block, split the way sh would: quotes (which may span
 * lines), `\`-continuations, `# comments`. Words after `|`, `;` or `&&` go to
 * `tail`. An unclosed quote throws, so a broken example fails loudly.
 */
function commands(block) {
	const out = [];
	let cmd = { words: [], tail: [], comment: '', text: '' };
	let word = null;
	let into = cmd.words;
	const endWord = () => {
		if (word !== null) into.push(word);
		word = null;
	};
	const endCmd = (i) => {
		endWord();
		if (cmd.words.length) out.push(cmd);
		cmd = { words: [], tail: [], comment: '', text: '' };
		into = cmd.words;
		start = i + 1;
	};
	let start = 0;
	for (let i = 0; i < block.length; i++) {
		const c = block[i];
		if (c === "'") {
			const close = block.indexOf("'", i + 1);
			if (close < 0) throw new Error(`unclosed ' in:\n${block}`);
			word = (word ?? '') + block.slice(i + 1, close);
			i = close;
		} else if (c === '"') {
			let j = i + 1;
			let s = '';
			for (; block[j] !== '"'; j++) {
				if (j >= block.length) throw new Error(`unclosed " in:\n${block}`);
				if (block[j] === '\\' && /["\\$`]/.test(block[j + 1])) j++;
				s += block[j];
			}
			word = (word ?? '') + s;
			i = j;
		} else if (c === '\\' && block[i + 1] === '\n') {
			i++;
		} else if (c === '\n') {
			cmd.text = block.slice(start, i);
			endCmd(i);
		} else if (/\s/.test(c)) {
			endWord();
		} else if (word === null && c === '#') {
			const eol = block.indexOf('\n', i);
			const stop = eol < 0 ? block.length : eol;
			cmd.comment = block.slice(i + 1, stop).trim();
			cmd.text = block.slice(start, i);
			i = stop;
			endCmd(i);
		} else if (word === null && (c === '|' || c === ';' || (c === '&' && block[i + 1] === '&'))) {
			if (c === '&') i++;
			endWord();
			into = cmd.tail;
		} else {
			word = (word ?? '') + c;
		}
	}
	cmd.text ||= block.slice(start);
	endCmd(block.length);
	return out;
}

/** Club-bound curl commands of every ```sh / ```bash block, one entry per distinct command. */
function examples() {
	const found = new Map();
	for (const file of markdownFiles()) {
		const md = readFileSync(resolve(ROOT, file), 'utf8');
		for (const [, body] of md.matchAll(/^```(?:sh|bash|shell)\n([\s\S]*?)^```/gm)) {
			for (const c of commands(body)) {
				if (c.words[0] !== 'curl') continue;
				const cmd = c.text.replace(/\\\n/g, ' ').replace(/\s+/g, ' ').trim();
				const ex = found.get(cmd) ?? { cmd, argv: c.words.slice(1), tail: c.tail, comment: c.comment, files: [] };
				ex.files.push(file);
				found.set(cmd, ex);
			}
		}
	}
	return [...found.values()];
}

/** curl argv → request, or null when the URL is not the club. Unknown flags throw so docs stay parseable. */
function parseCurl({ cmd, argv, tail }) {
	const req = { method: null, headers: {}, body: null, url: null, grepHeaders: [] };
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === '-X' || a === '--request') req.method = argv[++i];
		else if (a === '-H' || a === '--header') {
			const h = argv[++i];
			const k = h.indexOf(':');
			req.headers[h.slice(0, k).trim().toLowerCase()] = h.slice(k + 1).trim();
		} else if (a === '-d' || a === '--data' || a === '--data-raw') req.body = argv[++i];
		else if (a === '-D' || a === '-o' || a === '-w') i++;
		else if (/^-[siSNLfvI]+$/.test(a) || a === '--silent' || a === '--include' || a === '--no-buffer') {
			if (a.includes('I')) req.method = 'HEAD';
		} else if (a.startsWith('-')) throw new Error(`unknown curl flag ${a} in: ${cmd}`);
		else if (req.url) throw new Error(`two URLs in: ${cmd}`);
		else req.url = a;
	}
	req.method ??= req.body != null ? 'POST' : 'GET';
	// `... | grep -i '^payment-required:'`: the example relies on that header.
	for (let i = 0; i < tail.length; i++) {
		const m = tail[i] === 'grep' && tail.slice(i + 1).find((w) => !w.startsWith('-'))?.match(/^\^([\w-]+):$/);
		if (m) req.grepHeaders.push(m[1].toLowerCase());
	}
	const m = req.url?.match(/^(?:https?:\/\/)?(?:localhost|127\.0\.0\.1|club\.example\.com|\$\{?BASE\}?)(?::\d+)?(\/.*)?$/);
	if (!m) return null;
	req.path = m[1] || '/';
	return req;
}

function expectedStatus(ex, mode, paid) {
	const stated = ex.comment.match(new RegExp(`${mode} mode: (\\d{3})`))?.[1];
	if (stated) return Number(stated);
	const lead = ex.comment.match(/^(\d{3})\b/)?.[1];
	if (lead && (mode === 'x402' || !paid)) return Number(lead);
	if (paid) return mode === 'x402' ? 402 : 200;
	return '2xx';
}

/** Variables and placeholders the docs ask the reader to fill in. */
const sub = (s) => s
	.replaceAll('$CLUB_ADMIN_TOKEN', ADMIN_TOKEN)
	.replaceAll('$CLUB_METRICS_TOKEN', METRICS_TOKEN)
	.replaceAll('<address>', WALLET);

async function run(t, req) {
	const url = t.base + sub(req.path);
	const headers = Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, sub(v)]));
	if (headers['payment-signature'] === '$PAYMENT') {
		const accept = t.accept(url.includes('club-cover') ? 'cover' : 'tip');
		headers['payment-signature'] = paymentHeader(buildPaymentTx({ buyer: Keypair.generate(), accept }), accept, url);
	}
	const ac = new AbortController();
	const res = await fetch(url, { method: req.method, headers, body: req.body == null ? undefined : sub(req.body), signal: ac.signal });
	const type = res.headers.get('content-type') ?? '';
	let text = '';
	// A live stream never ends; its status and headers are the answer.
	if (type.startsWith('text/event-stream')) ac.abort();
	else text = await res.text();
	return { status: res.status, headers: res.headers, type, text };
}

const EXAMPLES = examples();
const NO_EXAMPLE = new Set(['/api/x402-checkout']); // needs a live accept and a signed transaction

describe('curl examples in the docs run against a real club', () => {
	const servers = {};
	beforeAll(async () => {
		const rateLimits = Object.fromEntries(Object.keys(DEFAULT_RATE_LIMITS).map((k) => [k, { burst: 10_000, perSec: 10_000 }]));
		const env = { CLUB_ADMIN_TOKEN: ADMIN_TOKEN, CLUB_METRICS_TOKEN: METRICS_TOKEN };
		servers.demo = await startApp({ env, configOverrides: { rateLimits } });
		servers.x402 = await startApp({ env: x402Env(env), configOverrides: { rateLimits } });
	});
	afterAll(async () => {
		await servers.demo?.close();
		await servers.x402?.close();
	});

	it('finds the examples', () => {
		expect(EXAMPLES.length).toBeGreaterThan(20);
	});

	it('docs/api.md shows a curl example for every route it documents', () => {
		const api = readFileSync(resolve(ROOT, 'docs/api.md'), 'utf8');
		const documented = new Set([...api.matchAll(/`(?:GET|POST|DELETE) (\/[^`?\s]*)/g)].map((m) => m[1]));
		const shown = new Set(EXAMPLES.filter((e) => e.files.includes('docs/api.md')).map((e) => parseCurl(e)?.path.split('?')[0]));
		const missing = [...documented].filter((p) => !shown.has(p) && !NO_EXAMPLE.has(p));
		expect(missing).toEqual([]);
	});

	for (const ex of EXAMPLES) {
		const req = parseCurl(ex);
		if (!req) continue;
		const paid = PAID.test(req.path);
		const modes = ex.cmd.includes('$PAYMENT') ? ['x402'] : ['demo', 'x402'];
		for (const mode of modes) {
			it(`${mode}: ${ex.cmd}  (${[...new Set(ex.files)].join(', ')})`, async () => {
				const r = await run(servers[mode], req);
				const want = expectedStatus(ex, mode, paid);
				if (want === '2xx') expect(r.status, r.text).toBeGreaterThanOrEqual(200);
				if (want === '2xx') expect(r.status, r.text).toBeLessThan(300);
				else expect(r.status, r.text).toBe(want);
				if (r.type.startsWith('application/json')) expect(() => JSON.parse(r.text)).not.toThrow();
				if (r.status === 402) expect(r.headers.get('payment-required')).toBeTruthy();
				// `... | grep -i '^payment-required:'` reads the 402's price (a demo club has none).
				if (want === 402) for (const h of req.grepHeaders) expect(r.headers.get(h), `${h} header`).toBeTruthy();
			});
		}
	}
});
