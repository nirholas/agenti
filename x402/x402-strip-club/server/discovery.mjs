// Discovery documents: how people, crawlers and AI agents find out what a club
// is, what it sells and how to pay or connect.
//
//   export const discoveryRoutes = { '<GET path>': async ({ config, baseUrl, req }) => ({ status, headers?, body }) }
//
// server/app.mjs serves these before static files (CORS *, 5 minute cache);
// `body` may be an object (JSON), a string or a Buffer. The same builders also
// produce the static copies for the GitHub Pages site (staticDiscoveryFiles,
// used by scripts/build-site.mjs) and llms-full.txt (scripts/build-llms.mjs).

import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { NETWORKS } from '../shared/networks.js';
import { STYLES } from '../shared/styles.js';
import { COVER_PATH, paidResources, TIP_PATH, X402_VERSION } from './x402/requirements.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const REPO_URL = 'https://github.com/nirholas/x402-strip-club';
export const SITE_URL = 'https://nirholas.github.io/x402-strip-club';
export const DEMO_URL = `${SITE_URL}/demo/`;
export const MCP_NAME = 'io.github.nirholas/x402-strip-club';
export const PACKAGE_NAME = 'x402-strip-club';
/** llms.txt in the repo uses this origin in examples; served copies swap in the real base URL. */
export const LOCAL_ORIGIN = 'http://localhost:8787';

const DESCRIPTION = 'A self-hostable browser 3D nightclub (three.js) where avatar dancers perform a routine when someone tips $0.001 USDC over the x402 HTTP payment protocol on Solana. Humans tip with a wallet; AI agents pay the HTTP 402 directly or through the MCP server.';
const SHORT = 'Tip $0.001 in USDC over x402 on Solana and a dancer takes the stage. Humans and AI agents welcome.';

const AI_CRAWLERS = [
	'GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-User', 'Claude-SearchBot', 'anthropic-ai',
	'PerplexityBot', 'Perplexity-User', 'Google-Extended', 'GoogleOther', 'Applebot-Extended', 'Bingbot', 'CCBot',
	'Amazonbot', 'meta-externalagent', 'cohere-ai', 'DuckAssistBot', 'MistralAI-User', 'YouBot', 'xAI-Bot', 'Grok',
];

const trimBase = (u) => String(u ?? '').replace(/\/+$/, '');

function packageVersion() {
	try {
		return JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')).version ?? '0.0.0';
	} catch {
		return '0.0.0';
	}
}

function readRepoFile(rel) {
	const p = resolve(ROOT, rel);
	return existsSync(p) ? readFileSync(p, 'utf8') : null;
}

// ── llms.txt / llms-full.txt ─────────────────────────────────────────────

/** Docs concatenated into llms-full.txt, in reading order. */
export const LLMS_FULL_DOCS = [
	'README.md',
	'docs/getting-started.md',
	'docs/payments-x402.md',
	'docs/api.md',
	'docs/mcp.md',
	'docs/agents.md',
	'docs/configuration.md',
	'docs/architecture.md',
	'docs/deploy.md',
	'docs/assets.md',
	'docs/troubleshooting.md',
	'docs/tutorials/01-run-the-club-locally.md',
	'docs/tutorials/02-accept-real-tips-on-devnet.md',
	'docs/tutorials/03-tip-from-an-ai-agent.md',
	'docs/tutorials/04-deploy-with-docker-and-postgres.md',
	'docs/tutorials/05-customize-dancers-music-and-venue.md',
	'skills/x402-strip-club/SKILL.md',
];

/** Build llms-full.txt from llms.txt plus every doc (used by scripts/build-llms.mjs and as a fallback). */
export function buildLlmsFull(read = readRepoFile) {
	const head = read('llms.txt') ?? '# x402 Strip Club\n';
	const parts = [head.trimEnd(), ''];
	for (const rel of LLMS_FULL_DOCS) {
		const text = read(rel);
		if (!text) continue;
		parts.push('', '---', '', `<!-- source: ${REPO_URL}/blob/main/${rel} -->`, '', text.trim(), '');
	}
	return parts.join('\n').replace(/\n{4,}/g, '\n\n\n') + '\n';
}

function withBase(text, baseUrl) {
	return baseUrl ? text.replaceAll(LOCAL_ORIGIN, trimBase(baseUrl)) : text;
}

