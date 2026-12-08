/**
 * Example 22: Talk to the agenti MCP server from your own MCP client
 *
 * Spawns the @agenti/mcp server over stdio, lists its tools, and calls a
 * read-only market data tool. No wallet, API key or funds needed: the price
 * comes from the live market API the server wraps.
 *
 * Run (after `pnpm install && pnpm build` at the repo root):
 *   pnpm --filter @agenti/examples run 22
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const client = new Client({ name: 'agenti-example', version: '1.0.0' })
await client.connect(new StdioClientTransport({ command: 'npx', args: ['agenti-mcp'] }))

const { tools } = await client.listTools()
console.log(`${tools.length} tools, for example: ${tools.slice(0, 5).map((t) => t.name).join(', ')}`)

const result = await client.callTool({ name: 'get_coin_price', arguments: { coin_id: 'bitcoin' } })
const [first] = result.content as Array<{ type: string; text: string }>
const coin = JSON.parse(first!.text) as { name: string; current_price: number }
console.log(`${coin.name}: $${coin.current_price}`)

await client.close()
