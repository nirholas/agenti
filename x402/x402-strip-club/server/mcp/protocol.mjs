// Model Context Protocol over JSON-RPC 2.0, hand-rolled (no SDK dependency).
//
// createMcpServer() returns a transport-independent dispatcher:
//   handle(message) → response object | null (for notifications / responses)
//   handleBatch(array) → array of responses (empty when all were notifications)
// The stdio transport (bin/mcp.mjs) and the Streamable HTTP transport
// (server/mcp/http.mjs) only move JSON in and out.
//
// Implements: initialize (protocol version negotiation), ping,
// notifications/initialized, tools/list, tools/call, resources/list,
// resources/read, resources/templates/list, prompts/list, prompts/get,
// logging/setLevel and completion/complete (both no-op friendly).

import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { callTool, SERVER_NAME, SERVER_TITLE, TOOLS } from './tools.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Newest first. The first entry is what we answer when the client asks for something unknown. */
export const SUPPORTED_PROTOCOL_VERSIONS = Object.freeze(['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']);
export const LATEST_PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0];

/** Versions that know tool titles, outputSchema and structuredContent. */
const STRUCTURED = new Set(['2025-11-25', '2025-06-18']);

export const ERR = Object.freeze({
	PARSE: -32700,
	INVALID_REQUEST: -32600,
	METHOD_NOT_FOUND: -32601,
	INVALID_PARAMS: -32602,
	INTERNAL: -32603,
	RESOURCE_NOT_FOUND: -32002,
});

let cachedVersion = null;
async function packageVersion() {
	if (cachedVersion) return cachedVersion;
	try {
		cachedVersion = JSON.parse(await readFile(resolve(ROOT, 'package.json'), 'utf8')).version ?? '0.0.0';
	} catch {
		cachedVersion = '0.0.0';
	}
	return cachedVersion;
}

export const INSTRUCTIONS = `x402 Strip Club is a browser 3D nightclub (a stylised, non-explicit pole-dance game) where avatar dancers perform a routine when someone tips. A tip is $0.001 USDC paid over the x402 HTTP payment protocol (v2, exact scheme) on Solana; demo-mode clubs are free.

Suggested flow:
1. club_info to learn the club's mode (demo or x402), network, prices and dancers.
2. list_dancers / list_dances to pick a dancer id and a routine key.
3. get_payment_requirements to quote the price. Tell the user the price and network and get explicit approval before spending real money.
4. tip_dancer (or pay_cover), passing expected_usdc = the approved price so a changed price is refused before anything is signed. In demo mode it is free. With real payments it pays only if a payer wallet is configured on this MCP server, within its spend caps; otherwise it returns the x402 requirements and instructions.
5. recent_tips / leaderboard to show what happened. People watch live at the club URL.

Payments are final on-chain. Never raise a spend cap on the user's behalf.`;

/** Docs exposed as MCP resources: uri → repo file. */
const DOC_RESOURCES = [
	{ uri: 'x402-strip-club://docs/llms.txt', file: 'llms.txt', name: 'llms.txt', title: 'llms.txt: overview for language models', description: 'What the club is, its API and how agents pay, in llmstxt.org format.', mimeType: 'text/plain' },
	{ uri: 'x402-strip-club://docs/api.md', file: 'docs/api.md', name: 'api.md', title: 'HTTP API reference', description: 'Every HTTP route of a club server, with request and response shapes.', mimeType: 'text/markdown' },
	{ uri: 'x402-strip-club://docs/payments-x402.md', file: 'docs/payments-x402.md', name: 'payments-x402.md', title: 'Payments with x402', description: 'How a tip is priced, signed, verified and settled on Solana, with error codes.', mimeType: 'text/markdown' },
	{ uri: 'x402-strip-club://docs/mcp.md', file: 'docs/mcp.md', name: 'mcp.md', title: 'MCP server guide', description: 'Tools, transports, spend caps and client setup for this MCP server.', mimeType: 'text/markdown' },
];