export function llmsTxt(baseUrl) {
	const text = readRepoFile('llms.txt') ?? `# x402 Strip Club\n\n> ${SHORT}\n`;
	return withBase(text, baseUrl);
}

export function llmsFullTxt(baseUrl) {
	const text = readRepoFile('llms-full.txt') ?? buildLlmsFull();
	return withBase(text, baseUrl);
}

// ── x402 discovery ───────────────────────────────────────────────────────

export function x402Discovery(config, baseUrl) {
	const base = trimBase(baseUrl);
	const resources = paidResources(config, base);
	const now = new Date().toISOString();
	return {
		x402Version: X402_VERSION,
		name: config.name,
		description: DESCRIPTION,
		payments: config.payments,
		network: config.caip2,
		// Shape of the server agent's minimal version, kept for compatibility.
		resources: resources.map((r) => ({
			resource: r.url,
			type: 'http',
			method: r.method,
			description: r.description,
			mimeType: r.mimeType,
			price: r.price,
			free: r.free,
			query: r.query,
			accepts: r.accepts,
		})),
		// Bazaar-style listing (what x402 facilitators' /discovery/resources return).
		items: resources.map((r) => ({
			resource: r.url,
			type: 'http',
			x402Version: X402_VERSION,
			accepts: r.accepts.map((a) => ({ ...a, resource: r.url, description: r.description, mimeType: r.mimeType })),
			lastUpdated: now,
			metadata: {
				name: r.kind === 'tip' ? `${config.name}: tip a dancer` : `${config.name}: cover charge`,
				category: 'entertainment',
				tags: ['x402', 'solana', 'usdc', 'tip', 'game', '3d', 'micropayments'],
				input: { type: 'http', method: 'GET', queryParams: Object.fromEntries(Object.entries(r.query).map(([k, q]) => [k, { type: q.type, enum: q.enum, required: q.required, description: q.description }])) },
				output: { type: 'json', example: r.outputExample },
			},
		})),
		links: {
			openapi: `${base}/openapi.json`,
			llms: `${base}/llms.txt`,
			mcp: `${base}/mcp`,
			mcpServerCard: `${base}/.well-known/mcp/server-card.json`,
			agentCard: `${base}/.well-known/agent-card.json`,
			watch: `${base}/`,
			source: REPO_URL,
		},
	};
}

// ── OpenAPI 3.1 ──────────────────────────────────────────────────────────

const errorSchema = { $ref: '#/components/schemas/Error' };
const jsonOf = (schema, example) => ({ 'application/json': { schema, ...(example ? { example } : {}) } });

