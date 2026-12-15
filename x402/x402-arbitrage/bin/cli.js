#!/usr/bin/env node
// One binary, four jobs:
//   (no args) | mcp           MCP server over stdio (what `npx -y <pkg>` runs in an MCP client)
//   <tool> [--arg value ...]  call one tool and print JSON (run `tools` to list them)
//   snapshot [--out f] [--max-items N] [--kv]   sweep facilitators into a snapshot file / Cloudflare KV
//   serve [--port 8787]       website + REST + MCP over HTTP on Node, no Cloudflare needed
//   doctor                    check Node, config and every facilitator, then exit 0/1

import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import server from '../src/server.js';
import { buildSnapshot, carryOver, facilitatorsFromEnv, sweepFacilitator } from '../src/core/catalog.js';
import { KV_KEY, primeSnapshot } from '../src/core/source.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const [cmd, ...rest] = process.argv.slice(2);

function flags(argv) {
	const out = {};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (!a.startsWith('--')) continue;
		const [k, inline] = a.slice(2).split('=', 2);
		const v = inline ?? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true');
		out[k.replace(/-/g, '_')] = v;
	}
	return out;
}

// An offline snapshot (tests, air-gapped use, or a cron-built file) beats a live sweep.
if (process.env.X402_CATALOG_FILE) primeSnapshot(JSON.parse(readFileSync(process.env.X402_CATALOG_FILE, 'utf8')));
process.env.LIVE_MAX_ITEMS ||= cmd === 'serve' ? '1000' : '500';

function help() {
	const tools = server.tools.map((t) => `  ${t.name.padEnd(20)} ${t.title}`).join('\n');
	console.log(`${pkg.name} ${pkg.version}: ${pkg.description}

Usage:
  npx -y ${pkg.name}                       MCP server over stdio (add this to any MCP client)
  npx -y ${pkg.name} <tool> [--arg value]  call a tool, print JSON
  npx -y ${pkg.name} snapshot --out catalog.json [--max-items 1000] [--kv]
  npx -y ${pkg.name} serve [--port 8787] [--host 0.0.0.0] [--log]
                                           website + REST API + MCP over HTTP
  npx -y ${pkg.name} doctor                check Node, config and each facilitator
  npx -y ${pkg.name} <tool> --help         a tool's arguments
  npx -y ${pkg.name} <tool> --input '{"query":"weather"}'   arguments as JSON (--input - reads stdin)

Tools:
${tools}

Environment:
  X402_FACILITATORS    comma-separated facilitator base URLs (default: PayAI, Coinbase CDP)
  X402_CATALOG_FILE    read the catalog from a snapshot file instead of sweeping live
  CATALOG_URL          read the catalog from a snapshot URL (e.g. a deployment's /api/catalog.json)
  LIVE_MAX_ITEMS       listings per facilitator per type on a live sweep (default 500; serve 1000)
  PORT, HOST           serve address (default 8787, 0.0.0.0); LOG_REQUESTS=1 logs JSON lines to stderr
  snapshot --kv needs CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, CATALOG_KV_ID

Exit codes: 0 ok, 1 runtime or upstream failure, 2 bad usage or arguments.
Docs: ${pkg.homepage} · Issues: ${pkg.bugs?.url || pkg.bugs}`);
}

function toolHelp(tool) {
	const props = tool.inputSchema?.properties || {};
	const req = new Set(tool.inputSchema?.required || []);
	const lines = Object.entries(props).map(([k, v]) => {
		const bits = [v.type, v.enum ? `one of ${v.enum.join('|')}` : '', v.default !== undefined ? `default ${JSON.stringify(v.default)}` : '', req.has(k) ? 'required' : ''].filter(Boolean).join(', ');
		return `  --${k.padEnd(18)} ${bits}\n      ${v.description || ''}`;
	});
	console.log(`${tool.name}: ${tool.title}\n\n${tool.description}\n\nArguments:\n${lines.join('\n') || '  (none)'}`);
}

