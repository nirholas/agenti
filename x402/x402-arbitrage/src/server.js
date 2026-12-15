// x402 Arbitrage: MCP server + REST tool API definition (runtime-agnostic).
// The same definition runs over stdio (bin/cli.js, npm), Streamable HTTP and REST
// (src/worker.js on Cloudflare, src/node-server.js anywhere).
import { defineServer } from '@nirholas/agent-api-kit';
import { findArbitrageTool, cheapestForTool, priceCheck, getService, catalogStatus, PROMPTS, RESOURCES } from './tools.js';

export default defineServer({
	name: 'x402-arbitrage',
	title: 'x402 Arbitrage',
	version: '1.0.1',
	description: "Arbitrage is the price tape for paid agent APIs. Listings across every x402 facilitator are clustered by capability and intent, the spread is computed, and a clear verdict comes back: pay cheapest, avoid the rest. Agents stop overpaying, and builders see where the market is mispriced.",
	instructions: "x402 Arbitrage reads the merged x402 catalog (every public facilitator, deduplicated, refreshed continuously). All tools are read-only and never move money. Prices are USD-normalized from USDC/USDT (10000 atomic = $0.01). To actually buy a listing: get_service for its payment terms, then pay with any x402 client. Part of the three.ws x402 market: x402-bazaar (search), x402-providers (operator profiles), x402-arbitrage (price spreads).",
	homepage: 'https://three.ws/arbitrage',
	repository: 'https://github.com/nirholas/x402-arbitrage',
	npm: '@nirholas/x402-arbitrage',
	license: 'Apache-2.0',
	tools: [findArbitrageTool, cheapestForTool, priceCheck, getService, catalogStatus],
	prompts: [PROMPTS.stopOverpaying],
	resources: [RESOURCES.stats],
});
