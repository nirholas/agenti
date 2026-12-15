// Talk to the MCP server over stdio with nothing but node: initialize, list tools,
// call one. Swap the command for ['npx', '-y', '@nirholas/x402-providers'] outside this repo.
//   node examples/mcp-stdio-client.mjs
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const bin = fileURLToPath(new URL('../bin/cli.js', import.meta.url));
const child = spawn(process.execPath, [bin], { stdio: ['pipe', 'pipe', 'inherit'] });
const waiting = new Map();
let buf = '';
child.stdout.on('data', (d) => {
	buf += d;
	for (let i; (i = buf.indexOf('\n')) >= 0; ) {
		const line = buf.slice(0, i).trim();
		buf = buf.slice(i + 1);
		if (line) {
			const msg = JSON.parse(line);
			waiting.get(msg.id)?.(msg);
		}
	}
});
let id = 0;
const rpc = (method, params = {}) =>
	new Promise((ok) => {
		waiting.set(++id, ok);
		child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
	});

const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'example', version: '1.0.0' } });
child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
console.log(`server: ${init.result.serverInfo.name} ${init.result.serverInfo.version}`);
const { result } = await rpc('tools/list');
console.log(`tools: ${result.tools.map((t) => t.name).join(', ')}`);
const call = await rpc('tools/call', { name: 'catalog_status', arguments: {} });
console.log(call.result.content[0].text.slice(0, 300));
child.kill();
