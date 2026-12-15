// MCP Streamable HTTP transport, stateless, JSON responses only.
//
//   POST /mcp    one JSON-RPC message or a batch → application/json
//                (202 with no body when the POST held only notifications)
//   GET  /mcp    405: this server never opens a server-to-client SSE stream
//   DELETE /mcp  200: there are no sessions to end
//
// Mounted by server/app.mjs (and the Vite dev server through it). A remote
// MCP endpoint never holds a key: tip_dancer and pay_cover book for free in
// demo mode and otherwise return the x402 requirements for the caller to pay.
//
// The tools talk to the club over HTTP. Inside the club's own server they call
// the loopback address of the socket the request arrived on, never the Host
// header, so a forged Host cannot make the server fetch another site. URLs in
// results are rewritten to the public base URL.

import { createClubClient } from './tools.mjs';
import { createMcpServer, ERR, LATEST_PROTOCOL_VERSION, rpcError, SUPPORTED_PROTOCOL_VERSIONS } from './protocol.mjs';

const MAX_BODY_BYTES = 1024 * 1024;

function readBody(req, limit) {
	return new Promise((resolveBody, reject) => {
		const chunks = [];
		let size = 0;
		req.on('data', (c) => {
			size += c.length;
			if (size > limit) {
				reject(Object.assign(new Error('body too large'), { tooLarge: true }));
				req.destroy?.();
				return;
			}
			chunks.push(c);
		});
		req.on('end', () => resolveBody(Buffer.concat(chunks)));
		req.on('error', reject);
	});
}

function send(res, status, body, extra = {}) {
	const headers = { 'Cache-Control': 'no-store', ...extra };
	if (body === undefined) {
		res.writeHead(status, headers);
		res.end();
		return;
	}
	const buf = Buffer.from(JSON.stringify(body));
	res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': buf.length, ...headers });
	res.end(buf);
}

/** Loopback origin of the socket a request arrived on, or null. */
function loopbackOrigin(req) {
	const port = req.socket?.localPort;
	let addr = req.socket?.localAddress;
	if (!port || !addr) return null;
	if (addr.startsWith('::ffff:')) addr = addr.slice(7);
	if (addr === '::' || addr === '0.0.0.0') addr = '127.0.0.1';
	const host = addr.includes(':') ? `[${addr}]` : addr;
	const proto = req.socket?.encrypted ? 'https' : 'http';
	return `${proto}://${host}:${port}`;
}

/**
 * @param {{ config?: object, baseUrl: string, fetch?: typeof fetch, apiBase?: string|null }} opts
 *   fetch / apiBase: test hooks. By default requests go to the loopback origin of
 *   each incoming request's socket (falling back to baseUrl).
 */
export function createMcpHttpHandler({ config = {}, baseUrl, fetch: fetchImpl, apiBase = null, internalToken = null } = {}) {
	const base = String(baseUrl ?? config.publicUrl ?? 'http://localhost:8787').replace(/\/+$/, '');

	/**
	 * @param {{ clientIp?: string }} [info] the caller's address as the app saw it
	 */
	async function handler(req, res, info = {}) {
		const method = req.method ?? 'GET';
		if (method === 'DELETE') return send(res, 200, { ok: true });
		if (method === 'GET' || method === 'HEAD') {
			return send(res, 405, { jsonrpc: '2.0', id: null, error: { code: ERR.INVALID_REQUEST, message: 'Method Not Allowed: this MCP endpoint is stateless and has no SSE stream. POST JSON-RPC messages to it.' } }, { Allow: 'POST, DELETE, OPTIONS' });
		}
		if (method !== 'POST') return send(res, 405, rpcError(null, ERR.INVALID_REQUEST, 'Method Not Allowed'), { Allow: 'POST, DELETE, OPTIONS' });

		const headerVersion = String(req.headers?.['mcp-protocol-version'] ?? '').trim();
		if (headerVersion && !SUPPORTED_PROTOCOL_VERSIONS.includes(headerVersion)) {
			return send(res, 400, rpcError(null, ERR.INVALID_REQUEST, `Unsupported MCP-Protocol-Version "${headerVersion.slice(0, 40)}". Supported: ${SUPPORTED_PROTOCOL_VERSIONS.join(', ')}`));
		}
		const ctype = String(req.headers?.['content-type'] ?? 'application/json');
		if (!/application\/json|\+json/i.test(ctype)) {
			return send(res, 415, rpcError(null, ERR.INVALID_REQUEST, 'Content-Type must be application/json'));
		}

		let raw;
		try {
			raw = req.body !== undefined && req.body !== null && typeof req.body === 'object' && !Buffer.isBuffer(req.body)
				? req.body
				: JSON.parse((Buffer.isBuffer(req.body) ? req.body : typeof req.body === 'string' ? Buffer.from(req.body) : await readBody(req, MAX_BODY_BYTES)).toString('utf8'));
		} catch (err) {
			if (err?.tooLarge) return send(res, 413, rpcError(null, ERR.INVALID_REQUEST, 'Request body too large'));
			return send(res, 400, rpcError(null, ERR.PARSE, 'Parse error: body is not valid JSON'));
		}

		const loopback = apiBase ? null : loopbackOrigin(req);
		const target = apiBase ?? loopback ?? base;
		const forward = {};
		if (internalToken && loopback && info.clientIp) {
			// Only ever sent to this process over loopback (see app.mjs callerIp).
			forward['x-club-internal-client'] = `${internalToken} ${info.clientIp}`;
		} else if (config.trustProxy && req.headers?.['x-forwarded-for']) {
			forward['x-forwarded-for'] = String(req.headers['x-forwarded-for']);
		}
		const client = createClubClient({ baseUrl: base, apiBase: target, fetch: fetchImpl, headers: forward });
		const server = createMcpServer({ clientFor: () => client, remote: true, payer: null });

		// Stateless: the version comes from the header, or from initialize in this very POST.
		const hints = {};
		if (headerVersion) hints.protocolVersion = headerVersion;
		const out = await server.handleAny(raw, hints);
		if (out === null) return send(res, 202, undefined);
		const status = !Array.isArray(out) && out.error && (out.error.code === ERR.INVALID_REQUEST || out.error.code === ERR.PARSE) && out.id === null ? 400 : 200;
		const version = Array.isArray(out) ? null : out.result?.protocolVersion;
		return send(res, status, out, { 'MCP-Protocol-Version': version ?? headerVersion ?? LATEST_PROTOCOL_VERSION });
	}

	handler.close = () => {};
	return handler;
}
