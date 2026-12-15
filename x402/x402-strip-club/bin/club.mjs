#!/usr/bin/env node
// `x402-strip-club`         runs the club server (server/index.mjs).
// `x402-strip-club mcp ...` runs the stdio MCP server (bin/mcp.mjs), so MCP
// clients that can only append arguments to `npx x402-strip-club` (the MCP
// Registry entry in server.json) reach the MCP server.

if (process.argv[2] === 'mcp') {
	process.argv.splice(2, 1);
	await import('./mcp.mjs');
} else {
	await import('../server/index.mjs');
}
