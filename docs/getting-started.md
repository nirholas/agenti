# Getting started with agenti

agenti is an MCP server and TypeScript SDK that give AI agents their own crypto wallet, so they can pay x402 APIs, check balances, receive USDC and trade on Solana.

## Install

The `@agenti/*` packages are not published to npm yet, so run agenti from a clone. You need Node.js 22.20 or newer (or 24.5+) and pnpm 9.

```bash
git clone https://github.com/nirholas/agenti.git
cd agenti
pnpm install
pnpm build
```

## Verify the install

This starts the MCP server over stdio, lists its tools and fetches a live Bitcoin price. It needs no wallet and no API key:

```bash
pnpm --filter @agenti/examples run 22
```

## Use it from an MCP client

Claude Code:

```bash
claude mcp add agenti -- node "$PWD/packages/mcp/dist/bin.js"
```

For Claude Desktop, Cursor and Windsurf, and the environment variables for wallet keys, see the [MCP section of the README](https://github.com/nirholas/agenti#mcp-server-plug-into-any-llm).

## Use it from TypeScript

```ts
import { agenti } from '@agenti/sdk'

const agent = agenti({ evm: { privateKey: process.env.AGENT_KEY as `0x${string}` } })
const response = await agent.pay('https://api.example.com/premium-data')
```

Inside the clone, import the SDK through the pnpm workspace, as the [examples](https://github.com/nirholas/agenti/tree/main/examples) do.

## Repository commands

| Command | Runs |
|---|---|
| `pnpm build` | `pnpm -r build` |
| `pnpm dev` | `pnpm -r --parallel dev` |
| `pnpm test` | `pnpm -r test` |
| `pnpm typecheck` | `pnpm -r typecheck` |

## Next steps

- [Examples](./examples.md) shows runnable snippets.
- The [README](https://github.com/nirholas/agenti#readme) is the complete reference, including the FAQ.
- Found a problem? [Open an issue](https://github.com/nirholas/agenti/issues).