export function openApi(config, baseUrl, { servers } = {}) {
	const base = trimBase(baseUrl);
	const resources = paidResources(config, base);
	const tip = resources.find((r) => r.kind === 'tip');
	const cover = resources.find((r) => r.kind === 'cover');
	const x402Ext = (r) => ({
		'x-402': {
			x402Version: X402_VERSION,
			scheme: 'exact',
			network: config.caip2,
			asset: config.usdcMint,
			amount: r.price.atomics,
			amountUsdc: r.price.usdc,
			payTo: config.payTo ?? null,
			charged: !r.free,
			requestHeader: 'PAYMENT-SIGNATURE',
			legacyRequestHeader: 'X-PAYMENT',
			responseHeader: 'PAYMENT-RESPONSE',
			docs: `${REPO_URL}/blob/main/docs/payments-x402.md`,
		},
		'x-payment-info': { protocol: 'x402', price: `${r.price.usdc} USDC`, network: config.caip2 },
	});
	const paidResponses = (r, schemaRef) => ({
		200: {
			description: 'Paid (or free in demo mode). The PAYMENT-RESPONSE header carries base64 JSON { success, transaction, network, payer } after a real payment.',
			headers: { 'PAYMENT-RESPONSE': { schema: { type: 'string' }, description: 'base64 JSON settlement receipt' } },
			content: jsonOf({ $ref: schemaRef }, r.outputExample),
		},
		400: { description: 'Bad input', content: jsonOf(errorSchema) },
		402: {
			description: 'Payment required (x402 v2). The PAYMENT-REQUIRED header and the body carry the PaymentRequired object; failed payments add an error code.',
			headers: { 'PAYMENT-REQUIRED': { schema: { type: 'string' }, description: 'base64 JSON PaymentRequired' } },
			content: jsonOf({ $ref: '#/components/schemas/PaymentRequired' }),
		},
		429: { description: 'Rate limited', content: jsonOf(errorSchema) },
	});
	const paymentHeader = {
		name: 'PAYMENT-SIGNATURE', in: 'header', required: false,
		description: 'base64(JSON PaymentPayload) with a signed Solana transaction (x402 v2 exact). Omit to receive the 402 price. Legacy X-PAYMENT is also accepted.',
		schema: { type: 'string' },
	};
	const q = (name, schema, description, required = false) => ({ name, in: 'query', required, description, schema });
	return {
		openapi: '3.1.0',
		info: {
			title: `${config.name} API`,
			version: config.version ?? packageVersion(),
			summary: SHORT,
			description: `${DESCRIPTION}\n\nPaid routes follow x402 v2 (exact scheme, USDC on Solana): request without payment to get 402 + PAYMENT-REQUIRED, pay, repeat with PAYMENT-SIGNATURE. In demo mode they answer 200 directly. MCP (Streamable HTTP): ${base}/mcp.`,
			license: { name: 'Apache-2.0', identifier: 'Apache-2.0' },
			contact: { name: 'x402 Strip Club on GitHub', url: REPO_URL },
		},
		externalDocs: { description: 'Documentation', url: `${REPO_URL}/tree/main/docs` },
		servers: servers ?? [{ url: base, description: config.name }],
		tags: [
			{ name: 'x402', description: 'Paid resources (HTTP 402)' },
			{ name: 'room', description: 'Live room: tips, leaderboard, presence' },
			{ name: 'checkout', description: 'Helpers for the browser wallet checkout' },
			{ name: 'meta', description: 'Health, discovery and metrics' },
			{ name: 'admin', description: 'Ban list (only when CLUB_ADMIN_TOKEN is set)' },
		],
		paths: {
			[TIP_PATH]: {
				get: {
					operationId: 'tipDancer', tags: ['x402'], summary: `Tip a dancer ($${tip.price.usdc} USDC) to book one routine`,
					description: tip.description,
					parameters: [
						q('dancer', { type: 'string', enum: tip.query.dancer.enum }, tip.query.dancer.description, true),
						q('dance', { type: 'string', enum: Object.keys(STYLES) }, 'Routine to book.', true),
						paymentHeader,
					],
					responses: paidResponses(tip, '#/components/schemas/Ticket'),
					...x402Ext(tip),
				},
			},
			[COVER_PATH]: {
				get: {
					operationId: 'payCover', tags: ['x402'], summary: `Pay the cover ($${cover.price.usdc} USDC) for a door pass`,
					description: cover.description,
					parameters: [paymentHeader],
					responses: paidResponses(cover, '#/components/schemas/Pass'),
					...x402Ext(cover),
				},
			},
			'/api/club/config': {
				get: { operationId: 'getClubConfig', tags: ['room'], summary: 'Club configuration: mode, network, prices, dancers, styles', responses: { 200: { description: 'ClubConfig', content: jsonOf({ $ref: '#/components/schemas/ClubConfig' }) } } },
			},
			'/api/club/tips': {
				get: {
					operationId: 'listTips', tags: ['room'], summary: 'Recent tips, newest first',
					parameters: [q('limit', { type: 'integer', minimum: 1, maximum: 100, default: 20 }, 'How many'), q('dancer', { type: 'string' }, 'Only this dancer')],
					responses: { 200: { description: 'Tips', content: jsonOf({ type: 'object', properties: { tips: { type: 'array', items: { $ref: '#/components/schemas/TipRow' } } } }) } },
				},
			},
			'/api/club/tips/stream': {
				get: {
					operationId: 'streamTips', tags: ['room'], summary: 'Server-Sent Events: hello, tip, presence (heartbeat every 15s)',
					responses: { 200: { description: 'text/event-stream', content: { 'text/event-stream': { schema: { type: 'string' } } } } },
				},
			},
			'/api/club/leaderboard': {
				get: {
					operationId: 'getLeaderboard', tags: ['room'], summary: 'Totals per dancer',
					parameters: [q('window', { type: 'string', enum: ['hour', 'day', 'week', 'all'], default: 'all' }, 'Time window')],
					responses: { 200: { description: 'Leaderboard', content: jsonOf({ $ref: '#/components/schemas/Leaderboard' }) } },
				},
			},
			'/api/club/presence': {
				post: {
					operationId: 'heartbeatPresence', tags: ['room'], summary: 'Viewer heartbeat (every 15s per tab)',
					requestBody: { required: true, content: jsonOf({ type: 'object', required: ['session'], properties: { session: { type: 'string' } } }) },
					responses: { 200: { description: 'Viewer count', content: jsonOf({ type: 'object', properties: { count: { type: 'integer' }, counted: { type: 'boolean' } } }) } },
				},
			},
			'/api/x402-checkout': {
				post: {
					operationId: 'checkout', tags: ['checkout'], summary: 'Build an unsigned payment transaction (action=prepare) or wrap a signed one into a PaymentPayload (action=encode)',
					parameters: [q('action', { type: 'string', enum: ['prepare', 'encode'] }, 'Step', true)],
					requestBody: { required: true, content: jsonOf({ type: 'object', properties: { accept: { type: 'object' }, buyer: { type: 'string' }, signed_tx_base64: { type: 'string' }, resource_url: { type: 'string' } } }) },
					responses: { 200: { description: '{ tx_base64, self_pay, blockhash, lastValidBlockHeight } or { x_payment }', content: jsonOf({ type: 'object' }) }, 400: { description: 'Bad input', content: jsonOf(errorSchema) } },
				},
			},
			'/api/solana-rpc': {
				post: {
					operationId: 'solanaRpc', tags: ['checkout'], summary: 'Read-only Solana JSON-RPC proxy (allowlisted methods)',
					requestBody: { required: true, content: jsonOf({ type: 'object' }) },
					responses: { 200: { description: 'JSON-RPC response', content: jsonOf({ type: 'object' }) } },
				},
			},
			'/api/health': {
				get: { operationId: 'health', tags: ['meta'], summary: 'Health', responses: { 200: { description: 'OK', content: jsonOf({ type: 'object', properties: { ok: { type: 'boolean' }, payments: { type: 'string' }, network: { type: 'string' }, store: { type: 'string' }, version: { type: 'string' } } }) } } },
			},
			'/.well-known/x402': { get: { operationId: 'x402Discovery', tags: ['meta'], summary: 'x402 discovery: paid resources and their accepts', responses: { 200: { description: 'Discovery document', content: jsonOf({ type: 'object' }) } } } },
			'/mcp': {
				post: {
					operationId: 'mcp', tags: ['meta'], summary: 'Model Context Protocol endpoint (Streamable HTTP, stateless JSON-RPC 2.0)',
					requestBody: { required: true, content: jsonOf({ type: 'object' }) },
					responses: { 200: { description: 'JSON-RPC response', content: jsonOf({ type: 'object' }) }, 202: { description: 'Accepted (notifications only)' } },
				},
			},
			'/llms.txt': { get: { operationId: 'llmsTxt', tags: ['meta'], summary: 'Guide for language models', responses: { 200: { description: 'text', content: { 'text/plain': { schema: { type: 'string' } } } } } } },
			'/metrics': { get: { operationId: 'metrics', tags: ['meta'], summary: 'Prometheus metrics', responses: { 200: { description: 'text', content: { 'text/plain': { schema: { type: 'string' } } } } } } },
			'/api/admin/bans': {
				get: { operationId: 'listBans', tags: ['admin'], security: [{ admin: [] }], summary: 'List banned wallets', responses: { 200: { description: 'Bans', content: jsonOf({ type: 'object' }) }, 401: { description: 'Unauthorized', content: jsonOf(errorSchema) } } },
				post: { operationId: 'addBan', tags: ['admin'], security: [{ admin: [] }], summary: 'Ban a wallet at the door', requestBody: { required: true, content: jsonOf({ type: 'object', required: ['wallet'], properties: { wallet: { type: 'string' }, reason: { type: 'string' } } }) }, responses: { 200: { description: 'Banned', content: jsonOf({ type: 'object' }) } } },
				delete: { operationId: 'removeBan', tags: ['admin'], security: [{ admin: [] }], summary: 'Lift a ban', parameters: [q('wallet', { type: 'string' }, 'Wallet', true)], responses: { 200: { description: 'Removed', content: jsonOf({ type: 'object' }) } } },
			},
		},
		components: {
			securitySchemes: { admin: { type: 'http', scheme: 'bearer', description: 'CLUB_ADMIN_TOKEN' } },
			schemas: {
				Error: { type: 'object', required: ['ok', 'error'], properties: { ok: { const: false }, error: { type: 'string' }, message: { type: 'string' } } },
				PaymentRequired: {
					type: 'object',
					properties: {
						x402Version: { const: 2 }, error: { type: 'string' }, message: { type: 'string' },
						resource: { type: 'object', properties: { url: { type: 'string' }, description: { type: 'string' }, mimeType: { type: 'string' } } },
						accepts: { type: 'array', items: { $ref: '#/components/schemas/Accept' } },
					},
				},
				Accept: {
					type: 'object',
					properties: {
						scheme: { const: 'exact' }, network: { type: 'string', examples: [NETWORKS.mainnet.caip2, NETWORKS.devnet.caip2] },
						amount: { type: 'string', description: 'atomics (USDC has 6 decimals)' }, asset: { type: 'string' }, payTo: { type: 'string' },
						maxTimeoutSeconds: { type: 'integer' },
						extra: { type: 'object', properties: { name: { type: 'string' }, decimals: { type: 'integer' }, feePayer: { type: 'string' }, selfPay: { type: 'boolean' } } },
					},
				},
				Ticket: {
					type: 'object',
					properties: {
						ok: { type: 'boolean' }, ticketId: { type: 'string' }, dancer: { type: 'string' }, dance: { type: 'string' }, clip: { type: ['string', 'null'] }, label: { type: 'string' },
						loop: { type: 'boolean' }, durationSec: { type: 'number' }, track: { type: 'string' }, pole: { type: 'boolean' }, sequence: { type: 'array', items: { type: 'object' } },
						startsAt: { type: 'string', format: 'date-time' }, endsAt: { type: 'string', format: 'date-time' }, payer: { type: ['string', 'null'] }, network: { type: ['string', 'null'] },
						amountAtomics: { type: ['string', 'null'] }, asset: { type: ['string', 'null'] }, transaction: { type: ['string', 'null'] }, demo: { type: 'boolean' },
					},
				},
				Pass: {
					type: 'object',
					properties: {
						ok: { type: 'boolean' }, admitted: { type: 'boolean' }, banned: { type: 'boolean' }, reason: { type: ['string', 'null'] }, tier: { type: 'string', enum: ['newcomer', 'regular', 'vip', 'banned'] },
						visits: { type: 'integer' }, passId: { type: 'string' }, issuedAt: { type: 'string' }, expiresAt: { type: 'string' }, payer: { type: ['string', 'null'] }, free: { type: 'boolean' }, demo: { type: 'boolean' },
					},
				},
				TipRow: {
					type: 'object',
					properties: {
						ticket_id: { type: 'string' }, dancer: { type: 'string' }, dance: { type: 'string' }, label: { type: 'string' }, payer: { type: ['string', 'null'] }, network: { type: ['string', 'null'] },
						amount_atomics: { type: ['string', 'null'] }, transaction: { type: ['string', 'null'] }, started_at: { type: 'string' }, ends_at: { type: 'string' }, created_at: { type: 'string' },
						agent: { type: 'boolean', description: 'Sent through the club\'s /mcp endpoint, or by a client whose User-Agent contains x402-strip-club-mcp or x402-strip-club-agent (self-declared).' }, demo: { type: 'boolean' }, durationSec: { type: 'number' }, track: { type: 'string' },
					},
				},
				Leaderboard: {
					type: 'object',
					properties: {
						window: { type: 'string' },
						rows: { type: 'array', items: { type: 'object', properties: { dancer: { type: 'string' }, display_name: { type: 'string' }, total_atomics: { type: 'string' }, tip_count: { type: 'integer' }, agent_tip_count: { type: 'integer', description: 'Tips with agent: true.' } } } },
					},
				},
				ClubConfig: {
					type: 'object',
					properties: {
						name: { type: 'string' }, payments: { enum: ['demo', 'x402'] }, network: { enum: ['mainnet', 'devnet'] }, caip2: { type: 'string' }, payTo: { type: ['string', 'null'] },
						asset: { type: 'string' }, decimals: { type: 'integer' }, prices: { type: 'object', properties: { tip: { type: 'string' }, cover: { type: 'string' } } }, feeSponsored: { type: 'boolean' },
						dancers: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' } } } }, styles: { type: 'array', items: { type: 'object' } },
					},
				},
			},
		},
	};
}

