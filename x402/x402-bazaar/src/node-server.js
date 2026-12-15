// Self-host on any Node 22+ box (VM, container, Raspberry Pi): the same Worker, served
// by node:http with the static site from ./public. No Cloudflare account needed.
// The catalog is swept live and memoized in process (LIVE_MAX_ITEMS per source).

import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from './worker.js';
import { SECURITY_HEADERS } from './security-headers.js';

const PUBLIC = resolve(fileURLToPath(new URL('../public', import.meta.url)));
/** Largest request body accepted (MCP / tool calls are small JSON). */
export const MAX_BODY_BYTES = 1024 * 1024;
const TYPES = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.txt': 'text/plain; charset=utf-8',
	'.md': 'text/markdown; charset=utf-8',
	'.xml': 'application/xml; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.ico': 'image/x-icon',
	'.webmanifest': 'application/manifest+json',
};

const notFound = async () => {
	try {
		return new Response(await readFile(join(PUBLIC, '404.html')), { status: 404, headers: { 'content-type': TYPES['.html'], ...SECURITY_HEADERS } });
	} catch {
		return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } });
	}
};

/** Resolve a URL path inside ./public, or null when it is malformed or escapes it. */
export function publicPath(pathname, root = PUBLIC) {
	let rel;
	try {
		rel = decodeURIComponent(pathname);
	} catch {
		return null;
	}
	if (rel.includes('\0')) return null;
	if (rel.endsWith('/')) rel += 'index.html';
	const file = normalize(join(root, rel));
	return file === root || file.startsWith(root + sep) ? file : null;
}

async function asset(request) {
	const file = publicPath(new URL(request.url).pathname);
	if (!file) return notFound();
	for (const candidate of [file, `${file}.html`, join(file, 'index.html')]) {
		try {
			if ((await stat(candidate)).isFile()) {
				const type = TYPES[extname(candidate)] || 'application/octet-stream';
				return new Response(await readFile(candidate), { headers: { 'content-type': type, 'cache-control': 'public, max-age=300', ...SECURITY_HEADERS } });
			}
		} catch {
			/* next candidate */
		}
	}
	return notFound();
}

class TooLarge extends Error {}

async function readBody(req) {
	const declared = Number(req.headers['content-length']);
	if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) throw new TooLarge();
	const chunks = [];
	let size = 0;
	for await (const c of req) {
		size += c.length;
		if (size > MAX_BODY_BYTES) throw new TooLarge();
		chunks.push(c);
	}
	return chunks.length ? Buffer.concat(chunks) : undefined;
}

export function startServer({ port = Number(process.env.PORT) || 8787, host = process.env.HOST || '0.0.0.0', env = process.env, log = () => {} } = {}) {
	const workerEnv = { ...env, ASSETS: { fetch: asset } };
	const srv = http.createServer(async (req, res) => {
		const started = Date.now();
		let status = 500;
		try {
			const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
			const body = hasBody ? await readBody(req) : undefined;
			const proto = req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
			const request = new Request(`${proto}://${req.headers.host || `localhost:${port}`}${req.url}`, {
				method: req.method,
				headers: Object.entries(req.headers).flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => [k, x]) : [[k, String(v)]])),
				body,
			});
			const response = await worker.fetch(request, workerEnv, { waitUntil: () => {}, passThroughOnException: () => {} });
			status = response.status;
			res.writeHead(response.status, Object.fromEntries(response.headers));
			res.end(req.method === 'HEAD' ? undefined : Buffer.from(await response.arrayBuffer()));
		} catch (e) {
			status = e instanceof TooLarge ? 413 : 500;
			if (status === 500) console.error(`[server] ${req.method} ${req.url}: ${e?.stack || e}`);
			if (!res.headersSent) {
				res.writeHead(status, { 'content-type': 'application/json', connection: 'close' });
				res.end(JSON.stringify(status === 413 ? { error: 'payload_too_large', message: `Request body over ${MAX_BODY_BYTES} bytes` } : { error: 'internal_error', message: 'Internal error' }));
			} else res.destroy();
		} finally {
			log({ method: req.method, path: (req.url || '').split('?')[0], status, ms: Date.now() - started });
		}
	});
	srv.requestTimeout = 30_000;
	srv.headersTimeout = 15_000;
	return new Promise((ok) => srv.listen(port, host, () => ok(srv)));
}
