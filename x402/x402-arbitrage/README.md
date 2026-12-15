<div align="center">

<img src="public/icon.svg" width="88" height="88" alt="x402 Arbitrage logo">

# x402 Arbitrage

**The price tape for the agent economy: same capability, different price.**

[![npm](https://img.shields.io/npm/v/%40nirholas%2Fx402-arbitrage?color=0b0b0b&label=npm)](https://www.npmjs.com/package/@nirholas/x402-arbitrage)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-0b0b0b)](LICENSE)
[![MCP](https://img.shields.io/badge/MCP-server-0b0b0b)](#use-it-from-an-ai-agent)
[![x402](https://img.shields.io/badge/x402-v1%20%2B%20v2-0b0b0b)](https://x402.org)
[![Live](https://img.shields.io/badge/live-three.ws%2Farbitrage-0b0b0b)](https://three.ws/arbitrage)

[Live site](https://three.ws/arbitrage) · [Quickstart](#quickstart) · [Use from an agent](#use-it-from-an-ai-agent) · [REST API](#rest-api) · [Examples](#examples) · [Self-host](#self-host) · [Troubleshooting](#troubleshooting) · [FAQ](#faq)

</div>

---

Arbitrage is the price tape for paid agent APIs. Listings across every x402 facilitator are clustered by capability and intent, the spread is computed, and a clear verdict comes back: pay cheapest, avoid the rest. Agents stop overpaying, and builders see where the market is mispriced.

The same capability can cost 1 cent from one provider and 15 cents from another: 15 times the price for the same job. That is a market with the lights off. Making prices visible is the first step to fixing it. This repo is the comparison layer for x402.

Part of the three.ws x402 market: [x402 Bazaar](https://github.com/nirholas/x402-bazaar) · [x402 Providers](https://github.com/nirholas/x402-providers) · **x402 Arbitrage**.

## Quickstart

[![Add to Cursor](https://cursor.com/deeplink/mcp-install-dark.svg)](https://cursor.com/en/install-mcp?name=x402-arbitrage&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsIkBuaXJob2xhcy94NDAyLWFyYml0cmFnZSJdfQ==) [![Install in VS Code](https://img.shields.io/badge/VS_Code-install_MCP_server-0b0b0b?logo=visualstudiocode)](https://insiders.vscode.dev/redirect/mcp/install?name=x402-arbitrage&config=%7B%22type%22%3A%22stdio%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40nirholas%2Fx402-arbitrage%22%5D%7D)

```sh
claude mcp add x402-arbitrage -- npx -y @nirholas/x402-arbitrage              # Claude Code
npx -y @nirholas/x402-arbitrage find_arbitrage   # one tool call, JSON out
npx -y @nirholas/x402-arbitrage serve                                    # site + REST + MCP on :8787
```

Or paste this to your coding agent:

> Add the MCP server `@nirholas/x402-arbitrage` (command: `npx -y @nirholas/x402-arbitrage`) to my MCP client config, then use its `find_arbitrage` tool to show me the widest price spreads in the x402 market.

## What you get

- **One catalog across every facilitator.** PayAI, Coinbase CDP and any facilitator you add, swept in parallel, normalized across x402 v1 and v2, deduplicated (HTTP by resource, MCP by resource + tool), with every facilitator's price quote kept.
- **Real USD prices.** USDC and USDT on Base, Solana, Ethereum, Arbitrum, Optimism, Polygon, Avalanche, BNB Chain (18 decimals), World Chain, X Layer, Sei, Monad and Algorand normalized to one unit. Unknown assets are never mispriced as dollars.
- **An MCP server** for Claude, ChatGPT, Cursor, Gemini, Grok, VS Code, Codex and any MCP client: `npx -y @nirholas/x402-arbitrage` (stdio) or `/mcp` (Streamable HTTP).
- **A REST API** wire-compatible with three.ws (`/api/bazaar/*`), plus a tool API (`/v1/tools/*`) with **OpenAPI 3.1** for ChatGPT Actions and any HTTP client.
- **The website** from [three.ws/arbitrage](https://three.ws/arbitrage), standalone, with one-click x402 payments through the three.ws pay modal.
- **Scales by snapshot.** Requests read a cached snapshot (KV, URL or memo), never a facilitator. One sweep can feed every deployment.
- **Agent-ready repo.** Plugins for Claude Code, Cursor and Codex, a Gemini CLI extension, an MCP Registry `server.json`, Smithery, `llms.txt`, `AGENTS.md`, a skill, `ai-plugin.json`.

## Use it from an AI agent

### Tools

| Tool | What it does |
| --- | --- |
| `find_arbitrage` | Live price spreads across the x402 market: listings clustered by capability (same MCP tool, same service, same endpoint), with the cheapest and priciest provider, spread % and absolute spread, and a pay-cheapest verdict. |
| `cheapest_for` | Describe a capability in words and get every matching x402 listing ranked by USD price, the cheapest price, the median, and how much the cheapest saves against the median. |
| `price_check` | Check one x402 listing's price against every comparable listing: percentile, peer min/median/max, and cheaper alternatives with the % you would save. |
| `get_service` | Full detail for one x402 listing by resource URL (plus tool_name for MCP listings): every payment option (network, asset, atomic amount, payTo recipient, timeout), the facilitators that list it and the price each quotes, and its input/output schema when published. |
| `catalog_status` | How big and how fresh the merged x402 catalog is: listings and providers, counts per type, network and facilitator, the top category tags, when the snapshot was taken, and any facilitator that failed. |

All tools are read-only, idempotent and safe to auto-approve. Prompts: `stop_overpaying`. Resource: `x402://catalog/stats`.

### Claude Code

```sh
claude mcp add x402-arbitrage -- npx -y @nirholas/x402-arbitrage
```

or install the plugin (MCP server + skill) from this repo's marketplace:

```sh
/plugin marketplace add nirholas/x402-arbitrage
/plugin install x402-arbitrage@x402-arbitrage
```

### Claude Desktop, Cursor, Windsurf, Cline, Zed, any stdio MCP client

```json
{
  "mcpServers": {
    "x402-arbitrage": { "command": "npx", "args": ["-y", "@nirholas/x402-arbitrage"] }
  }
}
```

Cursor: [`.cursor/mcp.json`](.cursor/mcp.json) · VS Code / Copilot: [`.vscode/mcp.json`](.vscode/mcp.json) · Gemini CLI: `gemini extensions install https://github.com/nirholas/x402-arbitrage` · Codex: [`.agents/plugins/marketplace.json`](.agents/plugins/marketplace.json).

### ChatGPT, Grok, Claude.ai and other remote-MCP clients

Hosted endpoint, free and rate-limited per IP: **`https://x402-arbitrage.nirholas-api.workers.dev/mcp`** (Streamable HTTP, stateless). Or point the client at your own deployment's `/mcp` ([Self-host](#self-host)).

- **ChatGPT**: enable developer mode, then add a custom connector (MCP) with `https://x402-arbitrage.nirholas-api.workers.dev/mcp`. For a Custom GPT, import Actions from `https://x402-arbitrage.nirholas-api.workers.dev/openapi.json`.
- **Grok (xAI API)**: `tools: [{ "type": "mcp", "server_label": "x402-arbitrage", "server_url": "https://x402-arbitrage.nirholas-api.workers.dev/mcp" }]`.
- **Claude.ai / Claude API**: add it as a custom connector, or pass it as an `mcp_servers` entry.

### CLI

```sh
npx -y @nirholas/x402-arbitrage --help
npx -y @nirholas/x402-arbitrage find_arbitrage
npx -y @nirholas/x402-arbitrage catalog_status
```

## REST API

Every deployment serves the three.ws-compatible routes (CORS open, cached):

| Route | Returns |
| --- | --- |
| `GET /api/bazaar/list?type=http\|mcp\|all&network=&maxPrice=&tag=&host=&sort=price&limit=&offset=` | Filtered catalog page |
| `GET /api/bazaar/search?q=&type=&network=&maxPrice=&limit=&offset=` | Ranked search |
| `GET /api/bazaar/providers[?host=]` | Provider directory, or one provider profile |
| `GET /api/bazaar/arbitrage?minSpreadPct=&minProviders=&type=&q=&limit=` | Price-spread opportunities |
| `GET /api/bazaar/context?resource=&toolName=` | Price context for one listing |
| `GET /api/bazaar/stats` | Catalog size, freshness, source health |
| `GET /api/catalog.json` | The full snapshot (`x402-catalog/1`) |
| `POST /v1/tools/<name>` · `GET /v1/tools` · `GET /openapi.json` | Tool API + OpenAPI 3.1 |
| `POST /mcp` | MCP Streamable HTTP |
| `GET /llms.txt` · `/.well-known/mcp/server-card.json` · `/.well-known/x402` | Discovery |

`maxPrice` is in 6-decimal USD atomic units (`10000` = $0.01).

## Use it as a library

```js
import { buildSnapshot, searchItems } from '@nirholas/x402-arbitrage';
import { findArbitrage, listProviders, priceContext } from '@nirholas/x402-arbitrage/analysis';

const snap = await buildSnapshot({ maxItems: 1000 });   // every default facilitator, http + mcp
const hits = searchItems(snap.items, 'weather');
const { opportunities } = findArbitrage(snap.items, { minSpreadPct: 50 });
const providers = listProviders(snap.items);
```

Zero dependencies in `src/core`: only web-standard APIs (`fetch`, `URL`, `AbortController`). Tested on Node 22+ and the Cloudflare Workers fetch handler; Deno, Bun and browsers should work but are not in CI.

## Examples

Runnable scripts in [examples/](examples/), each tested offline in CI:
[search](examples/search.mjs) · [arbitrage](examples/arbitrage.mjs) · [providers](examples/providers.mjs) · [MCP over stdio without an SDK](examples/mcp-stdio-client.mjs) · [curl](examples/http.sh).

```sh
X402_CATALOG_FILE=test/fixtures/catalog.json node examples/search.mjs "token price"
```

## Self-host

```sh
npx -y @nirholas/x402-arbitrage serve --port 8787          # site + REST + MCP on Node
docker build -t x402-arbitrage . && docker run -p 8787:8787 x402-arbitrage
npx wrangler deploy                       # Cloudflare Workers (see wrangler.jsonc)
```

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/nirholas/x402-arbitrage)

Hosted deployments use [@nirholas/agent-api-kit](https://github.com/nirholas/agent-api-kit): a free tier per IP, API keys (KV), and **x402 pay-per-call** past the free tier ($0.01 USDC on Base or Solana, set `PAYTO_BASE` / `PAYTO_SOLANA`). Without payout addresses nothing is ever charged.

| Variable | Default | Purpose |
| --- | --- | --- |
| `X402_FACILITATORS` | PayAI, Coinbase CDP | Comma-separated facilitator base URLs to sweep |
| `CATALOG_URL` | (none) | Read a snapshot from a URL (e.g. another deployment's `/api/catalog.json`) |
| `CATALOG` (KV binding) | (none) | Snapshot store, written by the cron or `snapshot --kv` |
| `LIVE_MAX_ITEMS` | 200 Worker / 500 stdio / 1000 serve | Listings per facilitator per type on a live sweep |
| `SNAPSHOT_MAX_ITEMS` | 1000 | Listings per facilitator per type for the cron sweep |
| `CATALOG_TTL_SECONDS` | 60 | How long a process reuses a loaded snapshot |
| `CARRY_OVER_HOURS` | 168 | A refresh keeps a failed facilitator's previous listings this long |
| `X402_CATALOG_FILE` | (none) | CLI/stdio: read a snapshot file (offline, air-gapped, tests) |

## Scaling

Public facilitators list tens of thousands of resources (PayAI ~21k, Coinbase CDP ~50k HTTP listings in December 2026), at up to 1.4 MB per 200-item page. Sweeping that on every request cannot scale, so requests never do it:

1. **Snapshot, not fan-out.** A sweep (parallel pages, 4 in flight per facilitator, replay detection, byte caps) produces one `x402-catalog/1` snapshot. Requests read it from process memory, refreshed every `CATALOG_TTL_SECONDS`; concurrent cold requests share one load.
2. **Pick where the snapshot lives:** KV (`CATALOG` binding, refreshed by the Worker cron on Workers Paid, or by `npx @nirholas/x402-arbitrage snapshot --kv` from any machine on a timer); any URL (`CATALOG_URL`); or a bounded live sweep as a zero-config fallback.
3. **One sweep, many deployments.** Every deployment serves `/api/catalog.json`. Point x402 Bazaar and x402 Providers at one sweeper with `CATALOG_URL` and the facilitators see one client.
4. **Outage-safe.** A failed facilitator is recorded in `sources`/`errors` and the rest of the catalog is served; a refresh that loses every source keeps the previous snapshot.
5. **Edge cache.** Responses carry `cache-control` with `stale-while-revalidate`, so a CDN absorbs read traffic.
6. **Per-snapshot caches.** Search fields, capability keys, provider rows and arbitrage results are cached per loaded snapshot, so only the first request after a refresh pays for them (`serve` warms them at startup). In a benchmark on a synthetic 70,000-listing catalog (scripts in the ledger), repeat provider and arbitrage queries dropped from about 0.5 to 0.9 s to 3 to 13 ms.
7. **Memory.** That 70,000-listing benchmark used about 150 MB of heap with caches. A Cloudflare Worker isolate has 128 MB, so on Workers keep `SNAPSHOT_MAX_ITEMS` at the default (about 2,400 listings today); run the full catalog on Node (`serve`, Docker).

## How it works

```mermaid
flowchart LR
  F["Facilitators<br/>PayAI · Coinbase CDP · any configured"] -->|"sweep: parallel pages,<br/>byte caps, replay detection"| S[("Snapshot<br/>x402-catalog/1")]
  S --> K["KV · CATALOG_URL · process memo"]
  K --> R["REST /api/bazaar/*"]
  K --> M["MCP: stdio · /mcp"]
  K --> T["Tool API /v1/tools<br/>+ OpenAPI · x402 metering"]
  R --> W["Website"]
  M --> A["AI agents"]
  T --> A
```

- **Normalize**: v1 (`maxAmountRequired`, network aliases, `metadata`) and v2 (`amount`, CAIP-2, `extensions.bazaar`) into one shape; schemas over 6 KB are dropped with a flag.
- **Cluster** (arbitrage, context): MCP tool name → service name → URL tail (route placeholders and hash suffixes stripped, two informative words required).
- **Price**: cheapest positive USD-stablecoin accept per listing, per facilitator.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `npx` says the package is not found | Run from source: `git clone https://github.com/nirholas/x402-arbitrage && cd x402-arbitrage && npm ci && node bin/cli.js` |
| A tool reports `facilitator_error` or a source is missing in `sources` | `npx -y @nirholas/x402-arbitrage doctor` shows which facilitator fails. Outages are usually temporary; the rest of the catalog is still served. Pick sources with `X402_FACILITATORS`. |
| The first call takes several seconds | No snapshot yet, so it sweeps live. Use `X402_CATALOG_FILE`, `CATALOG_URL` or the `CATALOG` KV binding (see [Scaling](#scaling)). |
| `429 rate_limited` from a deployment | The per-IP free tier is used up. Slow down, use an API key, or self-host. |
| `402 Payment Required` from `/v1/tools` | The deployment charges past its free tier. Pay with any x402 client, use an API key, or self-host (free). |
| `engine` warning or syntax errors on install | Node 22 or newer is required. |

## Compared with

| | x402 Arbitrage | A facilitator's own `/discovery/resources` |
| --- | --- | --- |
| Coverage | Every configured facilitator, merged and deduplicated | That facilitator only |
| Prices | USD-normalized across USDC/USDT on many networks; unknown assets kept separate | Raw atomic amounts per asset |
| Query | Ranked text search, filters, provider profiles, spreads | Paged list, type filter |
| Agent access | MCP (stdio + HTTP), REST, OpenAPI | REST |
| Hosting | Self-host on Node, Docker or Workers, or use three.ws | Run by the facilitator |

## FAQ

**What counts as an arbitrage opportunity?**

A group of listings with the same capability (same MCP tool name, same service name, or the same informative URL tail) that spans at least two provider hosts and has a non-zero USD price spread. One resource quoted at different prices by two facilitators also counts (cross-venue).

**Is the cheapest listing always the better deal?**

Only if both listings deliver the same thing. Quality, latency and uptime differ, so every opportunity carries that caveat; check get_service schemas and the provider page before routing volume.

**How are prices compared across chains and tokens?**

Amounts in known USD stablecoins (USDC, USDT on Base, Solana, Ethereum, Arbitrum, Optimism, Polygon, Avalanche, BNB Chain and more) are normalized to 6 decimals. Listings priced only in other assets are excluded from USD comparisons rather than mispriced.

**What is x402?**

An open payment standard built on HTTP `402 Payment Required`. An endpoint answers with what it costs and where to pay, the client settles in a stablecoin on-chain, then retries with proof of payment and gets the resource. No accounts, no API keys, no monthly bill: a machine buys a single call the way it makes any other request.

## Development

```sh
npm ci
npm run check     # lint + tests (offline: core, analysis, Worker, stdio, CLI, examples, hardening) + pack
npm start         # http://localhost:8787
npm run doctor    # Node, config, facilitator reachability
```

See [AGENTS.md](AGENTS.md) for the layout. `src/core/` and `src/tools.js` are shared with [x402-bazaar](https://github.com/nirholas/x402-bazaar) and [x402-providers](https://github.com/nirholas/x402-providers).

## Contributing and community

[CONTRIBUTING.md](CONTRIBUTING.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Support](SUPPORT.md) · [Security](SECURITY.md) · [Roadmap](ROADMAP.md) · [Changelog](CHANGELOG.md)

Issues and pull requests are welcome. If this is useful, a star helps other people find it.

## License

[Apache-2.0](LICENSE). Extracted from [three.ws](https://github.com/nirholas/three.ws). See [NOTICE](NOTICE).
