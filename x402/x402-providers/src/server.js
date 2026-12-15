// x402 Providers: MCP server + REST tool API definition (runtime-agnostic).
// The same definition runs over stdio (bin/cli.js, npm), Streamable HTTP and REST
// (src/worker.js on Cloudflare, src/node-server.js anywhere).
import { defineServer } from '@nirholas/agent-api-kit';
import { listProvidersTool, getProvider, compareProviders, getService, catalogStatus, PROMPTS, RESOURCES } from './tools.js';

export default defineServer({
	name: 'x402-providers',
	title: 'x402 Providers',
	version: '1.0.1',
	description: "Provider pages are the trust layer for paid agent APIs. Every endpoint a host exposes, its pricing, categories, which facilitators list it and listing-quality signals, on one page, so a raw URL that happened to return HTTP 402 becomes a known entity you can evaluate before routing real money to it.",
	instructions: "x402 Providers reads the merged x402 catalog (every public facilitator, deduplicated, refreshed continuously). All tools are read-only and never move money. Prices are USD-normalized from USDC/USDT (10000 atomic = $0.01). To actually buy a listing: get_service for its payment terms, then pay with any x402 client. Part of the three.ws x402 market: x402-bazaar (search), x402-providers (operator profiles), x402-arbitrage (price spreads).",
	homepage: 'https://three.ws/providers',
	repository: 'https://github.com/nirholas/x402-providers',
	npm: '@nirholas/x402-providers',
	license: 'Apache-2.0',
	tools: [listProvidersTool, getProvider, compareProviders, getService, catalogStatus],
	prompts: [PROMPTS.auditProvider],
	resources: [RESOURCES.stats],
});
