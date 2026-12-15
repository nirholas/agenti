<div align="center">

<img src="public/icon.svg" width="88" height="88" alt="x402 Providers logo">

# x402 Providers

**The trust layer for paid agent APIs: who runs every x402 endpoint.**

[![npm](https://img.shields.io/npm/v/%40nirholas%2Fx402-providers?color=0b0b0b&label=npm)](https://www.npmjs.com/package/@nirholas/x402-providers)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-0b0b0b)](LICENSE)
[![MCP](https://img.shields.io/badge/MCP-server-0b0b0b)](#use-it-from-an-ai-agent)
[![x402](https://img.shields.io/badge/x402-v1%20%2B%20v2-0b0b0b)](https://x402.org)
[![Live](https://img.shields.io/badge/live-three.ws%2Fproviders-0b0b0b)](https://three.ws/providers)

[Live site](https://three.ws/providers) · [Quickstart](#quickstart) · [Use from an agent](#use-it-from-an-ai-agent) · [REST API](#rest-api) · [Examples](#examples) · [Self-host](#self-host) · [Troubleshooting](#troubleshooting) · [FAQ](#faq)

</div>

---

Provider pages are the trust layer for paid agent APIs. Every endpoint a host exposes, its pricing, categories, which facilitators list it and listing-quality signals, on one page, so a raw URL that happened to return HTTP 402 becomes a known entity you can evaluate before routing real money to it.

Anyone can stand up an endpoint that answers 402. Before an agent sends money it needs to know who runs it, what else they sell, how they price, and where they are listed. Provider pages aggregate the merged x402 catalog by operator host and turn it into a profile.

Part of the three.ws x402 market: [x402 Bazaar](https://github.com/nirholas/x402-bazaar) · **x402 Providers** · [x402 Arbitrage](https://github.com/nirholas/x402-arbitrage).

## Quickstart

[![Add to Cursor](https://cursor.com/deeplink/mcp-install-dark.svg)](https://cursor.com/en/install-mcp?name=x402-providers&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsIkBuaXJob2xhcy94NDAyLXByb3ZpZGVycyJdfQ==) [![Install in VS Code](https://img.shields.io/badge/VS_Code-install_MCP_server-0b0b0b?logo=visualstudiocode)](https://insiders.vscode.dev/redirect/mcp/install?name=x402-providers&config=%7B%22type%22%3A%22stdio%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40nirholas%2Fx402-providers%22%5D%7D)

```sh
claude mcp add x402-providers -- npx -y @nirholas/x402-providers              # Claude Code
npx -y @nirholas/x402-providers list_providers   # one tool call, JSON out
npx -y @nirholas/x402-providers serve                                    # site + REST + MCP on :8787
```

Or paste this to your coding agent:

> Add the MCP server `@nirholas/x402-providers` (command: `npx -y @nirholas/x402-providers`) to my MCP client config, then use its `list_providers` tool to show me the providers with the most paid endpoints.

## What you get

- **One catalog across every facilitator.** PayAI, Coinbase CDP and any facilitator you add, swept in parallel, normalized across x402 v1 and v2, deduplicated (HTTP by resource, MCP by resource + tool), with every facilitator's price quote kept.
- **Real USD prices.** USDC and USDT on Base, Solana, Ethereum, Arbitrum, Optimism, Polygon, Avalanche, BNB Chain (18 decimals), World Chain, X Layer, Sei, Monad and Algorand normalized to one unit. Unknown assets are never mispriced as dollars.
- **An MCP server** for Claude, ChatGPT, Cursor, Gemini, Grok, VS Code, Codex and any MCP client: `npx -y @nirholas/x402-providers` (stdio) or `/mcp` (Streamable HTTP).
- **A REST API** wire-compatible with three.ws (`/api/bazaar/*`), plus a tool API (`/v1/tools/*`) with **OpenAPI 3.1** for ChatGPT Actions and any HTTP client.
- **The website** from [three.ws/providers](https://three.ws/providers), standalone, with one-click x402 payments through the three.ws pay modal.
- **Scales by snapshot.** Requests read a cached snapshot (KV, URL or memo), never a facilitator. One sweep can feed every deployment.
- **Agent-ready repo.** Plugins for Claude Code, Cursor and Codex, a Gemini CLI extension, an MCP Registry `server.json`, Smithery, `llms.txt`, `AGENTS.md`, a skill, `ai-plugin.json`.

## Use it from an AI agent

### Tools

| Tool | What it does |
| --- | --- |
| `list_providers` | Directory of every operator selling paid APIs or MCP tools over x402, aggregated from all facilitators by resource host: listing count, HTTP vs MCP, price band (min/median/max USD), top categories, networks, which facilitators list them, and listing-quality signals. |
| `get_provider` | Profile for one x402 provider host: every endpoint it exposes as a cheap-to-expensive price ladder, its price band, categories, networks, the facilitators that list it, and listing-quality signals (share described, share priced, multi-venue listings). |
| `compare_providers` | Side-by-side comparison of 2 to 6 x402 provider hosts: listing count, price band, categories, networks, facilitators and quality signals, plus which is cheapest and which is broadest. |
| `get_service` | Full detail for one x402 listing by resource URL (plus tool_name for MCP listings): every payment option (network, asset, atomic amount, payTo recipient, timeout), the facilitators that list it and the price each quotes, and its input/output schema when published. |
| `catalog_status` | How big and how fresh the merged x402 catalog is: listings and providers, counts per type, network and facilitator, the top category tags, when the snapshot was taken, and any facilitator that failed. |

All tools are read-only, idempotent and safe to auto-approve. Prompts: `audit_provider`. Resource: `x402://catalog/stats`.

### Claude Code

```sh
claude mcp add x402-providers -- npx -y @nirholas/x402-providers
```

or install the plugin (MCP server + skill) from this repo's marketplace:

```sh
/plugin marketplace add nirholas/x402-providers
/plugin install x402-providers@x402-providers
```

### Claude Desktop, Cursor, Windsurf, Cline, Zed, any stdio MCP client

```json
{
  "mcpServers": {
    "x402-providers": { "command": "npx", "args": ["-y", "@nirholas/x402-providers"] }
  }
}
```

Cursor: [`.cursor/mcp.json`](.cursor/mcp.json) · VS Code / Copilot: [`.vscode/mcp.json`](.vscode/mcp.json) · Gemini CLI: `gemini extensions install https://github.com/nirholas/x402-providers` · Codex: [`.agents/plugins/marketplace.json`](.agents/plugins/marketplace.json).

### ChatGPT, Grok, Claude.ai and other remote-MCP clients

Hosted endpoint, free and rate-limited per IP: **`https://x402-providers.nirholas-api.workers.dev/mcp`** (Streamable HTTP, stateless). Or point the client at your own deployment's `/mcp` ([Self-host](#self-host)).

- **ChatGPT**: enable developer mode, then add a custom connector (MCP) with `https://x402-providers.nirholas-api.workers.dev/mcp`. For a Custom GPT, import Actions from `https://x402-providers.nirholas-api.workers.dev/openapi.json`.
- **Grok (xAI API)**: `tools: [{ "type": "mcp", "server_label": "x402-providers", "server_url": "https://x402-providers.nirholas-api.workers.dev/mcp" }]`.
- **Claude.ai / Claude API**: add it as a custom connector, or pass it as an `mcp_servers` entry.

### CLI

```sh
npx -y @nirholas/x402-providers --help
npx -y @nirholas/x402-providers list_providers
npx -y @nirholas/x402-providers catalog_status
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
import { buildSnapshot, searchItems } from '@nirholas/x402-providers';
import { findArbitrage, listProviders, priceContext } from '@nirholas/x402-providers/analysis';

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
npx -y @nirholas/x402-providers serve --port 8787          # site + REST + MCP on Node
docker build -t x402-providers . && docker run -p 8787:8787 x402-providers
npx wrangler deploy                       # Cloudflare Workers (see wrangler.jsonc)
```

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/nirholas/x402-providers)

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
2. **Pick where the snapshot lives:** KV (`CATALOG` binding, refreshed by the Worker cron on Workers Paid, or by `npx @nirholas/x402-providers snapshot --kv` from any machine on a timer); any URL (`CATALOG_URL`); or a bounded live sweep as a zero-config fallback.
3. **One sweep, many deployments.** Every deployment serves `/api/catalog.json`. Point x402 Bazaar and x402 Arbitrage at one sweeper with `CATALOG_URL` and the facilitators see one client.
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
| `npx` says the package is not found | Run from source: `git clone https://github.com/nirholas/x402-providers && cd x402-providers && npm ci && node bin/cli.js` |
| A tool reports `facilitator_error` or a source is missing in `sources` | `npx -y @nirholas/x402-providers doctor` shows which facilitator fails. Outages are usually temporary; the rest of the catalog is still served. Pick sources with `X402_FACILITATORS`. |
| The first call takes several seconds | No snapshot yet, so it sweeps live. Use `X402_CATALOG_FILE`, `CATALOG_URL` or the `CATALOG` KV binding (see [Scaling](#scaling)). |
| `429 rate_limited` from a deployment | The per-IP free tier is used up. Slow down, use an API key, or self-host. |
| `402 Payment Required` from `/v1/tools` | The deployment charges past its free tier. Pay with any x402 client, use an API key, or self-host (free). |
| `engine` warning or syntax errors on install | Node 22 or newer is required. |

## Compared with

| | x402 Providers | A facilitator's own `/discovery/resources` |
| --- | --- | --- |
| Coverage | Every configured facilitator, merged and deduplicated | That facilitator only |
| Prices | USD-normalized across USDC/USDT on many networks; unknown assets kept separate | Raw atomic amounts per asset |
| Query | Ranked text search, filters, provider profiles, spreads | Paged list, type filter |
| Agent access | MCP (stdio + HTTP), REST, OpenAPI | REST |
| Hosting | Self-host on Node, Docker or Workers, or use three.ws | Run by the facilitator |

## FAQ

**What is a provider in x402?**

The operator of a paid endpoint: the host in its resource URL, not the facilitator that lists or settles it. One provider can sell dozens of endpoints across several facilitators.

**What signals does a provider page show?**

Listing count (HTTP vs MCP), price band (min, median, max in USD), top categories, networks accepted, the facilitators that list it, the share of listings that are described and priced, and how many are listed on more than one facilitator. Uptime and latency need probing and are not invented.

**Can I compare providers?**

Yes: compare_providers puts 2 to 6 hosts side by side and names the cheapest entry price and the broadest catalog.

**What is x402?**

An open payment standard built on HTTP `402 Payment Required`. An endpoint answers with what it costs and where to pay, the client settles in a stablecoin on-chain, then retries with proof of payment and gets the resource. No accounts, no API keys, no monthly bill: a machine buys a single call the way it makes any other request.

## Development

```sh
npm ci
npm run check     # lint + tests (offline: core, analysis, Worker, stdio, CLI, examples, hardening) + pack
npm start         # http://localhost:8787
npm run doctor    # Node, config, facilitator reachability
```

See [AGENTS.md](AGENTS.md) for the layout. `src/core/` and `src/tools.js` are shared with [x402-bazaar](https://github.com/nirholas/x402-bazaar) and [x402-arbitrage](https://github.com/nirholas/x402-arbitrage).

## Contributing and community

[CONTRIBUTING.md](CONTRIBUTING.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Support](SUPPORT.md) · [Security](SECURITY.md) · [Roadmap](ROADMAP.md) · [Changelog](CHANGELOG.md)

Issues and pull requests are welcome. If this is useful, a star helps other people find it.

## License

[Apache-2.0](LICENSE). Extracted from [three.ws](https://github.com/nirholas/three.ws). See [NOTICE](NOTICE).
