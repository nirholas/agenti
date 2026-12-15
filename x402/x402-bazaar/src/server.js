// x402 Bazaar: MCP server + REST tool API definition (runtime-agnostic).
// The same definition runs over stdio (bin/cli.js, npm), Streamable HTTP and REST
// (src/worker.js on Cloudflare, src/node-server.js anywhere).
import { defineServer } from '@nirholas/agent-api-kit';
import { searchServices, listServices, getService, serviceContext, catalogStatus, PROMPTS, RESOURCES } from './tools.js';

export default defineServer({
	name: 'x402-bazaar',
	title: 'x402 Bazaar',
	version: '1.0.1',
	description: "A live, searchable market for every paid API and MCP tool an AI agent can buy with x402, merged across every facilitator into one catalog. Search by capability, provider or type; see the exact price, network and recipient; pay any endpoint in one click.",
	instructions: "x402 Bazaar reads the merged x402 catalog (every public facilitator, deduplicated, refreshed continuously). All tools are read-only and never move money. Prices are USD-normalized from USDC/USDT (10000 atomic = $0.01). To actually buy a listing: get_service for its payment terms, then pay with any x402 client. Part of the three.ws x402 market: x402-bazaar (search), x402-providers (operator profiles), x402-arbitrage (price spreads).",
	homepage: 'https://three.ws/bazaar',
	repository: 'https://github.com/nirholas/x402-bazaar',
	npm: '@nirholas/x402-bazaar',
	license: 'Apache-2.0',
	tools: [searchServices, listServices, getService, serviceContext, catalogStatus],
	prompts: [PROMPTS.findAndPay],
	resources: [RESOURCES.stats],
});
