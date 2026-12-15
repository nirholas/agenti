// Cloudflare Worker: the website (static assets), the REST API (/api/bazaar/*), the
// MCP server (/mcp, Streamable HTTP), the tool API (/v1/tools/*, OpenAPI at
// /openapi.json) with a free tier, API keys and x402 pay-per-call, and a cron that
// keeps the catalog snapshot in KV so no request ever waits on a facilitator.

import { createWorker } from '@nirholas/agent-api-kit';
import server from './server.js';
import { handleRest } from './core/rest.js';
import { refreshKv } from './core/source.js';

const api = createWorker({
	...server,
	site: true,
	async fetch(request, env, ctx) {
		const r = await handleRest(request, env);
		if (r) return r;
		if (env.ASSETS) return env.ASSETS.fetch(request);
		return undefined;
	},
});

export default {
	fetch: (request, env, ctx) => api.fetch(request, env, ctx),
	async scheduled(_event, env, ctx) {
		if (!env.CATALOG) return;
		ctx.waitUntil(
			refreshKv(env).then(
				(r) => console.log(`catalog refreshed: ${r.count} listings at ${r.generatedAt}`),
				(e) => console.error(`catalog refresh failed: ${e?.message || e}`),
			),
		);
	},
};