async function readStdin() {
	const chunks = [];
	for await (const c of process.stdin) chunks.push(c);
	return Buffer.concat(chunks).toString('utf8');
}

async function doctor() {
	let failed = 0;
	const line = (ok, label, detail = '') => {
		if (!ok) failed++;
		console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? `  ${detail}` : ''}`);
	};
	console.log(`${pkg.name} ${pkg.version}`);
	const major = Number(process.versions.node.split('.')[0]);
	line(major >= 22, `node ${process.versions.node}`, major >= 22 ? '' : 'needs Node 22 or newer (Node 20 is end-of-life)');
	if (process.env.X402_CATALOG_FILE) {
		try {
			const snap = JSON.parse(readFileSync(process.env.X402_CATALOG_FILE, 'utf8'));
			line(Array.isArray(snap.items), `X402_CATALOG_FILE ${process.env.X402_CATALOG_FILE}`, `${snap.items?.length ?? 0} listings, generated ${snap.generatedAt || 'unknown'}`);
		} catch (e) {
			line(false, `X402_CATALOG_FILE ${process.env.X402_CATALOG_FILE}`, e.message);
		}
	}
	for (const f of facilitatorsFromEnv(process.env)) {
		const t0 = Date.now();
		try {
			const r = await sweepFacilitator(f, { maxItems: 1, pageSize: 1, timeoutMs: 15000 });
			line(true, f, `${r.total ?? r.items.length} HTTP listings advertised, ${Date.now() - t0} ms`);
		} catch (e) {
			line(false, f, e?.message || String(e));
		}
	}
	if (failed) console.log(`\n${failed} check(s) failed. Facilitator outages are usually temporary; X402_FACILITATORS picks other sources.`);
	process.exit(failed ? 1 : 0);
}

function coerce(tool, args) {
	const props = tool.inputSchema?.properties || {};
	const out = {};
	for (const [k, v] of Object.entries(args)) {
		const t = props[k]?.type;
		if (t === 'integer' || t === 'number') out[k] = Number(v);
		else if (t === 'array') out[k] = String(v).split(',').map((s) => s.trim()).filter(Boolean);
		else if (t === 'boolean') out[k] = v === 'true';
		else out[k] = v;
	}
	return out;
}

async function snapshot(f) {
	let s = await buildSnapshot({ facilitators: facilitatorsFromEnv(process.env), maxItems: Number(f.max_items) || 1000 });
	const { CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: account, CATALOG_KV_ID: ns } = process.env;
	const kvUrl = `https://api.cloudflare.com/client/v4/accounts/${account}/storage/kv/namespaces/${ns}/values/${encodeURIComponent(KV_KEY)}`;
	if (f.kv && token && account && ns && s.sources.some((x) => !x.ok)) {
		// Keep a failed source's previous listings, as the Worker cron does.
		const prev = await fetch(kvUrl, { headers: { authorization: `Bearer ${token}` } }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
		s = carryOver(s, prev);
	}
	const body = JSON.stringify(s);
	for (const src of s.sources) console.error(`${src.ok ? 'ok ' : 'ERR'} ${src.facilitator} ${src.type}: ${src.count}${src.total != null ? ` of ${src.total}` : ''}${src.carried ? ` (kept ${src.carried} from ${src.lastOkAt})` : ''}`);
	console.error(`${s.count} listings, ${(body.length / 1e6).toFixed(1)} MB`);
	if (s.sources.every((x) => !x.ok)) {
		console.error('every facilitator failed; not writing');
		process.exit(1);
	}
	if (f.out) {
		// Write then rename, so a server reading the file never sees half a snapshot.
		const tmp = `${f.out}.${process.pid}.tmp`;
		writeFileSync(tmp, body);
		renameSync(tmp, f.out);
	}
	if (f.kv) {
		if (!token || !account || !ns) throw new Error('--kv needs CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID and CATALOG_KV_ID');
		const r = await fetch(kvUrl, {
			method: 'PUT',
			headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
			body,
		});
		if (!r.ok) throw new Error(`KV write failed: ${r.status} ${await r.text()}`);
		console.error(`wrote ${KV_KEY} to KV namespace ${ns}`);
	}
	if (!f.out && !f.kv) process.stdout.write(body);
}

async function main() {
	if (!cmd || cmd === 'mcp' || cmd === 'stdio') {
		const { serveStdio } = await import('@nirholas/agent-api-kit/stdio');
		return serveStdio(server);
	}
	if (cmd === '--version' || cmd === '-v' || cmd === 'version') return console.log(pkg.version);
	if (cmd === '--help' || cmd === '-h' || cmd === 'help') return help();
	if (cmd === 'tools') return console.log(JSON.stringify(server.tools.map(({ name, title, description, inputSchema }) => ({ name, title, description, inputSchema })), null, 2));
	if (cmd === 'snapshot') return snapshot(flags(rest));
	if (cmd === 'doctor') return doctor();
	if (cmd === 'serve') {
		const { startServer } = await import('../src/node-server.js');
		const f = flags(rest);
		const logOn = f.log === 'true' || process.env.LOG_REQUESTS === '1';
		const log = logOn ? (e) => process.stderr.write(`${JSON.stringify({ t: new Date().toISOString(), ...e })}\n`) : undefined;
		const srv = await startServer({ port: Number(f.port) || undefined, host: f.host || undefined, log });
		const { port } = srv.address();
		const stop = (sig) => {
			console.error(`${sig}: closing`);
			srv.close(() => process.exit(0));
			srv.closeIdleConnections?.();
			setTimeout(() => process.exit(0), 5000).unref();
		};
		process.once('SIGINT', stop);
		process.once('SIGTERM', stop);
		// Warm the catalog now, so the first visitor does not wait for a live sweep.
		const { getSnapshot } = await import('../src/core/source.js');
		const t0 = Date.now();
		getSnapshot(process.env).then(
			async (snap) => {
				// Build the per-snapshot search, provider and arbitrage caches too.
				const { searchItems } = await import('../src/core/catalog.js');
				const { findArbitrage, listProviders } = await import('../src/core/analysis.js');
				searchItems(snap.items, 'x');
				listProviders(snap.items);
				findArbitrage(snap.items);
				console.error(`catalog ready: ${snap.items.length} listings in ${Date.now() - t0} ms`);
			},
			(e) => console.error(`catalog warm-up failed (requests will retry): ${e?.message || e}`),
		);
		return console.error(`${pkg.name} listening on http://localhost:${port}  (site /, MCP /mcp, REST /api/bazaar/*, OpenAPI /openapi.json)`);
	}
	const tool = server.tools.find((t) => t.name === cmd || t.name === cmd.replace(/-/g, '_'));
	if (!tool) {
		console.error(`Unknown command "${cmd}".\n`);
		help();
		process.exit(2);
	}
	const f = flags(rest);
	if (f.help === 'true' || rest.includes('-h')) return toolHelp(tool);
	let raw;
	if (f.input) {
		try {
			const parsed = JSON.parse(f.input === '-' ? await readStdin() : f.input);
			if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('expected a JSON object');
			raw = parsed;
		} catch (e) {
			console.error(`Invalid --input for ${tool.name}: ${e.message}`);
			process.exit(2);
		}
		delete f.input;
	}
	const { validate, withDefaults } = await import('@nirholas/agent-api-kit');
	const args = withDefaults(tool.inputSchema, { ...(raw || {}), ...coerce(tool, f) });
	const err = validate(tool.inputSchema, args);
	if (err) {
		console.error(`Invalid arguments for ${tool.name}: ${err}`);
		process.exit(2);
	}
	const result = await tool.handler(args, { env: process.env, auth: { type: 'local' }, local: true });
	console.log(JSON.stringify(result, null, 2));
	if (result?.isError) process.exit(1);
}

main().catch((e) => {
	console.error(e?.message || e);
	process.exit(1);
});