// ── MCP server card, A2A agent card, legacy plugin manifest ──────────────

async function toolSummaries() {
	const { TOOLS } = await import('./mcp/tools.mjs');
	return TOOLS.map((t) => ({ name: t.name, title: t.title, description: t.description, annotations: t.annotations, inputSchema: t.inputSchema }));
}

const stdioInstall = {
	command: 'npx',
	args: ['-y', '-p', `github:nirholas/${PACKAGE_NAME}`, 'x402-strip-club-mcp'],
	env: { X402_STRIP_CLUB_URL: 'https://your-club.example.com' },
};

export async function mcpServerCard(config, baseUrl, { remote = true } = {}) {
	const base = trimBase(baseUrl);
	const { SUPPORTED_PROTOCOL_VERSIONS, INSTRUCTIONS } = await import('./mcp/protocol.mjs');
	const card = {
		$schema: 'https://static.modelcontextprotocol.io/schemas/mcp-server-card/v1.json',
		version: '1.0',
		protocolVersion: SUPPORTED_PROTOCOL_VERSIONS[0],
		supportedProtocolVersions: SUPPORTED_PROTOCOL_VERSIONS,
		serverInfo: { name: MCP_NAME, title: config.name ?? 'x402 Strip Club', version: config.version ?? packageVersion() },
		description: DESCRIPTION,
		instructions: INSTRUCTIONS,
		websiteUrl: 'https://three.ws/club',
		repository: { url: REPO_URL, source: 'github' },
		license: 'Apache-2.0',
		capabilities: { tools: { listChanged: false }, resources: { subscribe: false, listChanged: false }, prompts: { listChanged: false } },
		authentication: { required: false, schemes: [] },
		tools: await toolSummaries(),
		prompts: [{ name: 'tip-a-dancer' }, { name: 'club-report' }],
		packages: [{ registryType: 'npm', identifier: PACKAGE_NAME, transport: { type: 'stdio' }, runtimeHint: 'npx', bin: 'x402-strip-club-mcp' }],
		install: { stdio: stdioInstall },
	};
	if (remote) {
		card.transport = { type: 'streamable-http', url: `${base}/mcp`, endpoint: '/mcp' };
		card.remotes = [{ type: 'streamable-http', url: `${base}/mcp` }];
		card.install.remote = { type: 'http', url: `${base}/mcp` };
		card.notes = 'The remote endpoint never holds keys: in demo mode tips are free; with real payments tip_dancer returns the x402 requirements. Run the stdio package with your own agent wallet to pay.';
	} else {
		card.notes = 'This static site has no MCP endpoint. Run the stdio package (npx), or connect to https://<your-club>/mcp on a self-hosted club.';
	}
	return card;
}