const PROMPTS = [
	{
		name: 'tip-a-dancer',
		title: 'Tip a dancer',
		description: 'Walk through tipping a dancer safely: check the club, quote the price, ask for approval, then tip and report the result.',
		arguments: [
			{ name: 'dancer', description: 'Dancer id or name (optional; ask or pick one if missing).', required: false },
			{ name: 'dance', description: 'Routine key, e.g. rumba, spin, combo (optional).', required: false },
		],
		render: (args) => `I want to tip a dancer at the x402 Strip Club${args.dancer ? ` (dancer: ${args.dancer})` : ''}${args.dance ? ` for a ${args.dance} routine` : ''}.

1. Call club_info and tell me in one line whether this club uses real payments or demo mode.
2. If the dancer or routine is missing or ambiguous, call list_dancers / list_dances and pick sensible ones (say which).
3. Call get_payment_requirements for that tip and show me the exact price, token, network and recipient.
4. If it costs real money, stop and ask me to confirm. Only after I say yes, call tip_dancer with expected_usdc set to the price I approved (price.amountUsdc).
5. Report the result: the routine, how long it runs, the transaction link if any, and the URL where I can watch.`,
	},
	{
		name: 'club-report',
		title: 'Club report',
		description: 'Summarise what is happening at the club: mode, prices, leaderboard and the latest tips (read-only).',
		arguments: [{ name: 'window', description: 'Leaderboard window: hour, day, week or all (default day).', required: false }],
		render: (args) => `Give me a short report on the x402 Strip Club. Use only read-only tools: club_info, leaderboard (window "${['hour', 'day', 'week', 'all'].includes(args.window) ? args.window : 'day'}") and recent_tips (limit 10). Include: payment mode and price, the top dancer and totals, how many recent tips came from AI agents, and the link to watch. Do not tip.`,
	},
];

function rpcError(id, code, message, data) {
	const error = { code, message };
	if (data !== undefined) error.data = data;
	return { jsonrpc: '2.0', id: id ?? null, error };
}

const ok = (id, result) => ({ jsonrpc: '2.0', id, result });

/** Downgrade a result for clients older than 2025-06-18. */
function forVersion(version, value, kind) {
	if (STRUCTURED.has(version)) return value;
	if (kind === 'tool') {
		const { title, outputSchema, ...rest } = value;
		return rest;
	}
	if (kind === 'call' && value && typeof value === 'object') {
		const { structuredContent, ...rest } = value;
		return rest;
	}
	return value;
}

/** Validate arguments against the (flat) JSON Schema subset our tools use. */
export function validateArgs(schema, args) {
	const problems = [];
	if (args != null && (typeof args !== 'object' || Array.isArray(args))) return ['arguments must be an object'];
	const a = args ?? {};
	for (const key of schema.required ?? []) if (a[key] === undefined || a[key] === null || a[key] === '') problems.push(`missing required argument "${key}"`);
	for (const [key, value] of Object.entries(a)) {
		const prop = schema.properties?.[key];
		if (!prop) {
			if (schema.additionalProperties === false) problems.push(`unknown argument "${key}"`);
			continue;
		}
		if (value === undefined || value === null) continue;
		const types = [].concat(prop.type ?? []);
		if (types.includes('integer') && !(Number.isInteger(value) || (typeof value === 'string' && /^\d+$/.test(value)))) problems.push(`"${key}" must be an integer`);
		if (types.includes('string') && !types.includes('integer') && typeof value !== 'string' && typeof value !== 'number') problems.push(`"${key}" must be a string`);
		if (prop.enum && !prop.enum.includes(String(value))) problems.push(`"${key}" must be one of: ${prop.enum.join(', ')}`);
		if (prop.pattern && typeof value === 'string' && !new RegExp(prop.pattern).test(value)) problems.push(`"${key}" has an invalid format`);
		if (typeof prop.minimum === 'number' && Number(value) < prop.minimum) problems.push(`"${key}" must be >= ${prop.minimum}`);
		if (typeof prop.maximum === 'number' && Number(value) > prop.maximum) problems.push(`"${key}" must be <= ${prop.maximum}`);
	}
	return problems;
}