/** /.well-known/mcp.json: the server card plus ready-to-paste client configs. */
export async function mcpManifest(config, baseUrl, opts = {}) {
	const card = await mcpServerCard(config, baseUrl, opts);
	const base = trimBase(baseUrl);
	const mcpServers = { 'x402-strip-club': { ...stdioInstall, env: { X402_STRIP_CLUB_URL: opts.remote === false ? 'http://localhost:8787' : base } } };
	if (opts.remote !== false) mcpServers['x402-strip-club-remote'] = { type: 'http', url: `${base}/mcp` };
	return { ...card, mcpServers, docs: `${REPO_URL}/blob/main/docs/mcp.md` };
}

export async function agentCard(config, baseUrl, { remote = true } = {}) {
	const base = trimBase(baseUrl);
	return {
		protocolVersion: '0.3.0',
		name: config.name ?? 'x402 Strip Club',
		description: `${DESCRIPTION} This card is for discovery: talk to the club over MCP (${remote ? `${base}/mcp` : 'the x402-strip-club-mcp package'}) or plain HTTP x402 (see ${remote ? `${base}/openapi.json` : `${REPO_URL}`}). A2A message endpoints are not implemented.`,
		url: remote ? `${base}/mcp` : REPO_URL,
		preferredTransport: 'JSONRPC',
		version: config.version ?? packageVersion(),
		provider: { organization: 'nirholas', url: 'https://github.com/nirholas' },
		documentationUrl: `${REPO_URL}/blob/main/docs/agents.md`,
		iconUrl: `${SITE_URL}/og.png`,
		capabilities: { streaming: false, pushNotifications: false, stateTransitionHistory: false },
		defaultInputModes: ['application/json', 'text/plain'],
		defaultOutputModes: ['application/json', 'text/plain'],
		securitySchemes: {},
		skills: [
			{
				id: 'tip-dancer', name: 'Tip a dancer',
				description: `Book a routine on the 3D stage for $${config.tipPrice ?? '0.001'} USDC over x402 (exact, Solana). Free in demo mode.`,
				tags: ['x402', 'payments', 'solana', 'usdc', 'tip', 'entertainment', 'game'],
				examples: ['Tip Nyx for a rumba', 'Book the Full Combo for dancer 3', `GET ${remote ? base : LOCAL_ORIGIN}${TIP_PATH}?dancer=1&dance=rumba`],
				inputModes: ['application/json'], outputModes: ['application/json'],
			},
			{
				id: 'pay-cover', name: 'Pay the cover',
				description: `Pay the door charge ($${config.coverPrice ?? '0.01'} USDC) and get a six-hour door pass with a tier (newcomer, regular, vip).`,
				tags: ['x402', 'payments', 'access'], examples: ['Pay the cover and tell me my tier'],
			},
			{
				id: 'quote-price', name: 'Quote a price',
				description: 'Return the x402 v2 PaymentRequired (accepts) for a tip or the cover without paying.',
				tags: ['x402', 'pricing', 'read-only'], examples: ['How much does a spin cost and on which network?'],
			},
			{
				id: 'club-stats', name: 'Leaderboard and recent tips',
				description: 'Read the live leaderboard and recent tips, including which came from AI agents.',
				tags: ['read-only', 'analytics'], examples: ['Who is the top dancer today?', 'Show the last 10 tips'],
			},
		],
		supportsAuthenticatedExtendedCard: false,
	};
}

export function aiPluginManifest(config, baseUrl) {
	const base = trimBase(baseUrl);
	return {
		schema_version: 'v1',
		name_for_human: config.name ?? 'x402 Strip Club',
		name_for_model: 'x402_strip_club',
		description_for_human: SHORT,
		description_for_model: 'Read and use an x402 Strip Club: a 3D nightclub game where dancers perform a routine when tipped. Read club config, recent tips and the leaderboard for free. Tipping (/api/x402/dance-tip?dancer=1&dance=rumba) and the cover (/api/x402/club-cover) are x402 v2 paid resources (USDC on Solana): an unpaid request returns HTTP 402 with the price; quote it to the user and get approval before any payment. In demo mode they are free. Prefer the MCP endpoint at /mcp when available.',
		auth: { type: 'none' },
		api: { type: 'openapi', url: `${base}/openapi.json`, is_user_authenticated: false },
		logo_url: `${SITE_URL}/og.png`,
		legal_info_url: `${REPO_URL}/blob/main/LICENSE`,
		contact_url: `${REPO_URL}/issues`,
	};
}

export function securityTxt(baseUrl, now = new Date()) {
	const expires = new Date(now.getTime() + 365 * 86_400_000);
	expires.setUTCHours(0, 0, 0, 0);
	return [
		`Contact: ${REPO_URL}/security/advisories/new`,
		`Expires: ${expires.toISOString()}`,
		'Preferred-Languages: en',
		`Canonical: ${trimBase(baseUrl)}/.well-known/security.txt`,
		`Policy: ${REPO_URL}/blob/main/SECURITY.md`,
		'',
	].join('\n');
}