/**
 * @param {{
 *   clientFor: () => Promise<ReturnType<import('./tools.mjs').createClubClient>> | ReturnType<import('./tools.mjs').createClubClient>,
 *   payer?: object|null, spend?: object, remote?: boolean, rpcUrl?: string, buildPayment?: Function,
 *   readDoc?: (file: string) => Promise<string>, log?: (msg: string) => void,
 * }} opts
 */
/** Largest JSON-RPC batch accepted, and how many of its messages run at once. */
export const MAX_BATCH = 20;
const BATCH_CONCURRENCY = 4;

export function createMcpServer({ clientFor, payer = null, spend, remote = false, rpcUrl, buildPayment, readDoc, sleep, log = () => {} }) {
	let negotiated = null; // stdio keeps state; HTTP passes the version per request
	const docReader = readDoc ?? (async (file) => readFile(resolve(ROOT, file), 'utf8'));

	async function readResource(uri, client) {
		const doc = DOC_RESOURCES.find((d) => d.uri === uri);
		if (doc) {
			let text = await docReader(doc.file);
			if (client?.baseUrl) text = text.replaceAll('{{BASE_URL}}', client.baseUrl);
			return { uri, mimeType: doc.mimeType, text };
		}
		if (uri === 'x402-strip-club://club/info') {
			const r = await callTool('club_info', {}, { client, payer, spend, remote });
			return { uri, mimeType: 'application/json', text: JSON.stringify(r.structuredContent ?? {}, null, 2) };
		}
		return null;
	}

	/**
	 * @param {any} msg one JSON-RPC message
	 * @param {{ protocolVersion?: string }} [hints] per-request info from the transport
	 */
	async function handle(msg, hints = {}) {
		if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg.jsonrpc !== '2.0') {
			return rpcError(msg?.id ?? null, ERR.INVALID_REQUEST, 'Invalid Request: expected a JSON-RPC 2.0 object');
		}
		const isNotification = !('id' in msg);
		// A response to something we never sent (we send no requests): ignore.
		if (!('method' in msg)) return null;
		if (typeof msg.method !== 'string') return isNotification ? null : rpcError(msg.id, ERR.INVALID_REQUEST, 'Invalid Request: method must be a string');
		const { id, method } = msg;
		const params = msg.params ?? {};
		const version = hints.protocolVersion ?? negotiated ?? LATEST_PROTOCOL_VERSION;

		if (isNotification) {
			if (method === 'notifications/initialized' || method === 'notifications/cancelled' || method.startsWith('notifications/')) return null;
			return null;
		}

		try {
			switch (method) {
				case 'initialize': {
					const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : null;
					const chosen = requested && SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : LATEST_PROTOCOL_VERSION;
					negotiated = chosen;
					log(`initialize from ${params.clientInfo?.name ?? 'unknown client'} ${params.clientInfo?.version ?? ''} (protocol ${requested ?? '?'} → ${chosen})`);
					const serverInfo = { name: SERVER_NAME, version: await packageVersion() };
					if (STRUCTURED.has(chosen)) {
						serverInfo.title = SERVER_TITLE;
						serverInfo.websiteUrl = 'https://three.ws/club';
					}
					return ok(id, {
						protocolVersion: chosen,
						capabilities: {
							tools: { listChanged: false },
							resources: { subscribe: false, listChanged: false },
							prompts: { listChanged: false },
							logging: {},
						},
						serverInfo,
						instructions: INSTRUCTIONS,
					});
				}
				case 'ping':
					return ok(id, {});
				case 'logging/setLevel':
					return ok(id, {});
				case 'tools/list':
					return ok(id, {
						tools: TOOLS.map(({ handler, ...t }) => forVersion(version, t, 'tool')),
					});
				case 'tools/call': {
					const name = params?.name;
					const tool = TOOLS.find((t) => t.name === name);
					if (!tool) return rpcError(id, ERR.INVALID_PARAMS, `Unknown tool: ${String(name).slice(0, 60)}`);
					const problems = validateArgs(tool.inputSchema, params.arguments);
					if (problems.length) {
						return ok(id, {
							content: [{ type: 'text', text: `Invalid arguments for ${name}: ${problems.join('; ')}` }],
							isError: true,
						});
					}
					const client = await clientFor();
					const res = await callTool(name, params.arguments ?? {}, { client, payer, spend, remote, rpcUrl, buildPayment, sleep });
					return ok(id, forVersion(version, res, 'call'));
				}
				case 'resources/list': {
					const resources = DOC_RESOURCES.map(({ file, ...r }) => (STRUCTURED.has(version) ? r : (({ title, ...rest }) => rest)(r)));
					resources.push({ uri: 'x402-strip-club://club/info', name: 'club-info', ...(STRUCTURED.has(version) ? { title: 'Live club info' } : {}), description: 'The connected club\'s current mode, prices and dancers (JSON, fetched live).', mimeType: 'application/json' });
					return ok(id, { resources });
				}
				case 'resources/templates/list':
					return ok(id, { resourceTemplates: [] });
				case 'resources/read': {
					const uri = String(params?.uri ?? '');
					const client = await clientFor();
					const contents = await readResource(uri, client);
					if (!contents) return rpcError(id, ERR.RESOURCE_NOT_FOUND, `Resource not found: ${uri.slice(0, 200)}`, { uri });
					return ok(id, { contents: [contents] });
				}
				case 'prompts/list':
					return ok(id, { prompts: PROMPTS.map(({ render, title, ...p }) => (STRUCTURED.has(version) ? { ...p, title } : p)) });
				case 'prompts/get': {
					const prompt = PROMPTS.find((p) => p.name === params?.name);
					if (!prompt) return rpcError(id, ERR.INVALID_PARAMS, `Unknown prompt: ${String(params?.name).slice(0, 60)}`);
					const args = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
					return ok(id, {
						description: prompt.description,
						messages: [{ role: 'user', content: { type: 'text', text: prompt.render(args) } }],
					});
				}
				case 'completion/complete':
					return ok(id, { completion: { values: [], total: 0, hasMore: false } });
				default:
					return rpcError(id, ERR.METHOD_NOT_FOUND, `Method not found: ${method.slice(0, 80)}`);
			}
		} catch (err) {
			log(`error in ${method}: ${err?.stack ?? err}`);
			return rpcError(id, ERR.INTERNAL, err?.message ?? 'Internal error');
		}
	}

	/**
	 * Handle a single message or a batch. Returns a response, an array, or
	 * null. A batch holds at most MAX_BATCH messages and runs BATCH_CONCURRENCY
	 * at a time, so one request cannot fan out into thousands of tool calls.
	 */
	async function handleAny(payload, hints) {
		if (Array.isArray(payload)) {
			if (payload.length === 0) return rpcError(null, ERR.INVALID_REQUEST, 'Invalid Request: empty batch');
			if (payload.length > MAX_BATCH) return rpcError(null, ERR.INVALID_REQUEST, `Invalid Request: a batch holds at most ${MAX_BATCH} messages`);
			const results = new Array(payload.length);
			let next = 0;
			const worker = async () => {
				while (next < payload.length) {
					const i = next++;
					results[i] = await handle(payload[i], hints);
				}
			};
			await Promise.all(Array.from({ length: Math.min(BATCH_CONCURRENCY, payload.length) }, worker));
			const out = results.filter(Boolean);
			return out.length ? out : null;
		}
		return handle(payload, hints);
	}

	return {
		handle,
		handleAny,
		get protocolVersion() {
			return negotiated;
		},
	};
}

export { rpcError };