export function robotsTxt(baseUrl) {
	const base = trimBase(baseUrl);
	const lines = ['# x402 Strip Club: crawlers and AI agents are welcome.', `# LLM guide: ${base}/llms.txt  (full: ${base}/llms-full.txt)`, ''];
	for (const bot of AI_CRAWLERS) lines.push(`User-agent: ${bot}`, 'Allow: /', '');
	lines.push('User-agent: *', 'Allow: /', 'Disallow: /api/admin/', '', `Sitemap: ${base}/sitemap.xml`, '');
	return lines.join('\n');
}

const xmlEscape = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function sitemapXml(urls, lastmod = new Date().toISOString().slice(0, 10)) {
	const body = urls.map((u) => `\t<url><loc>${xmlEscape(u)}</loc><lastmod>${lastmod}</lastmod></url>`).join('\n');
	return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

// ── routes ───────────────────────────────────────────────────────────────

const text = (body, type = 'text/plain; charset=utf-8') => ({ status: 200, headers: { 'Content-Type': type }, body });
const json = (body) => ({ status: 200, body });

export const discoveryRoutes = {
	'/.well-known/x402': async ({ config, baseUrl }) => json(x402Discovery(config, baseUrl)),
	'/openapi.json': async ({ config, baseUrl }) => json(openApi(config, baseUrl)),
	'/.well-known/openapi.json': async ({ config, baseUrl }) => json(openApi(config, baseUrl)),
	'/llms.txt': async ({ baseUrl }) => text(llmsTxt(baseUrl)),
	'/llms-full.txt': async ({ baseUrl }) => text(llmsFullTxt(baseUrl)),
	'/.well-known/llms.txt': async ({ baseUrl }) => text(llmsTxt(baseUrl)),
	'/.well-known/ai-plugin.json': async ({ config, baseUrl }) => json(aiPluginManifest(config, baseUrl)),
	'/.well-known/mcp.json': async ({ config, baseUrl }) => json(await mcpManifest(config, baseUrl)),
	'/.well-known/mcp/server-card.json': async ({ config, baseUrl }) => json(await mcpServerCard(config, baseUrl)),
	'/.well-known/agent-card.json': async ({ config, baseUrl }) => json(await agentCard(config, baseUrl)),
	'/.well-known/agent.json': async ({ config, baseUrl }) => json(await agentCard(config, baseUrl)),
	'/.well-known/security.txt': async ({ baseUrl }) => text(securityTxt(baseUrl)),
	'/robots.txt': async ({ baseUrl }) => text(robotsTxt(baseUrl)),
	'/sitemap.xml': async ({ baseUrl }) => {
		const base = trimBase(baseUrl);
		return text(sitemapXml([`${base}/`, `${base}/llms.txt`, `${base}/llms-full.txt`, `${base}/openapi.json`]), 'application/xml; charset=utf-8');
	},
};

// ── static copies for the GitHub Pages site ──────────────────────────────

/**
 * The discovery files for a static site (no API, no /mcp): the demo is free
 * and runs in the browser; agents are pointed at self-hosting and the stdio MCP
 * package. Keys are paths relative to the site root.
 * @param {{ baseUrl?: string, pages?: string[] }} opts
 */
export async function staticDiscoveryFiles({ baseUrl = SITE_URL, pages = [] } = {}) {
	const { loadConfig } = await import('./config.mjs');
	const config = loadConfig({});
	const base = trimBase(baseUrl);
	const servers = [
		{ url: LOCAL_ORIGIN, description: 'Your self-hosted club (npm start / docker)' },
		{ url: 'https://three.ws', description: 'The original three.ws club (compatible tips, tips list, leaderboard and paid routes; no /api/club/config)' },
	];
	const x402 = {
		x402Version: X402_VERSION,
		name: config.name,
		description: DESCRIPTION,
		payments: 'static-demo',
		resources: [],
		items: [],
		note: `This is the project website. Its demo (${DEMO_URL}) is free and runs entirely in the browser, so nothing here takes x402 payments. Self-host the club (${REPO_URL}) with CLUB_PAYMENTS=x402 to sell real tips; its own /.well-known/x402 lists the paid resources (${TIP_PATH}, ${COVER_PATH}).`,
		links: { selfHost: `${REPO_URL}#quick-start`, docs: `${base}/docs/`, openapi: `${base}/openapi.json`, llms: `${base}/llms.txt`, mcp: `${base}/.well-known/mcp.json`, demo: DEMO_URL },
	};
	const urls = [...new Set([`${base}/`, DEMO_URL, ...pages, `${base}/llms.txt`, `${base}/llms-full.txt`])];
	return {
		'llms.txt': llmsTxt(null),
		'llms-full.txt': llmsFullTxt(null),
		'robots.txt': robotsTxt(base),
		'sitemap.xml': sitemapXml(urls),
		'openapi.json': JSON.stringify(openApi(config, LOCAL_ORIGIN, { servers }), null, 2) + '\n',
		'.well-known/x402': JSON.stringify(x402, null, 2) + '\n',
		'.well-known/ai-plugin.json': JSON.stringify({ ...aiPluginManifest(config, base), api: { type: 'openapi', url: `${base}/openapi.json`, is_user_authenticated: false } }, null, 2) + '\n',
		'.well-known/mcp.json': JSON.stringify(await mcpManifest(config, base, { remote: false }), null, 2) + '\n',
		'.well-known/mcp/server-card.json': JSON.stringify(await mcpServerCard(config, base, { remote: false }), null, 2) + '\n',
		'.well-known/agent-card.json': JSON.stringify(await agentCard(config, base, { remote: false }), null, 2) + '\n',
		'.well-known/security.txt': securityTxt(base),
	};
}
